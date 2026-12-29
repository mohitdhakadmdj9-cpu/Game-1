import { AABB, BarrelSpec, EnemySpawnSpec, WeaponId, WeaponSpec } from './types';

export const PLAY_BOUNDS = {
  minX: -44,
  maxX: 44,
  minZ: -54,
  maxZ: 34,
};

export const PLAYER_SPAWN = {
  x: 0,
  y: 0,
  z: 27,
  yaw: 0, // Facing -Z (north toward compound gate & watchtowers)
};

export const PLAYER_MAX_HP = 200;

export const WEAPON_ORDER: WeaponId[] = ['carbine', 'smg', 'dmr', 'sniper'];

export const DEFAULT_LOADOUT: { primary: WeaponId; secondary: WeaponId } = {
  primary: 'carbine',
  secondary: 'dmr',
};

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  carbine: {
    id: 'carbine',
    name: 'M4-T Carbine',
    shortLabel: 'M4-T',
    keyHint: '1',
    roleLabel: 'Balanced tactical rifle',
    damage: 28,
    headshotMultiplier: 2.1,
    fireInterval: 0.115,
    magSize: 30,
    reserveStart: 150,
    reloadTime: 1.45,
    spreadHip: 0.018,
    spreadAds: 0.004,
    recoilKick: 0.012,
    adsFov: 42,
    range: 120,
    bulletSpeed: 92,
    automatic: true,
    soundKind: 'rifle',
  },
  smg: {
    id: 'smg',
    name: 'MP-9K SMG',
    shortLabel: 'MP-9K',
    keyHint: '2',
    roleLabel: 'Ultra-fast CQB shredder',
    damage: 21,
    headshotMultiplier: 1.95,
    fireInterval: 0.068,
    magSize: 36,
    reserveStart: 180,
    reloadTime: 1.12,
    spreadHip: 0.025,
    spreadAds: 0.009,
    recoilKick: 0.0085,
    adsFov: 47,
    range: 72,
    bulletSpeed: 84,
    automatic: true,
    soundKind: 'smg',
  },
  dmr: {
    id: 'dmr',
    name: 'MK-14 Marksman',
    shortLabel: 'MK-14',
    keyHint: '3',
    roleLabel: 'High-impact semi-auto',
    damage: 62,
    headshotMultiplier: 2.35,
    fireInterval: 0.34,
    magSize: 10,
    reserveStart: 50,
    reloadTime: 1.7,
    spreadHip: 0.012,
    spreadAds: 0.0018,
    recoilKick: 0.026,
    adsFov: 36,
    range: 140,
    bulletSpeed: 118,
    automatic: false,
    soundKind: 'dmr',
  },
  sniper: {
    id: 'sniper',
    name: 'AWM-50 Sniper',
    shortLabel: 'AWM-50',
    keyHint: '4',
    roleLabel: 'Bolt-action one-shot power',
    damage: 145,
    headshotMultiplier: 2.8,
    fireInterval: 0.92,
    magSize: 5,
    reserveStart: 25,
    reloadTime: 2.15,
    spreadHip: 0.032,
    spreadAds: 0.0005,
    recoilKick: 0.056,
    adsFov: 23,
    range: 180,
    bulletSpeed: 165,
    automatic: false,
    soundKind: 'sniper',
  },
};

export const ARCHETYPE_CONFIG = {
  rifleman: {
    label: 'Rifleman',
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
    score: 150,
  },
  flanker: {
    label: 'Flanker',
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
    score: 200,
  },
  heavy: {
    label: 'Enforcer',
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
    score: 300,
  },
  commander: {
    label: 'Commander',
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
    score: 500,
  },
} as const;

function box(
  id: string,
  cx: number,
  cz: number,
  w: number,
  d: number,
  h: number,
  material: AABB['material'],
  coverKind?: AABB['coverKind'],
  minY = 0
): AABB {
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
    material,
  };
}

/**
 * Single source of truth for compound walls, tactical cover, containers,
 * watchtower bases, truck hull, and HQ bunker geometry.
 */
