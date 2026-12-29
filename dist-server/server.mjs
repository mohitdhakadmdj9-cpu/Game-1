// server.ts
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { WebSocket, WebSocketServer } from "ws";

// src/game/mapData.ts
var PLAY_BOUNDS = {
  minX: -44,
  maxX: 44,
  minZ: -54,
  maxZ: 34
};
var PLAYER_SPAWN = {
  x: 0,
  y: 0,
  z: 27,
  yaw: 0
  // Facing -Z (north toward compound gate & watchtowers)
};
var PLAYER_MAX_HP = 200;
var ARCHETYPE_CONFIG = {
  rifleman: {
    label: "Rifleman",
    maxHp: 90,
    speed: 4.7,
    fireInterval: 0.56,
    burstSize: 4,
    damage: 9,
    accuracy: 0.044,
    aggroRange: 20,
    radius: 0.48,
    height: 1.82,
    headRadius: 0.23,
    score: 150
  },
  flanker: {
    label: "Flanker",
    maxHp: 75,
    speed: 6.2,
    fireInterval: 0.48,
    burstSize: 4,
    damage: 8,
    accuracy: 0.05,
    aggroRange: 21,
    radius: 0.46,
    height: 1.8,
    headRadius: 0.22,
    score: 200
  },
  heavy: {
    label: "Enforcer",
    maxHp: 175,
    speed: 3.7,
    fireInterval: 0.68,
    burstSize: 5,
    damage: 10,
    accuracy: 0.058,
    aggroRange: 22,
    radius: 0.56,
    height: 1.92,
    headRadius: 0.25,
    score: 300
  },
  commander: {
    label: "Commander",
    maxHp: 220,
    speed: 4.9,
    fireInterval: 0.52,
    burstSize: 5,
    damage: 12,
    accuracy: 0.036,
    aggroRange: 24,
    radius: 0.52,
    height: 1.9,
    headRadius: 0.24,
    score: 500
  }
};
function box(id, cx, cz, w, d, h, material, coverKind, minY = 0) {
  return {
    id,
    minX: cx - w / 2,
    maxX: cx + w / 2,
    minY,
    maxY: minY + h,
    minZ: cz - d / 2,
    maxZ: cz + d / 2,
    coverKind,
    blocksBullets: true,
    blocksMovement: true,
    material
  };
}
var WORLD_COLLIDERS = [
  // ---- Outer Perimeter Compound Wall (south breach gate open in center [-7..7]) ----
  box("wall-south-left", -23, 18, 32, 1.4, 4.4, "concrete", "high"),
  box("wall-south-right", 23, 18, 32, 1.4, 4.4, "concrete", "high"),
  box("gate-pillar-left", -7, 18, 2.2, 2.4, 5.2, "concrete", "high"),
  box("gate-pillar-right", 7, 18, 2.2, 2.4, 5.2, "concrete", "high"),
  // Gate lintel overhead (blocks bullets high up, player walks beneath)
  {
    id: "gate-lintel",
    minX: -8.1,
    maxX: 8.1,
    minY: 4.1,
    maxY: 5.5,
    minZ: 16.9,
    maxZ: 19.1,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  // West / East / North Compound Perimeter Walls
  box("wall-west", -39, -15, 1.4, 66, 4.6, "concrete", "high"),
  box("wall-east", 39, -15, 1.4, 66, 4.6, "concrete", "high"),
  box("wall-north-left", -22, -48, 35, 1.4, 4.8, "concrete", "high"),
  box("wall-north-right", 22, -48, 35, 1.4, 4.8, "concrete", "high"),
  box("wall-north-mid", 0, -48, 12, 1.4, 4.8, "concrete", "high"),
  // ---- Zone 1: Breach Approach Cover (right in front of spawn for immediate tactical cover) ----
  box("jersey-spawn-left", -3.6, 21.8, 3.6, 0.85, 1.18, "concrete", "low"),
  box("jersey-spawn-right", 3.6, 22.6, 3.6, 0.85, 1.18, "concrete", "low"),
  box("sandbag-entry-c", 0, 12.2, 4.2, 1, 1.18, "sandbag", "low"),
  box("crate-entry-l", -11, 13.5, 2.2, 1.6, 1.25, "wood", "low"),
  box("sandbag-entry-r", 12, 12.5, 4, 1, 1.18, "sandbag", "low"),
  // ---- Zone 2: Outer Courtyard Containers, Jersey Barriers, Technical Truck ----
  // Shipping containers (flanking lanes)
  box("container-west-1", -17, 3, 2.8, 7.6, 2.9, "metal", "high"),
  box("container-east-1", 16.5, 0, 2.8, 7.6, 2.9, "metal", "high"),
  box("container-west-2", -24, -12, 7.6, 2.8, 2.9, "metal", "high"),
  box("container-east-2", 23, -15, 7.6, 2.8, 2.9, "metal", "high"),
  // Central courtyard sandbags & concrete barriers
  box("jersey-mid-l", -8.4, 5.2, 4, 0.9, 1.18, "concrete", "low"),
  box("jersey-mid-r", 8.4, 4.2, 4, 0.9, 1.18, "concrete", "low"),
  box("sandbag-mid-c", 0, 2.2, 4.6, 1, 1.22, "sandbag", "low"),
  box("crate-stack-l", -11.5, -4.5, 2.5, 2.5, 1.65, "wood", "low"),
  box("crate-stack-r", 11.2, -7.2, 2.2, 2.2, 2.15, "wood", "high"),
  // ---- Center Base Building: Central Security Hub (breaks straight spawn-to-bunker sightline!) ----
  // Solid South & North walls + walkable West & East breach doorways (3.0m wide at z in [-5.3..-2.3])
  box("center-bldg-s", 0, -0.2, 10.6, 0.72, 3.85, "concrete", "high"),
  box("center-bldg-n", 0, -7.4, 10.6, 0.72, 3.85, "concrete", "high"),
  box("center-bldg-wn", -5, -6.35, 0.72, 2.1, 3.85, "concrete", "high"),
  box("center-bldg-ws", -5, -1.25, 0.72, 2.1, 3.85, "concrete", "high"),
  {
    id: "center-bldg-door-w-lintel",
    minX: -5.36,
    maxX: -4.64,
    minY: 2.7,
    maxY: 3.85,
    minZ: -5.3,
    maxZ: -2.3,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  box("center-bldg-en", 5, -6.35, 0.72, 2.1, 3.85, "concrete", "high"),
  box("center-bldg-es", 5, -1.25, 0.72, 2.1, 3.85, "concrete", "high"),
  {
    id: "center-bldg-door-e-lintel",
    minX: 4.64,
    maxX: 5.36,
    minY: 2.7,
    maxY: 3.85,
    minZ: -5.3,
    maxZ: -2.3,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  {
    id: "center-bldg-roof",
    minX: -5.7,
    maxX: 5.7,
    minY: 3.8,
    maxY: 4.35,
    minZ: -8.1,
    maxZ: 0.5,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  // Interior low security desk providing tactical cover inside the hub
  box("center-bldg-desk", 0, -4.9, 3.2, 1, 1.12, "wood", "low"),
  // Technical pickup truck hull (centered at 6.5, -12.5)
  box("truck-hull", 6.8, -12.5, 2.35, 5.2, 1.25, "metal", "low"),
  box("truck-cab", 6.8, -12, 2.1, 1.85, 0.85, "metal", "high", 1.22),
  // Secondary tactical cover lines before HQ bunker
  box("sandbag-hq-l", -10.5, -18.5, 4.4, 1, 1.2, "sandbag", "low"),
  box("sandbag-hq-r", 10.5, -19.5, 4.4, 1, 1.2, "sandbag", "low"),
  box("jersey-hq-c", 0, -20.5, 5.2, 0.9, 1.2, "concrete", "low"),
  // ---- Zone 3: Reinforced Command Bunker (North-Center, front & west side breach doorways) ----
  box("bunker-wall-wn", -10.5, -35, 1.2, 4, 4.2, "concrete", "high"),
  box("bunker-wall-ws", -10.5, -28, 1.2, 4, 4.2, "concrete", "high"),
  {
    id: "bunker-door-w-lintel",
    minX: -11.1,
    maxX: -9.9,
    minY: 2.85,
    maxY: 4.2,
    minZ: -33,
    maxZ: -30,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  box("bunker-wall-e", 10.5, -31.5, 1.2, 11, 4.2, "concrete", "high"),
  box("bunker-wall-n", 0, -37, 22.2, 1.2, 4.2, "concrete", "high"),
  box("bunker-wall-sl", -6.8, -26, 8.6, 1.2, 4.2, "concrete", "high"),
  box("bunker-wall-sr", 6.8, -26, 8.6, 1.2, 4.2, "concrete", "high"),
  // Bunker roof slab (high cover from above, player walks inside bunker)
  {
    id: "bunker-roof",
    minX: -11.4,
    maxX: 11.4,
    minY: 4.15,
    maxY: 4.85,
    minZ: -37.8,
    maxZ: -25.2,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  // Interior bunker desk / ammo crate
  box("bunker-desk", -4.2, -32.2, 3.2, 1.4, 1.15, "wood", "low"),
  box("bunker-crate", 5.2, -32.8, 2.2, 1.8, 1.2, "wood", "low"),
  // ---- Enterable Building A: West Guard Barracks (walkable East & South doorways + North firing window) ----
  box("west-bldg-w", -33.5, 6, 0.7, 9.7, 3.6, "concrete", "high"),
  box("west-bldg-en", -24.5, 2.95, 0.7, 2.9, 3.6, "concrete", "high"),
  box("west-bldg-es", -24.5, 9.05, 0.7, 2.9, 3.6, "concrete", "high"),
  {
    id: "west-bldg-door-e-lintel",
    minX: -24.85,
    maxX: -24.15,
    minY: 2.7,
    maxY: 3.6,
    minZ: 4.4,
    maxZ: 7.6,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  box("west-bldg-sw", -32, 10.5, 3, 0.7, 3.6, "concrete", "high"),
  box("west-bldg-se", -26, 10.5, 3, 0.7, 3.6, "concrete", "high"),
  {
    id: "west-bldg-door-s-lintel",
    minX: -30.5,
    maxX: -27.5,
    minY: 2.7,
    maxY: 3.6,
    minZ: 10.15,
    maxZ: 10.85,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  // North wall with shoot-through firing window
  box("west-bldg-nw", -32, 1.5, 3, 0.7, 3.6, "concrete", "high"),
  box("west-bldg-ne", -26, 1.5, 3, 0.7, 3.6, "concrete", "high"),
  box("west-bldg-n-sill", -29, 1.5, 3, 0.7, 1.12, "concrete", "low"),
  {
    id: "west-bldg-n-header",
    minX: -30.5,
    maxX: -27.5,
    minY: 2.45,
    maxY: 3.6,
    minZ: 1.15,
    maxZ: 1.85,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  {
    id: "west-bldg-roof",
    minX: -34.2,
    maxX: -23.8,
    minY: 3.55,
    maxY: 4.05,
    minZ: 0.8,
    maxZ: 11.2,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  box("west-bldg-crate", -31, 4.6, 1.6, 1.2, 1.1, "wood", "low"),
  // ---- Enterable Building B: East Armory & Comms Depot (walkable West & North doorways + South firing window) ----
  box("east-bldg-e", 33.5, 3, 0.7, 9.7, 3.6, "concrete", "high"),
  box("east-bldg-wn", 24.5, -0.05, 0.7, 2.9, 3.6, "concrete", "high"),
  box("east-bldg-ws", 24.5, 6.05, 0.7, 2.9, 3.6, "concrete", "high"),
  {
    id: "east-bldg-door-w-lintel",
    minX: 24.15,
    maxX: 24.85,
    minY: 2.7,
    maxY: 3.6,
    minZ: 1.4,
    maxZ: 4.6,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  box("east-bldg-nw", 26, -1.5, 3, 0.7, 3.6, "concrete", "high"),
  box("east-bldg-ne", 32, -1.5, 3, 0.7, 3.6, "concrete", "high"),
  {
    id: "east-bldg-door-n-lintel",
    minX: 27.5,
    maxX: 30.5,
    minY: 2.7,
    maxY: 3.6,
    minZ: -1.85,
    maxZ: -1.15,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  // South wall with shoot-through firing window
  box("east-bldg-sw", 26, 7.5, 3, 0.7, 3.6, "concrete", "high"),
  box("east-bldg-se", 32, 7.5, 3, 0.7, 3.6, "concrete", "high"),
  box("east-bldg-s-sill", 29, 7.5, 3, 0.7, 1.12, "concrete", "low"),
  {
    id: "east-bldg-s-header",
    minX: 27.5,
    maxX: 30.5,
    minY: 2.45,
    maxY: 3.6,
    minZ: 7.15,
    maxZ: 7.85,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  {
    id: "east-bldg-roof",
    minX: 23.8,
    maxX: 34.2,
    minY: 3.55,
    maxY: 4.05,
    minZ: -2.2,
    maxZ: 8.2,
    blocksBullets: true,
    blocksMovement: false,
    material: "concrete"
  },
  box("east-bldg-desk", 30.8, 4.4, 1.8, 1.1, 1.12, "wood", "low"),
  // ---- Twin Guard Watchtower Support Bases (walk-around steel pillar footprints) ----
  box("tower-left-base", -19.5, 11.5, 3.4, 3.4, 1.1, "concrete", "low"),
  box("tower-right-base", 19.5, 11.5, 3.4, 3.4, 1.1, "concrete", "low")
];
var EXPLOSIVE_BARRELS = [
  { id: "barrel-1", x: -14.8, y: 0, z: 5.5, radius: 0.36, height: 1.05 },
  { id: "barrel-2", x: 14.2, y: 0, z: -2.2, radius: 0.36, height: 1.05 },
  { id: "barrel-3", x: -3.2, y: 0, z: -13.5, radius: 0.36, height: 1.05 },
  { id: "barrel-4", x: 18.8, y: 0, z: -18.2, radius: 0.36, height: 1.05 },
  { id: "barrel-5", x: -1.8, y: 0, z: -22.8, radius: 0.36, height: 1.05 }
];
var ENEMY_SPAWNS = [
  // Encounter 1: Lone gate sentinel (clearly visible straight ahead inside gate)
  {
    id: "enemy-1",
    archetype: "rifleman",
    x: -0.6,
    y: 0,
    z: 10.6,
    yaw: Math.PI,
    patrolPoints: [
      { x: -2, z: 10.6 },
      { x: 1.8, z: 10.6 }
    ],
    homeCoverId: "sandbag-entry-c"
  },
  // Encounter 2: West flank guard tucked behind container & barrier
  {
    id: "enemy-2",
    archetype: "rifleman",
    x: -13.2,
    y: 0,
    z: 3.4,
    yaw: Math.PI * 0.65,
    patrolPoints: [
      { x: -13.6, z: 3.4 },
      { x: -10.4, z: 3.8 }
    ],
    homeCoverId: "jersey-mid-l"
  },
  // Encounter 3: East lane guard patrolling slightly deeper
  {
    id: "enemy-3",
    archetype: "rifleman",
    x: 13,
    y: 0,
    z: 1.4,
    yaw: -Math.PI * 0.6,
    patrolPoints: [
      { x: 11.4, z: 1.2 },
      { x: 14, z: -1.8 }
    ],
    homeCoverId: "jersey-mid-r"
  },
  // Encounter 4 & 5: Deep side-lane flankers around containers
  {
    id: "enemy-4",
    archetype: "flanker",
    x: -20.5,
    y: 0,
    z: -8.5,
    yaw: Math.PI * 0.75,
    patrolPoints: [
      { x: -20.5, z: -8.5 },
      { x: -16.5, z: -4 },
      { x: -24, z: -6.5 }
    ]
  },
  {
    id: "enemy-5",
    archetype: "flanker",
    x: 18.8,
    y: 0,
    z: -11.5,
    yaw: -Math.PI * 0.75,
    patrolPoints: [
      { x: 18.8, z: -11.5 },
      { x: 14.8, z: -8.5 },
      { x: 22, z: -10.5 }
    ]
  },
  {
    id: "enemy-6",
    archetype: "heavy",
    x: 0,
    y: 0,
    z: -11.4,
    yaw: Math.PI,
    patrolPoints: [
      { x: -3.4, z: -11.4 },
      { x: 3.2, z: -11.4 }
    ],
    homeCoverId: "center-bldg-n"
  },
  // HQ Approach & Bunker defense
  {
    id: "enemy-7",
    archetype: "rifleman",
    x: -11,
    y: 0,
    z: -21.2,
    yaw: Math.PI,
    patrolPoints: [
      { x: -12.6, z: -21.2 },
      { x: -8.6, z: -21.2 }
    ],
    homeCoverId: "sandbag-hq-l"
  },
  {
    id: "enemy-8",
    archetype: "heavy",
    x: 10.6,
    y: 0,
    z: -22.2,
    yaw: Math.PI,
    patrolPoints: [
      { x: 8.8, z: -22.2 },
      { x: 12.6, z: -22.2 }
    ],
    homeCoverId: "sandbag-hq-r"
  },
  // Watchtower roof snipers? Place guards inside compound flanking lanes to stay grounded cleanly
  {
    id: "enemy-9",
    archetype: "rifleman",
    x: 0.4,
    y: 0,
    z: -23,
    yaw: Math.PI,
    patrolPoints: [
      { x: -2.6, z: -23 },
      { x: 3, z: -23 }
    ],
    homeCoverId: "jersey-hq-c"
  },
  // Compound Commander inside fortified HQ bunker
  {
    id: "enemy-10",
    archetype: "commander",
    x: 0,
    y: 0,
    z: -31.8,
    yaw: Math.PI,
    patrolPoints: [
      { x: -2.5, z: -30.5 },
      { x: 2.5, z: -30.5 },
      { x: 0, z: -34.2 }
    ]
  }
];
var WATCHTOWER_POSITIONS = [
  { x: -19.5, z: 11.5, yaw: Math.PI * 0.16 },
  { x: 19.5, z: 11.5, yaw: -Math.PI * 0.16 }
];

// src/game/coopTypes.ts
var COOP_MAX_PLAYERS = 2;
var COOP_REVIVE_HP = 100;
var COOP_MAX_SINGLE_HIT_DAMAGE = 450;
var VALID_COOP_WEAPONS = /* @__PURE__ */ new Set(["carbine", "smg", "dmr", "sniper"]);
var COOP_SPAWN_OFFSETS = {
  1: { x: PLAYER_SPAWN.x - 2, y: PLAYER_SPAWN.y, z: PLAYER_SPAWN.z, yaw: PLAYER_SPAWN.yaw },
  2: { x: PLAYER_SPAWN.x + 2, y: PLAYER_SPAWN.y, z: PLAYER_SPAWN.z, yaw: PLAYER_SPAWN.yaw }
};
var ROOM_CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
function normalizeRoomCode(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return ROOM_CODE_RE.test(cleaned) ? cleaned : null;
}
function sanitizeCallsign(raw, fallback = "Operator") {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.replace(/[^\w\- ]+/g, "").trim().slice(0, 16);
  return cleaned.length > 0 ? cleaned : fallback;
}
function sanitizeWeaponId(raw) {
  return typeof raw === "string" && VALID_COOP_WEAPONS.has(raw) ? raw : "carbine";
}
function finiteClamp(val, min, max, fallback) {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return val < min ? min : val > max ? max : val;
}
function clampPlayerWorldCoords(x, y, z) {
  return {
    x: finiteClamp(x, PLAY_BOUNDS.minX - 1, PLAY_BOUNDS.maxX + 1, PLAYER_SPAWN.x),
    y: finiteClamp(y, 0, 8, 0),
    z: finiteClamp(z, PLAY_BOUNDS.minZ - 1, PLAY_BOUNDS.maxZ + 1, PLAYER_SPAWN.z)
  };
}
function areAllPlayersDown(players) {
  const active = players.filter((p) => p.connected);
  return active.length === 0 || active.every((p) => p.downed || p.hp <= 0);
}
function applySquadDamageResult(currentHp, currentDowned, damage, hasLivingPartner) {
  if (currentDowned) return { hp: 0, downed: true, defeated: !hasLivingPartner };
  const nextHp = Math.max(0, Math.min(PLAYER_MAX_HP, currentHp - Math.max(0, damage)));
  if (nextHp <= 0) return { hp: 0, downed: hasLivingPartner, defeated: !hasLivingPartner };
  return { hp: nextHp, downed: false, defeated: false };
}

// server.ts
var __dirname = path.dirname(fileURLToPath(import.meta.url));
var PORT = Number(process.env.PORT) || 3e3;
var IS_PROD = process.env.NODE_ENV === "production";
var CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
var MAX_ROOMS = 200;
var ROOM_IDLE_TTL_MS = 25 * 60 * 1e3;
var MAX_MSGS_PER_SECOND = 220;
var VALID_BARREL_IDS = new Set(EXPLOSIVE_BARRELS.map((b) => b.id));
var rooms = /* @__PURE__ */ new Map();
var socketMeta = /* @__PURE__ */ new WeakMap();
function generateRoomCode() {
  for (let i = 0; i < 64; i += 1) {
    let code = "";
    for (let j = 0; j < 6; j += 1) code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}
function createInitialEnemies() {
  const map = /* @__PURE__ */ new Map();
  for (const s of ENEMY_SPAWNS) {
    const cfg = ARCHETYPE_CONFIG[s.archetype];
    map.set(s.id, { id: s.id, hp: cfg.maxHp, maxHp: cfg.maxHp, dead: false, x: s.x, z: s.z, yaw: s.yaw, alerted: false, crouching: false, detection: 0 });
  }
  return map;
}
function createPlayerState(id, slot, name) {
  const sp = COOP_SPAWN_OFFSETS[slot];
  return {
    id,
    slot,
    name,
    hp: PLAYER_MAX_HP,
    maxHp: PLAYER_MAX_HP,
    downed: false,
    reviveProgress: 0,
    x: sp.x,
    y: sp.y,
    z: sp.z,
    yaw: sp.yaw,
    pitch: 0,
    weaponId: "carbine",
    sprinting: false,
    crouching: false,
    inCover: false,
    onGround: true,
    firing: false,
    reloading: false,
    kills: 0,
    headshots: 0,
    score: 0,
    damageTaken: 0,
    connected: true
  };
}
function buildSnapshot(room) {
  const elapsedSeconds = room.status === "playing" ? Math.max(0, Math.round((Date.now() - room.startedAtMs) / 1e3)) : room.endedElapsedSec;
  return {
    code: room.code,
    status: room.status,
    hostId: room.hostId,
    players: Array.from(room.players.values()).map((p) => ({ ...p.state })).sort((a, b) => a.slot - b.slot),
    enemies: Array.from(room.enemies.values()).map((e) => ({ ...e })),
    explodedBarrels: Array.from(room.explodedBarrels),
    shields: Array.from(room.shields.values()).map((s) => ({ ...s })),
    pickups: Array.from(room.pickups.values()).map((p) => ({ ...p })),
    elapsedSeconds
  };
}
function sendJson(ws, msg) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(msg));
  } catch {
  }
}
function broadcast(room, msg, excludeId) {
  for (const [id, p] of room.players) {
    if (excludeId && id === excludeId) continue;
    sendJson(p.ws, msg);
  }
}
function resetRoomMatch(room) {
  room.status = "playing";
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
      hp: PLAYER_MAX_HP,
      downed: false,
      reviveProgress: 0,
      x: sp.x,
      y: sp.y,
      z: sp.z,
      yaw: sp.yaw,
      pitch: 0,
      sprinting: false,
      crouching: false,
      inCover: false,
      onGround: true,
      firing: false,
      reloading: false,
      kills: 0,
      headshots: 0,
      score: 0,
      damageTaken: 0
    });
  }
}
function detachPlayer(ws, intentional) {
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
    if (room.players.size === 0) {
      rooms.delete(room.code);
      return;
    }
    if (room.hostId === leavingId) room.hostId = room.players.values().next().value.state.id;
  } else {
    player.ws = null;
    player.state.connected = false;
  }
  room.lastActivityMs = Date.now();
  broadcast(room, { type: "room:state", room: buildSnapshot(room) });
}
function livingEnemies(room) {
  let n = 0;
  for (const e of room.enemies.values()) if (!e.dead) n += 1;
  return n;
}
function finishMatch(room, victory) {
  if (room.status !== "playing") return;
  room.status = victory ? "victory" : "defeat";
  room.endedElapsedSec = Math.max(0, Math.round((Date.now() - room.startedAtMs) / 1e3));
  room.lastActivityMs = Date.now();
  const players = Array.from(room.players.values()).map((p) => ({
    id: p.state.id,
    name: p.state.name,
    slot: p.state.slot,
    kills: p.state.kills,
    headshots: p.state.headshots,
    score: p.state.score,
    damageTaken: Math.round(p.state.damageTaken)
  })).sort((a, b) => b.score - a.score || a.slot - b.slot);
  broadcast(room, { type: "room:ended", victory, elapsedSeconds: room.endedElapsedSec, players });
}
function handleMessage(ws, raw) {
  const meta = socketMeta.get(ws);
  if (!meta) return;
  const now = Date.now();
  if (now - meta.windowStartMs > 1e3) {
    meta.windowStartMs = now;
    meta.msgCount = 0;
  }
  if (++meta.msgCount > MAX_MSGS_PER_SECOND) return;
  if (raw.type === "room:create") {
    detachPlayer(ws, true);
    if (rooms.size >= MAX_ROOMS) return sendJson(ws, { type: "room:error", message: "Server room limit reached." });
    const code = generateRoomCode();
    const playerId = crypto.randomBytes(8).toString("hex");
    const sessionToken = crypto.randomBytes(16).toString("hex");
    const name = sanitizeCallsign(raw.name, "Ghost-1");
    const room2 = {
      code,
      status: "lobby",
      hostId: playerId,
      players: /* @__PURE__ */ new Map([[playerId, { state: createPlayerState(playerId, 1, name), sessionToken, ws }]]),
      enemies: createInitialEnemies(),
      explodedBarrels: /* @__PURE__ */ new Set(),
      shields: /* @__PURE__ */ new Map(),
      pickups: /* @__PURE__ */ new Map(),
      shieldSeq: 0,
      pickupSeq: 0,
      startedAtMs: 0,
      endedElapsedSec: 0,
      lastActivityMs: now
    };
    rooms.set(code, room2);
    meta.roomCode = code;
    meta.playerId = playerId;
    return sendJson(ws, { type: "room:joined", session: { code, playerId, sessionToken, slot: 1, name }, room: buildSnapshot(room2) });
  }
  if (raw.type === "room:join") {
    const code = normalizeRoomCode(raw.code);
    if (!code) return sendJson(ws, { type: "room:error", message: "Enter a valid 6-character room code." });
    const room2 = rooms.get(code);
    if (!room2) return sendJson(ws, { type: "room:error", message: `Room ${code} was not found.` });
    if (room2.players.size >= COOP_MAX_PLAYERS) return sendJson(ws, { type: "room:error", message: `Room ${code} is full (2/2).` });
    if (room2.status !== "lobby") return sendJson(ws, { type: "room:error", message: `Room ${code} is already in combat.` });
    detachPlayer(ws, true);
    const used = new Set(Array.from(room2.players.values()).map((p) => p.state.slot));
    const slot = used.has(1) ? 2 : 1;
    const playerId = crypto.randomBytes(8).toString("hex");
    const sessionToken = crypto.randomBytes(16).toString("hex");
    const name = sanitizeCallsign(raw.name, `Ghost-${slot}`);
    room2.players.set(playerId, { state: createPlayerState(playerId, slot, name), sessionToken, ws });
    room2.lastActivityMs = now;
    meta.roomCode = code;
    meta.playerId = playerId;
    const snap = buildSnapshot(room2);
    sendJson(ws, { type: "room:joined", session: { code, playerId, sessionToken, slot, name }, room: snap });
    return broadcast(room2, { type: "room:state", room: snap }, playerId);
  }
  if (raw.type === "room:reconnect") {
    const code = normalizeRoomCode(raw.code);
    const room2 = code ? rooms.get(code) : void 0;
    const existing = room2?.players.get(raw.playerId);
    if (!room2 || !existing || existing.sessionToken !== raw.sessionToken) {
      return sendJson(ws, { type: "room:error", message: "Session expired. Create or join a new room." });
    }
    existing.ws = ws;
    existing.state.connected = true;
    room2.lastActivityMs = now;
    meta.roomCode = code;
    meta.playerId = existing.state.id;
    const snap = buildSnapshot(room2);
    sendJson(ws, { type: "room:joined", session: { code: room2.code, playerId: existing.state.id, sessionToken: existing.sessionToken, slot: existing.state.slot, name: existing.state.name }, room: snap });
    return broadcast(room2, { type: "room:state", room: snap }, existing.state.id);
  }
  if (raw.type === "room:leave") {
    detachPlayer(ws, true);
    return sendJson(ws, { type: "room:left" });
  }
  if (!meta.roomCode || !meta.playerId) return;
  const room = rooms.get(meta.roomCode);
  const player = room?.players.get(meta.playerId);
  if (!room || !player) return;
  if (raw.type === "room:start") {
    if (room.hostId !== meta.playerId) return sendJson(ws, { type: "room:error", message: "Only the host can start the mission." });
    if (Array.from(room.players.values()).filter((p) => p.state.connected).length < 2) {
      return sendJson(ws, { type: "room:error", message: "Wait for a friend to join before launching." });
    }
    resetRoomMatch(room);
    return broadcast(room, { type: "room:started", room: buildSnapshot(room) });
  }
  if (raw.type === "room:restart") {
    resetRoomMatch(room);
    return broadcast(room, { type: "room:started", room: buildSnapshot(room) });
  }
  if (room.status !== "playing") return;
  room.lastActivityMs = now;
  switch (raw.type) {
    case "player:state": {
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
        reloading: Boolean(raw.reloading)
      });
      broadcast(room, { type: "partner:state", player: { ...player.state } }, player.state.id);
      return;
    }
    case "player:shot":
      broadcast(room, {
        type: "partner:shot",
        playerId: player.state.id,
        mx: finiteClamp(raw.mx, -80, 80, player.state.x),
        my: finiteClamp(raw.my, -2, 18, 1.3),
        mz: finiteClamp(raw.mz, -80, 80, player.state.z),
        tx: finiteClamp(raw.tx, -220, 220, player.state.x),
        ty: finiteClamp(raw.ty, -10, 60, 1.3),
        tz: finiteClamp(raw.tz, -220, 220, player.state.z),
        weaponId: sanitizeWeaponId(raw.weaponId)
      }, player.state.id);
      return;
    case "player:damage": {
      const targetId = typeof raw.targetPlayerId === "string" && room.players.has(raw.targetPlayerId) ? raw.targetPlayerId : player.state.id;
      const target = room.players.get(targetId);
      const dmg = finiteClamp(raw.amount, 0, 120, 0);
      if (!target || dmg <= 0) return;
      const hasPartner = Array.from(room.players.values()).some((p) => p.state.id !== targetId && p.state.connected && !p.state.downed && p.state.hp > 0);
      const res = applySquadDamageResult(target.state.hp, target.state.downed, dmg, hasPartner);
      target.state.hp = res.hp;
      target.state.downed = res.downed;
      target.state.damageTaken += dmg;
      if (res.downed) target.state.reviveProgress = 0;
      broadcast(room, { type: "player:hp", playerId: target.state.id, hp: target.state.hp, downed: target.state.downed, damageTaken: Math.round(target.state.damageTaken), reviveProgress: target.state.reviveProgress });
      if (res.defeated || areAllPlayersDown(Array.from(room.players.values()).map((p) => p.state))) finishMatch(room, false);
      return;
    }
    case "player:revive_tick": {
      const target = room.players.get(raw.targetPlayerId);
      if (!target || target.state.id === player.state.id || !target.state.downed || player.state.downed) return;
      if (Math.hypot(player.state.x - target.state.x, player.state.z - target.state.z) > 4.6) return;
      const progress = finiteClamp(raw.progress, 0, 1, 0);
      target.state.reviveProgress = progress;
      if (progress >= 1) {
        target.state.downed = false;
        target.state.hp = COOP_REVIVE_HP;
        target.state.reviveProgress = 0;
        broadcast(room, { type: "player:revived", playerId: target.state.id, hp: COOP_REVIVE_HP });
      } else {
        broadcast(room, { type: "player:hp", playerId: target.state.id, hp: target.state.hp, downed: true, damageTaken: Math.round(target.state.damageTaken), reviveProgress: progress });
      }
      return;
    }
    case "enemy:damage": {
      const enemy = room.enemies.get(raw.enemyId);
      const damage = finiteClamp(raw.damage, 0, COOP_MAX_SINGLE_HIT_DAMAGE, 0);
      if (!enemy || enemy.dead || damage <= 0) return;
      enemy.hp = Math.max(0, enemy.hp - damage);
      enemy.alerted = true;
      enemy.detection = 1;
      const ix = finiteClamp(raw.impactX, -80, 80, enemy.x), iy = finiteClamp(raw.impactY, 0, 10, 1.3), iz = finiteClamp(raw.impactZ, -80, 80, enemy.z);
      if (enemy.hp > 0) return broadcast(room, { type: "enemy:hit", enemyId: enemy.id, hp: enemy.hp, attackerId: player.state.id, isHeadshot: Boolean(raw.isHeadshot), impactX: ix, impactY: iy, impactZ: iz });
      enemy.dead = true;
      const spec = ENEMY_SPAWNS.find((s) => s.id === enemy.id);
      player.state.kills += 1;
      if (raw.isHeadshot) player.state.headshots += 1;
      player.state.score += (spec ? ARCHETYPE_CONFIG[spec.archetype].score : 150) + (raw.isHeadshot ? 75 : 0);
      const remaining = livingEnemies(room);
      broadcast(room, {
        type: "enemy:killed",
        enemyId: enemy.id,
        attackerId: player.state.id,
        attackerName: player.state.name,
        kills: player.state.kills,
        headshots: player.state.headshots,
        score: player.state.score,
        isHeadshot: Boolean(raw.isHeadshot),
        weaponName: sanitizeCallsign(raw.weaponName, "Rifle"),
        shotStartX: finiteClamp(raw.shotStartX, -80, 80, player.state.x),
        shotStartY: finiteClamp(raw.shotStartY, 0, 12, 1.4),
        shotStartZ: finiteClamp(raw.shotStartZ, -80, 80, player.state.z),
        impactX: ix,
        impactY: iy,
        impactZ: iz,
        remaining,
        triggerKillCam: remaining === 0 && Boolean(raw.triggerKillCam)
      });
      if (remaining === 0) setTimeout(() => {
        if (rooms.get(room.code) === room && room.status === "playing" && livingEnemies(room) === 0) finishMatch(room, true);
      }, raw.triggerKillCam ? 3400 : 120);
      return;
    }
    case "enemy:sync": {
      if (room.hostId !== player.state.id || !Array.isArray(raw.enemies)) return;
      const enemies = [];
      for (const item of raw.enemies.slice(0, 16)) {
        const e = room.enemies.get(item.id);
        if (!e || e.dead) continue;
        e.x = finiteClamp(item.x, -50, 50, e.x);
        e.z = finiteClamp(item.z, -60, 40, e.z);
        e.yaw = finiteClamp(item.yaw, -Math.PI * 4, Math.PI * 4, e.yaw);
        e.alerted = Boolean(item.alerted);
        e.crouching = Boolean(item.crouching);
        e.detection = finiteClamp(item.detection, 0, 1, e.detection);
        enemies.push({ id: e.id, x: e.x, z: e.z, yaw: e.yaw, alerted: e.alerted, crouching: e.crouching, detection: e.detection });
      }
      if (enemies.length > 0) broadcast(room, { type: "enemy:sync", enemies }, player.state.id);
      return;
    }
    case "enemy:shot_fx":
      if (room.hostId === player.state.id && room.enemies.has(raw.enemyId)) {
        broadcast(room, { type: "enemy:shot_fx", enemyId: raw.enemyId, tx: finiteClamp(raw.tx, -80, 80, 0), ty: finiteClamp(raw.ty, 0, 10, 1.2), tz: finiteClamp(raw.tz, -80, 80, 0) }, player.state.id);
      }
      return;
    case "barrel:explode":
      if (VALID_BARREL_IDS.has(raw.barrelId) && !room.explodedBarrels.has(raw.barrelId)) {
        room.explodedBarrels.add(raw.barrelId);
        broadcast(room, { type: "barrel:exploded", barrelId: raw.barrelId });
      }
      return;
    case "shield:deploy": {
      if (room.shields.size >= 12) return;
      const shield = {
        id: `coop-shield-${++room.shieldSeq}`,
        ownerId: player.state.id,
        x: finiteClamp(raw.x, -44, 44, player.state.x),
        z: finiteClamp(raw.z, -54, 34, player.state.z),
        yaw: finiteClamp(raw.yaw, -Math.PI * 4, Math.PI * 4, 0),
        width: finiteClamp(raw.width, 1.2, 4.5, 2.8),
        depth: finiteClamp(raw.depth, 0.25, 1.2, 0.48),
        height: finiteClamp(raw.height, 1, 2.8, 1.95),
        hp: 260,
        maxHp: 260,
        broken: false
      };
      room.shields.set(shield.id, shield);
      broadcast(room, { type: "shield:deployed", shield });
      return;
    }
    case "shield:damage": {
      const s = room.shields.get(raw.shieldId);
      const dmg = finiteClamp(raw.damage, 0, 260, 0);
      if (!s || s.broken || dmg <= 0) return;
      s.hp = Math.max(0, s.hp - dmg);
      if (s.hp <= 0) s.broken = true;
      broadcast(room, { type: "shield:damaged", shieldId: s.id, hp: s.hp, broken: s.broken });
      return;
    }
    case "pickup:spawn": {
      if (room.pickups.size >= 16) {
        const oldestKey = room.pickups.keys().next().value;
        if (oldestKey) {
          room.pickups.delete(oldestKey);
          broadcast(room, { type: "pickup:claimed", pickupId: oldestKey, claimedBy: "" });
        }
      }
      const pickup = { id: `coop-pickup-${++room.pickupSeq}`, x: finiteClamp(raw.x, -44, 44, 0), y: finiteClamp(raw.y, 0, 3, 0.14), z: finiteClamp(raw.z, -54, 34, 0) };
      room.pickups.set(pickup.id, pickup);
      broadcast(room, { type: "pickup:spawned", pickup });
      return;
    }
    case "pickup:claim":
      if (room.pickups.delete(raw.pickupId)) broadcast(room, { type: "pickup:claimed", pickupId: raw.pickupId, claimedBy: player.state.id });
      return;
  }
}
async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));
  app.get("/api/coop/health", (_req, res) => res.json({ ok: true, activeRooms: rooms.size }));
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws/coop", maxPayload: 16 * 1024 });
  wss.on("connection", (ws) => {
    socketMeta.set(ws, { roomCode: null, playerId: null, msgCount: 0, windowStartMs: Date.now() });
    ws.on("message", (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg && typeof msg === "object" && typeof msg.type === "string") handleMessage(ws, msg);
      } catch {
      }
    });
    ws.on("close", () => detachPlayer(ws, false));
    ws.on("error", () => detachPlayer(ws, false));
  });
  const reaper = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) if (now - room.lastActivityMs > ROOM_IDLE_TTL_MS) rooms.delete(code);
  }, 6e4);
  reaper.unref();
  if (IS_PROD) {
    const candidates = [
      path.resolve(__dirname, "dist"),
      path.resolve(__dirname, "../dist"),
      path.resolve(process.cwd(), "dist")
    ];
    const distDir = candidates.find((dir) => fs.existsSync(path.join(dir, "index.html"))) ?? candidates[1];
    app.use(express.static(distDir));
    app.use((_req, res) => {
      const idx = path.join(distDir, "index.html");
      if (fs.existsSync(idx)) res.sendFile(idx);
      else res.status(404).send("Build output not found.");
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({ server: { middlewareMode: true, hmr: false }, appType: "spa" });
    app.use(vite.middlewares);
  }
  server.listen(PORT, "0.0.0.0", () => console.log(`Bastion Zero server listening on http://localhost:${PORT} (ws: /ws/coop)`));
}
void startServer();
