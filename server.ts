import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  applySquadDamageResult,
  areAllPlayersDown,
  clampPlayerWorldCoords,
  COOP_MAX_PLAYERS,
  COOP_MAX_SINGLE_HIT_DAMAGE,
  COOP_REVIVE_HP,
  COOP_SPAWN_OFFSETS,
  CoopClientMessage,
  CoopEnemyState,
  CoopPickupState,
  CoopPlayerState,
  CoopRoomSnapshot,
  CoopRoomStatus,
  CoopServerMessage,
  CoopShieldState,
  CoopSlot,
  finiteClamp,
  normalizeRoomCode,
  sanitizeCallsign,
  sanitizeWeaponId,
} from './src/game/coopTypes.ts';
import { ARCHETYPE_CONFIG, ENEMY_SPAWNS, EXPLOSIVE_BARRELS, PLAYER_MAX_HP } from './src/game/mapData.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_ROOMS = 200;
const ROOM_IDLE_TTL_MS = 25 * 60 * 1000;
const MAX_MSGS_PER_SECOND = 220;
const VALID_BARREL_IDS = new Set(EXPLOSIVE_BARRELS.map((b) => b.id));

interface ServerPlayer { state: CoopPlayerState; sessionToken: string; ws: WebSocket | null; }
interface ServerRoom {
  code: string;
  status: CoopRoomStatus;
  hostId: string;
  players: Map<string, ServerPlayer>;
  enemies: Map<string, CoopEnemyState>;
  explodedBarrels: Set<string>;
  shields: Map<string, CoopShieldState>;
  pickups: Map<string, CoopPickupState>;
  shieldSeq: number;
  pickupSeq: number;
  startedAtMs: number;
  endedElapsedSec: number;
  lastActivityMs: number;
}
interface SocketMeta { roomCode: string | null; playerId: string | null; msgCount: number; windowStartMs: number; }

const rooms = new Map<string, ServerRoom>();
const socketMeta = new WeakMap<WebSocket, SocketMeta>();

