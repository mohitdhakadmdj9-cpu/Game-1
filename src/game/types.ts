export type GamePhase = 'title' | 'playing' | 'paused' | 'victory' | 'defeat';

export type WeaponId = 'carbine' | 'dmr' | 'smg' | 'sniper';

export interface LoadoutSelection {
  primary: WeaponId;
  secondary: WeaponId;
}

export type EnemyArchetype = 'rifleman' | 'flanker' | 'heavy' | 'commander';

export type CoverKind = 'low' | 'high';

export type MaterialTag = 'concrete' | 'sandbag' | 'metal' | 'wood' | 'ground' | 'rock' | 'barrel';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface AABB {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  coverKind?: CoverKind; // If defined, player & AI can take tactical cover on this box
  blocksBullets: boolean;
  blocksMovement: boolean;
  material: MaterialTag;
  /** Optional Y-axis rotation in radians for oriented bounding boxes (e.g. arbitrary-angle shield walls). */
  rotY?: number;
  centerX?: number;
  centerZ?: number;
  halfW?: number;
  halfD?: number;
}

export interface BarrelSpec {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

export interface EnemySpawnSpec {
  id: string;
  archetype: EnemyArchetype;
  x: number;
  y: number;
  z: number;
  yaw: number;
  patrolPoints: Array<{ x: number; z: number }>;
  homeCoverId?: string;
}

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  shortLabel: string;
  keyHint: string;
  roleLabel: string;
  damage: number;
  headshotMultiplier: number;
  fireInterval: number; // seconds
  magSize: number;
  reserveStart: number;
  reloadTime: number;
  spreadHip: number;
  spreadAds: number;
  recoilKick: number;
  adsFov: number;
  range: number;
  bulletSpeed: number;
  automatic: boolean;
  soundKind: 'smg' | 'rifle' | 'dmr' | 'sniper';
}

export interface CoverCandidate {
  obstacleId: string;
  kind: CoverKind;
  snapX: number;
  snapZ: number;
  normalX: number; // Outward normal pointing toward player
  normalZ: number;
  edgeMin: number; // Along tangent axis
  edgeMax: number;
  tangentX: number;
  tangentZ: number;
  distance: number;
  anchorX?: number;
  anchorZ?: number;
}

export interface ActiveCoverState {
  obstacleId: string;
  kind: CoverKind;
  normalX: number;
  normalZ: number;
  tangentX: number;
  tangentZ: number;
  edgeMin: number;
  edgeMax: number;
  peeking: boolean;
  anchorX?: number;
  anchorZ?: number;
}

export interface HitResult {
  hit: boolean;
  distance: number;
  point: Vec3;
  normal: Vec3;
  kind: 'world' | 'enemy' | 'barrel' | 'shield' | 'none';
  enemyId?: string;
  isHeadshot?: boolean;
  barrelId?: string;
  material?: MaterialTag;
}

export interface KillCamState {
  active: boolean;
  phase: 'track' | 'impact' | 'exit';
  elapsed: number;
  duration: number;
  startPos: Vec3;
  impactPos: Vec3;
  bulletPos: Vec3;
  enemyId: string;
  enemyLabel: string;
  isHeadshot: boolean;
  distanceMeters: number;
  weaponName: string;
}

export interface EnemyHudData {
  id: string;
  label: string;
  archetype: EnemyArchetype;
  hp: number;
  maxHp: number;
  ghostHp: number;
  visible: boolean;
  screenX: number;
  screenY: number;
  distance: number;
  alerted: boolean;
  detection: number;
  dead: boolean;
}

export interface HudSnapshot {
  phase: GamePhase;
  hp: number;
  maxHp: number;
  ghostHp: number;
  weaponId: WeaponId;
  weaponName: string;
  primaryWeaponId: WeaponId;
  secondaryWeaponId: WeaponId;
  ammoInMag: number;
  magSize: number;
  reserveAmmo: number;
  reloading: boolean;
  reloadProgress: number;
  shieldsRemaining: number;
  shieldsMax: number;
  aimingShield: boolean;
  hasThrowableGun: boolean;
  nearPickupPrompt: boolean;
  aimingThrow: boolean;
  throwLockedEnemy: boolean;
  inCover: boolean;
  coverKind: CoverKind | null;
  peeking: boolean;
  crouching: boolean;
  stealthStatus: 'hidden' | 'caution' | 'spotted';
  nearCoverPrompt: boolean;
  aiming: boolean;
  sprinting: boolean;
  dashing: boolean;
  dashCooldownRatio: number;
  enemiesRemaining: number;
  enemiesTotal: number;
  kills: number;
  headshots: number;
  damageTaken: number;
  elapsedSeconds: number;
  score: number;
  bestScore: number;
  killCamActive: boolean;
  killCamLabel: string;
  killCamDetail: string;
  introActive: boolean;
  extractActive: boolean;
  hitMarkerKind: 'none' | 'hit' | 'headshot' | 'kill';
  muted: boolean;
  pointerLocked: boolean;
  sectorLabel: string;
}

export interface RunSummaryPlayer {
  id: string;
  name: string;
  slot: 1 | 2;
  kills: number;
  headshots: number;
  score: number;
  damageTaken: number;
  isMe: boolean;
}

export interface RunSummary {
  victory: boolean;
  score: number;
  bestScore: number;
  kills: number;
  headshots: number;
  enemiesTotal: number;
  elapsedSeconds: number;
  damageTaken: number;
  coop?: {
    roomCode: string;
    players: RunSummaryPlayer[];
  };
}
