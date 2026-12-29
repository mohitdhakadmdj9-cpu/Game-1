import { PLAY_BOUNDS, PLAYER_MAX_HP, PLAYER_SPAWN } from './mapData';
import { WeaponId } from './types';

export type CoopSlot = 1 | 2;
export type CoopRoomStatus = 'lobby' | 'playing' | 'victory' | 'defeat';

export const COOP_MAX_PLAYERS = 2;
export const COOP_REVIVE_RANGE = 3.4;
export const COOP_REVIVE_DURATION = 2.2;
export const COOP_REVIVE_HP = 100;
export const COOP_MAX_SINGLE_HIT_DAMAGE = 450;

export const VALID_COOP_WEAPONS = new Set<WeaponId>(['carbine', 'smg', 'dmr', 'sniper']);

export const COOP_SPAWN_OFFSETS: Record<CoopSlot, { x: number; y: number; z: number; yaw: number }> = {
  1: { x: PLAYER_SPAWN.x - 2.0, y: PLAYER_SPAWN.y, z: PLAYER_SPAWN.z, yaw: PLAYER_SPAWN.yaw },
  2: { x: PLAYER_SPAWN.x + 2.0, y: PLAYER_SPAWN.y, z: PLAYER_SPAWN.z, yaw: PLAYER_SPAWN.yaw },
};

export interface CoopPlayerState {
  id: string;
  slot: CoopSlot;
  name: string;
  hp: number;
  maxHp: number;
  downed: boolean;
  reviveProgress: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  weaponId: WeaponId;
  sprinting: boolean;
  crouching: boolean;
  inCover: boolean;
  onGround: boolean;
  firing: boolean;
  reloading: boolean;
  kills: number;
  headshots: number;
  score: number;
  damageTaken: number;
  connected: boolean;
}

export interface CoopEnemyState {
  id: string;
  hp: number;
  maxHp: number;
  dead: boolean;
  x: number;
  z: number;
  yaw: number;
  alerted: boolean;
  crouching: boolean;
  detection: number;
}

export interface CoopShieldState {
  id: string;
  ownerId: string;
  x: number;
  z: number;
  yaw: number;
  width: number;
  depth: number;
  height: number;
  hp: number;
  maxHp: number;
  broken: boolean;
}

export interface CoopPickupState {
  id: string;
  x: number;
  y: number;
  z: number;
}

export interface CoopRoomSnapshot {
  code: string;
  status: CoopRoomStatus;
  hostId: string;
  players: CoopPlayerState[];
  enemies: CoopEnemyState[];
  explodedBarrels: string[];
  shields: CoopShieldState[];
  pickups: CoopPickupState[];
  elapsedSeconds: number;
}

export interface CoopSessionInfo {
  code: string;
  playerId: string;
  sessionToken: string;
  slot: CoopSlot;
  name: string;
}

export interface CoopPartnerHud {
  id: string;
  name: string;
  slot: CoopSlot;
  hp: number;
  maxHp: number;
  downed: boolean;
  reviveProgress: number;
  connected: boolean;
  kills: number;
  headshots: number;
  score: number;
  canRevive: boolean;
}

export interface CoopRunResultPlayer {
  id: string;
  name: string;
  slot: CoopSlot;
  kills: number;
  headshots: number;
  score: number;
  damageTaken: number;
}

export interface CoopHudState {
  active: boolean;
  roomCode: string;
  slot: CoopSlot;
  isHost: boolean;
  myDowned: boolean;
  myReviveProgress: number;
  revivingPartner: boolean;
  revivingProgress: number;
  partner: CoopPartnerHud | null;
}

export type CoopClientMessage =
  | { type: 'room:create'; name: string }
  | { type: 'room:join'; code: string; name: string }
  | { type: 'room:reconnect'; code: string; playerId: string; sessionToken: string }
  | { type: 'room:leave' }
  | { type: 'room:start' }
  | { type: 'room:restart' }
  | {
      type: 'player:state';
      x: number;
      y: number;
      z: number;
      yaw: number;
      pitch: number;
      weaponId: WeaponId;
      sprinting: boolean;
      crouching: boolean;
      inCover: boolean;
      onGround: boolean;
      firing: boolean;
      reloading: boolean;
    }
  | { type: 'player:shot'; mx: number; my: number; mz: number; tx: number; ty: number; tz: number; weaponId: WeaponId }
  | { type: 'player:damage'; amount: number; targetPlayerId?: string }
  | { type: 'player:revive_tick'; targetPlayerId: string; progress: number }
  | {
      type: 'enemy:damage';
      enemyId: string;
      damage: number;
      isHeadshot: boolean;
      weaponName: string;
      shotStartX: number;
      shotStartY: number;
      shotStartZ: number;
      impactX: number;
      impactY: number;
      impactZ: number;
      triggerKillCam: boolean;
    }
  | {
      type: 'enemy:sync';
      enemies: Array<{ id: string; x: number; z: number; yaw: number; alerted: boolean; crouching: boolean; detection: number }>;
    }
  | { type: 'barrel:explode'; barrelId: string }
  | { type: 'shield:deploy'; x: number; z: number; yaw: number; width: number; depth: number; height: number }
  | { type: 'shield:damage'; shieldId: string; damage: number }
  | { type: 'pickup:claim'; pickupId: string }
  | { type: 'pickup:spawn'; x: number; y: number; z: number }
  | { type: 'enemy:shot_fx'; enemyId: string; tx: number; ty: number; tz: number };