function generateRoomCode(): string {
  for (let i = 0; i < 64; i += 1) {
    let code = '';
    for (let j = 0; j < 6; j += 1) code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function createInitialEnemies(): Map<string, CoopEnemyState> {
  const map = new Map<string, CoopEnemyState>();
  for (const s of ENEMY_SPAWNS) {
    const cfg = ARCHETYPE_CONFIG[s.archetype];
    map.set(s.id, { id: s.id, hp: cfg.maxHp, maxHp: cfg.maxHp, dead: false, x: s.x, z: s.z, yaw: s.yaw, alerted: false, crouching: false, detection: 0 });
  }
  return map;
}

function createPlayerState(id: string, slot: CoopSlot, name: string): CoopPlayerState {
  const sp = COOP_SPAWN_OFFSETS[slot];
  return {
    id, slot, name, hp: PLAYER_MAX_HP, maxHp: PLAYER_MAX_HP, downed: false, reviveProgress: 0,
    x: sp.x, y: sp.y, z: sp.z, yaw: sp.yaw, pitch: 0, weaponId: 'carbine',
    sprinting: false, crouching: false, inCover: false, onGround: true, firing: false, reloading: false,
    kills: 0, headshots: 0, score: 0, damageTaken: 0, connected: true,
  };
}

function buildSnapshot(room: ServerRoom): CoopRoomSnapshot {
  const elapsedSeconds = room.status === 'playing' ? Math.max(0, Math.round((Date.now() - room.startedAtMs) / 1000)) : room.endedElapsedSec;
  return {
    code: room.code,
    status: room.status,
    hostId: room.hostId,
    players: Array.from(room.players.values()).map((p) => ({ ...p.state })).sort((a, b) => a.slot - b.slot),
    enemies: Array.from(room.enemies.values()).map((e) => ({ ...e })),
    explodedBarrels: Array.from(room.explodedBarrels),
    shields: Array.from(room.shields.values()).map((s) => ({ ...s })),
    pickups: Array.from(room.pickups.values()).map((p) => ({ ...p })),
    elapsedSeconds,
  };
}

function sendJson(ws: WebSocket | null, msg: CoopServerMessage): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try { ws.send(JSON.stringify(msg)); } catch {}
}

function broadcast(room: ServerRoom, msg: CoopServerMessage, excludeId?: string): void {
  for (const [id, p] of room.players) {
    if (excludeId && id === excludeId) continue;
    sendJson(p.ws, msg);
  }
}

function resetRoomMatch(room: ServerRoom): void {
  room.status = 'playing';
  room.enemies = createInitialEnemies();
  room.explodedBarrels.clear();
  room.shields.clear();
  room.pickups.clear();
  room.shieldSeq = 0;
  room.pickupSeq = 0;
  room.startedAtMs = Date.now();
  room.endedElapsedSec = 0;
  room.lastActivityMs = Date.now();
  for (const p of room.players.values()) {
    const sp = COOP_SPAWN_OFFSETS[p.state.slot];
    Object.assign(p.state, {
      hp: PLAYER_MAX_HP, downed: false, reviveProgress: 0, x: sp.x, y: sp.y, z: sp.z, yaw: sp.yaw, pitch: 0,
      sprinting: false, crouching: false, inCover: false, onGround: true, firing: false, reloading: false,
      kills: 0, headshots: 0, score: 0, damageTaken: 0,
    });
  }
}

function detachPlayer(ws: WebSocket, intentional: boolean): void {
  const meta = socketMeta.get(ws);
  if (!meta?.roomCode || !meta.playerId) return;
  const room = rooms.get(meta.roomCode);
  const leavingId = meta.playerId;
  meta.roomCode = null;
  meta.playerId = null;
  if (!room) return;
  const player = room.players.get(leavingId);
  if (!player) return;

  if (intentional) {
    room.players.delete(leavingId);
    if (room.players.size === 0) { rooms.delete(room.code); return; }
    if (room.hostId === leavingId) room.hostId = room.players.values().next().value!.state.id;
  } else {
    player.ws = null;
    player.state.connected = false;
  }
  room.lastActivityMs = Date.now();
  broadcast(room, { type: 'room:state', room: buildSnapshot(room) });
}

function livingEnemies(room: ServerRoom): number {
  let n = 0;
  for (const e of room.enemies.values()) if (!e.dead) n += 1;
  return n;
}

function finishMatch(room: ServerRoom, victory: boolean): void {
  if (room.status !== 'playing') return;
  room.status = victory ? 'victory' : 'defeat';
  room.endedElapsedSec = Math.max(0, Math.round((Date.now() - room.startedAtMs) / 1000));
  room.lastActivityMs = Date.now();
  const players = Array.from(room.players.values())
    .map((p) => ({
      id: p.state.id, name: p.state.name, slot: p.state.slot,
      kills: p.state.kills, headshots: p.state.headshots, score: p.state.score, damageTaken: Math.round(p.state.damageTaken),
    }))
    .sort((a, b) => b.score - a.score || a.slot - b.slot);
  broadcast(room, { type: 'room:ended', victory, elapsedSeconds: room.endedElapsedSec, players });
}

function handleMessage(ws: WebSocket, raw: CoopClientMessage): void {
  const meta = socketMeta.get(ws);
  if (!meta) return;
  const now = Date.now();
  if (now - meta.windowStartMs > 1000) { meta.windowStartMs = now; meta.msgCount = 0; }
  if (++meta.msgCount > MAX_MSGS_PER_SECOND) return;

  if (raw.type === 'room:create') {
    detachPlayer(ws, true);
    if (rooms.size >= MAX_ROOMS) return sendJson(ws, { type: 'room:error', message: 'Server room limit reached.' });
    const code = generateRoomCode();
    const playerId = crypto.randomBytes(8).toString('hex');
    const sessionToken = crypto.randomBytes(16).toString('hex');
    const name = sanitizeCallsign(raw.name, 'Ghost-1');
    const room: ServerRoom = {
      code, status: 'lobby', hostId: playerId,
      players: new Map([[playerId, { state: createPlayerState(playerId, 1, name), sessionToken, ws }]]),
      enemies: createInitialEnemies(), explodedBarrels: new Set(), shields: new Map(), pickups: new Map(),
      shieldSeq: 0, pickupSeq: 0, startedAtMs: 0, endedElapsedSec: 0, lastActivityMs: now,
    };
    rooms.set(code, room);
    meta.roomCode = code; meta.playerId = playerId;
    return sendJson(ws, { type: 'room:joined', session: { code, playerId, sessionToken, slot: 1, name }, room: buildSnapshot(room) });
  }

  if (raw.type === 'room:join') {
    const code = normalizeRoomCode(raw.code);
    if (!code) return sendJson(ws, { type: 'room:error', message: 'Enter a valid 6-character room code.' });
    const room = rooms.get(code);
    if (!room) return sendJson(ws, { type: 'room:error', message: `Room ${code} was not found.` });
    if (room.players.size >= COOP_MAX_PLAYERS) return sendJson(ws, { type: 'room:error', message: `Room ${code} is full (2/2).` });
    if (room.status !== 'lobby') return sendJson(ws, { type: 'room:error', message: `Room ${code} is already in combat.` });
    detachPlayer(ws, true);
    const used = new Set(Array.from(room.players.values()).map((p) => p.state.slot));
    const slot: CoopSlot = used.has(1) ? 2 : 1;
    const playerId = crypto.randomBytes(8).toString('hex');
    const sessionToken = crypto.randomBytes(16).toString('hex');
    const name = sanitizeCallsign(raw.name, `Ghost-${slot}`);
    room.players.set(playerId, { state: createPlayerState(playerId, slot, name), sessionToken, ws });
    room.lastActivityMs = now;
    meta.roomCode = code; meta.playerId = playerId;
    const snap = buildSnapshot(room);
    sendJson(ws, { type: 'room:joined', session: { code, playerId, sessionToken, slot, name }, room: snap });
    return broadcast(room, { type: 'room:state', room: snap }, playerId);
  }

  if (raw.type === 'room:reconnect') {
    const code = normalizeRoomCode(raw.code);
    const room = code ? rooms.get(code) : undefined;
    const existing = room?.players.get(raw.playerId);
    if (!room || !existing || existing.sessionToken !== raw.sessionToken) {
      return sendJson(ws, { type: 'room:error', message: 'Session expired. Create or join a new room.' });
    }
    existing.ws = ws; existing.state.connected = true; room.lastActivityMs = now;
    meta.roomCode = code; meta.playerId = existing.state.id;
    const snap = buildSnapshot(room);
    sendJson(ws, { type: 'room:joined', session: { code: room.code, playerId: existing.state.id, sessionToken: existing.sessionToken, slot: existing.state.slot, name: existing.state.name }, room: snap });
    return broadcast(room, { type: 'room:state', room: snap }, existing.state.id);
  }

  if (raw.type === 'room:leave') { detachPlayer(ws, true); return sendJson(ws, { type: 'room:left' }); }
  if (!meta.roomCode || !meta.playerId) return;
  const room = rooms.get(meta.roomCode);
  const player = room?.players.get(meta.playerId);
  if (!room || !player) return;

  if (raw.type === 'room:start') {
    if (room.hostId !== meta.playerId) return sendJson(ws, { type: 'room:error', message: 'Only the host can start the mission.' });
    if (Array.from(room.players.values()).filter((p) => p.state.connected).length < 2) {
      return sendJson(ws, { type: 'room:error', message: 'Wait for a friend to join before launching.' });
    }
    resetRoomMatch(room);
    return broadcast(room, { type: 'room:started', room: buildSnapshot(room) });
  }

  if (raw.type === 'room:restart') {
    resetRoomMatch(room);
    return broadcast(room, { type: 'room:started', room: buildSnapshot(room) });
  }

  if (room.status !== 'playing') return;
  room.lastActivityMs = now;

  switch (raw.type) {
    case 'player:state': {
      const pos = clampPlayerWorldCoords(raw.x, raw.y, raw.z);
      Object.assign(player.state, {
        ...pos,
        yaw: finiteClamp(raw.yaw, -Math.PI * 4, Math.PI * 4, 0),
        pitch: finiteClamp(raw.pitch, -1.6, 1.6, 0),
        weaponId: sanitizeWeaponId(raw.weaponId),
        sprinting: Boolean(raw.sprinting),
        crouching: Boolean(raw.crouching),
        inCover: Boolean(raw.inCover),
        onGround: Boolean(raw.onGround),
        firing: Boolean(raw.firing),
        reloading: Boolean(raw.reloading),
      });
      broadcast(room, { type: 'partner:state', player: { ...player.state } }, player.state.id);
      return;
    }
    case 'player:shot':
      broadcast(room, {
        type: 'partner:shot', playerId: player.state.id,
        mx: finiteClamp(raw.mx, -80, 80, player.state.x), my: finiteClamp(raw.my, -2, 18, 1.3), mz: finiteClamp(raw.mz, -80, 80, player.state.z),
        tx: finiteClamp(raw.tx, -220, 220, player.state.x), ty: finiteClamp(raw.ty, -10, 60, 1.3), tz: finiteClamp(raw.tz, -220, 220, player.state.z),
        weaponId: sanitizeWeaponId(raw.weaponId),
      }, player.state.id);
      return;
    case 'player:damage': {
      const targetId = typeof raw.targetPlayerId === 'string' && room.players.has(raw.targetPlayerId) ? raw.targetPlayerId : player.state.id;
      const target = room.players.get(targetId);
      const dmg = finiteClamp(raw.amount, 0, 120, 0);
      if (!target || dmg <= 0) return;
      const hasPartner = Array.from(room.players.values()).some((p) => p.state.id !== targetId && p.state.connected && !p.state.downed && p.state.hp > 0);
      const res = applySquadDamageResult(target.state.hp, target.state.downed, dmg, hasPartner);
      target.state.hp = res.hp; target.state.downed = res.downed; target.state.damageTaken += dmg;
      if (res.downed) target.state.reviveProgress = 0;
      broadcast(room, { type: 'player:hp', playerId: target.state.id, hp: target.state.hp, downed: target.state.downed, damageTaken: Math.round(target.state.damageTaken), reviveProgress: target.state.reviveProgress });
      if (res.defeated || areAllPlayersDown(Array.from(room.players.values()).map((p) => p.state))) finishMatch(room, false);
      return;
    }
    case 'player:revive_tick': {
      const target = room.players.get(raw.targetPlayerId);
      if (!target || target.state.id === player.state.id || !target.state.downed || player.state.downed) return;
      if (Math.hypot(player.state.x - target.state.x, player.state.z - target.state.z) > 4.6) return;
      const progress = finiteClamp(raw.progress, 0, 1, 0);
      target.state.reviveProgress = progress;
      if (progress >= 1) {
        target.state.downed = false; target.state.hp = COOP_REVIVE_HP; target.state.reviveProgress = 0;
        broadcast(room, { type: 'player:revived', playerId: target.state.id, hp: COOP_REVIVE_HP });
      } else {
        broadcast(room, { type: 'player:hp', playerId: target.state.id, hp: target.state.hp, downed: true, damageTaken: Math.round(target.state.damageTaken), reviveProgress: progress });
      }
      return;
    }
    case 'enemy:damage': {
      const enemy = room.enemies.get(raw.enemyId);
      const damage = finiteClamp(raw.damage, 0, COOP_MAX_SINGLE_HIT_DAMAGE, 0);
      if (!enemy || enemy.dead || damage <= 0) return;
      enemy.hp = Math.max(0, enemy.hp - damage); enemy.alerted = true; enemy.detection = 1;
      const ix = finiteClamp(raw.impactX, -80, 80, enemy.x), iy = finiteClamp(raw.impactY, 0, 10, 1.3), iz = finiteClamp(raw.impactZ, -80, 80, enemy.z);
      if (enemy.hp > 0) return broadcast(room, { type: 'enemy:hit', enemyId: enemy.id, hp: enemy.hp, attackerId: player.state.id, isHeadshot: Boolean(raw.isHeadshot), impactX: ix, impactY: iy, impactZ: iz });
      enemy.dead = true;
      const spec = ENEMY_SPAWNS.find((s) => s.id === enemy.id);
      player.state.kills += 1;
      if (raw.isHeadshot) player.state.headshots += 1;
      player.state.score += (spec ? ARCHETYPE_CONFIG[spec.archetype].score : 150) + (raw.isHeadshot ? 75 : 0);
      const remaining = livingEnemies(room);
      broadcast(room, {
        type: 'enemy:killed', enemyId: enemy.id, attackerId: player.state.id, attackerName: player.state.name,
        kills: player.state.kills, headshots: player.state.headshots, score: player.state.score,
        isHeadshot: Boolean(raw.isHeadshot), weaponName: sanitizeCallsign(raw.weaponName, 'Rifle'),
        shotStartX: finiteClamp(raw.shotStartX, -80, 80, player.state.x), shotStartY: finiteClamp(raw.shotStartY, 0, 12, 1.4), shotStartZ: finiteClamp(raw.shotStartZ, -80, 80, player.state.z),
        impactX: ix, impactY: iy, impactZ: iz, remaining, triggerKillCam: remaining === 0 && Boolean(raw.triggerKillCam),
      });
      if (remaining === 0) setTimeout(() => { if (rooms.get(room.code) === room && room.status === 'playing' && livingEnemies(room) === 0) finishMatch(room, true); }, raw.triggerKillCam ? 3400 : 120);
      return;
    }
    case 'enemy:sync': {
      if (room.hostId !== player.state.id || !Array.isArray(raw.enemies)) return;
      const enemies = [];
      for (const item of raw.enemies.slice(0, 16)) {
        const e = room.enemies.get(item.id);
        if (!e || e.dead) continue;
        e.x = finiteClamp(item.x, -50, 50, e.x); e.z = finiteClamp(item.z, -60, 40, e.z);
        e.yaw = finiteClamp(item.yaw, -Math.PI * 4, Math.PI * 4, e.yaw);
        e.alerted = Boolean(item.alerted); e.crouching = Boolean(item.crouching); e.detection = finiteClamp(item.detection, 0, 1, e.detection);
        enemies.push({ id: e.id, x: e.x, z: e.z, yaw: e.yaw, alerted: e.alerted, crouching: e.crouching, detection: e.detection });
      }
      if (enemies.length > 0) broadcast(room, { type: 'enemy:sync', enemies }, player.state.id);
      return;
    }
    case 'enemy:shot_fx':
      if (room.hostId === player.state.id && room.enemies.has(raw.enemyId)) {
        broadcast(room, { type: 'enemy:shot_fx', enemyId: raw.enemyId, tx: finiteClamp(raw.tx, -80, 80, 0), ty: finiteClamp(raw.ty, 0, 10, 1.2), tz: finiteClamp(raw.tz, -80, 80, 0) }, player.state.id);
      }
      return;
    case 'barrel:explode':
      if (VALID_BARREL_IDS.has(raw.barrelId) && !room.explodedBarrels.has(raw.barrelId)) {
        room.explodedBarrels.add(raw.barrelId);
        broadcast(room, { type: 'barrel:exploded', barrelId: raw.barrelId });
      }
      return;
    case 'shield:deploy': {
      if (room.shields.size >= 12) return;
      const shield: CoopShieldState = {
        id: `coop-shield-${++room.shieldSeq}`, ownerId: player.state.id,
        x: finiteClamp(raw.x, -44, 44, player.state.x), z: finiteClamp(raw.z, -54, 34, player.state.z),
        yaw: finiteClamp(raw.yaw, -Math.PI * 4, Math.PI * 4, 0),
        width: finiteClamp(raw.width, 1.2, 4.5, 2.8), depth: finiteClamp(raw.depth, 0.25, 1.2, 0.48), height: finiteClamp(raw.height, 1.0, 2.8, 1.95),
        hp: 260, maxHp: 260, broken: false,
      };
      room.shields.set(shield.id, shield);
      broadcast(room, { type: 'shield:deployed', shield });
      return;
    }
    case 'shield:damage': {
      const s = room.shields.get(raw.shieldId);
      const dmg = finiteClamp(raw.damage, 0, 260, 0);
      if (!s || s.broken || dmg <= 0) return;
      s.hp = Math.max(0, s.hp - dmg); if (s.hp <= 0) s.broken = true;
      broadcast(room, { type: 'shield:damaged', shieldId: s.id, hp: s.hp, broken: s.broken });
      return;
    }
    case 'pickup:spawn': {
      if (room.pickups.size >= 16) {
        const oldestKey = room.pickups.keys().next().value;
        if (oldestKey) {
          room.pickups.delete(oldestKey);
          broadcast(room, { type: 'pickup:claimed', pickupId: oldestKey, claimedBy: '' });
        }
      }
      const pickup: CoopPickupState = { id: `coop-pickup-${++room.pickupSeq}`, x: finiteClamp(raw.x, -44, 44, 0), y: finiteClamp(raw.y, 0, 3, 0.14), z: finiteClamp(raw.z, -54, 34, 0) };
      room.pickups.set(pickup.id, pickup);
      broadcast(room, { type: 'pickup:spawned', pickup });
      return;
    }
    case 'pickup:claim':
      if (room.pickups.delete(raw.pickupId)) broadcast(room, { type: 'pickup:claimed', pickupId: raw.pickupId, claimedBy: player.state.id });
      return;
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));
  app.get('/api/coop/health', (_req, res) => res.json({ ok: true, activeRooms: rooms.size }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/coop', maxPayload: 16 * 1024 });

  wss.on('connection', (ws) => {
    socketMeta.set(ws, { roomCode: null, playerId: null, msgCount: 0, windowStartMs: Date.now() });
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString()) as CoopClientMessage;
        if (msg && typeof msg === 'object' && typeof msg.type === 'string') handleMessage(ws, msg);
      } catch {}
    });
    ws.on('close', () => detachPlayer(ws, false));
    ws.on('error', () => detachPlayer(ws, false));
  });

  const reaper = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) if (now - room.lastActivityMs > ROOM_IDLE_TTL_MS) rooms.delete(code);
  }, 60_000);
  reaper.unref();

  if (IS_PROD) {
    const candidates = [
      path.resolve(__dirname, 'dist'),
      path.resolve(__dirname, '../dist'),
      path.resolve(process.cwd(), 'dist'),
    ];
    const distDir = candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ?? candidates[1];
    app.use(express.static(distDir));
    app.use((_req, res) => {
      const idx = path.join(distDir, 'index.html');
      if (fs.existsSync(idx)) res.sendFile(idx);
      else res.status(404).send('Build output not found.');
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({ server: { middlewareMode: true, hmr: false }, appType: 'spa' });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => console.log(`Bastion Zero server listening on http://localhost:${PORT} (ws: /ws/coop)`));
}

void startServer();