export const WORLD_COLLIDERS: AABB[] = [
  // ---- Outer Perimeter Compound Wall (south breach gate open in center [-7..7]) ----
  box('wall-south-left', -23, 18, 32, 1.4, 4.4, 'concrete', 'high'),
  box('wall-south-right', 23, 18, 32, 1.4, 4.4, 'concrete', 'high'),
  box('gate-pillar-left', -7, 18, 2.2, 2.4, 5.2, 'concrete', 'high'),
  box('gate-pillar-right', 7, 18, 2.2, 2.4, 5.2, 'concrete', 'high'),
  // Gate lintel overhead (blocks bullets high up, player walks beneath)
  {
    id: 'gate-lintel',
    minX: -8.1,
    maxX: 8.1,
    minY: 4.1,
    maxY: 5.5,
    minZ: 16.9,
    maxZ: 19.1,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },

  // West / East / North Compound Perimeter Walls
  box('wall-west', -39, -15, 1.4, 66, 4.6, 'concrete', 'high'),
  box('wall-east', 39, -15, 1.4, 66, 4.6, 'concrete', 'high'),
  box('wall-north-left', -22, -48, 35, 1.4, 4.8, 'concrete', 'high'),
  box('wall-north-right', 22, -48, 35, 1.4, 4.8, 'concrete', 'high'),
  box('wall-north-mid', 0, -48, 12, 1.4, 4.8, 'concrete', 'high'),

  // ---- Zone 1: Breach Approach Cover (right in front of spawn for immediate tactical cover) ----
  box('jersey-spawn-left', -3.6, 21.8, 3.6, 0.85, 1.18, 'concrete', 'low'),
  box('jersey-spawn-right', 3.6, 22.6, 3.6, 0.85, 1.18, 'concrete', 'low'),
  box('sandbag-entry-c', 0, 12.2, 4.2, 1.0, 1.18, 'sandbag', 'low'),
  box('crate-entry-l', -11, 13.5, 2.2, 1.6, 1.25, 'wood', 'low'),
  box('sandbag-entry-r', 12, 12.5, 4.0, 1.0, 1.18, 'sandbag', 'low'),

  // ---- Zone 2: Outer Courtyard Containers, Jersey Barriers, Technical Truck ----
  // Shipping containers (flanking lanes)
  box('container-west-1', -17, 3, 2.8, 7.6, 2.9, 'metal', 'high'),
  box('container-east-1', 16.5, 0, 2.8, 7.6, 2.9, 'metal', 'high'),
  box('container-west-2', -24, -12, 7.6, 2.8, 2.9, 'metal', 'high'),
  box('container-east-2', 23, -15, 7.6, 2.8, 2.9, 'metal', 'high'),

  // Central courtyard sandbags & concrete barriers
  box('jersey-mid-l', -8.4, 5.2, 4.0, 0.9, 1.18, 'concrete', 'low'),
  box('jersey-mid-r', 8.4, 4.2, 4.0, 0.9, 1.18, 'concrete', 'low'),
  box('sandbag-mid-c', 0.0, 2.2, 4.6, 1.0, 1.22, 'sandbag', 'low'),
  box('crate-stack-l', -11.5, -4.5, 2.5, 2.5, 1.65, 'wood', 'low'),
  box('crate-stack-r', 11.2, -7.2, 2.2, 2.2, 2.15, 'wood', 'high'),

  // ---- Center Base Building: Central Security Hub (breaks straight spawn-to-bunker sightline!) ----
  // Solid South & North walls + walkable West & East breach doorways (3.0m wide at z in [-5.3..-2.3])
  box('center-bldg-s', 0, -0.2, 10.6, 0.72, 3.85, 'concrete', 'high'),
  box('center-bldg-n', 0, -7.4, 10.6, 0.72, 3.85, 'concrete', 'high'),
  box('center-bldg-wn', -5.0, -6.35, 0.72, 2.1, 3.85, 'concrete', 'high'),
  box('center-bldg-ws', -5.0, -1.25, 0.72, 2.1, 3.85, 'concrete', 'high'),
  {
    id: 'center-bldg-door-w-lintel',
    minX: -5.36,
    maxX: -4.64,
    minY: 2.7,
    maxY: 3.85,
    minZ: -5.3,
    maxZ: -2.3,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  box('center-bldg-en', 5.0, -6.35, 0.72, 2.1, 3.85, 'concrete', 'high'),
  box('center-bldg-es', 5.0, -1.25, 0.72, 2.1, 3.85, 'concrete', 'high'),
  {
    id: 'center-bldg-door-e-lintel',
    minX: 4.64,
    maxX: 5.36,
    minY: 2.7,
    maxY: 3.85,
    minZ: -5.3,
    maxZ: -2.3,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  {
    id: 'center-bldg-roof',
    minX: -5.7,
    maxX: 5.7,
    minY: 3.8,
    maxY: 4.35,
    minZ: -8.1,
    maxZ: 0.5,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  // Interior low security desk providing tactical cover inside the hub
  box('center-bldg-desk', 0, -4.9, 3.2, 1.0, 1.12, 'wood', 'low'),

  // Technical pickup truck hull (centered at 6.5, -12.5)
  box('truck-hull', 6.8, -12.5, 2.35, 5.2, 1.25, 'metal', 'low'),
  box('truck-cab', 6.8, -12.0, 2.1, 1.85, 0.85, 'metal', 'high', 1.22),

  // Secondary tactical cover lines before HQ bunker
  box('sandbag-hq-l', -10.5, -18.5, 4.4, 1.0, 1.2, 'sandbag', 'low'),
  box('sandbag-hq-r', 10.5, -19.5, 4.4, 1.0, 1.2, 'sandbag', 'low'),
  box('jersey-hq-c', 0, -20.5, 5.2, 0.9, 1.2, 'concrete', 'low'),

  // ---- Zone 3: Reinforced Command Bunker (North-Center, front & west side breach doorways) ----
  box('bunker-wall-wn', -10.5, -35.0, 1.2, 4.0, 4.2, 'concrete', 'high'),
  box('bunker-wall-ws', -10.5, -28.0, 1.2, 4.0, 4.2, 'concrete', 'high'),
  {
    id: 'bunker-door-w-lintel',
    minX: -11.1,
    maxX: -9.9,
    minY: 2.85,
    maxY: 4.2,
    minZ: -33.0,
    maxZ: -30.0,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  box('bunker-wall-e', 10.5, -31.5, 1.2, 11.0, 4.2, 'concrete', 'high'),
  box('bunker-wall-n', 0, -37, 22.2, 1.2, 4.2, 'concrete', 'high'),
  box('bunker-wall-sl', -6.8, -26, 8.6, 1.2, 4.2, 'concrete', 'high'),
  box('bunker-wall-sr', 6.8, -26, 8.6, 1.2, 4.2, 'concrete', 'high'),
  // Bunker roof slab (high cover from above, player walks inside bunker)
  {
    id: 'bunker-roof',
    minX: -11.4,
    maxX: 11.4,
    minY: 4.15,
    maxY: 4.85,
    minZ: -37.8,
    maxZ: -25.2,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  // Interior bunker desk / ammo crate
  box('bunker-desk', -4.2, -32.2, 3.2, 1.4, 1.15, 'wood', 'low'),
  box('bunker-crate', 5.2, -32.8, 2.2, 1.8, 1.2, 'wood', 'low'),

  // ---- Enterable Building A: West Guard Barracks (walkable East & South doorways + North firing window) ----
  box('west-bldg-w', -33.5, 6.0, 0.7, 9.7, 3.6, 'concrete', 'high'),
  box('west-bldg-en', -24.5, 2.95, 0.7, 2.9, 3.6, 'concrete', 'high'),
  box('west-bldg-es', -24.5, 9.05, 0.7, 2.9, 3.6, 'concrete', 'high'),
  {
    id: 'west-bldg-door-e-lintel',
    minX: -24.85,
    maxX: -24.15,
    minY: 2.7,
    maxY: 3.6,
    minZ: 4.4,
    maxZ: 7.6,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  box('west-bldg-sw', -32.0, 10.5, 3.0, 0.7, 3.6, 'concrete', 'high'),
  box('west-bldg-se', -26.0, 10.5, 3.0, 0.7, 3.6, 'concrete', 'high'),
  {
    id: 'west-bldg-door-s-lintel',
    minX: -30.5,
    maxX: -27.5,
    minY: 2.7,
    maxY: 3.6,
    minZ: 10.15,
    maxZ: 10.85,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  // North wall with shoot-through firing window
  box('west-bldg-nw', -32.0, 1.5, 3.0, 0.7, 3.6, 'concrete', 'high'),
  box('west-bldg-ne', -26.0, 1.5, 3.0, 0.7, 3.6, 'concrete', 'high'),
  box('west-bldg-n-sill', -29.0, 1.5, 3.0, 0.7, 1.12, 'concrete', 'low'),
  {
    id: 'west-bldg-n-header',
    minX: -30.5,
    maxX: -27.5,
    minY: 2.45,
    maxY: 3.6,
    minZ: 1.15,
    maxZ: 1.85,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  {
    id: 'west-bldg-roof',
    minX: -34.2,
    maxX: -23.8,
    minY: 3.55,
    maxY: 4.05,
    minZ: 0.8,
    maxZ: 11.2,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  box('west-bldg-crate', -31.0, 4.6, 1.6, 1.2, 1.1, 'wood', 'low'),

  // ---- Enterable Building B: East Armory & Comms Depot (walkable West & North doorways + South firing window) ----
  box('east-bldg-e', 33.5, 3.0, 0.7, 9.7, 3.6, 'concrete', 'high'),
  box('east-bldg-wn', 24.5, -0.05, 0.7, 2.9, 3.6, 'concrete', 'high'),
  box('east-bldg-ws', 24.5, 6.05, 0.7, 2.9, 3.6, 'concrete', 'high'),
  {
    id: 'east-bldg-door-w-lintel',
    minX: 24.15,
    maxX: 24.85,
    minY: 2.7,
    maxY: 3.6,
    minZ: 1.4,
    maxZ: 4.6,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  box('east-bldg-nw', 26.0, -1.5, 3.0, 0.7, 3.6, 'concrete', 'high'),
  box('east-bldg-ne', 32.0, -1.5, 3.0, 0.7, 3.6, 'concrete', 'high'),
  {
    id: 'east-bldg-door-n-lintel',
    minX: 27.5,
    maxX: 30.5,
    minY: 2.7,
    maxY: 3.6,
    minZ: -1.85,
    maxZ: -1.15,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  // South wall with shoot-through firing window
  box('east-bldg-sw', 26.0, 7.5, 3.0, 0.7, 3.6, 'concrete', 'high'),
  box('east-bldg-se', 32.0, 7.5, 3.0, 0.7, 3.6, 'concrete', 'high'),
  box('east-bldg-s-sill', 29.0, 7.5, 3.0, 0.7, 1.12, 'concrete', 'low'),
  {
    id: 'east-bldg-s-header',
    minX: 27.5,
    maxX: 30.5,
    minY: 2.45,
    maxY: 3.6,
    minZ: 7.15,
    maxZ: 7.85,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  {
    id: 'east-bldg-roof',
    minX: 23.8,
    maxX: 34.2,
    minY: 3.55,
    maxY: 4.05,
    minZ: -2.2,
    maxZ: 8.2,
    blocksBullets: true,
    blocksMovement: false,
    material: 'concrete',
  },
  box('east-bldg-desk', 30.8, 4.4, 1.8, 1.1, 1.12, 'wood', 'low'),

  // ---- Twin Guard Watchtower Support Bases (walk-around steel pillar footprints) ----
  box('tower-left-base', -19.5, 11.5, 3.4, 3.4, 1.1, 'concrete', 'low'),
  box('tower-right-base', 19.5, 11.5, 3.4, 3.4, 1.1, 'concrete', 'low'),
];

export const EXPLOSIVE_BARRELS: BarrelSpec[] = [
  { id: 'barrel-1', x: -14.8, y: 0, z: 5.5, radius: 0.36, height: 1.05 },
  { id: 'barrel-2', x: 14.2, y: 0, z: -2.2, radius: 0.36, height: 1.05 },
  { id: 'barrel-3', x: -3.2, y: 0, z: -13.5, radius: 0.36, height: 1.05 },
  { id: 'barrel-4', x: 18.8, y: 0, z: -18.2, radius: 0.36, height: 1.05 },
  { id: 'barrel-5', x: -1.8, y: 0, z: -22.8, radius: 0.36, height: 1.05 },
];

export const ENEMY_SPAWNS: EnemySpawnSpec[] = [
  // Encounter 1: Lone gate sentinel (clearly visible straight ahead inside gate)
  {
    id: 'enemy-1',
    archetype: 'rifleman',
    x: -0.6,
    y: 0,
    z: 10.6,
    yaw: Math.PI,
    patrolPoints: [
      { x: -2.0, z: 10.6 },
      { x: 1.8, z: 10.6 },
    ],
    homeCoverId: 'sandbag-entry-c',
  },
  // Encounter 2: West flank guard tucked behind container & barrier
  {
    id: 'enemy-2',
    archetype: 'rifleman',
    x: -13.2,
    y: 0,
    z: 3.4,
    yaw: Math.PI * 0.65,
    patrolPoints: [
      { x: -13.6, z: 3.4 },
      { x: -10.4, z: 3.8 },
    ],
    homeCoverId: 'jersey-mid-l',
  },
  // Encounter 3: East lane guard patrolling slightly deeper
  {
    id: 'enemy-3',
    archetype: 'rifleman',
    x: 13.0,
    y: 0,
    z: 1.4,
    yaw: -Math.PI * 0.6,
    patrolPoints: [
      { x: 11.4, z: 1.2 },
      { x: 14.0, z: -1.8 },
    ],
    homeCoverId: 'jersey-mid-r',
  },
  // Encounter 4 & 5: Deep side-lane flankers around containers
  {
    id: 'enemy-4',
    archetype: 'flanker',
    x: -20.5,
    y: 0,
    z: -8.5,
    yaw: Math.PI * 0.75,
    patrolPoints: [
      { x: -20.5, z: -8.5 },
      { x: -16.5, z: -4.0 },
      { x: -24.0, z: -6.5 },
    ],
  },
  {
    id: 'enemy-5',
    archetype: 'flanker',
    x: 18.8,
    y: 0,
    z: -11.5,
    yaw: -Math.PI * 0.75,
    patrolPoints: [
      { x: 18.8, z: -11.5 },
      { x: 14.8, z: -8.5 },
      { x: 22.0, z: -10.5 },
    ],
  },
  {
    id: 'enemy-6',
    archetype: 'heavy',
    x: 0.0,
    y: 0,
    z: -11.4,
    yaw: Math.PI,
    patrolPoints: [
      { x: -3.4, z: -11.4 },
      { x: 3.2, z: -11.4 },
    ],
    homeCoverId: 'center-bldg-n',
  },
  // HQ Approach & Bunker defense
  {
    id: 'enemy-7',
    archetype: 'rifleman',
    x: -11.0,
    y: 0,
    z: -21.2,
    yaw: Math.PI,
    patrolPoints: [
      { x: -12.6, z: -21.2 },
      { x: -8.6, z: -21.2 },
    ],
    homeCoverId: 'sandbag-hq-l',
  },
  {
    id: 'enemy-8',
    archetype: 'heavy',
    x: 10.6,
    y: 0,
    z: -22.2,
    yaw: Math.PI,
    patrolPoints: [
      { x: 8.8, z: -22.2 },
      { x: 12.6, z: -22.2 },
    ],
    homeCoverId: 'sandbag-hq-r',
  },
  // Watchtower roof snipers? Place guards inside compound flanking lanes to stay grounded cleanly
  {
    id: 'enemy-9',
    archetype: 'rifleman',
    x: 0.4,
    y: 0,
    z: -23.0,
    yaw: Math.PI,
    patrolPoints: [
      { x: -2.6, z: -23.0 },
      { x: 3.0, z: -23.0 },
    ],
    homeCoverId: 'jersey-hq-c',
  },
  // Compound Commander inside fortified HQ bunker
  {
    id: 'enemy-10',
    archetype: 'commander',
    x: 0.0,
    y: 0,
    z: -31.8,
    yaw: Math.PI,
    patrolPoints: [
      { x: -2.5, z: -30.5 },
      { x: 2.5, z: -30.5 },
      { x: 0.0, z: -34.2 },
    ],
  },
];

export const WATCHTOWER_POSITIONS = [
  { x: -19.5, z: 11.5, yaw: Math.PI * 0.16 },
  { x: 19.5, z: 11.5, yaw: -Math.PI * 0.16 },
];

export const VISUAL_CONTAINERS = [
  { x: -17, z: 3, w: 2.8, d: 7.6, h: 2.9, color: 0x3b4d5c },
  { x: 16.5, z: 0, w: 2.8, d: 7.6, h: 2.9, color: 0x7b4232 },
  { x: -24, z: -12, w: 7.6, d: 2.8, h: 2.9, color: 0x4f5646 },
  { x: 23, z: -15, w: 7.6, d: 2.8, h: 2.9, color: 0x6f5a3e },
];

export const COMPOUND_HELIPAD = { x: -24.5, z: -31.5, radius: 7.2 };