export type CoopServerMessage =
  | { type: 'room:joined'; session: CoopSessionInfo; room: CoopRoomSnapshot }
  | { type: 'room:state'; room: CoopRoomSnapshot }
  | { type: 'room:started'; room: CoopRoomSnapshot }
  | { type: 'room:ended'; victory: boolean; elapsedSeconds: number; players: CoopRunResultPlayer[] }
  | { type: 'room:error'; message: string }
  | { type: 'room:left' }
  | { type: 'partner:state'; player: CoopPlayerState }
  | { type: 'partner:shot'; playerId: string; mx: number; my: number; mz: number; tx: number; ty: number; tz: number; weaponId: WeaponId }
  | { type: 'player:hp'; playerId: string; hp: number; downed: boolean; damageTaken: number; reviveProgress: number }
  | { type: 'player:revived'; playerId: string; hp: number }
  | { type: 'enemy:hit'; enemyId: string; hp: number; attackerId: string; isHeadshot: boolean; impactX: number; impactY: number; impactZ: number }
  | {
      type: 'enemy:killed';
      enemyId: string;
      attackerId: string;
      attackerName: string;
      kills: number;
      headshots: number;
      score: number;
      isHeadshot: boolean;
      weaponName: string;
      shotStartX: number;
      shotStartY: number;
      shotStartZ: number;
      impactX: number;
      impactY: number;
      impactZ: number;
      remaining: number;
      triggerKillCam: boolean;
    }
  | {
      type: 'enemy:sync';
      enemies: Array<{ id: string; x: number; z: number; yaw: number; alerted: boolean; crouching: boolean; detection: number }>;
    }
  | { type: 'enemy:shot_fx'; enemyId: string; tx: number; ty: number; tz: number }
  | { type: 'barrel:exploded'; barrelId: string }
  | { type: 'shield:deployed'; shield: CoopShieldState }
  | { type: 'shield:damaged'; shieldId: string; hp: number; broken: boolean }
  | { type: 'pickup:spawned'; pickup: CoopPickupState }
  | { type: 'pickup:claimed'; pickupId: string; claimedBy: string };

const ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;

export function normalizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return ROOM_CODE_RE.test(cleaned) ? cleaned : null;
}

export function sanitizeCallsign(raw: unknown, fallback = 'Operator'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[^\w\- ]+/g, '').trim().slice(0, 16);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function sanitizeWeaponId(raw: unknown): WeaponId {
  return typeof raw === 'string' && VALID_COOP_WEAPONS.has(raw as WeaponId) ? (raw as WeaponId) : 'carbine';
}

export function finiteClamp(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return val < min ? min : val > max ? max : val;
}

export function clampPlayerWorldCoords(x: unknown, y: unknown, z: unknown): { x: number; y: number; z: number } {
  return {
    x: finiteClamp(x, PLAY_BOUNDS.minX - 1, PLAY_BOUNDS.maxX + 1, PLAYER_SPAWN.x),
    y: finiteClamp(y, 0, 8, 0),
    z: finiteClamp(z, PLAY_BOUNDS.minZ - 1, PLAY_BOUNDS.maxZ + 1, PLAYER_SPAWN.z),
  };
}

export function areAllPlayersDown(players: Array<{ hp: number; downed: boolean; connected: boolean }>): boolean {
  const active = players.filter((p) => p.connected);
  return active.length === 0 || active.every((p) => p.downed || p.hp <= 0);
}

export function applySquadDamageResult(
  currentHp: number,
  currentDowned: boolean,
  damage: number,
  hasLivingPartner: boolean
): { hp: number; downed: boolean; defeated: boolean } {
  if (currentDowned) return { hp: 0, downed: true, defeated: !hasLivingPartner };
  const nextHp = Math.max(0, Math.min(PLAYER_MAX_HP, currentHp - Math.max(0, damage)));
  if (nextHp <= 0) return { hp: 0, downed: hasLivingPartner, defeated: !hasLivingPartner };
  return { hp: nextHp, downed: false, defeated: false };
}

export function canReviveTeammate(
  reviverX: number,
  reviverZ: number,
  reviverDowned: boolean,
  targetX: number,
  targetZ: number,
  targetDowned: boolean
): boolean {
  if (reviverDowned || !targetDowned) return false;
  return Math.hypot(reviverX - targetX, reviverZ - targetZ) <= COOP_REVIVE_RANGE;
}
