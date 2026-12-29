import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  ARCHETYPE_CONFIG,
  COMPOUND_HELIPAD,
  DEFAULT_LOADOUT,
  ENEMY_SPAWNS,
  EXPLOSIVE_BARRELS,
  PLAY_BOUNDS,
  PLAYER_MAX_HP,
  PLAYER_SPAWN,
  VISUAL_CONTAINERS,
  WATCHTOWER_POSITIONS,
  WEAPONS,
  WORLD_COLLIDERS,
} from './mapData';
import {
  canEnemyHearSound,
  canEnemySpotPlayer,
  clamp,
  computeAimedPortableCoverPlacement,
  computeDashVelocity,
  computeIncomingDamage,
  computePortableCoverPlacement,
  computeShotDamage,
  computeThrowableArcPoints,
  createInitialKillCam,
  damp,
  dampAngle,
  EXTRACT_BEAT_DROP_SEC,
  findBestCover,
  findMagneticThrowTarget,
  hasLineOfSightCoords,
  intersectRayAABB,
  intersectRayAABBDist,
  intersectRaySphere,
  isLethalShot,
  lerp,
  mapScreenDeltaToStage,
  resolveCylinderCollisions,
  sampleExtractTimeline,
  shouldTriggerKillCam,
  slideAlongCover,
  stepKillCam,
} from './rules';
import {
  buildAcaciaTree,
  buildAgavePlant,
  buildDesertJeepModel,
  buildDroppedRifleModel,
  buildExplosiveBarrel,
  buildExtractionHelicopterModel,
  buildFloodlightPole,
  buildGrassClumpGeometry,
  buildPalmTree,
  buildPortableShieldMesh,
  buildRadioMast,
  buildSoldierModel,
  buildSupplyCanopy,
  buildTechnicalTruck,
  buildTireStack,
  buildWatchtower,
  buildWaterDrumCluster,
  DesertJeepHandle,
  DroppedRifleHandle,
  ExtractionHelicopterHandle,
  PortableShieldHandle,
  SoldierRig,
  SwayingTreeHandle,
} from './models';
import {
  createBulletDecalTexture,
  createDustPuffTexture,
  createProceduralTextures,
  ProceduralTexturePack,
} from './textures';
import { batchGroupByMaterial } from './batch';
import {
  createDriftingCloudsTexture,
  createGoldenHourSkyTexture,
  createWarmLightPoolTexture,
} from './sky';
import { TacticalAudio } from './audio';
import {
  AABB,
  ActiveCoverState,
  CoverCandidate,
  EnemyArchetype,
  EnemyHudData,
  GamePhase,
  HudSnapshot,
  KillCamState,
  LoadoutSelection,
  RunSummary,
  Vec3,
  WeaponId,
} from './types';
import {
  COOP_REVIVE_DURATION,
  COOP_SPAWN_OFFSETS,
  CoopHudState,
  CoopPickupState,
  CoopPlayerState,
  CoopRoomSnapshot,
  CoopRunResultPlayer,
  CoopShieldState,
  CoopSlot,
  canReviveTeammate,
} from './coopTypes';

// Pre-allocated scratch math helpers (Zero GC in render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();
const _up = new THREE.Vector3(0, 1, 0);
const _euler = new THREE.Euler();
const _kcSide = new THREE.Vector3();
const _kcTarget = new THREE.Vector3();
const _kcLook = new THREE.Vector3();

const BEST_SCORE_KEY = 'bastion_zero_best_score_v1';
const PLAYER_RADIUS = 0.45;
const PLAYER_HEIGHT = 1.82;
const GRAVITY = 24.5;
const MAX_PARTICLES = 180;
const MAX_TRACERS = 24;
const MAX_CASINGS = 48;
const MAX_DECALS = 64;
const MAX_PLUMES = 44;

// Pre-filtered static collider lists (skips irrelevant boxes in every hot loop)
const MOVEMENT_COLLIDERS = WORLD_COLLIDERS.filter((c) => c.blocksMovement);
const BULLET_COLLIDERS = WORLD_COLLIDERS.filter((c) => c.blocksBullets);
const COVER_COLLIDERS = WORLD_COLLIDERS.filter((c) => c.blocksMovement && Boolean(c.coverKind));

interface EnemyEntity {
  id: string;
  archetype: EnemyArchetype;
  label: string;
  rig: SoldierRig;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  yaw: number;
  hp: number;
  maxHp: number;
  ghostHp: number;
  radius: number;
  height: number;
  headRadius: number;
  dead: boolean;
  deathTime: number;
  deathFallDirX: number;
  deathFallDirZ: number;
  alerted: boolean;
  detection: number; // 0..1 stealth awareness gauge
  unseenTimer: number; // seconds player has stayed hidden since last seen
  patrolPoints: Array<{ x: number; z: number }>;
  patrolIdx: number;
  stateTimer: number;
  fireCooldown: number;
  windupTimer: number;
  burstRemaining: number;
  burstShotTimer: number;
  hitFlashTimer: number;
  stridePhase: number;
  flankSign: number;
  hasToken: boolean;
  crouching: boolean;
  lastKnownPlayerX: number;
  lastKnownPlayerZ: number;
  homeCoverId?: string;
}

interface BarrelEntity {
  id: string;
  mesh: THREE.Group;
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  hp: number;
  exploded: boolean;
}

interface PortableShieldEntity {
  id: string;
  handle: PortableShieldHandle;
  collider: AABB;
  hp: number;
  maxHp: number;
  deployAge: number;
  hitFlash: number;
  broken: boolean;
}

interface DroppedPickupEntity {
  id: string;
  x: number;
  y: number;
  z: number;
  phase: number;
  handle: DroppedRifleHandle;
}

interface ThrownProjectileState {
  active: boolean;
  handle: DroppedRifleHandle | null;
  start: Vec3;
  target: Vec3;
  arcHeight: number;
  elapsed: number;
  duration: number;
  lockedId: string | null;
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  gravity: number;
  color: number;
}

interface TracerBeam {
  mesh: THREE.Mesh;
  active: boolean;
  life: number;
  maxLife: number;
}

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onRunEnd: (summary: RunSummary) => void;
  onEnemyBarsUpdate: (bars: EnemyHudData[]) => void;
  onCoopHudUpdate?: (coop: CoopHudState) => void;
}

export interface EngineCoopTransport {
  sendState: (state: { x: number; y: number; z: number; yaw: number; pitch: number; weaponId: WeaponId; sprinting: boolean; crouching: boolean; inCover: boolean; onGround: boolean; firing: boolean; reloading: boolean }) => void;
  sendShot: (shot: { mx: number; my: number; mz: number; tx: number; ty: number; tz: number; weaponId: WeaponId }) => void;
  sendPlayerDamage: (amount: number, targetPlayerId?: string) => void;
  sendReviveTick: (targetPlayerId: string, progress: number) => void;
  sendEnemyDamage: (payload: { enemyId: string; damage: number; isHeadshot: boolean; weaponName: string; shotStartX: number; shotStartY: number; shotStartZ: number; impactX: number; impactY: number; impactZ: number; triggerKillCam: boolean }) => void;
  sendEnemySync: (enemies: Array<{ id: string; x: number; z: number; yaw: number; alerted: boolean; crouching: boolean; detection: number }>) => void;
  sendEnemyShotFx: (enemyId: string, tx: number, ty: number, tz: number) => void;
  sendBarrelExplode: (barrelId: string) => void;
  sendShieldDeploy: (place: { x: number; z: number; yaw: number; width: number; depth: number; height: number }) => void;
  sendShieldDamage: (shieldId: string, damage: number) => void;
  sendPickupSpawn: (x: number, y: number, z: number) => void;
  sendPickupClaim: (pickupId: string) => void;
}

export interface EngineDomHooks {
  minimapCanvas?: HTMLCanvasElement | null;
  crosshairEl?: HTMLDivElement | null;
  damageVignetteEl?: HTMLDivElement | null;
  hitArcLayerEl?: HTMLDivElement | null;
  enemyBarsLayerEl?: HTMLDivElement | null;
  extractFlashEl?: HTMLDivElement | null;
}

interface PooledEnemyBarDom {
  root: HTMLDivElement;
  labelSpan: HTMLSpanElement;
  distSpan: HTMLSpanElement;
  alertSpan: HTMLSpanElement;
  trackDiv: HTMLDivElement;
  ghostDiv: HTMLDivElement;
  fillDiv: HTMLDivElement;
  lastAlertKey: string;
  lastDistStr: string;
  lastWidthPct: string;
  lastGhostPct: string;
  lastTransform: string;
  visible: boolean;
}

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class BastionEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private domHooks: EngineDomHooks = {};

  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private textures!: ProceduralTexturePack;
  private audio = new TacticalAudio();
  private isSoftwareGl = false;
  private isMobile = false;
  private targetDpr = 1;
  private currentDpr = 1;
  private viewportW = 1280;
  private viewportH = 720;
  private shadowAccum = 0;
  private frameTimeAccum = 0;
  private frameCountAccum = 0;

  private sunLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private accentLight!: THREE.PointLight;
  private muzzleFlashMesh!: THREE.Mesh;
  private muzzleFlashTimer = 0;

  // Cinematic slow-motion bullet mesh + shockwave ring
  private bulletGroup!: THREE.Group;
  private shockwaveRing!: THREE.Mesh;
  private shockwaveLife = 0;

  // Pooled particles, tracers, spinning brass casings, bullet decals & billowing rotor-wash dust plumes
  private particleMesh!: THREE.InstancedMesh;
  private particles: Particle[] = [];
  private particleCursor = 0;
  private tracers: TracerBeam[] = [];

  private casingMesh!: THREE.InstancedMesh;
  private casings: Array<{
    active: boolean;
    x: number; y: number; z: number;
    vx: number; vy: number; vz: number;
    rx: number; ry: number; rz: number;
    avx: number; avy: number; avz: number;
    life: number;
  }> = [];
  private casingCursor = 0;

  private decalTex!: THREE.CanvasTexture;
  private decalGeo!: THREE.PlaneGeometry;
  private decalMat!: THREE.MeshBasicMaterial;
  private decals: THREE.Mesh[] = [];
  private decalCursor = 0;

  private plumeTex!: THREE.CanvasTexture;
  private plumes: Array<{
    sprite: THREE.Sprite;
    mat: THREE.SpriteMaterial;
    active: boolean;
    x: number; y: number; z: number;
    vx: number; vy: number; vz: number;
    life: number; maxLife: number;
    baseSize: number; growSize: number;
    peakOpacity: number;
  }> = [];
  private plumeCursor = 0;
  private plumeAccum = 0;

  // Cinematic HDR post-processing (subtle golden bloom + ACES OutputPass)
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private sunHaloTex: THREE.CanvasTexture | null = null;

  // Ambient dust motes, drifting sky & swaying flora
  private dustPoints!: THREE.Points;
  private skyTex!: THREE.CanvasTexture;
  private cloudTex!: THREE.CanvasTexture;
  private lightPoolTex!: THREE.CanvasTexture;
  private swayingTrees: SwayingTreeHandle[] = [];
  private flagMesh: THREE.Mesh | null = null;
  private windTime = 0;

  // World actors
  private playerRig!: SoldierRig;
  private enemies: EnemyEntity[] = [];
  private barrels: BarrelEntity[] = [];
  private portableShields: PortableShieldEntity[] = [];
  private movementCollidersAll: AABB[] = MOVEMENT_COLLIDERS;
  private bulletCollidersAll: AABB[] = BULLET_COLLIDERS;
  private coverCollidersAll: AABB[] = COVER_COLLIDERS;
  private shieldsRemaining = 3;
  private readonly shieldsMax = 3;
  private shieldSeq = 0;
  private worldMeshes: THREE.Object3D[] = [];

  // Loop management
  private frameId = 0;
  private disposed = false;
  private lastTime = 0;
  private hudEmitAccum = 0;
  private minimapAccum = 1;
  private lastMinimapX = NaN;
  private lastMinimapZ = NaN;
  private lastMinimapYaw = NaN;
  private minimapCtx: CanvasRenderingContext2D | null = null;
  private enemyBarEls = new Map<string, PooledEnemyBarDom>();
  private lastSpreadStr = '';
  private lastVignetteOpacity = '';
  private lastHudSig = '';
  private titleTourTime = 0;
  private hitstopTimer = 0;
  private trauma = 0;
  private boundTick = () => this.tick();

  // Game state
  private phase: GamePhase = 'title';
  private elapsedSeconds = 0;
  private score = 0;
  private bestScore = 0;
  private kills = 0;
  private headshots = 0;
  private damageTaken = 0;
  private hitMarkerKind: HudSnapshot['hitMarkerKind'] = 'none';
  private hitMarkerTimer = 0;
  private defeatDelayTimer = 0;
  private victoryDelayTimer = 0;
  private outcomePending: 'victory' | 'defeat' | null = null;
  private victoryAudioPlayed = false;

  // Player state
  private px = PLAYER_SPAWN.x;
  private py = PLAYER_SPAWN.y;
  private pz = PLAYER_SPAWN.z;
  private pvx = 0;
  private pvy = 0;
  private pvz = 0;
  private playerYaw = PLAYER_SPAWN.yaw;
  private camYaw = PLAYER_SPAWN.yaw;
  private camPitch = -0.14;
  private currentCamPos = new THREE.Vector3(0, 2.5, 32);
  private currentCamLook = new THREE.Vector3(0, 1.5, 18);
  private onGround = true;
  private prevOnGround = true;
  private landingDip = 0;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private playerHp = PLAYER_MAX_HP;
  private playerMaxHp = PLAYER_MAX_HP;
  private playerGhostHp = PLAYER_MAX_HP;
  private playerHitFlash = 0;
  private playerFlashActive = false;
  private touchActive = false;
  private dashTimer = 0;
  private dashCooldown = 0;
  private dashDirX = 0;
  private dashDirZ = -1;
  private dashDustAccum = 0;
  private readonly dashDuration = 0.46;
  private readonly dashCooldownDuration = 0.90;
  private playerFlinchTimer = 0;
  private playerFlinchPitch = 0;
  private playerFlinchRoll = 0;
  private hitKickYaw = 0;
  private hitKickPitch = 0;
  private damageArcs: Array<{ worldX: number; worldZ: number; timer: number; maxTimer: number }> = [];
  private stridePhase = 0;
  private footstepAccum = 0;
  private currentRecoil = 0;
  private recoilKickPos = 0;
  private crosshairSpread = 0;
  private crouchBlend = 0; // 0 = standing, 1 = crouched / tucked in cover
  private manualCrouch = false; // permanent crouch toggle available anywhere
  private peekBlend = 0;

  // Cover state
  private activeCover: ActiveCoverState | null = null;
  private coverCandidate: CoverCandidate | null = null;

  // Loadout & Weapon state
  private primaryWeaponId: WeaponId = DEFAULT_LOADOUT.primary;
  private secondaryWeaponId: WeaponId = DEFAULT_LOADOUT.secondary;
  private weaponId: WeaponId = DEFAULT_LOADOUT.primary;
  private magAmmo: Record<WeaponId, number> = {
    carbine: WEAPONS.carbine.magSize,
    smg: WEAPONS.smg.magSize,
    dmr: WEAPONS.dmr.magSize,
    sniper: WEAPONS.sniper.magSize,
  };
  private reserveAmmo: Record<WeaponId, number> = {
    carbine: WEAPONS.carbine.reserveStart,
    smg: WEAPONS.smg.reserveStart,
    dmr: WEAPONS.dmr.reserveStart,
    sniper: WEAPONS.sniper.reserveStart,
  };
  private fireCooldown = 0;
  private reloading = false;
  private reloadTimer = 0;
  private semiAutoLocked = false;

  // Dropped enemy weapon pickup & magnetic throwable state
  private pickups: DroppedPickupEntity[] = [];
  private pickupSeq = 0;
  private hasThrowableGun = false;
  private aimingThrow = false;
  private throwLockedEnemyId: string | null = null;
  private throwArcLine!: THREE.Line;
  private throwTrailLine!: THREE.Line;
  private throwTrailPts: Vec3[] = [];
  private throwSparkAccum = 0;
  private throwAnimTimer = 0;
  private throwFovPunch = 0;
  private throwImpactFlashTimer = 0;
  private throwReticle!: THREE.Mesh;
  private spawnGraceTimer = 0;
  private enemyBarLosCache = new Map<string, { los: boolean; ts: number }>();

  // Hold-to-aim portable cover ("Gloo Wall") holographic preview state
  private aimingShield = false;
  private shieldPreviewGroup!: THREE.Group;
  private shieldPreviewMat!: THREE.MeshBasicMaterial;
  private shieldPreviewBaseMat!: THREE.MeshBasicMaterial;
  private shieldPreviewEdgesMat!: THREE.LineBasicMaterial;
  private thrownProj: ThrownProjectileState = {
    active: false,
    handle: null,
    start: { x: 0, y: 0, z: 0 },
    target: { x: 0, y: 0, z: 0 },
    arcHeight: 2.2,
    elapsed: 0,
    duration: 0.45,
    lockedId: null,
  };

  // Kill-cam state
  private killCam: KillCamState = {
    active: false,
    phase: 'track',
    elapsed: 0,
    duration: 1.95,
    startPos: { x: 0, y: 0, z: 0 },
    impactPos: { x: 0, y: 0, z: 0 },
    bulletPos: { x: 0, y: 0, z: 0 },
    enemyId: '',
    enemyLabel: '',
    isHeadshot: false,
    distanceMeters: 0,
    weaponName: '',
  };
  private killCamOrbitAngle = 0;

  // Desert jeep drift opening insertion cutscene state
  private desertJeep!: DesertJeepHandle;
  private introActive = false;
  private introElapsed = 0;
  private readonly introDuration = 4.65;
  private introDustAccum = 0;
  private introSkidAccum = 0;
  private introWheelAngle = 0;
  private introDoorOpened = false;
  private introSkidMarks: THREE.Mesh[] = [];
  private introSkidGeo: THREE.PlaneGeometry | null = null;
  private introSkidMat: THREE.MeshBasicMaterial | null = null;
  private smoothedDt = 1 / 60;
  private readonly jeepParkedX = -4.95;
  private readonly jeepParkedZ = 27.8;
  private readonly jeepParkedYaw = -0.58;

  // Victory helicopter rope extraction cinematic state
  private extractHeli!: ExtractionHelicopterHandle;
  private extractActive = false;
  private extractElapsed = 0;
  private extractDustAccum = 0;
  private extractRotorAngle = 0;
  private extractMusicStarted = false;
  private extractFlashFade = 0;
  private extractRopeAnchorWorld = new THREE.Vector3();
  private extractHandOffset = new THREE.Vector3();
  private extractPlayerStartX = 0;
  private extractPlayerStartZ = 0;
  private extractGunOrigPos = new THREE.Vector3();
  private extractGunOrigRot = new THREE.Euler();
  private extractGunSaved = false;

  // Input state
  private keys = new Set<string>();
  private mouseDown = false;
  private rightMouseDown = false;
  // 2-Player Co-Op state
  private coopTransport: EngineCoopTransport | null = null;
  private coopActive = false;
  private coopRoomCode = '';
  private coopMyId = '';
  private coopMySlot: CoopSlot = 1;
  private coopIsHost = false;
  private coopMyDowned = false;
  private coopMyReviveProgress = 0;
  private coopRevivingActive = false;
  private coopReviveProgress = 0;
  private touchRevive = false;
  private coopPartner: CoopPlayerState | null = null;
  private coopPartnerSmooth = { x: 0, y: 0, z: 27, yaw: 0, pitch: 0, vx: 0, vz: 0, lastPacketMs: 0, recoil: 0, stridePhase: 0, muzzleTimer: 0 };
  private partnerRig: SoldierRig | null = null;
  private partnerMuzzleMesh: THREE.Mesh | null = null;
  private partnerBarDom: { root: HTMLDivElement; nameSpan: HTMLSpanElement; statusSpan: HTMLSpanElement; fillDiv: HTMLDivElement; lastKey: string } | null = null;
  private coopStateSendAccum = 0;
  private coopEnemySyncAccum = 0;
  private coopHudEmitAccum = 0;
  private coopReviveSendAccum = 0;
  private coopEnemyTargets = new Map<string, { id: string; x: number; z: number; vx: number; vz: number; yaw: number; alerted: boolean; crouching: boolean; detection: number; lastPacketMs: number }>();
  private coopVictoryAudioPlayed = false;
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchFire = false;
  private touchAim = false;
  private touchLookPendingYaw = 0;
  private touchLookPendingPitch = 0;
  private lookSensMult = 1.0;
  private adsSensMult = 0.75;
  private landscapeRotated = false;
  private pointerLocked = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private hasLastPointer = false;
  private resizeObserver: ResizeObserver | null = null;
  private boundHandlers: Array<() => void> = [];

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    try {
      const saved = localStorage.getItem(BEST_SCORE_KEY);
      if (saved) this.bestScore = Number(saved) || 0;
    } catch {
      this.bestScore = 0;
    }

    this.initScene();
    this.buildEnvironment();
    this.buildActors();
    this.buildEffectsPools();
    this.bindEvents();

    // Support ?autostart=1 for immediate testing/play
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      this.startGame(false);
    } else {
      document.body.dataset.state = 'title';
      document.body.dataset.killcam = 'idle';
      document.body.dataset.intro = 'idle';
      this.emitHud();
      this.updateTitleCamera(0.016);
      this.renderFrame();
    }

    this.lastTime = performance.now();
    this.scheduleNextFrame();
  }

  public setDomHooks(hooks: EngineDomHooks): void {
    const prevLayer = this.domHooks.enemyBarsLayerEl;
    const prevCanvas = this.domHooks.minimapCanvas;
    this.domHooks = hooks;
    if (hooks.minimapCanvas !== prevCanvas) {
      this.minimapCtx = hooks.minimapCanvas ? hooks.minimapCanvas.getContext('2d') : null;
      this.minimapAccum = 1;
      this.lastMinimapX = NaN;
    }
    if (hooks.enemyBarsLayerEl !== prevLayer) {
      this.clearEnemyBarPool();
    }
    if (hooks.crosshairEl !== undefined) this.lastSpreadStr = '';
    if (hooks.damageVignetteEl !== undefined) this.lastVignetteOpacity = '';
  }

  private initScene(): void {
    this.isSoftwareGl = detectSoftwareGl();
    this.isMobile =
      window.matchMedia?.('(pointer: coarse)').matches || (navigator.maxTouchPoints || 0) > 0;
    const rawDpr = window.devicePixelRatio || 1;
    this.targetDpr = this.isSoftwareGl ? 1 : Math.min(rawDpr, 2.0);
    this.currentDpr = this.targetDpr;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.14;
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = this.isMobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.viewportW = w;
    this.viewportH = h;
    this.renderer.setSize(w, h);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const horizonColor = 0xd9a46c;
    this.scene.background = new THREE.Color(horizonColor);
    this.scene.fog = new THREE.FogExp2(horizonColor, 0.0046);

    this.camera = new THREE.PerspectiveCamera(58, w / Math.max(1, h), 0.12, 360);

    // Zero-dependency studio PBR environment reflection on every device
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.68;
    pmrem.dispose();

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(this.isMobile ? Math.min(8, maxAniso) : maxAniso);

    // Baked golden-hour Rayleigh sky gradient + UV-scrolling drifting clouds
    // (eliminates heavy per-pixel 7-octave FBM GLSL noise on mobile GPUs while keeping crisp visuals)
    this.skyTex = createGoldenHourSkyTexture();
    this.cloudTex = createDriftingCloudsTexture();
    this.lightPoolTex = createWarmLightPoolTexture();

    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(275, 24, 14),
      new THREE.MeshBasicMaterial({
        map: this.skyTex,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      })
    );
    // Render after opaque geometry so early-Z rejects sky pixels occluded by buildings/ground
    skyDome.renderOrder = 10;
    this.scene.add(skyDome);

    const cloudDome = new THREE.Mesh(
      new THREE.SphereGeometry(265, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.48),
      new THREE.MeshBasicMaterial({
        map: this.cloudTex,
        transparent: true,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      })
    );
    cloudDome.renderOrder = 11;
    this.scene.add(cloudDome);

    // Cinematic Golden-Hour 3-Point Rig (rich cool-sky / warm-sand bounce, 1 Soft High-Res Shadow Caster)
    const hemi = new THREE.HemisphereLight(0x6ea6ec, 0x6e4a2b, 0.68);
    this.scene.add(hemi);

    const shadowRes = this.isMobile
      ? 2048
      : this.renderer.capabilities.maxTextureSize >= 4096
        ? 4096
        : 2048;
    this.sunLight = new THREE.DirectionalLight(0xffbd66, 4.25);
    this.sunLight.position.set(52, 24, -40);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.width = shadowRes;
    this.sunLight.shadow.mapSize.height = shadowRes;
    this.sunLight.shadow.camera.near = 12;
    this.sunLight.shadow.camera.far = 140;
    this.sunLight.shadow.camera.left = -42;
    this.sunLight.shadow.camera.right = 42;
    this.sunLight.shadow.camera.top = 42;
    this.sunLight.shadow.camera.bottom = -42;
    this.sunLight.shadow.bias = -0.0002;
    this.sunLight.shadow.normalBias = 0.018;
    this.sunLight.shadow.radius = 2.6;
    this.scene.add(this.sunLight);

    // Cool sky rim backlight for crisp silhouette separation on characters & compound structures
    this.rimLight = new THREE.DirectionalLight(0x7cb8ff, 1.22);
    this.rimLight.position.set(-40, 18, 42);
    this.scene.add(this.rimLight);

    // Single shared dynamic accent PointLight (muzzle flash OR throw impact OR kill-cam rim light)
    // Keeping only 1 PointLight slashes per-pixel PBR fragment cost across the entire map.
    this.accentLight = new THREE.PointLight(0xffb452, 0, 18, 2);
    this.scene.add(this.accentLight);

    // Blazing golden-hour sun disc + atmospheric halo aligned precisely to directional sunlight
    const sunCanvas = document.createElement('canvas');
    sunCanvas.width = 256;
    sunCanvas.height = 256;
    const sCtx = sunCanvas.getContext('2d');
    if (sCtx) {
      const sg = sCtx.createRadialGradient(128, 128, 2, 128, 128, 126);
      sg.addColorStop(0.0, 'rgba(255, 252, 236, 1.0)');
      sg.addColorStop(0.11, 'rgba(255, 232, 178, 0.96)');
      sg.addColorStop(0.28, 'rgba(255, 190, 108, 0.45)');
      sg.addColorStop(0.6, 'rgba(235, 146, 68, 0.12)');
      sg.addColorStop(1.0, 'rgba(220, 120, 50, 0.0)');
      sCtx.fillStyle = sg;
      sCtx.fillRect(0, 0, 256, 256);
    }
    this.sunHaloTex = new THREE.CanvasTexture(sunCanvas);
    this.sunHaloTex.colorSpace = THREE.SRGBColorSpace;
    const sunSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.sunHaloTex,
        color: new THREE.Color(1.45, 1.18, 0.85), // Subtle HDR core kisses bloom cleanly
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    sunSprite.position.copy(this.sunLight.position).normalize().multiplyScalar(242);
    sunSprite.scale.set(92, 92, 1);
    sunSprite.renderOrder = 12;
    this.scene.add(sunSprite);

    // Lightweight HDR EffectComposer with half-res UnrealBloomPass + ACES Filmic OutputPass
    try {
      const rt = new THREE.WebGLRenderTarget(
        Math.max(1, Math.floor(w * this.currentDpr)),
        Math.max(1, Math.floor(h * this.currentDpr)),
        { type: THREE.HalfFloatType }
      );
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.setPixelRatio(this.currentDpr);
      this.composer.setSize(w, h);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2))),
        this.isMobile ? 0.18 : 0.24,
        0.48,
        0.94
      );
      this.composer.addPass(this.bloomPass);
      this.composer.addPass(new OutputPass());
    } catch {
      this.composer = null;
      this.bloomPass = null;
    }
  }

  private renderFrame(): void {
    if (this.composer && this.bloomPass) {
      const inCinematic = this.extractActive || this.introActive || this.killCam.active;
      const targetStrength = inCinematic
        ? (this.isMobile ? 0.28 : 0.36)
        : (this.isMobile ? 0.16 : 0.22);
      if (Math.abs(this.bloomPass.strength - targetStrength) > 0.005) {
        this.bloomPass.strength = lerp(this.bloomPass.strength, targetStrength, 0.18);
      }
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private buildEnvironment(): void {
    const {
      sandAlbedo,
      sandNormal,
      concreteAlbedo,
      concreteNormal,
      corrugatedAlbedo,
      corrugatedBump,
      sandbagAlbedo,
      sandbagNormal,
      woodAlbedo,
      woodNormal,
      helipadAlbedo,
      roadAlbedo,
      roadNormal,
      rockAlbedo,
      rockNormal,
      camoNetAlbedo,
      gateSignAlbedo,
    } = this.textures;

    // Extended desert basin floor (never a floating square box!)
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sandAlbedo,
      normalMap: sandNormal,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughness: 0.93,
      metalness: 0.02,
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(420, 420, 1, 1), groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // Weathered asphalt compound road with aggregate normal relief, cracks, oil stains & sand edges
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: roadAlbedo,
      normalMap: roadNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 0.87,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const road = new THREE.Mesh(new THREE.PlaneGeometry(9.8, 62), roadMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0.025, 4);
    road.receiveShadow = true;
    this.scene.add(road);

    // Tactical Helipad deck
    const heliMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: helipadAlbedo,
      normalMap: concreteNormal,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughness: 0.83,
      metalness: 0.07,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const heli = new THREE.Mesh(new THREE.CircleGeometry(COMPOUND_HELIPAD.radius, 28), heliMat);
    heli.rotation.x = -Math.PI / 2;
    heli.position.set(COMPOUND_HELIPAD.x, 0.03, COMPOUND_HELIPAD.z);
    heli.receiveShadow = true;
    this.scene.add(heli);

    // Shared PBR architectural materials with true tangent-space normal micro-relief
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: concreteAlbedo,
      normalMap: concreteNormal,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughness: 0.85,
      metalness: 0.06,
    });
    const sandbagMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: sandbagAlbedo,
      normalMap: sandbagNormal,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughness: 0.93,
      metalness: 0.02,
    });
    const woodMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: woodAlbedo,
      normalMap: woodNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 0.8,
      metalness: 0.05,
    });

    // Build all concrete/sandbag/wood colliders (skip containers & truck which have custom composite meshes)
    const containerIds = new Set([
      'container-west-1',
      'container-east-1',
      'container-west-2',
      'container-east-2',
      'truck-hull',
      'truck-cab',
      'tower-left-base',
      'tower-right-base',
    ]);

    const concreteCapMat = new THREE.MeshStandardMaterial({
      color: 0x564f45,
      roughness: 0.78,
      metalness: 0.08,
    });
    const containerFrameMat = new THREE.MeshStandardMaterial({
      color: 0x2a2c30,
      roughness: 0.42,
      metalness: 0.75,
    });
    const staticWorldGroup = new THREE.Group();
    const aoItems: Array<{ cx: number; cz: number; w: number; d: number; high: boolean }> = [];

    for (const c of WORLD_COLLIDERS) {
      if (containerIds.has(c.id)) continue;
      const w = c.maxX - c.minX;
      const h = c.maxY - c.minY;
      const d = c.maxZ - c.minZ;
      const cx = (c.minX + c.maxX) / 2;
      const cy = (c.minY + c.maxY) / 2;
      const cz = (c.minZ + c.maxZ) / 2;

      let mat = concreteMat;
      if (c.material === 'sandbag') mat = sandbagMat;
      else if (c.material === 'wood') mat = woodMat;

      // Beveled look via top cap trim for jersey barriers and bunker walls
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      mesh.position.set(cx, cy, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      staticWorldGroup.add(mesh);
      this.worldMeshes.push(mesh);

      if (c.minY <= 0.1) {
        aoItems.push({ cx, cz, w: w + 0.9, d: d + 0.9, high: c.coverKind === 'high' });
      }

      // Architectural coping / cap lip & weathered concrete plinth curb on perimeter & building walls
      if (c.coverKind === 'high' && c.material === 'concrete') {
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.22, 0.24, d + 0.22),
          concreteCapMat
        );
        cap.position.set(cx, c.maxY + 0.09, cz);
        cap.castShadow = true;
        staticWorldGroup.add(cap);

        if (c.minY <= 0.1) {
          const plinth = new THREE.Mesh(
            new THREE.BoxGeometry(w + 0.26, 0.28, d + 0.26),
            concreteCapMat
          );
          plinth.position.set(cx, 0.14, cz);
          plinth.receiveShadow = true;
          staticWorldGroup.add(plinth);
        }
      } else if (c.coverKind === 'low' && c.material === 'concrete') {
        // Jersey barrier sloped top ridge & heavy concrete base foot
        const ridge = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.99, 0.24, d * 0.56),
          concreteMat
        );
        ridge.position.set(cx, c.maxY - 0.12, cz);
        ridge.castShadow = true;
        staticWorldGroup.add(ridge);
        const foot = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.08, 0.16, d + 0.16),
          concreteCapMat
        );
        foot.position.set(cx, 0.08, cz);
        foot.receiveShadow = true;
        staticWorldGroup.add(foot);
      }
    }

    // Batch all baked ground contact AO shadow planes into a single InstancedMesh draw call
    if (aoItems.length > 0) {
      const aoGeo = new THREE.PlaneGeometry(1, 1);
      aoGeo.rotateX(-Math.PI / 2);
      const aoMat = new THREE.MeshBasicMaterial({
        color: 0x16110c,
        transparent: true,
        opacity: 0.25,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const aoInst = new THREE.InstancedMesh(aoGeo, aoMat, aoItems.length);
      aoItems.forEach((item, idx) => {
        _v1.set(item.cx - 0.18, 0.032, item.cz + 0.18);
        _quat.identity();
        _scale.set(item.w, 1, item.d);
        _mat4.compose(_v1, _quat, _scale);
        aoInst.setMatrixAt(idx, _mat4);
      });
      aoInst.instanceMatrix.needsUpdate = true;
      aoInst.computeBoundingSphere();
      aoInst.updateMatrix();
      aoInst.matrixAutoUpdate = false;
      this.scene.add(aoInst);
    }

    // Corrugated steel shipping containers with rust-streaked albedo, corner castings & locking bars
    for (const ct of VISUAL_CONTAINERS) {
      const grp = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({
        color: ct.color,
        map: corrugatedAlbedo,
        bumpMap: corrugatedBump,
        bumpScale: 0.16,
        roughness: 0.52,
        metalness: 0.5,
      });
      const body = new THREE.Mesh(new THREE.BoxGeometry(ct.w, ct.h, ct.d), mat);
      body.position.y = ct.h / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      grp.add(body);
      const postGeo = new THREE.BoxGeometry(0.2, ct.h + 0.08, 0.2);
      const railTopGeo = new THREE.BoxGeometry(ct.w + 0.08, 0.14, 0.14);
      const railSideGeo = new THREE.BoxGeometry(0.14, 0.14, ct.d + 0.08);
      [
        [-ct.w / 2, -ct.d / 2],
        [ct.w / 2, -ct.d / 2],
        [-ct.w / 2, ct.d / 2],
        [ct.w / 2, ct.d / 2],
      ].forEach(([ox, oz]) => {
        const post = new THREE.Mesh(postGeo, containerFrameMat);
        post.position.set(ox, ct.h / 2, oz);
        grp.add(post);
      });
      // Top & bottom welded perimeter beams
      [-ct.d / 2, ct.d / 2].forEach((oz) => {
        const topBeam = new THREE.Mesh(railTopGeo, containerFrameMat);
        topBeam.position.set(0, ct.h + 0.01, oz);
        grp.add(topBeam);
        const botBeam = new THREE.Mesh(railTopGeo, containerFrameMat);
        botBeam.position.set(0, 0.07, oz);
        grp.add(botBeam);
      });
      [-ct.w / 2, ct.w / 2].forEach((ox) => {
        const topSide = new THREE.Mesh(railSideGeo, containerFrameMat);
        topSide.position.set(ox, ct.h + 0.01, 0);
        grp.add(topSide);
      });
      // Dual steel vertical locking bars on the end door face
      [-0.36, 0.36].forEach((bx) => {
        const bar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.032, 0.032, ct.h - 0.22, 8),
          containerFrameMat
        );
        bar.position.set(bx, ct.h / 2, ct.d / 2 + 0.045);
        grp.add(bar);
      });
      grp.position.set(ct.x, 0, ct.z);
      staticWorldGroup.add(grp);
      this.worldMeshes.push(body);
    }

    // Textured Gate Hazard Sign above compound entrance (multi-material kept separate)
    const gateSideMat = new THREE.MeshStandardMaterial({ color: 0x222220, roughness: 0.5, metalness: 0.45 });
    const gateFaceMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: gateSignAlbedo, roughness: 0.46, metalness: 0.2 });
    const gateSign = new THREE.Mesh(
      new THREE.BoxGeometry(7.2, 0.9, 0.18),
      [gateSideMat, gateSideMat, gateSideMat, gateSideMat, gateFaceMat, gateFaceMat]
    );
    gateSign.position.set(0, 4.78, 19.14);
    gateSign.updateMatrix();
    gateSign.matrixAutoUpdate = false;
    this.scene.add(gateSign);

    // Technical Pickup Truck in mid-courtyard
    const truck = buildTechnicalTruck();
    truck.position.set(6.8, 0, -12.5);
    staticWorldGroup.add(truck);

    // Twin Guard Watchtowers framing the compound skyline
    for (const tw of WATCHTOWER_POSITIONS) {
      const tower = buildWatchtower(concreteMat, sandbagMat);
      tower.position.set(tw.x, 0, tw.z);
      tower.rotation.y = tw.yaw;
      staticWorldGroup.add(tower);
    }

    // Rooftop HQ Radio Mast & Satellite Dish
    const mast = buildRadioMast();
    mast.position.set(-2.5, 4.85, -33.2);
    staticWorldGroup.add(mast);

    // Bunker rooftop industrial generator housing matching foreground condenser detail
    const genMat = new THREE.MeshStandardMaterial({ color: 0x454942, roughness: 0.6, metalness: 0.48 });
    const genDarkMat = new THREE.MeshStandardMaterial({ color: 0x26292c, roughness: 0.5, metalness: 0.72 });
    const genBase = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.16, 2.0), genDarkMat);
    genBase.position.set(6.2, 4.93, -32.4);
    staticWorldGroup.add(genBase);
    const gen1 = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.24, 1.8), genMat);
    gen1.position.set(6.2, 5.56, -32.4);
    gen1.castShadow = true;
    staticWorldGroup.add(gen1);
    const genCap = new THREE.Mesh(new THREE.BoxGeometry(2.92, 0.12, 1.92), genDarkMat);
    genCap.position.set(6.2, 6.2, -32.4);
    staticWorldGroup.add(genCap);
    for (let li = 0; li < 4; li++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.08, 0.12), genDarkMat);
      slat.position.set(6.0, 5.18 + li * 0.22, -31.48);
      slat.rotation.x = 0.28;
      staticWorldGroup.add(slat);
    }
    const genMuffler = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.85, 10), genDarkMat);
    genMuffler.position.set(7.35, 6.58, -32.95);
    staticWorldGroup.add(genMuffler);
    const genLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.055, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0xffd070, emissive: 0xffa630, emissiveIntensity: 2.0 })
    );
    genLed.position.set(7.38, 5.95, -31.48);
    staticWorldGroup.add(genLed);

    // Compound perimeter desert flag pole inside bunker courtyard
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.09, 7.2, 8),
      new THREE.MeshStandardMaterial({ color: 0x484b4e, roughness: 0.4, metalness: 0.78 })
    );
    pole.position.set(16.5, 3.6, -28);
    staticWorldGroup.add(pole);
    this.flagMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 1.25, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x992f29, roughness: 0.85, metalness: 0.02 })
    );
    this.flagMesh.position.set(17.6, 6.45, -28);
    this.scene.add(this.flagMesh);

    // ---- Architectural Fortification Details: Buttresses, Razor-Wire Posts & Bunker Slits ----
    const steelTrimMat = new THREE.MeshStandardMaterial({ color: 0x36393d, roughness: 0.46, metalness: 0.74 });
    const slitGlowMat = new THREE.MeshStandardMaterial({
      color: 0xffe09c,
      emissive: 0xd98a32,
      emissiveIntensity: 0.62,
      roughness: 0.35,
    });

    // Concrete wall buttresses / pilasters along south, west, east & north walls
    const buttressGeo = new THREE.BoxGeometry(0.65, 4.4, 1.9);
    const buttressCoords: Array<[number, number, number]> = [
      [-14, 18, 0], [-22, 18, 0], [-30, 18, 0],
      [14, 18, 0], [22, 18, 0], [30, 18, 0],
      [-39, 8, Math.PI / 2], [-39, -4, Math.PI / 2], [-39, -18, Math.PI / 2], [-39, -32, Math.PI / 2],
      [39, 8, Math.PI / 2], [39, -4, Math.PI / 2], [39, -18, Math.PI / 2], [39, -32, Math.PI / 2],
    ];
    const buttresses = new THREE.InstancedMesh(buttressGeo, concreteMat, buttressCoords.length);
    buttresses.castShadow = true;
    buttresses.receiveShadow = true;
    buttressCoords.forEach(([bx, bz, rot], idx) => {
      _v1.set(bx, 2.2, bz);
      _quat.setFromEuler(_euler.set(0, rot, 0));
      _scale.set(1, 1, 1);
      _mat4.compose(_v1, _quat, _scale);
      buttresses.setMatrixAt(idx, _mat4);
    });
    buttresses.instanceMatrix.needsUpdate = true;
    buttresses.computeBoundingSphere();
    this.scene.add(buttresses);

    // Subtle coiled razor-wire security topping along south perimeter walls
    const wireGeo = new THREE.TorusGeometry(0.32, 0.032, 6, 12);
    const wirePositions: Array<[number, number, number]> = [];
    for (let x = -35; x <= -9.5; x += 1.45) wirePositions.push([x, 4.86, 18]);
    for (let x = 9.5; x <= 35; x += 1.45) wirePositions.push([x, 4.86, 18]);
    for (let z = -44; z <= 14; z += 2.2) {
      wirePositions.push([-39, 5.02, z]);
      wirePositions.push([39, 5.02, z]);
    }
    const razorWire = new THREE.InstancedMesh(wireGeo, steelTrimMat, wirePositions.length);
    wirePositions.forEach(([wx, wy, wz], idx) => {
      _v1.set(wx, wy, wz);
      _quat.setFromEuler(_euler.set(0.25, idx * 0.4, 0.15));
      _scale.set(1, 1, 1);
      _mat4.compose(_v1, _quat, _scale);
      razorWire.setMatrixAt(idx, _mat4);
    });
    razorWire.instanceMatrix.needsUpdate = true;
    razorWire.computeBoundingSphere();
    this.scene.add(razorWire);

    // Reinforced HQ Command Bunker facade windows, steel doorframe & rooftop vents
    [-6.6, 6.6].forEach((bx) => {
      const slitFrame = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.62, 0.22), steelTrimMat);
      slitFrame.position.set(bx, 2.55, -25.32);
      staticWorldGroup.add(slitFrame);
      const slitGlass = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.36, 0.12), slitGlowMat);
      slitGlass.position.set(bx, 2.55, -25.24);
      staticWorldGroup.add(slitGlass);
    });
    // Bunker doorway lintel headers (front south entrance & new west breach door)
    const bunkerLintel = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.55, 1.48), steelTrimMat);
    bunkerLintel.position.set(0, 3.92, -26);
    staticWorldGroup.add(bunkerLintel);
    const bunkerWestLintel = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.42, 3.4), steelTrimMat);
    bunkerWestLintel.position.set(-10.5, 2.86, -31.5);
    staticWorldGroup.add(bunkerWestLintel);
    // Twin rooftop exhaust stacks on HQ bunker
    [-7.8, -5.8].forEach((vx) => {
      const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 1.4, 10), steelTrimMat);
      vent.position.set(vx, 5.5, -34.2);
      vent.castShadow = true;
      staticWorldGroup.add(vent);
    });

    // ---- Enterable Building Interiors: Floor Pads, Steel Door Frames, Warm Overhead Strips & Furniture ----
    const interiorFloorMat = new THREE.MeshStandardMaterial({
      color: 0x56524b,
      roughness: 0.9,
      metalness: 0.08,
    });
    const ceilStripMat = new THREE.MeshStandardMaterial({
      color: 0xfff0c8,
      emissive: 0xffc668,
      emissiveIntensity: 1.05,
      roughness: 0.3,
    });
    const furnitureWoodMat = new THREE.MeshStandardMaterial({
      color: 0x6f553b,
      map: woodAlbedo,
      roughness: 0.78,
      metalness: 0.06,
    });
    const screenMat = new THREE.MeshStandardMaterial({
      color: 0x4ef0a8,
      emissive: 0x1ca86c,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    });

    const addFloorPad = (cx: number, cz: number, w: number, d: number) => {
      const pad = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), interiorFloorMat);
      pad.position.set(cx, 0.03, cz);
      pad.receiveShadow = true;
      staticWorldGroup.add(pad);
    };
    const addCeilingStrip = (cx: number, y: number, cz: number, w: number, d: number) => {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, 0.08, d + 0.16), steelTrimMat);
      housing.position.set(cx, y, cz);
      staticWorldGroup.add(housing);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, d), ceilStripMat);
      bar.position.set(cx, y - 0.04, cz);
      staticWorldGroup.add(bar);
    };

    // 1. Command Bunker interior floor, overhead lights & tactical console
    addFloorPad(0, -31.5, 20.6, 10.6);
    addCeilingStrip(-4.2, 4.1, -31.5, 2.8, 0.28);
    addCeilingStrip(4.2, 4.1, -31.5, 2.8, 0.28);
    const bunkerConsole = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.72, 0.18), steelTrimMat);
    bunkerConsole.position.set(-4.2, 1.52, -32.6);
    staticWorldGroup.add(bunkerConsole);
    const bunkerScreen = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.48, 0.08), screenMat);
    bunkerScreen.position.set(-4.2, 1.52, -32.5);
    staticWorldGroup.add(bunkerScreen);
    const bunkerShelf = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.3, 0.65), steelTrimMat);
    bunkerShelf.position.set(8.2, 1.15, -35.8);
    bunkerShelf.castShadow = false;
    staticWorldGroup.add(bunkerShelf);

    // 2. West Guard Barracks interior (floor, light strip, door frames, bunk frame & rack)
    addFloorPad(-29.0, 6.0, 9.0, 9.0);
    addCeilingStrip(-29.0, 3.5, 6.0, 2.4, 0.24);
    const westDoorFrameE = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.28, 3.35), steelTrimMat);
    westDoorFrameE.position.set(-24.5, 2.74, 6.0);
    staticWorldGroup.add(westDoorFrameE);
    const westDoorFrameS = new THREE.Mesh(new THREE.BoxGeometry(3.35, 0.28, 0.92), steelTrimMat);
    westDoorFrameS.position.set(-29.0, 2.74, 10.5);
    staticWorldGroup.add(westDoorFrameS);
    const westWinSill = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.12, 0.88), steelTrimMat);
    westWinSill.position.set(-29.0, 1.14, 1.5);
    staticWorldGroup.add(westWinSill);
    const bunkBase = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.48, 2.6), steelTrimMat);
    bunkBase.position.set(-32.5, 0.24, 8.2);
    staticWorldGroup.add(bunkBase);
    const bunkMat = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.18, 2.48), furnitureWoodMat);
    bunkMat.position.set(-32.5, 0.56, 8.2);
    staticWorldGroup.add(bunkMat);

    // 3. East Armory & Comms Depot interior (floor, light strip, door frames, comms console & rack)
    addFloorPad(29.0, 3.0, 9.0, 9.0);
    addCeilingStrip(29.0, 3.5, 3.0, 2.4, 0.24);
    const eastDoorFrameW = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.28, 3.35), steelTrimMat);
    eastDoorFrameW.position.set(24.5, 2.74, 3.0);
    staticWorldGroup.add(eastDoorFrameW);
    const eastDoorFrameN = new THREE.Mesh(new THREE.BoxGeometry(3.35, 0.28, 0.92), steelTrimMat);
    eastDoorFrameN.position.set(29.0, 2.74, -1.5);
    staticWorldGroup.add(eastDoorFrameN);
    const eastWinSill = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.12, 0.88), steelTrimMat);
    eastWinSill.position.set(29.0, 1.14, 7.5);
    staticWorldGroup.add(eastWinSill);
    const eastMonitorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.56, 0.14), steelTrimMat);
    eastMonitorFrame.position.set(30.8, 1.42, 4.65);
    staticWorldGroup.add(eastMonitorFrame);
    const eastScreen = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.38, 0.08), screenMat);
    eastScreen.position.set(30.8, 1.42, 4.56);
    staticWorldGroup.add(eastScreen);
    const armoryRack = new THREE.Mesh(new THREE.BoxGeometry(0.55, 2.1, 2.6), steelTrimMat);
    armoryRack.position.set(32.7, 1.05, 0.8);
    armoryRack.castShadow = false;
    staticWorldGroup.add(armoryRack);

    // 4. Central Security Hub interior (blocks direct spawn-to-bunker sightlines!)
    addFloorPad(0, -3.8, 9.6, 6.8);
    addCeilingStrip(0, 3.7, -3.8, 2.8, 0.28);
    const centerDoorFrameW = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.28, 3.35), steelTrimMat);
    centerDoorFrameW.position.set(-5.0, 2.74, -3.8);
    staticWorldGroup.add(centerDoorFrameW);
    const centerDoorFrameE = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.28, 3.35), steelTrimMat);
    centerDoorFrameE.position.set(5.0, 2.74, -3.8);
    staticWorldGroup.add(centerDoorFrameE);
    // Detailed industrial military HVAC condenser unit on Central Hub rooftop
    const hvacBodyMat = new THREE.MeshStandardMaterial({ color: 0x464a4c, roughness: 0.52, metalness: 0.58 });
    const hvacBase = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.1, 1.5), containerFrameMat);
    hvacBase.position.set(2.2, 4.34, -3.8);
    staticWorldGroup.add(hvacBase);
    const centerRoofAc = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.72, 1.34), hvacBodyMat);
    centerRoofAc.position.set(2.2, 4.74, -3.8);
    centerRoofAc.castShadow = true;
    centerRoofAc.receiveShadow = true;
    staticWorldGroup.add(centerRoofAc);
    // Louvered side intake vent slats & top bolted service lip
    for (let li = 0; li < 4; li++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.04, 0.06), containerFrameMat);
      slat.position.set(2.2, 4.54 + li * 0.12, -3.12);
      slat.rotation.x = 0.25;
      staticWorldGroup.add(slat);
    }
    const hvacCap = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.06, 1.42), steelTrimMat);
    hvacCap.position.set(2.2, 5.12, -3.8);
    staticWorldGroup.add(hvacCap);
    // Recessed circular fan shroud, hub spinner & 6 angled fan blades
    const centerShroud = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.055, 8, 20), containerFrameMat);
    centerShroud.rotation.x = Math.PI / 2;
    centerShroud.position.set(2.2, 5.17, -3.8);
    staticWorldGroup.add(centerShroud);
    const centerHub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 10), steelTrimMat);
    centerHub.position.set(2.2, 5.16, -3.8);
    staticWorldGroup.add(centerHub);
    for (let fb = 0; fb < 6; fb++) {
      const ang = (fb / 6) * Math.PI * 2;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.02, 0.3), containerFrameMat);
      blade.position.set(2.2 + Math.sin(ang) * 0.22, 5.16, -3.8 + Math.cos(ang) * 0.22);
      blade.rotation.set(0, ang, 0.28);
      staticWorldGroup.add(blade);
    }
    // Insulated conduit pipe run & bolted U-clamps across Central Hub roof
    const centerConduit = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 6.2, 10), steelTrimMat);
    centerConduit.rotation.z = Math.PI / 2;
    centerConduit.position.set(-1.1, 4.35, -3.8);
    staticWorldGroup.add(centerConduit);
    for (const cx of [-3.4, -1.6, 0.2, 1.1]) {
      const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.18), containerFrameMat);
      clamp.position.set(cx, 4.34, -3.8);
      staticWorldGroup.add(clamp);
    }
    // Amber status power beacon LED
    const hvacLed = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0xffd070, emissive: 0xffa630, emissiveIntensity: 2.2 })
    );
    hvacLed.position.set(1.42, 5.0, -3.14);
    staticWorldGroup.add(hvacLed);
    // Bunker roof generator fan shroud & twin louver bars + conduit run
    const bunkerShroud = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.07, 8, 18), containerFrameMat);
    bunkerShroud.rotation.x = Math.PI / 2;
    bunkerShroud.position.set(6.2, 6.24, -32.4);
    staticWorldGroup.add(bunkerShroud);
    const bunkerFan = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.16, 12), steelTrimMat);
    bunkerFan.position.set(6.2, 6.2, -32.4);
    staticWorldGroup.add(bunkerFan);
    const bunkerConduit = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 8.6, 10), steelTrimMat);
    bunkerConduit.rotation.z = Math.PI / 2;
    bunkerConduit.position.set(1.8, 4.95, -33.2);
    staticWorldGroup.add(bunkerConduit);
    // Industrial hazard warning bands flush on gate pier front faces & Central Hub corners
    const hazardMat = new THREE.MeshStandardMaterial({ color: 0xd9a132, roughness: 0.62, metalness: 0.12 });
    const hazardDarkMat = new THREE.MeshStandardMaterial({ color: 0x1d1c1a, roughness: 0.72, metalness: 0.1 });
    [-7.0, 7.0].forEach((gx) => {
      const b1 = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.24, 0.14), hazardMat);
      b1.position.set(gx, 2.05, 19.22);
      staticWorldGroup.add(b1);
      const b2 = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.16, 0.15), hazardDarkMat);
      b2.position.set(gx, 2.24, 19.22);
      staticWorldGroup.add(b2);
      const b3 = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.24, 0.14), hazardMat);
      b3.position.set(gx, 2.43, 19.22);
      staticWorldGroup.add(b3);
      // Steel vertical corner edge framing on gate entrance piers
      [-1.08, 1.08].forEach((ox) => {
        const trim = new THREE.Mesh(new THREE.BoxGeometry(0.16, 5.2, 0.16), containerFrameMat);
        trim.position.set(gx + ox, 2.6, 19.2);
        staticWorldGroup.add(trim);
      });
    });
    [
      [-5.18, 0.18], [5.18, 0.18],
    ].forEach(([hx, hz]) => {
      const band1 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.42), hazardMat);
      band1.position.set(hx, 1.05, hz);
      staticWorldGroup.add(band1);
      const band2 = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.16, 0.43), hazardDarkMat);
      band2.position.set(hx, 1.24, hz);
      staticWorldGroup.add(band2);
      const band3 = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.42), hazardMat);
      band3.position.set(hx, 1.43, hz);
      staticWorldGroup.add(band3);
    });
    const centerSlitFrame = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.56, 0.18), steelTrimMat);
    centerSlitFrame.position.set(0, 2.4, 0.18);
    staticWorldGroup.add(centerSlitFrame);
    const centerSlitGlass = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.34, 0.1), slitGlowMat);
    centerSlitGlass.position.set(0, 2.4, 0.23);
    staticWorldGroup.add(centerSlitGlass);

    // Warm additive floor light-pool decals inside enterable buildings
    // (replaces static PointLights that otherwise ran on every pixel of the outdoor world!)
    const lightPoolMat = new THREE.MeshBasicMaterial({
      map: this.lightPoolTex,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    [
      { x: -3.2, z: -31.5, s: 10.5 },
      { x: 3.6, z: -31.5, s: 10.5 },
      { x: -29.0, z: 6.0, s: 8.6 },
      { x: 29.0, z: 3.0, s: 8.6 },
      { x: 0, z: -3.8, s: 8.8 },
    ].forEach((lp) => {
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(lp.s, lp.s), lightPoolMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(lp.x, 0.068, lp.z);
      staticWorldGroup.add(pool);
    });

    // ---- Compound Environment Objects: Canopies, Floodlights, Tires, Water Drums & Road Bollards ----
    const westCanopy = buildSupplyCanopy(camoNetAlbedo, woodAlbedo);
    westCanopy.position.set(-29.5, 0, -5.8);
    westCanopy.rotation.y = Math.PI * 0.5;
    staticWorldGroup.add(westCanopy);

    const eastCanopy = buildSupplyCanopy(camoNetAlbedo, woodAlbedo);
    eastCanopy.position.set(29.8, 0, -6.5);
    eastCanopy.rotation.y = -Math.PI * 0.5;
    staticWorldGroup.add(eastCanopy);

    // Perimeter Steel Floodlight Poles (positioned cleanly clear of building doorways)
    const floodSpecs: Array<[number, number, number]> = [
      [-6.8, 22.8, 0],
      [6.8, 22.8, Math.PI],
      [-22.2, 11.4, 0],
      [22.2, 8.8, Math.PI],
      [-15.5, -24.5, -0.35],
      [15.5, -24.5, Math.PI + 0.35],
    ];
    for (const [fx, fz, fyaw] of floodSpecs) {
      const fl = buildFloodlightPole(7.2);
      fl.position.set(fx, 0, fz);
      fl.rotation.y = fyaw;
      staticWorldGroup.add(fl);
    }

    // Stacked worn vehicle tires & industrial water drum clusters tucked near walls/containers
    const tireSpots: Array<[number, number, number]> = [
      [-14.2, 16.5, 3],
      [14.8, 16.4, 2],
      [-20.8, 1.2, 3],
      [19.2, -3.5, 4],
      [-31.2, -16.5, 3],
      [12.4, -27.5, 3],
    ];
    for (const [tx, tz, tc] of tireSpots) {
      const stack = buildTireStack(tc);
      stack.position.set(tx, 0, tz);
      staticWorldGroup.add(stack);
    }

    const drumSpots: Array<[number, number, number]> = [
      [-18.8, 7.6, 0.2],
      [18.8, 5.2, -0.6],
      [-27.8, -10.5, 1.1],
      [26.5, -14.8, -0.4],
      [-8.5, -34.2, 0.8],
    ];
    for (const [dx, dz, dyaw] of drumSpots) {
      const cluster = buildWaterDrumCluster();
      cluster.position.set(dx, 0, dz);
      cluster.rotation.y = dyaw;
      staticWorldGroup.add(cluster);
    }

    // Painted Road Bollards / Gate Marker Cones flanking the Breach Road (non-blocking)
    const bollardMat = new THREE.MeshStandardMaterial({ color: 0xc97b2e, roughness: 0.56, metalness: 0.14 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xeee5d2, roughness: 0.45 });
    [
      [-5.2, 23.6], [5.2, 23.6],
      [-5.2, 19.6], [5.2, 19.6],
      [-5.2, 14.8], [5.2, 14.8],
    ].forEach(([bx, bz]) => {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.72, 10), bollardMat);
      b.position.set(bx, 0.36, bz);
      b.castShadow = false;
      staticWorldGroup.add(b);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.122, 0.14, 10), stripeMat);
      band.position.set(bx, 0.52, bz);
      staticWorldGroup.add(band);
    });

    // Merge all static compound walls, props, truck, watchtowers, frames & interior details by material
    batchGroupByMaterial(staticWorldGroup, undefined, { disposeSources: false, markStatic: true });
    this.scene.add(staticWorldGroup);

    // ---- Trees & Plants: Date Palms, Gnarled Acacia Trees, Agave Rosettes & Desert Grass Tufts ----
    this.swayingTrees = [];
    const palmSpecs: Array<[number, number, number, number, number]> = [
      // Flanking breach road approach (frames gate dramatically without blocking center LOS!)
      [-9.4, 21.8, 7.6, 0.8, 0.2],
      [9.6, 22.0, 7.9, -0.85, 0.25],
      [-15.2, 24.5, 8.2, 1.0, -0.35],
      [15.8, 23.8, 8.4, -0.8, -0.25],
      // Inside compound corners & courtyard flank (clearly visible past gate!)
      [-23.5, 13.8, 8.9, 1.05, -0.35],
      [23.8, 13.4, 8.6, -1.0, -0.3],
      [-35.8, -1.5, 9.4, 1.2, -0.4],
      [35.8, -3.6, 8.8, -1.1, -0.3],
      [-33.5, -24.5, 9.8, 0.95, 0.4],
      [31.5, -28.0, 8.9, -0.85, 0.5],
      // Horizon framing just behind north bunker walls
      [-18.5, -52.5, 10.6, 0.8, 0.6],
      [19.2, -53.2, 10.2, -0.95, 0.5],
    ];
    palmSpecs.forEach(([px, pz, h, lx, lz], idx) => {
      const tree = buildPalmTree(this.textures, h, lx, lz, idx * 1.13);
      tree.group.position.set(px, 0, pz);
      if (pz < -48 || Math.abs(px) > 42) {
        tree.group.traverse((obj) => {
          if (obj instanceof THREE.Mesh) obj.castShadow = false;
        });
      }
      this.scene.add(tree.group);
      this.swayingTrees.push(tree);
    });

    const acaciaSpecs: Array<[number, number, number]> = [
      [-13.2, 28.2, 0.98],
      [13.8, 28.8, 1.05],
      [-26.5, -18.5, 1.08],
      [27.2, -20.5, 1.04],
      [-32.5, -42.5, 1.2],
      [32.5, -41.5, 1.15],
      [-46.5, 4.5, 1.3],
      [46.8, -2.5, 1.25],
      [-45.0, -26.0, 1.15],
      [45.5, -28.5, 1.18],
    ];
    acaciaSpecs.forEach(([ax, az, sc], idx) => {
      const acacia = buildAcaciaTree(this.textures, sc, idx * 0.92);
      acacia.group.position.set(ax, 0, az);
      if (az < -40 || Math.abs(ax) > 42) {
        acacia.group.traverse((obj) => {
          if (obj instanceof THREE.Mesh) obj.castShadow = false;
        });
      }
      this.scene.add(acacia.group);
      this.swayingTrees.push(acacia);
    });

    // Desert Agave / Aloe Succulent Rosettes inside & outside compound edges
    const agaveSpots: Array<[number, number, number]> = [
      [-8.6, 20.4, 1.0], [8.8, 20.6, 0.95],
      [-13.0, 19.6, 1.15], [13.2, 19.8, 1.08],
      [-28.5, 15.8, 1.2], [28.2, 15.6, 1.15],
      [-35.5, 4.8, 1.1], [35.6, 6.2, 1.05],
      [-35.2, -16.8, 1.2], [35.0, -19.5, 1.12],
      [-15.2, -37.2, 1.0], [15.0, -37.8, 1.08],
      [-7.8, 25.4, 0.95], [8.0, 25.6, 0.92],
      [-22.4, -44.2, 1.18], [22.8, -44.5, 1.22],
    ];
    agaveSpots.forEach(([gx, gz, sc], idx) => {
      const plant = buildAgavePlant(sc, idx * 0.7);
      plant.position.set(gx, 0, gz);
      this.scene.add(plant);
    });

    // Multi-blade Desert Grass Clumps clustered naturally along walls, road & rocks (InstancedMesh)
    const tuftGeo = buildGrassClumpGeometry();
    const tuftMat = new THREE.MeshStandardMaterial({
      color: 0xa6a066,
      roughness: 0.92,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const tuftPoints: Array<[number, number, number]> = [];
    for (let i = 0; i < 130; i++) {
      let gx = 0;
      let gz = 0;
      if (i < 34) {
        // Along breach road edges
        const side = i % 2 === 0 ? -1 : 1;
        gx = side * (5.6 + (i % 5) * 1.1);
        gz = 19.5 + ((i * 3) % 14);
      } else if (i < 74) {
        // Along inside west & east perimeter wall base
        const side = i % 2 === 0 ? -1 : 1;
        gx = side * (36.8 - (i % 4) * 0.7);
        gz = -44 + ((i * 7) % 58);
      } else {
        // Outer compound desert perimeter ring
        const ang = ((i - 74) / 56) * Math.PI * 2;
        const dist = 44 + (i % 6) * 4.2;
        gx = Math.cos(ang) * dist;
        gz = Math.sin(ang) * dist - 8;
      }
      tuftPoints.push([gx, gz, 0.65 + (i % 5) * 0.22]);
    }
    const grassTufts = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftPoints.length);
    tuftPoints.forEach(([gx, gz, sc], idx) => {
      _v1.set(gx, 0, gz);
      _quat.setFromEuler(_euler.set((idx % 3 - 1) * 0.16, idx * 1.3, ((idx + 1) % 3 - 1) * 0.16));
      _scale.set(sc * 1.25, sc, sc * 1.25);
      _mat4.compose(_v1, _quat, _scale);
      grassTufts.setMatrixAt(idx, _mat4);
      _color.setHSL(0.16 + (idx % 4) * 0.025, 0.28, 0.34 + (idx % 3) * 0.05);
      grassTufts.setColorAt(idx, _color);
    });
    grassTufts.instanceMatrix.needsUpdate = true;
    if (grassTufts.instanceColor) grassTufts.instanceColor.needsUpdate = true;
    grassTufts.computeBoundingSphere();
    this.scene.add(grassTufts);

    // Natural Outer Perimeter: Displaced Sedimentary Sandstone Mesas & Distant Mountain Range
    const buildMesaGeometry = (topRadius: number, radSegs: number, heightSegs: number, cragAmp: number) => {
      const geo = new THREE.CylinderGeometry(topRadius, 1.0, 1.0, radSegs, heightSegs);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vy = pos.getY(i); // -0.5 .. +0.5
        const vz = pos.getZ(i);
        const r = Math.hypot(vx, vz);
        if (r < 0.001) continue;
        const ang = Math.atan2(vz, vx);
        const yNorm = vy + 0.5; // 0 base .. 1 crest
        // Layered sedimentary step terraces + angular canyon buttresses
        const stepShelf = Math.sin(yNorm * Math.PI * 5.5) * 0.075 * (1 - yNorm * 0.4);
        const flute =
          Math.sin(ang * 3 + yNorm * 1.4) * cragAmp +
          Math.cos(ang * 7 - yNorm * 2.2) * (cragAmp * 0.48) +
          Math.sin(ang * 11 + yNorm * 4.5) * (cragAmp * 0.2);
        // Slightly widen base skirt (talus fan) and pinch jagged ridge crest
        const talusFlare = Math.pow(1 - yNorm, 2.2) * 0.18;
        const scaleR = Math.max(0.18, 1 + stepShelf + flute + talusFlare);
        pos.setX(i, vx * scaleR);
        pos.setZ(i, vz * scaleR);
        // Subtle uneven ridge silhouette along top plateau
        if (yNorm > 0.85) {
          pos.setY(i, vy + (Math.sin(ang * 3) * 0.065 + Math.cos(ang * 5) * 0.035));
        }
      }
      geo.computeVertexNormals();
      return geo;
    };

    const rockGeo = buildMesaGeometry(0.42, 18, 7, 0.18);
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: rockAlbedo,
      normalMap: rockNormal,
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughness: 0.93,
      metalness: 0.03,
      flatShading: false,
    });
    const cliffCount = 52;
    const cliffs = new THREE.InstancedMesh(rockGeo, rockMat, cliffCount);
    cliffs.receiveShadow = true;
    for (let i = 0; i < cliffCount; i++) {
      const ang = (i / cliffCount) * Math.PI * 2;
      const dist = 76 + (i % 4) * 13 + Math.sin(i * 3.7) * 5;
      const sx = 13 + ((i * 7) % 16);
      const sy = 12 + ((i * 5) % 26);
      const sz = 11 + ((i * 9) % 15);
      _v1.set(Math.cos(ang) * dist, sy * 0.42, Math.sin(ang) * dist - 6);
      _quat.setFromEuler(_euler.set(0.03 * Math.sin(i), ang + i * 0.72, 0.03 * Math.cos(i)));
      _scale.set(sx, sy, sz);
      _mat4.compose(_v1, _quat, _scale);
      cliffs.setMatrixAt(i, _mat4);
      _color.setHSL(0.064 + (i % 4) * 0.008, 0.28, 0.62 + ((i * 11) % 8) * 0.032);
      cliffs.setColorAt(i, _color);
    }
    cliffs.instanceMatrix.needsUpdate = true;
    if (cliffs.instanceColor) cliffs.instanceColor.needsUpdate = true;
    cliffs.computeBoundingSphere();
    this.scene.add(cliffs);

    // Distant second atmospheric mountain ridge ring for vast desert horizon depth
    const ridgeGeo = buildMesaGeometry(0.28, 16, 5, 0.24);
    const ridgeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: rockAlbedo,
      normalMap: rockNormal,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughness: 0.96,
      metalness: 0.01,
    });
    const ridgeCount = 40;
    const distantPeaks = new THREE.InstancedMesh(ridgeGeo, ridgeMat, ridgeCount);
    for (let i = 0; i < ridgeCount; i++) {
      const ang = (i / ridgeCount) * Math.PI * 2 + 0.08;
      const dist = 136 + (i % 3) * 20 + Math.cos(i * 2.9) * 8;
      const sx = 28 + ((i * 13) % 24);
      const sy = 26 + ((i * 9) % 38);
      const sz = 20 + ((i * 11) % 18);
      _v1.set(Math.cos(ang) * dist, sy * 0.4, Math.sin(ang) * dist - 6);
      _quat.setFromEuler(_euler.set(0, ang + i * 0.9, 0));
      _scale.set(sx, sy, sz);
      _mat4.compose(_v1, _quat, _scale);
      distantPeaks.setMatrixAt(i, _mat4);
      // Aerial perspective dusty terracotta-slate tint blending seamlessly into horizon fog
      _color.setHSL(0.068 + (i % 3) * 0.018, 0.16, 0.56 + (i % 4) * 0.04);
      distantPeaks.setColorAt(i, _color);
    }
    distantPeaks.instanceMatrix.needsUpdate = true;
    if (distantPeaks.instanceColor) distantPeaks.instanceColor.needsUpdate = true;
    distantPeaks.computeBoundingSphere();
    this.scene.add(distantPeaks);

    // Arid Desert Shrubs around compound flanks (InstancedMesh)
    const bushGeo = new THREE.DodecahedronGeometry(0.65, 1);
    const bushMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.textures.canopyAlbedo,
      roughness: 0.9,
      metalness: 0.02,
    });
    const bushCount = 42;
    const bushes = new THREE.InstancedMesh(bushGeo, bushMat, bushCount);
    for (let i = 0; i < bushCount; i++) {
      const ang = (i / bushCount) * Math.PI * 2;
      const dist = 46 + (i % 5) * 5.2;
      const s = 0.72 + (i % 4) * 0.28;
      _v1.set(Math.cos(ang) * dist, 0.28 * s, Math.sin(ang) * dist - 8);
      _quat.setFromEuler(_euler.set(0, i * 1.1, 0));
      _scale.set(s * 1.25, s * 0.72, s * 1.05);
      _mat4.compose(_v1, _quat, _scale);
      bushes.setMatrixAt(i, _mat4);
      _color.setHSL(0.2 + (i % 3) * 0.02, 0.22, 0.62 + (i % 4) * 0.06);
      bushes.setColorAt(i, _color);
    }
    bushes.instanceMatrix.needsUpdate = true;
    if (bushes.instanceColor) bushes.instanceColor.needsUpdate = true;
    bushes.computeBoundingSphere();
    this.scene.add(bushes);

    // Subtle atmospheric drifting dust motes
    const dustCount = 130;
    const dustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3] = (Math.random() - 0.5) * 86;
      dustPos[i * 3 + 1] = 0.4 + Math.random() * 8.5;
      dustPos[i * 3 + 2] = (Math.random() - 0.5) * 86 - 6;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    this.plumeTex = createDustPuffTexture();
    const dustMat = new THREE.PointsMaterial({
      color: 0xf2dfc0,
      map: this.plumeTex,
      size: 0.34,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    this.scene.add(this.dustPoints);
  }

  private buildActors(): void {
    // Player operator with realistic ripstop camo textures
    this.playerRig = buildSoldierModel('player', this.textures.contactShadow, this.textures);
    this.playerRig.root.position.set(this.px, this.py, this.pz);
    this.scene.add(this.playerRig.root);

    // Desert tactical insertion 4x4 jeep (parks beside spawn after the drift opening cutscene)
    this.desertJeep = buildDesertJeepModel(this.textures.contactShadow);
    this.desertJeep.root.position.set(this.jeepParkedX, 0, this.jeepParkedZ);
    this.desertJeep.root.rotation.y = this.jeepParkedYaw;
    this.desertJeep.root.visible = false;
    this.scene.add(this.desertJeep.root);

    // Tactical MH-60 extraction helicopter & ground rotor downwash ring (victory cinematic)
    this.extractHeli = buildExtractionHelicopterModel(this.textures.contactShadow);
    this.extractHeli.root.visible = false;
    this.extractHeli.downdraftRing.visible = false;
    this.scene.add(this.extractHeli.root);
    this.scene.add(this.extractHeli.downdraftRing);

    // Player muzzle flash mesh
    this.muzzleFlashMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.18, 0),
      new THREE.MeshBasicMaterial({ color: 0xffd275, transparent: true, opacity: 0.92 })
    );
    this.muzzleFlashMesh.visible = false;
    this.playerRig.muzzlePoint.add(this.muzzleFlashMesh);

    this.spawnEnemies();
    this.spawnBarrels();
  }

  private spawnEnemies(): void {
    // Remove old enemies cleanly
    for (const e of this.enemies) {
      this.scene.remove(e.rig.root);
    }
    this.enemies = [];

    for (const spec of ENEMY_SPAWNS) {
      const cfg = ARCHETYPE_CONFIG[spec.archetype];
      const rig = buildSoldierModel(spec.archetype, this.textures.contactShadow, this.textures);
      rig.root.position.set(spec.x, spec.y, spec.z);
      rig.root.rotation.y = spec.yaw;
      this.scene.add(rig.root);

      this.enemies.push({
        id: spec.id,
        archetype: spec.archetype,
        label: cfg.label,
        rig,
        x: spec.x,
        y: spec.y,
        z: spec.z,
        vx: 0,
        vz: 0,
        yaw: spec.yaw,
        hp: cfg.maxHp,
        maxHp: cfg.maxHp,
        ghostHp: cfg.maxHp,
        radius: cfg.radius,
        height: cfg.height,
        headRadius: cfg.headRadius,
        dead: false,
        deathTime: 0,
        deathFallDirX: 0,
        deathFallDirZ: -1,
        alerted: false,
        detection: 0,
        unseenTimer: 0,
        patrolPoints: spec.patrolPoints,
        patrolIdx: 0,
        stateTimer: 1.5 + Math.random() * 2,
        fireCooldown: 0.8 + Math.random() * 0.8,
        windupTimer: 0,
        burstRemaining: 0,
        burstShotTimer: 0,
        hitFlashTimer: 0,
        stridePhase: Math.random() * Math.PI * 2,
        flankSign: Math.random() > 0.5 ? 1 : -1,
        hasToken: false,
        crouching: false,
        lastKnownPlayerX: spec.x,
        lastKnownPlayerZ: spec.z,
        homeCoverId: spec.homeCoverId,
      });
    }
  }

  private spawnBarrels(): void {
    for (const b of this.barrels) {
      this.scene.remove(b.mesh);
    }
    this.barrels = [];

    for (const spec of EXPLOSIVE_BARRELS) {
      const mesh = buildExplosiveBarrel(spec.radius, spec.height);
      mesh.position.set(spec.x, spec.y, spec.z);
      this.scene.add(mesh);
      this.barrels.push({
        id: spec.id,
        mesh,
        x: spec.x,
        y: spec.y,
        z: spec.z,
        radius: spec.radius,
        height: spec.height,
        hp: 40,
        exploded: false,
      });
    }
  }

  private buildEffectsPools(): void {
    // Pooled particle InstancedMesh
    const pGeo = new THREE.BoxGeometry(1, 1, 1);
    const pMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.frustumCulled = false;
    this.scene.add(this.particleMesh);

    this.particles = [];
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        size: 0.1,
        gravity: 9.8,
        color: 0xffffff,
      });
      _mat4.makeScale(0, 0, 0);
      this.particleMesh.setMatrixAt(i, _mat4);
      this.particleMesh.setColorAt(i, _color.setHex(0xffffff));
    }

    // Pooled tracer beams
    const tracerGeo = new THREE.CylinderGeometry(0.018, 0.018, 1, 5);
    tracerGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < MAX_TRACERS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd578,
        transparent: true,
        opacity: 0.85,
      });
      const mesh = new THREE.Mesh(tracerGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.tracers.push({ mesh, active: false, life: 0, maxLife: 0.12 });
    }

    // Pooled spinning metallic brass shell casings ejected on every gunshot
    const casingGeo = new THREE.CylinderGeometry(0.011, 0.012, 0.058, 6);
    casingGeo.rotateZ(Math.PI / 2);
    const casingMat = new THREE.MeshStandardMaterial({
      color: 0xe6be5c,
      metalness: 0.94,
      roughness: 0.22,
    });
    this.casingMesh = new THREE.InstancedMesh(casingGeo, casingMat, MAX_CASINGS);
    this.casingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.casingMesh.frustumCulled = false;
    this.scene.add(this.casingMesh);
    for (let i = 0; i < MAX_CASINGS; i++) {
      this.casings.push({
        active: false, x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0, avx: 0, avy: 0, avz: 0, life: 0,
      });
      _mat4.makeScale(0, 0, 0);
      this.casingMesh.setMatrixAt(i, _mat4);
    }

    // Pooled crisp bullet-hole / scorch impact decals stamped onto walls & ground
    this.decalTex = createBulletDecalTexture();
    this.decalGeo = new THREE.PlaneGeometry(0.24, 0.24);
    this.decalMat = new THREE.MeshBasicMaterial({
      map: this.decalTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    for (let i = 0; i < MAX_DECALS; i++) {
      const dm = new THREE.Mesh(this.decalGeo, this.decalMat);
      dm.visible = false;
      this.scene.add(dm);
      this.decals.push(dm);
    }

    // Pooled soft billowy dust plumes for helicopter rotor wash & explosions (reuses shared plumeTex)
    for (let i = 0; i < MAX_PLUMES; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.plumeTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      this.plumes.push({
        sprite, mat, active: false, x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0,
        life: 0, maxLife: 1, baseSize: 2, growSize: 6, peakOpacity: 0.45,
      });
    }

    // Dramatic slow-motion cinematic bullet mesh
    this.bulletGroup = new THREE.Group();
    const bulletBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.032, 0.038, 0.22, 10),
      new THREE.MeshStandardMaterial({ color: 0xe6b65c, metalness: 0.92, roughness: 0.18 })
    );
    bulletBody.rotation.x = Math.PI / 2;
    this.bulletGroup.add(bulletBody);

    const bulletTip = new THREE.Mesh(
      new THREE.ConeGeometry(0.032, 0.11, 10),
      new THREE.MeshStandardMaterial({ color: 0xffd87e, emissive: 0xffa833, emissiveIntensity: 1.4, metalness: 0.85, roughness: 0.16 })
    );
    bulletTip.rotation.x = -Math.PI / 2;
    bulletTip.position.z = -0.165;
    this.bulletGroup.add(bulletTip);

    const trailCone = new THREE.Mesh(
      new THREE.ConeGeometry(0.09, 1.35, 10, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0xffcf7a,
        transparent: true,
        opacity: 0.36,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    trailCone.rotation.x = Math.PI / 2;
    trailCone.position.z = 0.72;
    this.bulletGroup.add(trailCone);

    this.bulletGroup.visible = false;
    this.scene.add(this.bulletGroup);

    // Impact shockwave ring for kill-cam / explosions
    this.shockwaveRing = new THREE.Mesh(
      new THREE.RingGeometry(0.25, 0.36, 28),
      new THREE.MeshBasicMaterial({
        color: 0xffdca0,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.shockwaveRing.visible = false;
    this.scene.add(this.shockwaveRing);

    // Glowing parabolic trajectory arc for aiming a thrown enemy rifle
    const arcPositions = new Float32Array(21 * 3);
    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPositions, 3));
    const arcMat = new THREE.LineBasicMaterial({
      color: 0xffd25a,
      transparent: true,
      opacity: 0.95,
    });
    this.throwArcLine = new THREE.Line(arcGeo, arcMat);
    this.throwArcLine.frustumCulled = false;
    this.throwArcLine.visible = false;
    this.scene.add(this.throwArcLine);

    // Additive golden-amber slipstream ribbon trail behind a thrown rifle
    const trailPositions = new Float32Array(14 * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
    const trailMat = new THREE.LineBasicMaterial({
      color: 0xffb944,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.throwTrailLine = new THREE.Line(trailGeo, trailMat);
    this.throwTrailLine.frustumCulled = false;
    this.throwTrailLine.visible = false;
    this.scene.add(this.throwTrailLine);

    // Glowing magnetic lock target ring at end of throw trajectory
    this.throwReticle = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.62, 24),
      new THREE.MeshBasicMaterial({
        color: 0xffc842,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.throwReticle.visible = false;
    this.scene.add(this.throwReticle);

    // Holographic cyan portable cover preview (visible while holding/aiming wall button)
    this.shieldPreviewGroup = new THREE.Group();
    const previewBodyGeo = new THREE.BoxGeometry(3.2, 1.62, 0.24);
    this.shieldPreviewMat = new THREE.MeshBasicMaterial({
      color: 0x5ce1ff,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const previewBody = new THREE.Mesh(previewBodyGeo, this.shieldPreviewMat);
    previewBody.position.y = 0.81;
    this.shieldPreviewGroup.add(previewBody);

    const previewEdgesGeo = new THREE.EdgesGeometry(previewBodyGeo);
    this.shieldPreviewEdgesMat = new THREE.LineBasicMaterial({
      color: 0xcff8ff,
      transparent: true,
      opacity: 0.95,
    });
    const previewEdges = new THREE.LineSegments(previewEdgesGeo, this.shieldPreviewEdgesMat);
    previewEdges.position.y = 0.81;
    this.shieldPreviewGroup.add(previewEdges);

    // Subtle ground footprint anchor bar so placement spot reads crisply on sand & concrete
    this.shieldPreviewBaseMat = new THREE.MeshBasicMaterial({
      color: 0x7beeff,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const previewBase = new THREE.Mesh(new THREE.PlaneGeometry(3.38, 0.62), this.shieldPreviewBaseMat);
    previewBase.rotation.x = -Math.PI / 2;
    previewBase.position.y = 0.04;
    this.shieldPreviewGroup.add(previewBase);

    this.shieldPreviewGroup.visible = false;
    this.scene.add(this.shieldPreviewGroup);
  }

  private bindEvents(): void {
    const onResize = () => {
      if (this.disposed) return;
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.viewportW = w;
      this.viewportH = h;
      this.camera.aspect = w / Math.max(1, h);
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      if (this.composer) {
        this.composer.setPixelRatio(this.currentDpr);
        this.composer.setSize(w, h);
      }
      if (this.bloomPass) {
        this.bloomPass.resolution.set(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2)));
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      this.audio.unlock();

      if (e.code === 'KeyM' && !e.repeat) {
        this.toggleMute();
        return;
      }

      if (e.code === 'Escape' && this.aimingShield && !e.repeat) {
        this.cancelShieldAim();
        return;
      }

      if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
        if (this.phase === 'playing') this.pauseGame();
        else if (this.phase === 'paused') this.resumeGame();
        return;
      }

      if (this.phase === 'title') {
        if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) {
          this.startGame();
        }
        return;
      }

      if (this.phase !== 'playing') return;

      // Skip active extraction cinematic on Space/Enter after a brief beat
      if (this.extractActive && (e.code === 'Space' || e.code === 'Enter') && this.extractElapsed > 0.35 && !e.repeat) {
        this.skipExtract();
        return;
      }
      if (this.extractActive) return;

      // Skip active intro cutscene on Space/Enter after a brief beat
      if (this.introActive && (e.code === 'Space' || e.code === 'Enter') && this.introElapsed > 0.3 && !e.repeat) {
        this.skipIntro();
        return;
      }
      if (this.introActive) return;

      // Skip active kill-cam quickly on Space/Enter after brief beat
      if (this.killCam.active && (e.code === 'Space' || e.code === 'Enter') && this.killCam.elapsed > 0.35 && !e.repeat) {
        this.finishKillCam();
        return;
      }

      if (e.code === 'KeyR' && !e.repeat) {
        this.startReload();
      }
      if (e.code === 'KeyE' && !e.repeat) {
        if (this.canCurrentlyRevivePartner()) {
          // Hold E handled in updateCoopRuntime
        } else if (!this.hasThrowableGun && this.findNearestPickup()) {
          this.triggerPickupGun();
        } else {
          this.toggleCover();
        }
      }
      if (e.code === 'KeyC' && !e.repeat) {
        this.toggleCover();
      }
      if ((e.code === 'KeyX' || e.code === 'KeyZ' || e.code === 'ControlLeft') && !e.repeat) {
        this.toggleCrouch();
      }
      if (e.code === 'KeyV' && !e.repeat) {
        this.triggerDash();
      }
      if ((e.code === 'KeyG' || e.code === 'KeyB') && !e.repeat) {
        this.setShieldAiming(true);
      }
      if (e.code === 'Digit1' && !e.repeat) this.switchWeapon(this.primaryWeaponId);
      if (e.code === 'Digit2' && !e.repeat) this.switchWeapon(this.secondaryWeaponId);
      if (e.code === 'Tab') {
        e.preventDefault();
        if (!e.repeat) this.triggerSwitchWeapon();
      }
      if (e.code === 'KeyQ' && !e.repeat) {
        if (this.hasThrowableGun && !this.thrownProj.active) {
          this.setThrowAiming(true);
        } else {
          this.triggerSwitchWeapon();
        }
      }
      if (e.code === 'Space' && !e.repeat) {
        this.jumpBufferTimer = 0.14;
      }

      this.keys.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      if ((e.code === 'KeyG' || e.code === 'KeyB') && this.aimingShield) {
        this.setShieldAiming(false);
      }
      if (e.code === 'KeyQ' && this.aimingThrow) {
        this.setThrowAiming(false);
      }
      if (e.code === 'Space' && this.pvy > 2.2) {
        this.pvy *= 0.48; // Crisp variable jump cut
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (this.phase !== 'playing' || this.killCam.active) return;
      if (Math.abs(e.deltaY) > 4) {
        this.triggerSwitchWeapon();
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      this.audio.unlock();
      if (this.phase !== 'playing') return;
      if ((e.target as HTMLElement)?.closest('button, [data-touch-control="true"]')) return;

      if (this.extractActive) {
        if (this.extractElapsed > 0.35) {
          this.skipExtract();
        }
        return;
      }

      if (this.introActive) {
        if (this.introElapsed > 0.3) {
          this.skipIntro();
        }
        return;
      }

      if (this.killCam.active && this.killCam.elapsed > 0.35) {
        this.finishKillCam();
        return;
      }

      if (e.button === 0) {
        this.mouseDown = true;
        this.semiAutoLocked = false;
        // Request pointer lock only on fine-pointer desktop devices
        const isCoarse = window.matchMedia?.('(pointer: coarse)').matches;
        if (!isCoarse && !this.pointerLocked && this.renderer.domElement.requestPointerLock) {
          try {
            this.renderer.domElement.requestPointerLock();
          } catch {
            // Iframe/headless safe fallback
          }
        }
      } else if (e.button === 2) {
        this.rightMouseDown = true;
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) {
        this.mouseDown = false;
        this.semiAutoLocked = false;
      } else if (e.button === 2) {
        this.rightMouseDown = false;
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (this.phase !== 'playing' || this.killCam.active) return;
      // Eliminate ghost-touch synthetic compatibility mousemove events on mobile/touch devices
      if (!this.pointerLocked && (this.touchActive || window.matchMedia?.('(pointer: coarse)').matches)) {
        this.hasLastPointer = false;
        return;
      }
      const aimMult = this.isAiming() ? this.adsSensMult : 1.0;
      const sniperScale = this.isAiming() && this.weaponId === 'sniper' ? 0.65 : 1.0;
      const sens = (this.isAiming() ? 0.0040 : 0.0052) * this.lookSensMult * aimMult * sniperScale;

      if (this.pointerLocked) {
        const mx = clamp(e.movementX, -180, 180);
        const my = clamp(e.movementY, -180, 180);
        this.camYaw -= mx * sens;
        this.camPitch = clamp(this.camPitch - my * sens, -0.6, 0.48);
      } else {
        // Crisp unlocked desktop mouse look with re-entry spike guard
        if (!this.hasLastPointer) {
          this.lastPointerX = e.clientX;
          this.lastPointerY = e.clientY;
          this.hasLastPointer = true;
          return;
        }
        const rawDx = e.clientX - this.lastPointerX;
        const rawDy = e.clientY - this.lastPointerY;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        if (Math.hypot(rawDx, rawDy) > 220) {
          return;
        }
        const mapped = mapScreenDeltaToStage(rawDx, rawDy, this.landscapeRotated);
        const dx = clamp(mapped.dx, -140, 140);
        const dy = clamp(mapped.dy, -140, 140);
        this.camYaw -= dx * sens;
        this.camPitch = clamp(this.camPitch - dy * sens * 0.88, -0.6, 0.48);
      }
    };

    const onTouchStartGuard = () => {
      this.touchActive = true;
      this.hasLastPointer = false;
    };

    const onPointerDownGuard = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        this.touchActive = true;
        this.hasLastPointer = false;
      } else if (e.pointerType === 'mouse' && !window.matchMedia?.('(pointer: coarse)').matches) {
        this.touchActive = false;
      }
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onPointerLockChange = () => {
      this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
      this.emitHud();
    };

    const onBlur = () => {
      this.keys.clear();
      this.clearFireInputs();
      this.rightMouseDown = false;
      this.touchMoveX = 0;
      this.touchMoveY = 0;
      this.touchLookPendingYaw = 0;
      this.touchLookPendingPitch = 0;
      this.hasLastPointer = false;
    };

    const onVisibility = () => {
      if (document.hidden) onBlur();
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('touchstart', onTouchStartGuard, { passive: true });
    window.addEventListener('pointerdown', onPointerDownGuard, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    this.renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    this.resizeObserver = new ResizeObserver(onResize);
    this.resizeObserver.observe(this.container);

    this.boundHandlers.push(() => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('touchstart', onTouchStartGuard);
      window.removeEventListener('pointerdown', onPointerDownGuard);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      this.renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      this.resizeObserver?.disconnect();
    });
  }

  public startGame(playIntro = true): void {
    this.audio.unlock();
    this.audio.stopExtractionMusic();
    this.resetWorldState();
    this.phase = 'playing';
    document.body.dataset.state = 'playing';
    document.body.dataset.killcam = 'idle';
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.keys.clear();
    this.mouseDown = false;
    this.rightMouseDown = false;
    this.hasLastPointer = false;

    if (playIntro) {
      this.startIntroCutscene();
    } else {
      this.introActive = false;
      document.body.dataset.intro = 'idle';
      this.desertJeep.root.visible = true;
      this.desertJeep.root.position.set(this.jeepParkedX, 0, this.jeepParkedZ);
      this.desertJeep.root.rotation.y = this.jeepParkedYaw;
      this.desertJeep.bodyPivot.rotation.set(0, 0, 0);
      this.desertJeep.rightDoorPivot.rotation.y = 0;
      this.desertJeep.brakeGlowMat.emissiveIntensity = 0.25;
      this.desertJeep.strobeMat.emissiveIntensity = 0.4;
      this.desertJeep.beamGroup.visible = false;
      this.playerRig.root.visible = true;
    }
    this.emitHud();
  }

  public restartGame(): void {
    this.startGame(false);
  }

  public skipIntro(): void {
    if (!this.introActive) return;
    this.finishIntroCutscene();
  }

  public skipExtract(): void {
    if (!this.extractActive) return;
    this.finishExtractCutscene(true);
  }

  /** Launches the victory helicopter rope extraction cinematic immediately (used after kill-cam & preview URL). */
  public startExtractCutscene(startOffsetSec = 0): void {
    if (this.extractActive) return;
    document.exitPointerLock?.();
    this.audio.unlock();
    this.audio.stopJeepIntro();
    this.introActive = false;
    this.killCam.active = false;
    this.bulletGroup.visible = false;
    this.accentLight.intensity = 0;
    this.outcomePending = null;
    this.keys.clear();
    this.clearFireInputs();
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchLookPendingYaw = 0;
    this.touchLookPendingPitch = 0;
    this.rightMouseDown = false;
    this.phase = 'playing';
    document.body.dataset.state = 'playing';
    document.body.dataset.killcam = 'idle';
    document.body.dataset.extract = 'active';

    this.extractActive = true;
    this.extractElapsed = clamp(startOffsetSec, 0, EXTRACT_BEAT_DROP_SEC - 0.05);
    this.extractDustAccum = 0;
    this.extractFlashFade = 0;
    this.extractMusicStarted = startOffsetSec <= 0.05;
    if (this.extractMusicStarted) {
      this.audio.playExtractionMusic();
    }
    this.audio.startHelicopterRotor();

    // Save original rifle transform on player rig so slinging/restoring is spotless
    if (!this.extractGunSaved) {
      this.extractGunOrigPos.copy(this.playerRig.gunGroup.position);
      this.extractGunOrigRot.copy(this.playerRig.gunGroup.rotation);
      this.extractGunSaved = true;
    }

    // Place operator west-south on the painted H ready to sprint parallel with the incoming fly-by pass
    const lzX = COMPOUND_HELIPAD.x;
    const lzZ = COMPOUND_HELIPAD.z;
    this.extractPlayerStartX = lzX - 4.8;
    this.extractPlayerStartZ = lzZ + 2.4;
    this.px = this.extractPlayerStartX;
    this.py = 0;
    this.pz = this.extractPlayerStartZ;
    this.playerYaw = -Math.PI * 0.45;
    this.playerRig.root.visible = true;
    this.playerRig.root.position.set(this.px, 0, this.pz);
    this.playerRig.root.rotation.set(0, this.playerYaw, 0);
    this.playerRig.bodyPivot.position.set(0, 0, 0);
    this.playerRig.bodyPivot.rotation.set(0, 0, 0);
    this.playerRig.torsoGroup.rotation.set(0, 0, 0);
    this.playerRig.headGroup.rotation.set(0, 0, 0);
    this.playerRig.leftLeg.rotation.set(0, 0, 0);
    this.playerRig.leftKnee.rotation.set(0, 0, 0);
    this.playerRig.rightLeg.rotation.set(0, 0, 0);
    this.playerRig.rightKnee.rotation.set(0, 0, 0);
    this.playerRig.rightArm.rotation.set(0.25, 0, 0);
    this.playerRig.rightElbow.rotation.set(0, 0, 0);
    this.playerRig.leftArm.rotation.set(0.22, 0, 0);
    this.playerRig.leftElbow.rotation.set(0, 0, 0);
    this.setRigFlash(this.playerRig, null);

    // Reveal helicopter charging continuously in from NW canyon crest (never hovers or stops!)
    this.extractHeli.root.visible = true;
    this.extractHeli.root.position.set(lzX - 23.0, 18.45, lzZ - 4.6);
    this.extractHeli.root.rotation.y = -1.35;
    this.extractHeli.ropePivot.visible = false;
    this.extractHeli.searchlightGroup.visible = true;
    this.extractHeli.downdraftRing.visible = true;
    this.extractHeli.downdraftRing.position.set(lzX, 0.09, lzZ);
    this.extractHeli.downdraftMat.opacity = 0;

    // Immediately step one frame so the opening shot is crisp & exact even when jumped via startOffsetSec
    this.updateExtractCutscene(0);
    this.renderFrame();
    this.emitHud();
  }

  private resetExtractVisuals(): void {
    this.extractActive = false;
    this.extractElapsed = 0;
    this.extractMusicStarted = false;
    this.audio.stopHelicopterRotor();
    document.body.dataset.extract = 'idle';
    if (this.extractHeli) {
      this.extractHeli.root.visible = false;
      this.extractHeli.ropePivot.visible = false;
      this.extractHeli.downdraftRing.visible = false;
      this.extractHeli.downdraftMat.opacity = 0;
      for (const seg of this.extractHeli.ropeSegments) {
        seg.rotation.set(0, 0, 0);
      }
    }
    for (const pl of this.plumes) {
      pl.active = false;
      pl.sprite.visible = false;
    }
    this.plumeAccum = 0;
    if (this.playerRig.gunGroup.parent !== this.playerRig.rightArm) {
      this.playerRig.rightArm.add(this.playerRig.gunGroup);
    }
    if (this.extractGunSaved) {
      this.playerRig.gunGroup.position.copy(this.extractGunOrigPos);
      this.playerRig.gunGroup.rotation.copy(this.extractGunOrigRot);
    }
    this.playerRig.root.rotation.set(0, this.playerYaw, 0);
    this.playerRig.bodyPivot.position.set(0, 0, 0);
    this.playerRig.bodyPivot.rotation.set(0, 0, 0);
    this.playerRig.rightArm.rotation.set(0, 0, 0);
    this.playerRig.rightElbow.rotation.set(0, 0, 0);
    this.playerRig.leftArm.rotation.set(0, 0, 0);
    this.playerRig.leftElbow.rotation.set(0, 0, 0);
    this.playerRig.leftLeg.rotation.set(0, 0, 0);
    this.playerRig.leftKnee.rotation.set(0, 0, 0);
    this.playerRig.rightLeg.rotation.set(0, 0, 0);
    this.playerRig.rightKnee.rotation.set(0, 0, 0);
    this.playerRig.torsoGroup.rotation.set(0, 0, 0);
    this.playerRig.headGroup.rotation.set(0, 0, 0);
  }

  private setExtractFlashOpacity(opacity: number): void {
    const el = this.domHooks.extractFlashEl;
    if (!el) return;
    const clamped = clamp(opacity, 0, 1);
    el.style.opacity = clamped.toFixed(3);
  }

  private finishExtractCutscene(stopMusic: boolean): void {
    if (!this.extractActive) return;
    if (stopMusic) {
      this.audio.stopExtractionMusic();
      this.extractFlashFade = 0;
      this.setExtractFlashOpacity(0);
    } else {
      // Peak golden-white beat-drop flash dissolves smoothly over the opening home screen!
      this.extractFlashFade = 1.0;
      this.setExtractFlashOpacity(1.0);
    }
    this.resetExtractVisuals();
    this.resetWorldState();
    this.phase = 'title';
    document.body.dataset.state = 'title';
    document.body.dataset.killcam = 'idle';
    document.body.dataset.extract = 'idle';
    this.emitHud();
  }

  private updateExtractCutscene(realDt: number): void {
    // Sync timeline directly to the actual song playback clock for frame-accurate beat drop!
    const musicTime = this.extractMusicStarted ? this.audio.getExtractionMusicTime() : null;
    if (musicTime !== null && musicTime > 0.02) {
      // Blend lightly with wall-clock fallback so motion stays 90fps silky even if media currentTime steps in 20ms chunks
      this.extractElapsed = lerp(this.extractElapsed + realDt, musicTime, 0.35);
    } else {
      this.extractElapsed += realDt;
    }

    const t = this.extractElapsed;
    const s = sampleExtractTimeline(t);

    if (s.reachedDrop) {
      this.finishExtractCutscene(false);
      return;
    }

    const lzX = COMPOUND_HELIPAD.x;
    const lzZ = COMPOUND_HELIPAD.z;
    // Exact monotonic fly-by parameter where the moving pickup occurs over helipad center (y = 10.65m)
    const uPickup = 0.72 * (5.65 / EXTRACT_BEAT_DROP_SEC);
    const evalPath = (u: number) => {
      const p = u - uPickup;
      const dyDip = u < uPickup ? (uPickup - u) / uPickup : 0;
      const dyClimb = u > uPickup ? (u - uPickup) / (1 - uPickup) : 0;
      return {
        x: lzX + p * 68.0,
        y: 10.65 + dyDip * dyDip * 7.8 + Math.pow(dyClimb, 1.18) * 27.5,
        z: lzZ - 84.0 * p * p - 14.0 * p,
      };
    };

    const u = s.flybyProgress;
    const posNow = evalPath(u);
    const posAhead = evalPath(Math.min(1, u + 0.015));
    const heliX = posNow.x;
    const heliY = posNow.y + Math.sin(t * 4.1) * 0.11;
    const heliZ = posNow.z;

    // Orient helicopter nose directly along its continuous velocity tangent so open RIGHT troop bay faces SOUTH toward camera!
    const vx = posAhead.x - posNow.x;
    const vz = posAhead.z - posNow.z;
    const heliYaw = Math.atan2(-vx, -vz);
    const fwdX = -Math.sin(heliYaw);
    const fwdZ = -Math.cos(heliYaw);
    const rightX = Math.cos(heliYaw);
    const rightZ = -Math.sin(heliYaw);

    // 1. Spin main & tail rotors rapidly + pulse navigation/anti-collision beacons
    this.extractRotorAngle += realDt * 36;
    this.extractHeli.mainRotor.rotation.y = this.extractRotorAngle;
    this.extractHeli.tailRotor.rotation.x = this.extractRotorAngle * 2.5;
    this.extractHeli.mainRotorBlurMat.opacity = 0.74 + Math.sin(t * 28) * 0.06;

    const beaconPulse = Math.sin(t * 15) > 0.35 ? 4.8 : 0.28;
    this.extractHeli.beaconMat.emissiveIntensity = beaconPulse;
    this.extractHeli.navRedMat.emissiveIntensity = 2.2 + Math.sin(t * 9) * 0.8;
    this.extractHeli.navGreenMat.emissiveIntensity = 2.2 + Math.cos(t * 9) * 0.8;

    // Update speaker-safe rotor chop intensity (roaring louder through the low fly-by pass)
    const rotorSoundK = clamp(0.28 + s.downdraft * 0.62 - s.chopperAscent * 0.18, 0.18, 0.92);
    this.audio.updateHelicopterRotor(rotorSoundK);

    // 2. Apply continuous flight position & banked forward-thrust attitude (never stops!)
    this.extractHeli.root.position.set(heliX, heliY, heliZ);
    this.extractHeli.root.rotation.y = heliYaw;
    this.extractHeli.bodyTiltPivot.rotation.set(s.chopperPitch, 0, s.chopperBank);

    // 3. Articulated fast-rope extension with realistic backward slipstream trail
    this.extractHeli.ropePivot.visible = s.ropeDrop > 0.02;
    const ropeScaleY = Math.max(0.05, s.ropeDrop);
    this.extractHeli.ropePivot.scale.set(1, ropeScaleY, 1);
    const trailLag = 0.038 + s.chopperAscent * 0.055;
    const swayAmt = 0.032 + s.chopperAscent * 0.065;
    for (let i = 0; i < this.extractHeli.ropeSegments.length; i++) {
      const seg = this.extractHeli.ropeSegments[i];
      const w = (i + 1) / this.extractHeli.ropeSegments.length;
      // Negative X rotation trails downward rope backward toward helicopter tail (+Z) in local flight frame
      seg.rotation.x = -trailLag * w + Math.cos(t * 2.8 - i * 0.3) * swayAmt * 0.45 * w;
      seg.rotation.z = Math.sin(t * 3.6 - i * 0.35) * swayAmt * w;
    }
    this.extractHeli.root.updateMatrixWorld(true);
    this.extractHeli.ropeGrabAnchor.getWorldPosition(this.extractRopeAnchorWorld);

    // 4. Sweeping ground rotor downwash ring following the moving chopper overhead
    this.extractHeli.downdraftRing.position.set(heliX, 0.09, heliZ);
    this.extractHeli.downdraftMat.opacity = s.downdraft * 0.56;
    const ringScale = 0.8 + Math.sin(t * 5.6) * 0.08 + s.downdraft * 0.62;
    this.extractHeli.downdraftRing.scale.set(ringScale, ringScale, 1);
    this.extractHeli.downdraftRing.rotation.z = t * 0.52;
    if (s.downdraft > 0.15) {
      this.extractDustAccum += realDt;
      while (this.extractDustAccum >= 0.042) {
        this.extractDustAccum -= 0.042;
        const ang = Math.random() * Math.PI * 2;
        const r = 3.8 + Math.random() * 2.6;
        const sp = 5.4 + s.downdraft * 6.2;
        this.spawnSingleParticle(
          heliX + Math.cos(ang) * r,
          0.16 + Math.random() * 0.28,
          heliZ + Math.sin(ang) * r,
          Math.cos(ang) * sp - fwdX * 2.4,
          0.5 + Math.random() * 1.4,
          Math.sin(ang) * sp - fwdZ * 2.4,
          0.65 + Math.random() * 0.4,
          0.14 + Math.random() * 0.12,
          0.26 * s.downdraft,
          0xdab680
        );
      }
      // Billowing desert rotor-wash dust clouds surging outward beneath the moving chopper
      this.plumeAccum += realDt;
      while (this.plumeAccum >= 0.085) {
        this.plumeAccum -= 0.085;
        const ang = Math.random() * Math.PI * 2;
        const r = 2.6 + Math.random() * 2.4;
        const outSp = 4.6 + s.downdraft * 5.2;
        this.spawnDustPlume(
          heliX + Math.cos(ang) * r,
          0.55 + Math.random() * 0.45,
          heliZ + Math.sin(ang) * r,
          Math.cos(ang) * outSp - fwdX * 1.6,
          0.65 + Math.random() * 0.95,
          Math.sin(ang) * outSp - fwdZ * 1.6,
          1.45 + Math.random() * 0.65,
          2.6,
          8.4,
          0.28 + s.downdraft * 0.2
        );
      }
    }
    this.updateDustPlumes(realDt);

    // 5. Operator choreography: spot incoming chopper -> sprint parallel with moving rope -> leap & grab mid-motion!
    if (!s.playerGrabbed) {
      if (this.playerRig.gunGroup.parent !== this.playerRig.rightArm) {
        this.playerRig.rightArm.add(this.playerRig.gunGroup);
        if (this.extractGunSaved) {
          this.playerRig.gunGroup.position.copy(this.extractGunOrigPos);
          this.playerRig.gunGroup.rotation.copy(this.extractGunOrigRot);
        }
      }
      const targetX = this.extractRopeAnchorWorld.x;
      const targetZ = this.extractRopeAnchorWorld.z;
      const pxNow = lerp(this.extractPlayerStartX, targetX, s.playerRun);
      const pzNow = lerp(this.extractPlayerStartZ, targetZ, s.playerRun);
      // Seamless leap meeting exact grab height (2.44 - 1.86 = 0.58m) at t = 5.65s!
      const jumpT = clamp((t - 5.18) / 0.47, 0, 1);
      const jumpY = Math.sin(jumpT * Math.PI * 0.5) * 0.58;
      this.playerRig.root.position.set(pxNow, jumpY, pzNow);

      if (s.playerRun > 0.01) {
        const runYaw = Math.atan2(-(targetX - pxNow + fwdX * 2.5), -(targetZ - pzNow + fwdZ * 2.5));
        this.playerRig.root.rotation.set(0, dampAngle(this.playerRig.root.rotation.y, runYaw, 10, realDt), 0);
        const stride = t * 15.5;
        const amp = 0.85 * (1 - jumpT * 0.35);
        this.playerRig.leftLeg.rotation.x = Math.sin(stride) * amp;
        this.playerRig.rightLeg.rotation.x = -Math.sin(stride) * amp;
        this.playerRig.leftKnee.rotation.x = Math.max(0, -Math.sin(stride)) * 0.78;
        this.playerRig.rightKnee.rotation.x = Math.max(0, Math.sin(stride)) * 0.78;
        this.playerRig.torsoGroup.rotation.x = -0.24;
        this.playerRig.rightArm.rotation.set(lerp(-0.25, 2.02, jumpT), lerp(0, 0.38, jumpT), 0);
        this.playerRig.leftArm.rotation.set(lerp(0.25, 1.9, jumpT), lerp(0, 0.16, jumpT), 0);
        this.playerRig.rightElbow.rotation.set(0, 0, 0);
        this.playerRig.leftElbow.rotation.set(0, 0, 0);
        this.playerRig.headGroup.rotation.x = 0.25;
      } else {
        // Heroic victory stance tracking the oncoming roaring helicopter
        const lookYaw = Math.atan2(-(heliX - pxNow), -(heliZ - pzNow));
        this.playerRig.root.rotation.set(0, dampAngle(this.playerRig.root.rotation.y, lookYaw, 6, realDt), 0);
        this.playerRig.headGroup.rotation.x = 0.38;
        this.playerRig.torsoGroup.rotation.x = Math.sin(t * 2.2) * 0.025;
        this.playerRig.rightArm.rotation.set(0.32, 0, 0);
        this.playerRig.leftArm.rotation.set(0.24, 0, 0);
      }
    } else {
      // Pivot & swing the operator cleanly around his gloved hands so they stay 0.000mm locked on the gold carabiner!
      const hangPitch = 0.16 + s.chopperAscent * 0.22;
      const swingX = Math.sin(t * 4.2) * (0.08 + s.chopperAscent * 0.1) + hangPitch;
      const swingZ = Math.cos(t * 3.1) * (0.06 + s.chopperAscent * 0.08);
      this.playerRig.root.rotation.set(swingX, heliYaw + Math.PI * 0.08, swingZ);

      // Keep torso upright relative to root (entire wind lag swings cleanly from the hands!)
      this.playerRig.torsoGroup.rotation.set(0, 0, 0);
      this.playerRig.headGroup.rotation.set(0.14 + Math.sin(t * 1.9) * 0.04, Math.sin(t * 1.1) * 0.05, 0);

      // Exact stacked-hands midpoint in root local space rotated by root quaternion
      this.extractHandOffset.set(0.02, 1.86, 0.004).applyQuaternion(this.playerRig.root.quaternion);
      this.playerRig.root.position.set(
        this.extractRopeAnchorWorld.x - this.extractHandOffset.x,
        this.extractRopeAnchorWorld.y - this.extractHandOffset.y,
        this.extractRopeAnchorWorld.z - this.extractHandOffset.z
      );

      // Reparent rifle cleanly onto torsoGroup slung diagonally across assault pack while hands grip overhead
      if (this.playerRig.gunGroup.parent !== this.playerRig.torsoGroup) {
        this.playerRig.torsoGroup.add(this.playerRig.gunGroup);
      }
      this.playerRig.gunGroup.position.set(-0.08, 0.36, 0.27);
      this.playerRig.gunGroup.rotation.set(-1.32, 0.28, -0.68);

      // Both gloved hands raised straight UP overhead gripping the gold carabiner ring & knot!
      this.playerRig.rightArm.rotation.set(2.02, 0.38, 0);
      this.playerRig.leftArm.rotation.set(1.9, 0.16, 0);
      this.playerRig.rightElbow.rotation.set(0, 0, 0);
      this.playerRig.leftElbow.rotation.set(0, 0, 0);

      // Legs trailing dynamically backward into rushing wind
      const kick = Math.sin(t * 7.2) * (0.14 + s.chopperAscent * 0.14);
      this.playerRig.leftLeg.rotation.set(0.24 + kick, 0, 0.06);
      this.playerRig.rightLeg.rotation.set(0.14 - kick * 0.85, 0, -0.06);
      this.playerRig.leftKnee.rotation.set(0.45, 0, 0);
      this.playerRig.rightKnee.rotation.set(0.58, 0, 0);
    }

    // 6. 5-Shot Hollywood camera choreography:
    //    Shot 1: Helicopter nose close-up charging straight in
    //    Shot 2: Continuous non-stop low fly-by & trailing rope drop
    //    Shot 3: Mid-motion leap & grab close-up
    //    Shot 4: Wide airborne escape climb
    //    Shot 5: Full round 360° cinematic close-up orbiting the dangling operator into the beat drop!
    const shake = s.downdraft * 0.065 + s.chopperAscent * 0.045;
    // Organic multi-frequency Steadicam oscillation eliminates choppy frame-to-frame random jitter
    const sx = (Math.sin(t * 17.3) * 0.6 + Math.sin(t * 29.7) * 0.4) * shake * 0.55;
    const sy = (Math.cos(t * 14.9) * 0.6 + Math.sin(t * 23.1) * 0.4) * shake * 0.55;

    let camPosX = 0, camPosY = 0, camPosZ = 0;
    let lookX = 0, lookY = 0, lookZ = 0;
    let targetFov = 58;

    const charX = this.playerRig.root.position.x;
    const charY = this.playerRig.root.position.y;
    const charZ = this.playerRig.root.position.z;

    if (t < 2.9) {
      // Shot 1: Dramatic tight CLOSE-UP tracking right ahead-starboard of the screaming MH-60 nose!
      const k = clamp(t / 2.9, 0, 1);
      const distFwd = lerp(9.4, 6.8, k);
      const distSide = lerp(4.2, 3.3, k);
      camPosX = heliX + fwdX * distFwd + rightX * distSide;
      camPosY = heliY + lerp(-1.25, -0.65, k);
      camPosZ = heliZ + fwdZ * distFwd + rightZ * distSide;
      lookX = heliX + fwdX * 0.4;
      lookY = heliY - 0.15;
      lookZ = heliZ + fwdZ * 0.4;
      targetFov = lerp(56, 50, k);
    } else if (t < 5.1) {
      // Shot 2: Clear low fly-by tracking shot (east of west palm canopy) — FULL chopper + trailing rope + running operator!
      const k = clamp((t - 2.9) / 2.2, 0, 1);
      camPosX = lerp(lzX - 1.2, lzX + 3.6, k);
      camPosY = lerp(5.4, 4.4, k);
      camPosZ = lerp(lzZ + 11.4, lzZ + 9.4, k);
      lookX = heliX * 0.68 + charX * 0.32;
      lookY = heliY * 0.7 + (charY + 1.2) * 0.3;
      lookZ = heliZ * 0.68 + charZ * 0.32;
      targetFov = 72;
    } else if (t < 6.4) {
      // Shot 3: Tight dynamic tracking shot right beside operator sprinting, leaping & grabbing moving rope!
      const k = clamp((t - 5.1) / 1.3, 0, 1);
      camPosX = charX + lerp(3.4, 4.4, k);
      camPosY = charY + lerp(1.7, 2.0, k);
      camPosZ = charZ + lerp(4.8, 4.6, k);
      lookX = charX;
      lookY = charY + 1.45;
      lookZ = charZ;
      targetFov = lerp(54, 50, k);
    } else if (t < 8.0) {
      // Shot 4: Exhilarating wide climb-out shot watching the banking MH-60 & dangling operator soar away!
      const k = clamp((t - 6.4) / 1.6, 0, 1);
      const ease = k * k * (3 - 2 * k);
      camPosX = lerp(charX + 4.4, charX - 3.6, ease);
      camPosY = lerp(charY + 2.0, charY + 0.6, ease);
      camPosZ = lerp(charZ + 4.6, charZ + 11.2, ease);
      lookX = heliX * 0.55 + charX * 0.45;
      lookY = heliY * 0.5 + (charY + 1.2) * 0.5;
      lookZ = heliZ * 0.55 + charZ * 0.45;
      targetFov = lerp(50, 62, ease);
    } else {
      // Shot 5: Full ROUND 360° cinematic close-up orbiting high around the airborne operator against open canyon sky!
      const k = s.characterOrbit;
      const blendIn = clamp((t - 8.0) / 0.45, 0, 1);
      const easeIn = blendIn * blendIn * (3 - 2 * blendIn);
      const orbAngle = lerp(-0.32, -0.32 + Math.PI * 1.94, k);
      const orbRadius = lerp(3.55, 2.75, k);
      const orbCamX = charX + Math.sin(orbAngle) * orbRadius;
      const orbCamY = charY + 1.62 + lerp(-0.12, 0.34, Math.sin(k * Math.PI));
      const orbCamZ = charZ + Math.cos(orbAngle) * orbRadius;

      const exitX = charX - 3.6;
      const exitY = charY + 0.6;
      const exitZ = charZ + 11.2;

      camPosX = lerp(exitX, orbCamX, easeIn);
      camPosY = lerp(exitY, orbCamY, easeIn);
      camPosZ = lerp(exitZ, orbCamZ, easeIn);
      lookX = charX;
      lookY = charY + 1.44;
      lookZ = charZ;
      targetFov = lerp(62, 46, easeIn * 0.6 + k * 0.4);
    }

    this.camera.position.set(camPosX + sx, camPosY + sy, camPosZ);
    this.camera.lookAt(lookX, lookY, lookZ);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = damp(this.camera.fov, targetFov, 7, realDt);
      this.camera.updateProjectionMatrix();
    }

    // 7. Drive golden beat-drop flare directly via DOM ref (zero React re-render overhead!)
    this.setExtractFlashOpacity(s.flashAlpha);
  }

  private startIntroCutscene(): void {
    this.introActive = true;
    this.introElapsed = 0;
    this.introDustAccum = 0;
    this.introSkidAccum = 0;
    this.introWheelAngle = 0;
    this.introDoorOpened = false;
    this.clearIntroSkidMarks();
    document.body.dataset.intro = 'active';

    // Hide player inside jeep until passenger door opens
    this.playerRig.root.visible = false;
    this.playerRig.root.position.set(this.px, this.py, this.pz);
    this.playerRig.root.rotation.y = this.playerYaw;
    this.playerRig.bodyPivot.position.y = 0;
    this.playerRig.bodyPivot.rotation.set(0, 0, 0);

    // Reset jeep to southwest desert approach with blazing headlights & pulsing amber beacons
    this.desertJeep.root.visible = true;
    this.desertJeep.root.position.set(-28, 0, 41);
    this.desertJeep.root.rotation.y = -1.08;
    this.desertJeep.bodyPivot.rotation.set(0, 0, 0);
    this.desertJeep.rightDoorPivot.rotation.y = 0;
    this.desertJeep.brakeGlowMat.emissiveIntensity = 0.3;
    this.desertJeep.strobeMat.emissiveIntensity = 2.8;
    this.desertJeep.beamGroup.visible = true;

    // Frame the opening low hero ground-skim shot immediately so the first frame is dramatic
    const initPose = this.sampleJeepPath(0);
    this.camera.fov = 68;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(-20.5, 1.15, 44.8);
    this.camera.lookAt(initPose.x + 2.2, 1.25, initPose.z - 4.0);
    this.renderFrame();

    this.audio.playJeepIntro();
  }

  private clearIntroSkidMarks(): void {
    for (let i = 0; i < this.introSkidMarks.length; i++) {
      this.scene.remove(this.introSkidMarks[i]);
    }
    this.introSkidMarks = [];
  }

  private spawnSkidMark(x: number, z: number, yaw: number): void {
    if (this.introSkidMarks.length >= 64) return;
    if (!this.introSkidGeo) {
      this.introSkidGeo = new THREE.PlaneGeometry(0.32, 0.92);
      this.introSkidGeo.rotateX(-Math.PI / 2);
    }
    if (!this.introSkidMat) {
      this.introSkidMat = new THREE.MeshBasicMaterial({
        color: 0x161412,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      });
    }
    const m = new THREE.Mesh(this.introSkidGeo, this.introSkidMat);
    m.position.set(x, 0.032, z);
    m.rotation.y = yaw;
    this.scene.add(m);
    this.introSkidMarks.push(m);
  }

  private finishIntroCutscene(): void {
    this.introActive = false;
    this.introElapsed = this.introDuration;
    this.audio.stopJeepIntro();
    document.body.dataset.intro = 'idle';

    // Park jeep cleanly beside spawn as environmental storytelling
    this.desertJeep.root.visible = true;
    this.desertJeep.root.position.set(this.jeepParkedX, 0, this.jeepParkedZ);
    this.desertJeep.root.rotation.y = this.jeepParkedYaw;
    this.desertJeep.bodyPivot.rotation.set(0, 0, 0);
    this.desertJeep.rightDoorPivot.rotation.y = 0.42;
    this.desertJeep.brakeGlowMat.emissiveIntensity = 0.25;
    this.desertJeep.strobeMat.emissiveIntensity = 0.6;
    this.desertJeep.beamGroup.visible = false;
    for (const pivot of this.desertJeep.frontSteerPivots) {
      pivot.rotation.y = 0;
    }

    // Place operator flush at PLAYER_SPAWN facing the enemy compound gate
    this.px = PLAYER_SPAWN.x;
    this.py = PLAYER_SPAWN.y;
    this.pz = PLAYER_SPAWN.z;
    this.playerYaw = PLAYER_SPAWN.yaw;
    this.camYaw = PLAYER_SPAWN.yaw;
    this.camPitch = -0.09;
    this.playerRig.root.visible = true;
    this.playerRig.root.position.set(this.px, this.py, this.pz);
    this.playerRig.root.rotation.y = this.playerYaw;
    this.playerRig.bodyPivot.position.y = 0;
    this.playerRig.bodyPivot.rotation.set(0, 0, 0);
    this.playerRig.leftLeg.rotation.set(0, 0, 0);
    this.playerRig.leftKnee.rotation.set(0, 0, 0);
    this.playerRig.rightLeg.rotation.set(0, 0, 0);
    this.playerRig.rightKnee.rotation.set(0, 0, 0);
    this.playerRig.rightArm.rotation.set(0, 0, 0);
    this.playerRig.rightElbow.rotation.set(0, 0, 0);
    this.playerRig.leftArm.rotation.set(0, 0, 0);
    this.playerRig.leftElbow.rotation.set(0, 0, 0);
    this.playerRig.torsoGroup.rotation.set(0, 0, 0);
    this.playerRig.headGroup.rotation.set(0, 0, 0);

    // Snap camera directly into live TPP position with zero jolt or stale intro frame
    this.currentCamPos.set(this.px + 0.78, 1.88 + 0.28, this.pz + 3.1);
    this.currentCamLook.set(this.px, 1.45, this.pz - 14);
    this.camera.fov = 58;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentCamLook);
    this.renderFrame();

    this.keys.clear();
    this.clearFireInputs();
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.emitHud();
  }

  private sampleJeepPath(tRaw: number): {
    x: number;
    z: number;
    yaw: number;
    speed: number;
    steer: number;
    roll: number;
    pitch: number;
    drifting: boolean;
    braking: boolean;
  } {
    // 0 -> 1.85s: aggressive high-speed desert charge; 1.85 -> 3.35s: dramatic whip J-slide & brake; 3.35+ parked
    if (tRaw >= 3.35) {
      return {
        x: this.jeepParkedX,
        z: this.jeepParkedZ,
        yaw: this.jeepParkedYaw,
        speed: 0,
        steer: 0,
        roll: 0,
        pitch: 0,
        drifting: false,
        braking: true,
      };
    }

    const moveT = clamp(tRaw / 3.35, 0, 1);
    const ease = 1 - Math.pow(1 - moveT, 2.65);

    // Quadratic Bezier sweeping aggressively in from southwest desert (-28, 41) curving across the gate road
    const p0x = -28.0;
    const p0z = 41.0;
    const p1x = -7.6;
    const p1z = 36.8;
    const p2x = this.jeepParkedX;
    const p2z = this.jeepParkedZ;

    const u = 1 - ease;
    const x = u * u * p0x + 2 * u * ease * p1x + ease * ease * p2x;
    const z = u * u * p0z + 2 * u * ease * p1z + ease * ease * p2z;

    const dx = 2 * u * (p1x - p0x) + 2 * ease * (p2x - p1x);
    const dz = 2 * u * (p1z - p0z) + 2 * ease * (p2z - p1z);
    const travelYaw = Math.atan2(-dx, -dz);

    // Signature handbrake J-slide drift whip (tail kicks wide right between 1.72s and 3.30s!)
    let slip = 0;
    let steer = 0;
    let roll = 0;
    let pitch = 0;
    const drifting = tRaw >= 1.72 && tRaw < 3.24;
    const braking = tRaw >= 1.92;

    if (tRaw < 1.72) {
      const accel = clamp(tRaw / 0.85, 0, 1);
      pitch = 0.042 * (1 - accel * 0.4);
      steer = -0.16 * Math.sin((tRaw / 1.72) * Math.PI);
      roll = 0.04 * Math.sin((tRaw / 1.72) * Math.PI);
    } else {
      const dtNorm = clamp((tRaw - 1.72) / 1.63, 0, 1);
      const whip = Math.sin(dtNorm * Math.PI * 0.88);
      const settle = dtNorm * dtNorm;
      slip = 1.02 * whip * (1 - settle * 0.52);
      steer = -0.58 * whip; // Front tires counter-steer aggressively straight into the camera!
      roll = -0.145 * whip; // Heavy outward suspension body roll
      pitch = -0.068 * Math.sin(dtNorm * Math.PI); // Dramatic nose dive on hard braking
    }

    const baseYaw = travelYaw * (1 - Math.pow(moveT, 4)) + this.jeepParkedYaw * Math.pow(moveT, 4);
    const yaw = baseYaw + slip * 0.68;
    const speed = Math.hypot(dx, dz) * (2.65 * Math.pow(1 - moveT, 1.65)) / 3.35;

    return { x, z, yaw, speed, steer, roll, pitch, drifting, braking };
  }

  private updateIntroCutscene(realDt: number): void {
    // Brief subtle slow-mo speed ramp right at the dramatic peak of the J-slide whip!
    const apexRamp =
      this.introElapsed > 2.15 && this.introElapsed < 2.95
        ? 0.72 + Math.abs(this.introElapsed - 2.55) * 0.5
        : 1.0;
    this.introElapsed += realDt * Math.min(1.0, apexRamp);
    const t = this.introElapsed;

    if (t >= this.introDuration) {
      this.finishIntroCutscene();
      return;
    }

    // 1. Update jeep position, yaw, wheels, suspension tilt, pulsing beacons, brake glow & dust/skid FX
    const pose = this.sampleJeepPath(t);
    this.desertJeep.root.position.set(pose.x, 0, pose.z);
    this.desertJeep.root.rotation.y = pose.yaw;

    // Spin wheels proportionally (lock hard during handbrake drift!)
    const lockFactor = pose.drifting ? 0.34 : 1.0;
    this.introWheelAngle -= (pose.speed / 0.46) * realDt * lockFactor;
    for (const w of this.desertJeep.wheels) {
      w.rotation.x = this.introWheelAngle;
    }
    for (const sp of this.desertJeep.frontSteerPivots) {
      sp.rotation.y = damp(sp.rotation.y, pose.steer, 14, realDt);
    }

    const bump = pose.speed > 1 ? Math.sin(t * 32) * 0.018 + Math.cos(t * 21) * 0.012 : 0;
    this.desertJeep.bodyPivot.position.y = 0.56 + bump;
    this.desertJeep.bodyPivot.rotation.z = damp(this.desertJeep.bodyPivot.rotation.z, pose.roll, 11, realDt);
    this.desertJeep.bodyPivot.rotation.x = damp(this.desertJeep.bodyPivot.rotation.x, pose.pitch, 11, realDt);
    this.desertJeep.brakeGlowMat.emissiveIntensity = pose.braking ? 4.2 : 0.35;
    // Double-pulse tactical amber roof strobes
    const pulse = Math.sin(t * 19) > 0.25 ? 3.2 : 0.35;
    this.desertJeep.strobeMat.emissiveIntensity = pulse;
    this.desertJeep.beamGroup.visible = t < 3.65;

    // Spawn golden rooster-tail plumes + tire skid marks + orange exhaust/gravel spark streaks on drift!
    if (pose.speed > 1.0 || pose.drifting) {
      const rate = pose.drifting ? 0.01 : 0.022;
      this.introDustAccum += realDt;
      const sinY = Math.sin(pose.yaw);
      const cosY = Math.cos(pose.yaw);
      while (this.introDustAccum >= rate) {
        this.introDustAccum -= rate;
        const count = pose.drifting ? 2 : 1;
        for (let i = 0; i < count; i++) {
          const side = i === 0 ? -0.98 : 0.98;
          const lx = side;
          const lz = 1.32;
          const wx = pose.x + lx * cosY + lz * sinY;
          const wz = pose.z - lx * sinY + lz * cosY;
          const sandColor = i === 0 ? 0xe6c38c : 0xc79b60;
          this.spawnSingleParticle(
            wx + (Math.random() - 0.5) * 0.48,
            0.2 + Math.random() * 0.24,
            wz + (Math.random() - 0.5) * 0.48,
            (Math.random() - 0.5) * (pose.drifting ? 4.4 : 2.1),
            0.9 + Math.random() * (pose.drifting ? 2.6 : 1.35),
            (Math.random() - 0.5) * (pose.drifting ? 4.4 : 2.1),
            pose.drifting ? 1.25 + Math.random() * 0.55 : 0.72 + Math.random() * 0.35,
            pose.drifting ? 0.48 + Math.random() * 0.34 : 0.26 + Math.random() * 0.16,
            0.58,
            sandColor
          );
          if (pose.drifting && Math.random() > 0.52) {
            this.spawnSingleParticle(
              wx,
              0.12,
              wz,
              (Math.random() - 0.5) * 6.5,
              1.1 + Math.random() * 2.2,
              (Math.random() - 0.5) * 6.5,
              0.24,
              0.08,
              0.92,
              0xffb24a
            );
          }
        }
      }
      if (pose.drifting) {
        this.introSkidAccum += realDt;
        if (this.introSkidAccum >= 0.045) {
          this.introSkidAccum = 0;
          for (const side of [-0.98, 0.98]) {
            const wx = pose.x + side * cosY + 1.28 * sinY;
            const wz = pose.z - side * sinY + 1.28 * cosY;
            this.spawnSkidMark(wx, wz, pose.yaw);
          }
        }
        this.trauma = Math.max(this.trauma, 0.28);
      }
    }

    // 2. Passenger door kicks open at 3.28s and operator drops out in a crisp weapon-sweep stance!
    if (t >= 3.28) {
      if (!this.introDoorOpened) {
        this.introDoorOpened = true;
        this.spawnImpactParticles({ x: -3.2, y: 0.12, z: 27.9 }, 0xd4b27d, 12, 3.0);
      }
      const doorP = clamp((t - 3.28) / 0.28, 0, 1);
      const doorEase = 1 - Math.pow(1 - doorP, 3);
      this.desertJeep.rightDoorPivot.rotation.y = doorEase * 1.18;
    }

    if (t >= 3.42) {
      this.playerRig.root.visible = true;
      const exitP = clamp((t - 3.42) / 0.72, 0, 1);
      const exitEase = 1 - Math.pow(1 - exitP, 2.2);
      const startX = -3.85;
      const startZ = 28.25;
      const ox = lerp(startX, PLAYER_SPAWN.x, exitEase);
      const oz = lerp(startZ, PLAYER_SPAWN.z, exitEase);
      const hopArc =
        exitP < 0.52
          ? (1 - exitP / 0.52) * 0.54 + Math.sin((exitP / 0.52) * Math.PI) * 0.34
          : 0;
      const landDip =
        exitP >= 0.52 ? Math.sin(clamp((exitP - 0.52) / 0.28, 0, 1) * Math.PI) * -0.16 : 0;

      this.playerRig.root.position.set(ox, Math.max(0, hopArc), oz);
      this.playerRig.bodyPivot.position.y = landDip;
      const stepYaw = lerp(-1.18, PLAYER_SPAWN.yaw, clamp((exitP - 0.12) / 0.72, 0, 1));
      this.playerRig.root.rotation.y = stepYaw;

      const stride = Math.sin(exitP * Math.PI * 3) * (1 - exitP) * 0.7;
      this.playerRig.leftLeg.rotation.x = stride + (exitP < 0.52 ? 0.58 : 0);
      this.playerRig.leftKnee.rotation.x = -Math.max(0.18, stride * 0.9 + (exitP < 0.52 ? 0.76 : 0.15));
      this.playerRig.rightLeg.rotation.x = -stride + (exitP < 0.52 ? -0.24 : 0);
      this.playerRig.rightKnee.rotation.x = -Math.max(0.18, -stride * 0.9 + (exitP < 0.52 ? 0.54 : 0.15));
      // Rifle sweeps slightly left->right clearing the compound gate on landing
      const sweep = exitP > 0.45 ? Math.sin(((exitP - 0.45) / 0.55) * Math.PI) * 0.26 : 0;
      this.playerRig.torsoGroup.rotation.y = sweep;
      this.playerRig.rightArm.rotation.x = lerp(0.18, -0.05, exitP);
      this.playerRig.leftArm.rotation.x = lerp(0.24, 0, exitP);
      this.playerRig.bodyPivot.rotation.x = exitP < 0.52 ? 0.16 : lerp(0.16, 0, (exitP - 0.52) / 0.48);
    }

    // 3. Dramatic 4-beat Hollywood camera choreography seamlessly landing into live TPP!
    const finalCamX = PLAYER_SPAWN.x + 0.78;
    const finalCamY = 1.88 + 0.28;
    const finalCamZ = PLAYER_SPAWN.z + 3.1;
    const finalLookX = PLAYER_SPAWN.x;
    const finalLookY = 1.45;
    const finalLookZ = PLAYER_SPAWN.z - 14;

    let camX: number;
    let camY: number;
    let camZ: number;
    let lookX: number;
    let lookY: number;
    let lookZ: number;
    let targetFov = 58;

    if (t < 1.25) {
      // Beat 1: Low ground-skim hero shot — full jeep framed cleanly charging through desert dust
      const p = t / 1.25;
      const e = p * (2 - p);
      camX = lerp(-21.8, -14.8, e);
      camY = lerp(1.32, 1.72, e);
      camZ = lerp(47.2, 42.4, e);
      lookX = lerp(pose.x + 0.65, pose.x + 1.05, e);
      lookY = lerp(1.25, 1.55, e);
      lookZ = lerp(pose.z - 2.2, pose.z - 4.2, e);
      targetFov = 66;
    } else if (t < 2.05) {
      // Beat 2: Sweeping rise alongside front fender revealing SECTOR 04 compound gate!
      const p = (t - 1.25) / 0.8;
      const e = p * p * (3 - 2 * p);
      camX = lerp(-14.8, -2.4, e);
      camY = lerp(1.72, 2.42, e);
      camZ = lerp(42.4, 39.2, e);
      lookX = lerp(pose.x + 1.05, -2.2, e);
      lookY = lerp(1.55, 2.05, e);
      lookZ = lerp(pose.z - 4.2, 20.5, e);
      targetFov = lerp(66, 59, e);
    } else if (t < 3.45) {
      // Beat 3: Tight slow-mo orbit whip catching blazing brake lights, rooster-tail dust & sparks!
      const p = (t - 2.05) / 1.4;
      const e = 1 - Math.pow(1 - p, 2);
      camX = lerp(-1.6, 5.6, e);
      camY = lerp(2.35, 1.78, e);
      camZ = lerp(36.2, 33.8, e);
      lookX = lerp(-1.8, -2.5, e);
      lookY = lerp(2.05, 1.55, e);
      lookZ = lerp(19.5, 23.2, e);
      targetFov = lerp(60, 50, Math.sin(p * Math.PI * 0.82));
    } else {
      // Beat 4: Silky hero glide behind operator sweeping rifle -> exact live TPP shoulder camera!
      const p = clamp((t - 3.45) / (this.introDuration - 3.45), 0, 1);
      const e = p * p * (3 - 2 * p);
      camX = lerp(5.6, finalCamX, e);
      camY = lerp(1.78, finalCamY, e);
      camZ = lerp(33.8, finalCamZ, e);
      lookX = lerp(-2.5, finalLookX, e);
      lookY = lerp(1.55, finalLookY, e);
      lookZ = lerp(23.2, finalLookZ, e);
      targetFov = lerp(52, 58, e);
    }

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(lookX, lookY, lookZ);
    if (this.trauma > 0.005) {
      const shake = this.trauma * this.trauma;
      this.camera.rotation.z += (Math.random() - 0.5) * shake * 0.045;
      this.camera.rotation.x += (Math.random() - 0.5) * shake * 0.032;
    }
    this.camera.fov = damp(this.camera.fov, targetFov, 11, realDt);
    this.camera.updateProjectionMatrix();

    // Update patrolling enemies calmly in the background (they won't spot/shoot until intro ends)
    this.animateTitlePatrol(realDt);
    this.updateParticles(realDt);
  }

  private clearFireInputs(): void {
    this.mouseDown = false;
    this.touchFire = false;
    this.semiAutoLocked = false;
  }

  public pauseGame(): void {
    if (this.phase !== 'playing') return;
    this.phase = 'paused';
    document.body.dataset.state = 'paused';
    document.exitPointerLock?.();
    this.keys.clear();
    this.clearFireInputs();
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchLookPendingYaw = 0;
    this.touchLookPendingPitch = 0;
    this.rightMouseDown = false;
    this.emitHud();
  }

  public resumeGame(): void {
    if (this.phase !== 'paused') return;
    this.phase = 'playing';
    document.body.dataset.state = 'playing';
    this.keys.clear();
    this.clearFireInputs();
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchLookPendingYaw = 0;
    this.touchLookPendingPitch = 0;
    this.rightMouseDown = false;
    this.lastTime = performance.now();
    this.emitHud();
  }

  public returnToTitle(): void {
    document.exitPointerLock?.();
    this.audio.stopJeepIntro();
    this.audio.stopExtractionMusic();
    this.resetExtractVisuals();
    this.extractFlashFade = 0;
    this.setExtractFlashOpacity(0);
    this.introActive = false;
    document.body.dataset.intro = 'idle';
    this.resetWorldState();
    this.phase = 'title';
    document.body.dataset.state = 'title';
    document.body.dataset.killcam = 'idle';
    this.emitHud();
  }

  public toggleMute(): void {
    this.audio.setMuted(!this.audio.isMuted());
    this.emitHud();
  }

  private resetWorldState(): void {
    this.audio.stopVictoryVoice();
    this.audio.stopJeepIntro();
    this.resetExtractVisuals();
    this.introActive = false;
    document.body.dataset.intro = 'idle';
    this.clearIntroSkidMarks();
    if (this.desertJeep) {
      this.desertJeep.root.visible = false;
      this.desertJeep.beamGroup.visible = false;
    }
    const spawn = this.coopActive ? COOP_SPAWN_OFFSETS[this.coopMySlot] : PLAYER_SPAWN;
    this.px = spawn.x;
    this.py = spawn.y;
    this.pz = spawn.z;
    this.pvx = 0;
    this.pvy = 0;
    this.pvz = 0;
    this.playerYaw = spawn.yaw;
    this.camYaw = spawn.yaw;
    this.coopMyDowned = false;
    this.coopMyReviveProgress = 0;
    this.coopRevivingActive = false;
    this.coopReviveProgress = 0;
    this.coopEnemyTargets.clear();
    this.coopVictoryAudioPlayed = false;
    this.camPitch = -0.09;
    this.currentCamPos.set(this.px + 0.85, 2.35, this.pz + 4.8);
    this.currentCamLook.set(this.px, 1.45, this.pz - 10);
    this.playerHp = this.playerMaxHp;
    this.playerGhostHp = this.playerMaxHp;
    this.playerHitFlash = 0;
    this.playerFlashActive = false;
    this.setRigFlash(this.playerRig, null);
    this.dashTimer = 0;
    this.dashCooldown = 0;
    this.dashDustAccum = 0;
    this.playerFlinchTimer = 0;
    this.playerFlinchPitch = 0;
    this.playerFlinchRoll = 0;
    this.hitKickYaw = 0;
    this.hitKickPitch = 0;
    this.damageArcs.length = 0;
    this.onGround = true;
    this.prevOnGround = true;
    this.landingDip = 0;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.clearFireInputs();
    this.touchAim = false;
    this.touchLookPendingYaw = 0;
    this.touchLookPendingPitch = 0;
    this.activeCover = null;
    this.coverCandidate = null;
    this.crouchBlend = 0;
    this.manualCrouch = false;
    this.peekBlend = 0;
    this.weaponId = this.primaryWeaponId;
    this.magAmmo = {
      carbine: WEAPONS.carbine.magSize,
      smg: WEAPONS.smg.magSize,
      dmr: WEAPONS.dmr.magSize,
      sniper: WEAPONS.sniper.magSize,
    };
    this.reserveAmmo = {
      carbine: WEAPONS.carbine.reserveStart,
      smg: WEAPONS.smg.reserveStart,
      dmr: WEAPONS.dmr.reserveStart,
      sniper: WEAPONS.sniper.reserveStart,
    };
    this.fireCooldown = 0;
    this.reloading = false;
    this.reloadTimer = 0;
    this.currentRecoil = 0;
    this.recoilKickPos = 0;
    this.crosshairSpread = 0;
    this.hitstopTimer = 0;
    this.trauma = 0;
    this.elapsedSeconds = 0;
    this.score = 0;
    this.kills = 0;
    this.headshots = 0;
    this.damageTaken = 0;
    this.hitMarkerKind = 'none';
    this.hitMarkerTimer = 0;
    this.outcomePending = null;
    this.defeatDelayTimer = 0;
    this.victoryDelayTimer = 0;
    this.victoryAudioPlayed = false;
    this.killCam.active = false;
    this.accentLight.intensity = 0;
    this.bulletGroup.visible = false;
    this.shockwaveRing.visible = false;
    this.spawnGraceTimer = 3.5;
    this.throwAnimTimer = 0;
    this.throwFovPunch = 0;
    this.throwImpactFlashTimer = 0;
    this.enemyBarLosCache.clear();
    this.clearPickupsAndThrowState();

    this.playerRig.root.position.set(this.px, this.py, this.pz);
    this.playerRig.root.rotation.y = this.playerYaw;
    this.playerRig.bodyPivot.position.y = 0;

    this.spawnEnemies();
    this.spawnBarrels();
    this.clearPortableShields();
    this.shieldsRemaining = this.shieldsMax;
    this.renderer.shadowMap.needsUpdate = true;
    this.tracers.forEach((t) => {
      t.active = false;
      t.mesh.visible = false;
    });
    this.particles.forEach((p) => {
      p.active = false;
    });
  }

  public setLoadout(loadout: LoadoutSelection): void {
    this.primaryWeaponId = loadout.primary;
    this.secondaryWeaponId = loadout.secondary;
    if (this.phase === 'title') {
      this.weaponId = this.primaryWeaponId;
    } else if (this.weaponId !== this.primaryWeaponId && this.weaponId !== this.secondaryWeaponId) {
      this.weaponId = this.primaryWeaponId;
    }
    this.emitHud();
  }

  public setTouchMove(right: number, forward: number): void {
    this.touchMoveX = clamp(right, -1, 1);
    this.touchMoveY = clamp(forward, -1, 1);
  }

  public setSensitivitySettings(opts: { look: number; ads: number; fireAim?: number }): void {
    this.lookSensMult = clamp(opts.look, 0.3, 2.5);
    this.adsSensMult = clamp(opts.ads, 0.2, 2.0);
  }

  public setAudioVolumes(opts: { sfxVolume: number; winSoundVolume: number }): void {
    this.audio.setSfxVolume(opts.sfxVolume);
    this.audio.setWinSoundVolume(opts.winSoundVolume);
  }

  public previewGameSound(vol?: number): void {
    this.audio.previewSfx(vol);
  }

  public previewWinSound(vol?: number): void {
    this.audio.previewWinSound(vol);
  }

  public stopPreviewWinSound(): void {
    this.audio.stopVictoryVoice();
  }

  public setTouchLookSensitivity(mult: number): void {
    this.lookSensMult = clamp(mult, 0.3, 2.5);
  }

  public setLandscapeRotated(rotated: boolean): void {
    if (this.landscapeRotated === rotated) return;
    this.landscapeRotated = rotated;
    this.hasLastPointer = false;
  }

  public addTouchLook(dx: number, dy: number): void {
    if (this.phase !== 'playing' || this.killCam.active) return;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    // Ultra-sensitive direct 1:1 touch look with glitch spike guard
    const clampedDx = clamp(dx, -75, 75);
    const clampedDy = clamp(dy, -75, 75);
    const aimMult = this.isAiming() ? this.adsSensMult : 1.0;
    const sniperScale = this.isAiming() && this.weaponId === 'sniper' ? 0.65 : 1.0;
    const sens = (this.isAiming() ? 0.0072 : 0.0092) * this.lookSensMult * aimMult * sniperScale;
    this.touchLookPendingYaw -= clampedDx * sens;
    this.touchLookPendingPitch -= clampedDy * sens * 0.85;
  }

  public triggerDash(): void {
    this.audio.unlock();
    if (this.phase !== 'playing' || this.killCam.active || this.outcomePending || this.introActive || this.extractActive) return;
    if (this.coopMyDowned || this.dashTimer > 0 || this.dashCooldown > 0) return;

    // Determine dash direction from active move inputs, defaulting straight ahead along camera yaw
    let inForward = this.touchMoveY;
    let inRight = this.touchMoveX;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inForward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inRight += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inRight -= 1;

    const fwdX = -Math.sin(this.camYaw);
    const fwdZ = -Math.cos(this.camYaw);
    const rightX = Math.cos(this.camYaw);
    const rightZ = -Math.sin(this.camYaw);

    let dx = fwdX;
    let dz = fwdZ;
    if (Math.hypot(inForward, inRight) > 0.2) {
      dx = fwdX * inForward + rightX * inRight;
      dz = fwdZ * inForward + rightZ * inRight;
    }
    const len = Math.hypot(dx, dz) || 1;
    this.dashDirX = dx / len;
    this.dashDirZ = dz / len;
    this.dashTimer = this.dashDuration;
    this.dashCooldown = this.dashCooldownDuration;
    this.dashDustAccum = 0;
    this.activeCover = null;
    this.manualCrouch = false;
    this.audio.playSlideDash();
    this.trauma = Math.min(1, this.trauma + 0.09);
    this.spawnImpactParticles({ x: this.px, y: 0.12, z: this.pz }, 0xc8a46e, 8, 3.8);
    this.emitHud();
  }

  public setTouchFire(active: boolean): void {
    this.audio.unlock();
    if (active && this.killCam.active && this.killCam.elapsed > 0.35) {
      this.finishKillCam();
      return;
    }
    this.touchFire = active;
    if (!active) {
      this.semiAutoLocked = false;
    }
  }

  public setTouchAim(active: boolean): void {
    this.audio.unlock();
    this.touchAim = active;
    this.emitHud();
  }

  public toggleTouchAim(): void {
    this.audio.unlock();
    this.touchAim = !this.touchAim;
    this.emitHud();
  }

  public triggerCoverToggle(): void {
    this.audio.unlock();
    if (this.phase !== 'playing' || this.killCam.active) return;
    this.toggleCover();
  }

  public toggleCrouch(): void {
    this.audio.unlock();
    if (this.phase !== 'playing' || this.killCam.active) return;
    this.manualCrouch = !this.manualCrouch;
    this.emitHud();
  }

  public triggerJump(): void {
    this.audio.unlock();
    if (this.phase !== 'playing' || this.killCam.active) return;
    this.jumpBufferTimer = 0.14;
  }

  public triggerReload(): void {
    this.audio.unlock();
    if (this.phase !== 'playing' || this.killCam.active) return;
    this.startReload();
  }

  public setShieldAiming(active: boolean): void {
    this.audio.unlock();
    if (!active) {
      if (this.aimingShield) {
        const place = computeAimedPortableCoverPlacement(
          this.px,
          this.pz,
          this.camYaw,
          this.camPitch,
          PLAY_BOUNDS
        );
        this.aimingShield = false;
        if (this.shieldPreviewGroup) this.shieldPreviewGroup.visible = false;
        this.deployShieldAt(place);
        return;
      }
      this.aimingShield = false;
      if (this.shieldPreviewGroup) this.shieldPreviewGroup.visible = false;
      this.emitHud();
      return;
    }

    if (this.phase !== 'playing' || this.killCam.active || this.outcomePending || this.introActive) return;
    if (this.shieldsRemaining <= 0) return;
    if (this.aimingThrow) {
      this.aimingThrow = false;
      this.throwLockedEnemyId = null;
      this.throwArcLine.visible = false;
      this.throwReticle.visible = false;
    }
    this.aimingShield = true;
    this.updateShieldPreview();
    this.emitHud();
  }

  public cancelShieldAim(): void {
    if (!this.aimingShield && (!this.shieldPreviewGroup || !this.shieldPreviewGroup.visible)) return;
    this.aimingShield = false;
    if (this.shieldPreviewGroup) this.shieldPreviewGroup.visible = false;
    this.emitHud();
  }

  public triggerDeployShield(): void {
    this.audio.unlock();
    if (this.phase !== 'playing' || this.killCam.active || this.outcomePending) return;
    if (this.shieldsRemaining <= 0) return;
    const place = computePortableCoverPlacement(this.px, this.pz, this.camYaw, PLAY_BOUNDS, 2.65);
    this.deployShieldAt(place);
  }

  private deployShieldAt(place: {
    x: number;
    z: number;
    yaw: number;
    width: number;
    depth: number;
    height: number;
  }): void {
    if (this.phase !== 'playing' || this.killCam.active || this.outcomePending || this.coopMyDowned) return;
    if (this.shieldsRemaining <= 0) return;
    this.shieldsRemaining -= 1;
    if (this.coopActive && this.coopTransport) {
      this.coopTransport.sendShieldDeploy(place);
      this.audio.playShieldDeploy();
      this.emitHud();
      return;
    }
    this.spawnPortableShieldEntity(`shield-${++this.shieldSeq}`, place, 180, 180);
    this.audio.playShieldDeploy();
    this.trauma = Math.min(1, this.trauma + 0.12);
    this.emitHud();
  }

  private spawnPortableShieldEntity(
    id: string,
    place: { x: number; z: number; yaw: number; width: number; depth: number; height: number },
    hp: number,
    maxHp: number
  ): void {
    if (this.portableShields.some((s) => s.id === id)) return;
    const handle = buildPortableShieldMesh(3.2, place.height);
    handle.group.position.set(place.x, 0, place.z);
    handle.group.rotation.y = place.yaw;
    handle.group.scale.set(0.92, 0.08, 0.92);
    this.scene.add(handle.group);
    const halfW = 1.6;
    const halfD = 0.28;
    const absCos = Math.abs(Math.cos(place.yaw));
    const absSin = Math.abs(Math.sin(place.yaw));
    const extX = absCos * halfW + absSin * halfD;
    const extZ = absSin * halfW + absCos * halfD;
    const collider: AABB = {
      id,
      minX: place.x - extX,
      maxX: place.x + extX,
      minY: 0,
      maxY: place.height,
      minZ: place.z - extZ,
      maxZ: place.z + extZ,
      coverKind: 'low',
      blocksBullets: true,
      blocksMovement: true,
      material: 'metal',
      rotY: place.yaw,
      centerX: place.x,
      centerZ: place.z,
      halfW,
      halfD,
    };
    this.portableShields.push({ id, handle, collider, hp, maxHp, deployAge: 0, hitFlash: 0, broken: false });
    this.syncShieldColliderLists();
    const pushed = resolveCylinderCollisions({ x: this.px, y: this.py, z: this.pz }, PLAYER_RADIUS, PLAYER_HEIGHT, [collider], PLAY_BOUNDS);
    this.px = pushed.x; this.pz = pushed.z;
    this.renderer.shadowMap.needsUpdate = true;
    this.spawnImpactParticles({ x: place.x, y: 0.35, z: place.z }, 0x62e5ff, 12, 4.2);
  }

  private updateShieldPreview(): void {
    if (!this.shieldPreviewGroup) return;
    if (
      !this.aimingShield ||
      this.phase !== 'playing' ||
      this.killCam.active ||
      this.outcomePending ||
      this.introActive ||
      this.extractActive ||
      this.shieldsRemaining <= 0
    ) {
      if (this.aimingShield) {
        this.aimingShield = false;
      }
      this.shieldPreviewGroup.visible = false;
      return;
    }

    const place = computeAimedPortableCoverPlacement(
      this.px,
      this.pz,
      this.camYaw,
      this.camPitch,
      PLAY_BOUNDS
    );
    this.shieldPreviewGroup.position.set(place.x, 0, place.z);
    this.shieldPreviewGroup.rotation.y = place.yaw;
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.011);
    this.shieldPreviewMat.opacity = 0.28 + pulse * 0.14;
    this.shieldPreviewBaseMat.opacity = 0.42 + pulse * 0.24;
    this.shieldPreviewEdgesMat.opacity = 0.8 + pulse * 0.2;
    this.shieldPreviewGroup.visible = true;
  }

  private clearPortableShields(): void {
    this.aimingShield = false;
    if (this.shieldPreviewGroup) this.shieldPreviewGroup.visible = false;
    for (let i = 0; i < this.portableShields.length; i++) {
      const s = this.portableShields[i];
      this.scene.remove(s.handle.group);
      s.handle.panelMat.dispose();
      s.handle.rimMat.dispose();
    }
    this.portableShields.length = 0;
    this.syncShieldColliderLists();
  }

  private syncShieldColliderLists(): void {
    let activeCount = 0;
    for (let i = 0; i < this.portableShields.length; i++) {
      if (!this.portableShields[i].broken) activeCount++;
    }
    if (activeCount === 0) {
      this.movementCollidersAll = MOVEMENT_COLLIDERS;
      this.bulletCollidersAll = BULLET_COLLIDERS;
      this.coverCollidersAll = COVER_COLLIDERS;
      return;
    }
    const move = MOVEMENT_COLLIDERS.slice();
    const bullet = BULLET_COLLIDERS.slice();
    const cover = COVER_COLLIDERS.slice();
    for (let i = 0; i < this.portableShields.length; i++) {
      const s = this.portableShields[i];
      if (!s.broken) {
        move.push(s.collider);
        bullet.push(s.collider);
        cover.push(s.collider);
      }
    }
    this.movementCollidersAll = move;
    this.bulletCollidersAll = bullet;
    this.coverCollidersAll = cover;
  }

  private damagePortableShield(shieldId: string, amount: number, hitPoint: Vec3): void {
    if (this.coopActive && this.coopTransport) {
      this.coopTransport.sendShieldDamage(shieldId, amount);
      this.audio.playShieldHit();
      this.spawnImpactParticles(hitPoint, 0x8ef0ff, 5, 3.2);
      return;
    }
    this.applyLocalShieldDamage(shieldId, amount, hitPoint);
  }

  private applyLocalShieldDamage(shieldId: string, amount: number, hitPoint: Vec3, overrideHp?: number, overrideBroken?: boolean): void {
    for (let i = 0; i < this.portableShields.length; i++) {
      const s = this.portableShields[i];
      if (s.broken || s.id !== shieldId) continue;
      s.hp = overrideHp !== undefined ? overrideHp : s.hp - amount;
      s.hitFlash = 0.1;
      if (overrideBroken !== undefined ? overrideBroken : s.hp <= 0) {
        s.broken = true;
        this.scene.remove(s.handle.group);
        s.handle.panelMat.dispose();
        s.handle.rimMat.dispose();
        if (this.activeCover?.obstacleId === s.id) this.activeCover = null;
        this.syncShieldColliderLists();
        this.renderer.shadowMap.needsUpdate = true;
        this.audio.playShieldBreak();
        this.spawnImpactParticles(hitPoint, 0x62e5ff, 20, 6.2);
        this.trauma = Math.min(1, this.trauma + 0.18);
        this.emitHud();
      } else {
        this.audio.playShieldHit();
        this.spawnImpactParticles(hitPoint, 0x8ef0ff, 5, 3.2);
      }
      return;
    }
  }

  private updatePortableShields(dt: number): void {
    for (let i = 0; i < this.portableShields.length; i++) {
      const s = this.portableShields[i];
      if (s.broken) continue;
      if (s.deployAge < 0.24) {
        s.deployAge += dt;
        const t = Math.min(1, s.deployAge / 0.24);
        // Overshoot spring pop-up feel
        const pop = 1 + Math.sin(t * Math.PI) * 0.14 * (1 - t);
        const sy = Math.min(1.06, Math.max(0.08, (1 - Math.pow(1 - t, 3)) * pop));
        const sx = lerp(0.9, 1, Math.min(1, t * 1.4));
        s.handle.group.scale.set(sx, sy, 1);
      } else if (s.handle.group.scale.y !== 1 || s.handle.group.scale.x !== 1) {
        s.handle.group.scale.set(1, 1, 1);
      }

      const ratio = clamp(s.hp / s.maxHp, 0, 1);
      if (s.hitFlash > 0) {
        s.hitFlash = Math.max(0, s.hitFlash - dt);
        s.handle.panelMat.emissive.setHex(0xffffff);
        s.handle.panelMat.emissiveIntensity = 1.6;
        s.handle.panelMat.opacity = 0.88;
      } else {
        if (ratio > 0.5) {
          s.handle.panelMat.color.setHex(0x3ec8e8);
          s.handle.panelMat.emissive.setHex(0x168cb0);
          s.handle.rimMat.emissive.setHex(0x4de0ff);
        } else if (ratio > 0.25) {
          s.handle.panelMat.color.setHex(0x6fb7d6);
          s.handle.panelMat.emissive.setHex(0xc98b2e);
          s.handle.rimMat.emissive.setHex(0xffbe55);
        } else {
          s.handle.panelMat.color.setHex(0xd67c5c);
          s.handle.panelMat.emissive.setHex(0xc94228);
          s.handle.rimMat.emissive.setHex(0xff6b4a);
        }
        s.handle.panelMat.emissiveIntensity = 0.65 + (1 - ratio) * 0.25;
        s.handle.panelMat.opacity = 0.52 + ratio * 0.24;
      }
    }
  }

  public triggerSwitchWeapon(): void {
    this.audio.unlock();
    if (this.phase !== 'playing') return;
    const next = this.weaponId === this.primaryWeaponId ? this.secondaryWeaponId : this.primaryWeaponId;
    this.switchWeapon(next);
  }

  public triggerPickupGun(): void {
    this.audio.unlock();
    if (this.phase !== 'playing' || this.killCam.active || this.hasThrowableGun || this.coopMyDowned) return;
    const nearest = this.findNearestPickup();
    if (!nearest) return;
    if (this.coopActive && this.coopTransport) this.coopTransport.sendPickupClaim(nearest.id);
    this.removePickup(nearest.id);
    this.hasThrowableGun = true;
    this.audio.playPickup();
    this.spawnImpactParticles({ x: nearest.x, y: 0.55, z: nearest.z }, 0xffcf5a, 10, 3.8);
    this.emitHud();
  }

  public setThrowAiming(active: boolean): void {
    this.audio.unlock();
    if (!active) {
      if (this.aimingThrow && this.hasThrowableGun && !this.thrownProj.active) {
        this.launchThrownGun();
      }
      this.aimingThrow = false;
      this.throwLockedEnemyId = null;
      this.throwArcLine.visible = false;
      this.throwReticle.visible = false;
      this.emitHud();
      return;
    }
    if (this.phase !== 'playing' || this.killCam.active || !this.hasThrowableGun || this.thrownProj.active) return;
    if (this.aimingShield) this.cancelShieldAim();
    this.aimingThrow = true;
    this.emitHud();
  }

  public triggerThrowGun(): void {
    this.audio.unlock();
    if (this.phase !== 'playing' || this.killCam.active || !this.hasThrowableGun || this.thrownProj.active) return;
    this.launchThrownGun();
  }

  private clearPickupsAndThrowState(): void {
    for (let i = 0; i < this.pickups.length; i++) {
      this.scene.remove(this.pickups[i].handle.group);
      (this.pickups[i].handle.ring.material as THREE.Material).dispose();
    }
    this.pickups.length = 0;
    if (this.thrownProj.handle) {
      this.scene.remove(this.thrownProj.handle.group);
      (this.thrownProj.handle.ring.material as THREE.Material).dispose();
      this.thrownProj.handle = null;
    }
    this.thrownProj.active = false;
    this.hasThrowableGun = false;
    this.aimingThrow = false;
    this.throwLockedEnemyId = null;
    this.throwArcLine.visible = false;
    this.throwReticle.visible = false;
    if (this.throwTrailLine) this.throwTrailLine.visible = false;
    this.throwTrailPts = [];
    this.throwSparkAccum = 0;
  }

  private spawnDroppedRifle(x: number, y: number, z: number): void {
    if (this.coopActive && this.coopTransport) {
      if (this.coopIsHost) this.coopTransport.sendPickupSpawn(x, y, z);
      return;
    }
    if (this.pickups.length >= 6) {
      const oldest = this.pickups.shift()!;
      this.scene.remove(oldest.handle.group);
      (oldest.handle.ring.material as THREE.Material).dispose();
    }
    const handle = buildDroppedRifleModel();
    handle.group.position.set(x, y, z);
    this.scene.add(handle.group);
    this.pickups.push({
      id: `pickup-${++this.pickupSeq}`,
      x,
      y,
      z,
      phase: Math.random() * Math.PI * 2,
      handle,
    });
  }

  private removePickup(id: string): void {
    const idx = this.pickups.findIndex((p) => p.id === id);
    if (idx < 0) return;
    const p = this.pickups[idx];
    this.scene.remove(p.handle.group);
    (p.handle.ring.material as THREE.Material).dispose();
    this.pickups.splice(idx, 1);
  }

  private findNearestPickup(): DroppedPickupEntity | null {
    let best: DroppedPickupEntity | null = null;
    let bestDist = 3.35;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      const d = Math.hypot(p.x - this.px, p.z - this.pz);
      if (d <= bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best;
  }

  private computeThrowSolution(): { start: Vec3; target: Vec3; arcHeight: number; lockedId: string | null } {
    const start: Vec3 = {
      x: this.px + Math.cos(this.camYaw) * 0.35,
      y: this.py + 1.48 - this.crouchBlend * 0.32,
      z: this.pz - Math.sin(this.camYaw) * 0.35,
    };
    const fwdX = -Math.sin(this.camYaw) * Math.cos(this.camPitch);
    const fwdY = Math.sin(this.camPitch);
    const fwdZ = -Math.cos(this.camYaw) * Math.cos(this.camPitch);

    const candidates = this.enemies
      .filter((e) => !e.dead)
      .map((e) => ({
        id: e.id,
        x: e.x,
        y: e.y,
        z: e.z,
        height: e.height - (e.crouching ? 0.3 : 0),
      }));

    const locked = findMagneticThrowTarget({
      origin: start,
      aimDir: { x: fwdX, y: fwdY, z: fwdZ },
      targets: candidates,
      colliders: this.bulletCollidersAll,
      maxRange: 38,
    });

    if (locked) {
      return {
        start,
        target: locked.point,
        arcHeight: clamp(locked.distance * 0.14, 0.55, 3.2),
        lockedId: locked.id,
      };
    }

    const fallbackDist = 18;
    const target: Vec3 = {
      x: start.x + fwdX * fallbackDist,
      y: Math.max(0.6, start.y + fwdY * fallbackDist - 0.5),
      z: start.z + fwdZ * fallbackDist,
    };
    const flatDist = Math.hypot(target.x - start.x, target.z - start.z);
    return {
      start,
      target,
      arcHeight: clamp(flatDist * 0.14, 0.55, 3.2),
      lockedId: null,
    };
  }

  private launchThrownGun(): void {
    const sol = this.computeThrowSolution();
    const handle = buildDroppedRifleModel();
    handle.ring.visible = false;
    handle.group.position.set(sol.start.x, sol.start.y, sol.start.z);
    this.scene.add(handle.group);

    const dist = Math.hypot(sol.target.x - sol.start.x, sol.target.z - sol.start.z);
    const duration = clamp(dist / 29, 0.24, 0.88);

    this.thrownProj = {
      active: true,
      handle,
      start: sol.start,
      target: sol.target,
      arcHeight: sol.arcHeight,
      elapsed: 0,
      duration,
      lockedId: sol.lockedId,
    };
    this.hasThrowableGun = false;
    this.aimingThrow = false;
    this.throwLockedEnemyId = null;
    this.throwArcLine.visible = false;
    this.throwReticle.visible = false;
    this.recoilKickPos = 0.11;
    this.throwAnimTimer = 0.42;
    this.throwFovPunch = 3.2;
    this.throwTrailPts = [
      { x: sol.start.x, y: sol.start.y, z: sol.start.z },
    ];
    this.throwSparkAccum = 0;
    this.spawnGraceTimer = 0;
    this.trauma = Math.min(1, this.trauma + 0.14);
    this.audio.playThrow();
    this.emitHud();
  }

  private updatePickupsAndThrow(dt: number, simDt: number): void {
    // Animate dropped rifle pickups bobbing & gently rotating
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      p.phase += dt * 3.0;
      p.handle.riflePivot.rotation.y = p.phase * 0.65;
      p.handle.riflePivot.position.y = 0.44 + Math.sin(p.phase) * 0.08;
      const pulse = 1 + Math.sin(p.phase * 1.4) * 0.14;
      p.handle.ring.scale.set(pulse, pulse, 1);
      (p.handle.ring.material as THREE.MeshBasicMaterial).opacity = 0.58 + Math.sin(p.phase * 1.4) * 0.26;
    }

    // Aiming throw preview arc + glowing magnetic lock ring
    if (this.aimingThrow && this.hasThrowableGun && !this.thrownProj.active) {
      const sol = this.computeThrowSolution();
      this.throwLockedEnemyId = sol.lockedId;
      const pts = computeThrowableArcPoints(sol.start, sol.target, 20);
      const attr = this.throwArcLine.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pts.length; i++) {
        attr.setXYZ(i, pts[i].x, pts[i].y, pts[i].z);
      }
      attr.needsUpdate = true;
      (this.throwArcLine.material as THREE.LineBasicMaterial).color.setHex(
        sol.lockedId ? 0xff4e3b : 0xffd25a
      );
      this.throwArcLine.visible = true;

      this.throwReticle.position.set(sol.target.x, sol.target.y, sol.target.z);
      this.throwReticle.lookAt(this.camera.position);
      const lockScale = sol.lockedId ? 1.15 + Math.sin(this.windTime * 12) * 0.14 : 0.85;
      this.throwReticle.scale.setScalar(lockScale);
      (this.throwReticle.material as THREE.MeshBasicMaterial).color.setHex(
        sol.lockedId ? 0xff4e3b : 0xffd25a
      );
      this.throwReticle.visible = true;
    } else if (this.throwArcLine.visible) {
      this.throwArcLine.visible = false;
      this.throwReticle.visible = false;
      this.throwLockedEnemyId = null;
    }

    // Update flying spinning rifle projectile (one-shot lethal kill!)
    const tp = this.thrownProj;
    const handle = tp.handle;
    if (!tp.active || !handle) return;
    tp.elapsed += simDt;

    // Gentle mid-flight homing on locked enemy so throws feel super fun & heroic!
    if (tp.lockedId) {
      const targetEnemy = this.enemies.find((e) => e.id === tp.lockedId && !e.dead);
      if (targetEnemy) {
        tp.target.x = targetEnemy.x;
        tp.target.y = targetEnemy.y + 1.12 - (targetEnemy.crouching ? 0.25 : 0);
        tp.target.z = targetEnemy.z;
      }
    }

    const t = clamp(tp.elapsed / tp.duration, 0, 1);
    const curX = lerp(tp.start.x, tp.target.x, t);
    const curY = lerp(tp.start.y, tp.target.y, t) + 4 * tp.arcHeight * t * (1 - t);
    const curZ = lerp(tp.start.z, tp.target.z, t);
    handle.group.position.set(curX, curY, curZ);
    // Aggressive 3-axis ballistic tumble for a high-velocity hero throw
    handle.riflePivot.rotation.x += dt * 30;
    handle.riflePivot.rotation.y += dt * 8.5;
    handle.riflePivot.rotation.z = 0.42;

    // Update additive amber slipstream ribbon trail behind flying rifle
    this.throwTrailPts.unshift({ x: curX, y: curY, z: curZ });
    if (this.throwTrailPts.length > 14) this.throwTrailPts.length = 14;
    if (this.throwTrailLine) {
      const tAttr = this.throwTrailLine.geometry.attributes.position as THREE.BufferAttribute;
      const lastPt = this.throwTrailPts[this.throwTrailPts.length - 1];
      for (let i = 0; i < 14; i++) {
        const pt = this.throwTrailPts[i] ?? lastPt;
        tAttr.setXYZ(i, pt.x, pt.y, pt.z);
      }
      tAttr.needsUpdate = true;
      this.throwTrailLine.visible = true;
    }

    // Emit glowing friction sparks along the flight arc
    this.throwSparkAccum += simDt;
    if (this.throwSparkAccum >= 0.025) {
      this.throwSparkAccum = 0;
      this.spawnImpactParticles({ x: curX, y: curY, z: curZ }, 0xffcf6a, 2, 2.2);
    }

    // Generous one-shot hit detection against any living enemy
    let hitEnemy: EnemyEntity | null = null;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.dead) continue;
      const dist = Math.hypot(curX - e.x, curZ - e.z);
      const ey = e.y + 1.0 - (e.crouching ? 0.25 : 0);
      if (dist <= 1.08 && Math.abs(curY - ey) <= 1.25) {
        hitEnemy = e;
        break;
      }
    }

    if (hitEnemy) {
      const impactPos: Vec3 = { x: hitEnemy.x, y: hitEnemy.y + 1.25, z: hitEnemy.z };
      hitEnemy.alerted = true; hitEnemy.detection = 1; hitEnemy.hitFlashTimer = 0.16;
      this.hitMarkerKind = 'kill'; this.hitMarkerTimer = 0.52;
      this.audio.playThrowImpact();
      this.spawnImpactParticles(impactPos, 0xffd25a, 30, 8.2);
      this.triggerShockwave(impactPos);
      this.accentLight.position.set(impactPos.x, impactPos.y + 0.3, impactPos.z);
      this.throwImpactFlashTimer = 0.18;
      this.throwFovPunch = -2.2;
      this.hitstopTimer = 0.065; this.trauma = Math.min(1, this.trauma + 0.52);
      if (this.coopActive && this.coopTransport) {
        this.coopTransport.sendEnemyDamage({ enemyId: hitEnemy.id, damage: 450, isHeadshot: true, weaponName: 'Gun Toss', shotStartX: tp.start.x, shotStartY: tp.start.y, shotStartZ: tp.start.z, impactX: impactPos.x, impactY: impactPos.y, impactZ: impactPos.z, triggerKillCam: true });
      } else {
        hitEnemy.hp = 0; this.headshots += 1;
        this.defeatEnemy(hitEnemy, tp.start, impactPos, true, 'Gun Toss', true);
      }
      if (this.throwTrailLine) this.throwTrailLine.visible = false;
      this.throwTrailPts = [];
      this.scene.remove(handle.group);
      (handle.ring.material as THREE.Material).dispose();
      tp.handle = null; tp.active = false;
      return;
    }

    if (t >= 1) {
      // Missed enemy — bounce sparks and drop the rifle back onto the ground for reuse
      this.spawnImpactParticles({ x: curX, y: Math.max(0.2, curY), z: curZ }, 0xd9c29c, 10, 4.2);
      this.audio.playCoverSnap();
      this.spawnDroppedRifle(curX, 0, curZ);
      if (this.throwTrailLine) this.throwTrailLine.visible = false;
      this.throwTrailPts = [];
      this.scene.remove(handle.group);
      (handle.ring.material as THREE.Material).dispose();
      tp.handle = null;
      tp.active = false;
    }
  }

  public skipKillCam(): void {
    if (this.killCam.active && this.killCam.elapsed > 0.3) {
      this.finishKillCam();
    }
  }

  private isAiming(): boolean {
    return this.rightMouseDown || this.touchAim || this.keys.has('KeyF');
  }

  private toggleCover(): void {
    if (this.activeCover) {
      this.activeCover = null;
      this.audio.playCoverSnap();
      this.emitHud();
      return;
    }
    const cand = findBestCover({ x: this.px, y: this.py, z: this.pz }, PLAYER_RADIUS, this.coverCollidersAll, 2.0);
    if (cand) {
      this.activeCover = {
        obstacleId: cand.obstacleId,
        kind: cand.kind,
        normalX: cand.normalX,
        normalZ: cand.normalZ,
        tangentX: cand.tangentX,
        tangentZ: cand.tangentZ,
        edgeMin: cand.edgeMin,
        edgeMax: cand.edgeMax,
        peeking: false,
      };
      this.px = cand.snapX;
      this.pz = cand.snapZ;
      this.pvx = 0;
      this.pvz = 0;
      this.audio.playCoverSnap();
      this.emitHud();
    }
  }

  private switchWeapon(next: WeaponId): void {
    if (this.weaponId === next) return;
    this.weaponId = next;
    this.reloading = false;
    this.reloadTimer = 0;
    this.fireCooldown = 0.22;
    this.audio.playCoverSnap();
    this.emitHud();
  }

  private startReload(): void {
    const spec = WEAPONS[this.weaponId];
    if (this.reloading) return;
    if (this.magAmmo[this.weaponId] >= spec.magSize) return;
    if (this.reserveAmmo[this.weaponId] <= 0) return;
    this.reloading = true;
    this.reloadTimer = spec.reloadTime;
    this.audio.playReload(this.weaponId === 'dmr' || this.weaponId === 'sniper');
    this.emitHud();
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush?.();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync?.(sync);
          return;
        }
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync?.(sync);
          this.frameId = window.setTimeout(() => this.tick(), 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = requestAnimationFrame(this.boundTick);
    }
  }

  private tick(): void {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = clamp((now - this.lastTime) / 1000, 0.001, 0.033);
    this.lastTime = now;
    // Snappy delta smoothing keeps frame pacing silky at 90/120 Hz without sluggish input lag
    this.smoothedDt = lerp(this.smoothedDt, rawDt, 0.55);
    const realDt = this.smoothedDt;

    // Gentle drifting dust motes on all visible phases
    this.animateDust(realDt);

    // Smoothly dissolve golden beat-drop lens flash right after landing on the home screen
    if (this.extractFlashFade > 0) {
      this.extractFlashFade = Math.max(0, this.extractFlashFade - realDt * 1.45);
      this.setExtractFlashOpacity(this.extractFlashFade * this.extractFlashFade);
    }

    if (this.phase === 'title') {
      this.updateTitleCamera(realDt);
      this.animateTitlePatrol(realDt);
    } else if (this.phase === 'playing') {
      this.updatePlaying(realDt);
    }

    // Every-frame shadows during cinematics for silky motion; 30 Hz pacing during live gameplay
    if (!this.isSoftwareGl) {
      const inCinematic = this.extractActive || this.introActive || this.killCam.active;
      if (inCinematic) {
        this.shadowAccum = 0;
        this.renderer.shadowMap.needsUpdate = true;
      } else {
        this.shadowAccum += rawDt;
        if (this.shadowAccum >= 0.033) {
          this.shadowAccum = 0;
          this.renderer.shadowMap.needsUpdate = true;
        }
      }
      if (this.phase === 'playing') {
        this.frameTimeAccum += rawDt;
        this.frameCountAccum += 1;
        if (this.frameTimeAccum >= 0.5 && this.frameCountAccum >= 12) {
          const avgMs = (this.frameTimeAccum / this.frameCountAccum) * 1000;
          this.frameTimeAccum = 0;
          this.frameCountAccum = 0;
          const floorDpr = this.isMobile ? 1.0 : 1.15;
          let nextDpr = this.currentDpr;
          // 90 FPS target (11.11ms budget): gently adapt pixel ratio before visible drops occur
          if (avgMs > 11.8 && nextDpr > floorDpr) {
            nextDpr = Math.max(floorDpr, nextDpr - 0.1);
          } else if (avgMs < 9.2 && nextDpr < this.targetDpr) {
            nextDpr = Math.min(this.targetDpr, nextDpr + 0.08);
          }
          if (Math.abs(nextDpr - this.currentDpr) > 0.01) {
            this.currentDpr = nextDpr;
            this.renderer.setPixelRatio(this.currentDpr);
            if (this.composer) this.composer.setPixelRatio(this.currentDpr);
          }
        }
      }
    }

    this.renderFrame();

    if (this.phase === 'playing') {
      this.updateEnemyHealthBarsDom();
      this.updatePartnerTagDom();
      this.minimapAccum += realDt;
      if (this.minimapAccum >= 0.06) {
        this.drawMinimap();
      }
      this.updateDynamicHudRefs();
    }

    this.scheduleNextFrame();
  }

  private animateDust(dt: number): void {
    this.windTime += dt;
    this.dustPoints.rotation.y += dt * 0.016;
    this.dustPoints.position.y = Math.sin(this.windTime * 0.5) * 0.2;
    if (this.cloudTex) {
      this.cloudTex.offset.x = (this.cloudTex.offset.x + dt * 0.004) % 1;
    }
    // Gentle breeze sway across palm & acacia tree crowns
    for (let i = 0; i < this.swayingTrees.length; i++) {
      const tr = this.swayingTrees[i];
      tr.swayPivot.rotation.z = Math.sin(this.windTime * 1.15 + tr.phase) * tr.amplitude;
      tr.swayPivot.rotation.x = Math.cos(this.windTime * 0.85 + tr.phase * 1.3) * (tr.amplitude * 0.6);
    }
    if (this.flagMesh) {
      this.flagMesh.rotation.y = Math.sin(this.windTime * 3.1) * 0.14;
    }
  }

  private updateTitleCamera(dt: number): void {
    this.titleTourTime += dt;
    const t = this.titleTourTime * 0.16;
    const cx = Math.sin(t) * 26;
    const cz = 22 - Math.cos(t * 0.7) * 16;
    const cy = 9.5 + Math.sin(t * 1.1) * 1.6;
    this.camera.position.set(cx, cy, cz);
    this.camera.lookAt(0, 2.8, -14);
  }

  private animateTitlePatrol(dt: number): void {
    for (const e of this.enemies) {
      if (e.dead || e.patrolPoints.length === 0) continue;
      const target = e.patrolPoints[e.patrolIdx];
      const dx = target.x - e.x;
      const dz = target.z - e.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.4) {
        e.patrolIdx = (e.patrolIdx + 1) % e.patrolPoints.length;
      } else {
        const sp = 1.4;
        e.x += (dx / dist) * sp * dt;
        e.z += (dz / dist) * sp * dt;
        e.yaw = dampAngle(e.yaw, Math.atan2(-dx, -dz), 6, dt);
        e.stridePhase += sp * dt * 4.4;
      }
      e.rig.root.position.set(e.x, e.y, e.z);
      e.rig.root.rotation.y = e.yaw;
      const swing = Math.sin(e.stridePhase) * 0.46;
      e.rig.leftLeg.rotation.x = swing;
      e.rig.leftKnee.rotation.x = -Math.max(0.06, Math.sin(e.stridePhase - 0.55) * 0.58 + 0.14);
      e.rig.rightLeg.rotation.x = -swing;
      e.rig.rightKnee.rotation.x = -Math.max(0.06, -Math.sin(e.stridePhase - 0.55) * 0.58 + 0.14);
      e.rig.torsoGroup.rotation.y = Math.sin(e.stridePhase) * 0.08;
    }
  }

  private updatePlaying(realDt: number): void {
    // Decay feedback timers in real time
    this.trauma = Math.max(0, this.trauma - realDt * 2.4);
    this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - realDt);
    if (this.hitMarkerTimer <= 0 && this.hitMarkerKind !== 'none') {
      this.hitMarkerKind = 'none';
    }
    this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - realDt);
    this.throwAnimTimer = Math.max(0, this.throwAnimTimer - realDt);
    this.throwImpactFlashTimer = Math.max(0, this.throwImpactFlashTimer - realDt);
    this.throwFovPunch = damp(this.throwFovPunch, 0, 12, realDt);
    if (this.dashCooldown > 0) {
      this.dashCooldown = Math.max(0, this.dashCooldown - realDt);
    }
    // ALWAYS tick and clear player hit flash outside updatePlayer so downed/killcam/pause never leaves player glowing white!
    if (this.playerHitFlash > 0) {
      this.playerHitFlash = Math.max(0, this.playerHitFlash - realDt);
      if (!this.playerFlashActive) {
        this.playerFlashActive = true;
        this.setRigFlash(this.playerRig, 0xffb45c, 0.28);
      }
    } else if (this.playerFlashActive) {
      this.playerFlashActive = false;
      this.setRigFlash(this.playerRig, null);
    }
    if (!this.introActive && this.spawnGraceTimer > 0) {
      this.spawnGraceTimer = Math.max(0, this.spawnGraceTimer - realDt);
      if (this.pz < 18) this.spawnGraceTimer = 0;
    }
    this.muzzleFlashMesh.visible = this.muzzleFlashTimer > 0;
    if (!this.killCam.active) {
      if (this.throwImpactFlashTimer > 0) {
        this.accentLight.color.setHex(0xffd25a);
        this.accentLight.intensity = 10.5 * (this.throwImpactFlashTimer / 0.18);
      } else if (this.muzzleFlashTimer > 0) {
        this.accentLight.color.setHex(0xffb452);
        this.accentLight.intensity = 7.5;
      } else {
        this.accentLight.intensity = damp(this.accentLight.intensity, 0, 14, realDt);
      }
    }

    // Apply queued touch look immediately (zero-lag 1:1 response)
    if (
      Math.abs(this.touchLookPendingYaw) > 0.00001 ||
      Math.abs(this.touchLookPendingPitch) > 0.00001
    ) {
      this.camYaw += this.touchLookPendingYaw;
      this.camPitch = clamp(this.camPitch + this.touchLookPendingPitch, -0.6, 0.48);
      this.touchLookPendingYaw = 0;
      this.touchLookPendingPitch = 0;
    }

    // Hitstop freezes physics while rendering & shake continue
    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= realDt;
      this.updateCamera(realDt);
      return;
    }

    // Desert jeep drift insertion intro plays before live combat begins
    if (this.introActive) {
      this.updateIntroCutscene(realDt);
      this.hudEmitAccum += realDt;
      if (this.hudEmitAccum >= 0.08) {
        this.hudEmitAccum = 0;
        this.emitHud();
      }
      return;
    }

    // Victory helicopter rope extraction cinematic synced to the song's beat drop
    if (this.extractActive) {
      this.updateExtractCutscene(realDt);
      this.updateParticles(realDt);
      this.hudEmitAccum += realDt;
      if (this.hudEmitAccum >= 0.08) {
        this.hudEmitAccum = 0;
        this.emitHud();
      }
      return;
    }

    // Step slow-motion last-bullet kill-cam if active
    let timeScale = 1.0;
    if (this.killCam.active) {
      const kcRes = stepKillCam(this.killCam, realDt);
      this.killCam = kcRes.state;
      timeScale = kcRes.timeScale;

      if (kcRes.justEnteredImpact) {
        this.audio.playKillCamImpact();
        this.hitstopTimer = 0.055;
        this.trauma = 0.72;
        this.spawnImpactParticles(this.killCam.impactPos, this.killCam.isHeadshot ? 0xf5c86b : 0xd96e3c, 22, 6.8);
        this.triggerShockwave(this.killCam.impactPos);
      }

      if (kcRes.finished) {
        this.finishKillCam();
      }
    }

    const simDt = realDt * timeScale;
    this.elapsedSeconds += simDt;

    // Trailing ghost health bars decay smoothly
    this.playerGhostHp = damp(this.playerGhostHp, this.playerHp, 3.2, realDt);
    this.currentRecoil = damp(this.currentRecoil, 0, 12, realDt);
    this.recoilKickPos = damp(this.recoilKickPos, 0, 16, realDt);
    this.landingDip = damp(this.landingDip, 0, 11, realDt);
    this.crosshairSpread = damp(this.crosshairSpread, 0, 9, realDt);

    if (!this.coopActive) {
      if (this.outcomePending === 'victory' && !this.killCam.active) {
        this.victoryDelayTimer -= realDt;
        if (this.victoryDelayTimer <= 0) {
          this.startExtractCutscene();
          return;
        }
      }
      if (this.outcomePending === 'defeat') {
        this.defeatDelayTimer -= realDt;
        if (this.defeatDelayTimer <= 0) { this.completeRun(false); return; }
      }
    }

    if (!this.killCam.active && !this.outcomePending && !this.coopMyDowned) {
      this.updatePlayer(simDt);
      this.updateWeapon(simDt);
    } else if (this.coopMyDowned) {
      this.playerRig.bodyPivot.position.y = damp(this.playerRig.bodyPivot.position.y, -0.45, 10, realDt);
      this.playerRig.torsoGroup.rotation.x = damp(this.playerRig.torsoGroup.rotation.x, 0.55, 10, realDt);
    }

    this.updatePickupsAndThrow(realDt, simDt);
    if (this.coopActive && !this.coopIsHost) this.updateRemoteEnemies(simDt, realDt);
    else this.updateEnemies(simDt, realDt);
    this.updateCoopRuntime(realDt);
    this.updatePortableShields(realDt);
    this.updateShieldPreview();
    this.updateParticles(simDt);
    this.updateTracers(realDt);
    this.updateBrassCasings(simDt);
    this.updateDustPlumes(realDt);
    this.updateShockwave(realDt);
    this.updateCamera(realDt);

    // Throttled React HUD emit (deduplicated via signature so idle frames trigger zero React renders)
    this.hudEmitAccum += realDt;
    if (this.hudEmitAccum >= 0.06) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }
  }

  private finishKillCam(): void {
    this.killCam.active = false;
    this.bulletGroup.visible = false;
    this.accentLight.intensity = 0;
    this.clearFireInputs();
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchLookPendingYaw = 0;
    this.touchLookPendingPitch = 0;
    document.body.dataset.killcam = 'idle';
    this.emitHud();
  }

  private updatePlayer(dt: number): void {
    // Update nearby cover detection (zero-alloc pre-filtered cover list)
    this.coverCandidate = findBestCover({ x: this.px, y: this.py, z: this.pz }, PLAYER_RADIUS, this.coverCollidersAll, 1.9);

    const aiming = this.isAiming();
    const firing = this.mouseDown || this.touchFire;

    // Input axes relative to camera yaw (keyboard + analog touch joystick)
    let inForward = this.touchMoveY;
    let inRight = this.touchMoveX;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inForward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inRight += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inRight -= 1;

    const len = Math.hypot(inForward, inRight);
    if (len > 1) {
      inForward /= len;
      inRight /= len;
    }

    // Forward/Right unit vectors from camera yaw (yaw=0 faces -Z)
    const fwdX = -Math.sin(this.camYaw);
    const fwdZ = -Math.cos(this.camYaw);
    const rightX = Math.cos(this.camYaw);
    const rightZ = -Math.sin(this.camYaw);

    const touchSprint = this.touchMoveY > 0.88 && Math.hypot(this.touchMoveX, this.touchMoveY) > 0.9;
    const sprinting =
      ((this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) || touchSprint) &&
      !aiming &&
      !this.activeCover &&
      !this.manualCrouch &&
      inForward > 0.2;

    if (this.activeCover) {
      // Tactical cover mode!
      const isPeeking = aiming || firing;
      this.activeCover.peeking = isPeeking;
      const targetCrouch = this.activeCover.kind === 'low' && !isPeeking ? 1 : this.manualCrouch ? 1 : 0.25;
      this.crouchBlend = damp(this.crouchBlend, targetCrouch, 11, dt);
      this.peekBlend = damp(this.peekBlend, isPeeking ? 1 : 0, 12, dt);

      // Slide cleanly along barrier edge
      const worldMoveX = fwdX * inForward + rightX * inRight;
      const worldMoveZ = fwdZ * inForward + rightZ * inRight;
      const slid = slideAlongCover({ x: this.px, y: this.py, z: this.pz }, this.activeCover, worldMoveX, worldMoveZ, 3.8 * dt);
      this.pvx = (slid.x - this.px) / Math.max(dt, 0.001);
      this.pvz = (slid.z - this.pz) / Math.max(dt, 0.001);
      this.px = slid.x;
      this.pz = slid.z;

      // Break out of cover if player pulls sharply back away from barrier or jumps
      const pullDot = worldMoveX * this.activeCover.normalX + worldMoveZ * this.activeCover.normalZ;
      if (pullDot > 0.72 || this.jumpBufferTimer > 0) {
        this.activeCover = null;
        this.emitHud();
      }
    } else if (this.dashTimer > 0) {
      // Tactical forward slide-dash!
      this.dashTimer = Math.max(0, this.dashTimer - dt);
      const dv = computeDashVelocity(this.dashTimer + dt, this.dashDuration, this.dashDirX, this.dashDirZ);
      this.pvx = dv.vx;
      this.pvz = dv.vz;
      this.crouchBlend = damp(this.crouchBlend, 1.0, 22, dt);
      this.peekBlend = damp(this.peekBlend, 0, 16, dt);

      const nextPos = resolveCylinderCollisions(
        { x: this.px + this.pvx * dt, y: this.py, z: this.pz + this.pvz * dt },
        PLAYER_RADIUS,
        PLAYER_HEIGHT * 0.65,
        this.movementCollidersAll,
        PLAY_BOUNDS
      );
      this.px = nextPos.x;
      this.pz = nextPos.z;

      // Crisp desert boot slide spray & fine grit flecks behind heels
      this.dashDustAccum += dt;
      if (this.dashDustAccum >= 0.022) {
        this.dashDustAccum = 0;
        const gritColors = [0xd6b682, 0xb89662, 0x8d7b60, 0xffe0a6];
        for (let k = 0; k < 2; k++) {
          const isSpark = k === 1 && Math.random() < 0.28;
          this.spawnSingleParticle(
            this.px - this.dashDirX * (0.28 + Math.random() * 0.24) + (Math.random() - 0.5) * 0.36,
            0.08 + Math.random() * 0.12,
            this.pz - this.dashDirZ * (0.28 + Math.random() * 0.24) + (Math.random() - 0.5) * 0.36,
            -this.dashDirX * (2.6 + Math.random() * 1.8) + (Math.random() - 0.5) * 1.6,
            0.9 + Math.random() * 1.4,
            -this.dashDirZ * (2.6 + Math.random() * 1.8) + (Math.random() - 0.5) * 1.6,
            0.22 + Math.random() * 0.16,
            isSpark ? 0.032 : 0.048 + Math.random() * 0.034,
            isSpark ? 0.95 : 0.62,
            isSpark ? 0xffd27a : gritColors[Math.floor(Math.random() * 3)]
          );
        }
      }
    } else {
      this.crouchBlend = damp(this.crouchBlend, this.manualCrouch ? 1 : 0, 14, dt);
      this.peekBlend = damp(this.peekBlend, 0, 12, dt);

      const moveSpeed = sprinting ? 9.4 : this.manualCrouch ? 3.8 : aiming ? 4.8 : 6.7;
      const targetVx = (fwdX * inForward + rightX * inRight) * moveSpeed;
      const targetVz = (fwdZ * inForward + rightZ * inRight) * moveSpeed;
      const accel = this.onGround ? 38 : 14;

      this.pvx = damp(this.pvx, targetVx, accel, dt);
      this.pvz = damp(this.pvz, targetVz, accel, dt);

      const nextPos = resolveCylinderCollisions(
        { x: this.px + this.pvx * dt, y: this.py, z: this.pz + this.pvz * dt },
        PLAYER_RADIUS,
        PLAYER_HEIGHT,
        this.movementCollidersAll,
        PLAY_BOUNDS
      );
      this.px = nextPos.x;
      this.pz = nextPos.z;
    }

    // Coyote time & buffered jump
    if (this.onGround) this.coyoteTimer = 0.1;
    else this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this.pvy = 8.4;
      this.onGround = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.audio.playFootstep();
    }

    // Gravity & ground landing (with crisp landing dip recovery)
    this.prevOnGround = this.onGround;
    const prevVy = this.pvy;
    this.pvy -= GRAVITY * dt;
    this.py += this.pvy * dt;
    if (this.py <= 0) {
      if (!this.prevOnGround && prevVy < -2.2) {
        this.landingDip = clamp(Math.abs(prevVy) / 10, 0.35, 1.0);
        this.audio.playFootstep();
      }
      this.py = 0;
      this.pvy = 0;
      this.onGround = true;
    }

    // Smooth operator rotation toward camera aim direction (tactical strafe shooter feel)
    const speed = Math.hypot(this.pvx, this.pvz);
    if (aiming || firing || this.activeCover || this.aimingThrow) {
      this.playerYaw = dampAngle(this.playerYaw, this.camYaw, 36, dt);
    } else if (speed > 0.3) {
      const targetYaw = this.camYaw;
      this.playerYaw = dampAngle(this.playerYaw, targetYaw, 28, dt);
    }

    // Distance-synced Free Fire-inspired stride cycle & footsteps
    if (this.onGround && speed > 0.5) {
      this.stridePhase += speed * dt * (sprinting ? 2.68 : 2.2);
      this.footstepAccum += speed * dt;
      if (this.footstepAccum >= (sprinting ? 2.18 : 2.02)) {
        this.footstepAccum = 0;
        this.audio.playFootstep();
      }
    } else {
      this.stridePhase = damp(this.stridePhase, 0, 9, dt);
    }

    // ---- Hyper-Realistic Human Biomechanical Locomotion (Gait, Pelvis Drop, Spine Counter-Twist & Idle Breathing) ----
    const runNorm = this.onGround ? clamp(speed / 6.6, 0, 1.4) : 0;
    const movingAmt = this.onGround ? clamp((speed - 0.32) / 2.0, 0, 1) : 0;
    const idleAmt = 1 - movingAmt;
    const strideSin = Math.sin(this.stridePhase);
    const strideCos = Math.cos(this.stridePhase);
    const nowSec = performance.now() * 0.001;
    const breath = Math.sin(nowSec * 2.1);
    const idleShift = Math.sin(nowSec * 0.65);

    // Compute lateral strafe velocity for natural leaning into turns/strafes
    const strafeVel = rightX * this.pvx + rightZ * this.pvz;
    const strafeBank = clamp(strafeVel / 6.5, -1, 1);

    // Snappy double-frequency vertical sprint bounce with athletic flight pop & lively hip sway
    const hipBounce =
      this.onGround && speed > 0.4
        ? (Math.abs(strideCos) * (sprinting ? 0.118 : 0.056) - (sprinting ? 0.038 : 0.015)) * movingAmt
        : breath * 0.006;
    const hipSway =
      this.onGround && speed > 0.4
        ? strideSin * (sprinting ? 0.052 : 0.026) * movingAmt
        : idleShift * 0.008 * idleAmt;
    // Calibrated hip drop keeps bent-knee crouch boots grounded near y = 0 while dropping silhouette clearly
    const crouchDrop = this.crouchBlend * 0.30 + this.landingDip * 0.18;

    this.playerRig.root.position.set(this.px, this.py, this.pz);
    this.playerRig.root.rotation.y = this.playerYaw;
    this.playerRig.bodyPivot.position.y = -crouchDrop + hipBounce;
    this.playerRig.bodyPivot.position.x = hipSway;
    // Natural human pelvic counter-twist & swing-side hip drop (Trendelenburg gait) + strafe lean
    this.playerRig.bodyPivot.rotation.y = damp(
      this.playerRig.bodyPivot.rotation.y,
      this.onGround ? -strideSin * (sprinting ? 0.085 : 0.045) * movingAmt : 0,
      14,
      dt
    );
    this.playerRig.bodyPivot.rotation.z = damp(
      this.playerRig.bodyPivot.rotation.z,
      this.onGround
        ? strideSin * (sprinting ? 0.038 : 0.022) * movingAmt - strafeBank * 0.042
        : -strafeBank * 0.03,
      12,
      dt
    );
    // Subtle breathing ribcage lift
    this.playerRig.torsoGroup.position.y = 0.90 + breath * 0.007 * (1 + movingAmt * 0.4);

    const specNow = WEAPONS[this.weaponId];
    const isSniper = specNow.soundKind === 'sniper';
    const boltCycle =
      isSniper && this.fireCooldown > 0.25 && this.fireCooldown < specNow.fireInterval - 0.08
        ? Math.sin(clamp((this.fireCooldown - 0.25) / Math.max(0.2, specNow.fireInterval - 0.33), 0, 1) * Math.PI)
        : 0;
    const reloadWave = this.reloading ? Math.sin(clamp(this.reloadTimer / specNow.reloadTime, 0, 1) * Math.PI) : 0;

    if (this.dashTimer > 0 && this.onGround) {
      // Dramatic athletic knee-slide pose!
      this.playerRig.bodyPivot.position.y = -0.46;
      this.playerRig.bodyPivot.rotation.z = damp(this.playerRig.bodyPivot.rotation.z, -0.14, 18, dt);
      this.playerRig.leftLeg.rotation.x = damp(this.playerRig.leftLeg.rotation.x, 1.18, 22, dt);
      this.playerRig.leftKnee.rotation.x = damp(this.playerRig.leftKnee.rotation.x, -0.22, 22, dt);
      this.playerRig.rightLeg.rotation.x = damp(this.playerRig.rightLeg.rotation.x, -0.48, 22, dt);
      this.playerRig.rightKnee.rotation.x = damp(this.playerRig.rightKnee.rotation.x, -1.52, 22, dt);
      this.playerRig.torsoGroup.rotation.x = damp(this.playerRig.torsoGroup.rotation.x, -0.44, 18, dt);
      this.playerRig.torsoGroup.rotation.y = damp(this.playerRig.torsoGroup.rotation.y, 0.14, 16, dt);
      this.playerRig.torsoGroup.rotation.z = damp(this.playerRig.torsoGroup.rotation.z, -0.08, 16, dt);
      this.playerRig.headGroup.rotation.x = damp(this.playerRig.headGroup.rotation.x, 0.36 - this.camPitch * 0.4, 18, dt);
      this.playerRig.leftArm.rotation.x = damp(this.playerRig.leftArm.rotation.x, -0.35, 16, dt);
      this.playerRig.leftElbow.rotation.x = damp(this.playerRig.leftElbow.rotation.x, -0.55, 16, dt);
      this.playerRig.rightArm.rotation.x = damp(this.playerRig.rightArm.rotation.x, -0.18 - this.camPitch * 0.4, 16, dt);
      this.playerRig.rightElbow.rotation.x = damp(this.playerRig.rightElbow.rotation.x, -0.2, 16, dt);
    } else if (!this.onGround) {
      // Parkour asymmetric airborne knee-tuck pose responsive to vertical velocity
      const vyNorm = clamp(this.pvy / 8.4, -1, 1);
      const tuck = 0.68 + Math.max(0, vyNorm) * 0.34;
      this.playerRig.leftLeg.rotation.x = damp(this.playerRig.leftLeg.rotation.x, tuck, 14, dt);
      this.playerRig.leftKnee.rotation.x = damp(this.playerRig.leftKnee.rotation.x, -1.08 - Math.max(0, vyNorm) * 0.22, 14, dt);
      this.playerRig.rightLeg.rotation.x = damp(this.playerRig.rightLeg.rotation.x, -0.32 - vyNorm * 0.22, 14, dt);
      this.playerRig.rightKnee.rotation.x = damp(this.playerRig.rightKnee.rotation.x, -0.58 + Math.min(0, vyNorm) * 0.28, 14, dt);

      this.playerRig.torsoGroup.rotation.x = damp(this.playerRig.torsoGroup.rotation.x, 0.22 - vyNorm * 0.14 - this.recoilKickPos * 1.1, 12, dt);
      this.playerRig.torsoGroup.rotation.y = damp(this.playerRig.torsoGroup.rotation.y, -this.recoilKickPos * 0.65, 12, dt);
      this.playerRig.torsoGroup.rotation.z = damp(this.playerRig.torsoGroup.rotation.z, 0.05 - strafeBank * 0.04, 10, dt);
      this.playerRig.headGroup.rotation.x = damp(this.playerRig.headGroup.rotation.x, -0.16 - this.camPitch * 0.32, 14, dt);

      this.playerRig.leftArm.rotation.x = damp(this.playerRig.leftArm.rotation.x, -0.45 - vyNorm * 0.22, 12, dt);
      this.playerRig.leftElbow.rotation.x = damp(this.playerRig.leftElbow.rotation.x, -0.42, 12, dt);
      this.playerRig.rightArm.rotation.x = damp(this.playerRig.rightArm.rotation.x, -this.camPitch * 0.45 - 0.18 + this.currentRecoil * 2.2, 16, dt);
      this.playerRig.rightElbow.rotation.x = damp(this.playerRig.rightElbow.rotation.x, -this.recoilKickPos * 1.3, 18, dt);
    } else {
      // High-knee explosive drive (+X forward) & whip-like rear heel kick (-X bend)
      const fwdDriveAmp = sprinting ? 1.24 : this.crouchBlend > 0.2 ? 0.56 : 0.80;
      const pushOffAmp = sprinting ? 0.88 : this.crouchBlend > 0.2 ? 0.44 : 0.62;
      const lHipRaw = strideSin >= 0 ? strideSin * fwdDriveAmp : strideSin * pushOffAmp;
      const rHipRaw = -strideSin >= 0 ? -strideSin * fwdDriveAmp : -strideSin * pushOffAmp;
      // Relaxed asymmetrical combat stance when standing still (zero stiff mannequin legs)
      const lIdleHip = 0.09 * idleAmt;
      const rIdleHip = -0.07 * idleAmt;
      const lIdleKnee = -0.14 * idleAmt;
      const rIdleKnee = -0.08 * idleAmt;
      const lHipRun = lHipRaw * movingAmt + lIdleHip;
      const rHipRun = rHipRaw * movingAmt + rIdleHip;

      // Sharp heel-kick whip right after toe-off, opening crisply before heel strike
      const lHeelWhip = Math.pow(Math.max(0, Math.sin(this.stridePhase - 0.85)), 1.25);
      const rHeelWhip = Math.pow(Math.max(0, -Math.sin(this.stridePhase - 0.85)), 1.25);
      const lTrailFold = Math.max(0, -strideSin);
      const rTrailFold = Math.max(0, strideSin);
      const lKneeRun = -(0.10 + lHeelWhip * (sprinting ? 1.48 : 0.92) + lTrailFold * (sprinting ? 0.42 : 0.22)) * movingAmt + lIdleKnee;
      const rKneeRun = -(0.10 + rHeelWhip * (sprinting ? 1.48 : 0.92) + rTrailFold * (sprinting ? 0.42 : 0.22)) * movingAmt + rIdleKnee;

      // Grounded tactical combat crouch leg stance (boots grounded, low-profile knee flex)
      const cb = this.crouchBlend;
      const lHipCrouch = 1.12 + lHipRun * 0.42;
      const lKneeCrouch = -1.24 + lKneeRun * 0.25;
      const rHipCrouch = 0.36 + rHipRun * 0.42;
      const rKneeCrouch = -1.26 + rKneeRun * 0.25;

      // Heavy athletic knee-absorbing landing dip + recoil bracing
      const landHip = this.landingDip * 0.62 + this.recoilKickPos * 0.25;
      const landKnee = -this.landingDip * 1.12 - this.recoilKickPos * 0.35;

      const targetLHip = lerp(lHipRun, lHipCrouch, cb) + landHip;
      const targetLKnee = lerp(lKneeRun, lKneeCrouch, cb) + landKnee;
      const targetRHip = lerp(rHipRun, rHipCrouch, cb) + landHip;
      const targetRKnee = lerp(rKneeRun, rKneeCrouch, cb) + landKnee;

      this.playerRig.leftLeg.rotation.x = damp(this.playerRig.leftLeg.rotation.x, targetLHip, 21, dt);
      this.playerRig.leftKnee.rotation.x = damp(this.playerRig.leftKnee.rotation.x, targetLKnee, 22, dt);
      this.playerRig.rightLeg.rotation.x = damp(this.playerRig.rightLeg.rotation.x, targetRHip, 21, dt);
      this.playerRig.rightKnee.rotation.x = damp(this.playerRig.rightKnee.rotation.x, targetRKnee, 22, dt);

      // Aggressive forward torso lean, athletic shoulder counter-twist & smooth turn bank
      const sprintLean = sprinting ? 0.36 : movingAmt * 0.11 * Math.min(1, runNorm);
      const firingRockBack = -this.recoilKickPos * 1.38;
      const targetTorsoX =
        cb * 0.44 + sprintLean + this.landingDip * 0.22 + firingRockBack + breath * 0.02 + (aiming ? 0.08 : 0);
      const targetTorsoY =
        movingAmt > 0.05 && !aiming && !firing
          ? strideSin * (sprinting ? 0.28 : 0.13) * movingAmt - this.recoilKickPos * 0.72
          : (aiming ? -0.14 : idleShift * 0.045) - this.recoilKickPos * 0.85 + reloadWave * 0.14;
      const targetTorsoZ =
        this.peekBlend * -0.15 +
        strideSin * (sprinting ? -0.075 : -0.032) * movingAmt -
        strafeBank * 0.052 +
        hipSway * -0.75 -
        reloadWave * 0.08;

      this.playerRig.torsoGroup.rotation.x = damp(this.playerRig.torsoGroup.rotation.x, targetTorsoX, 17, dt);
      this.playerRig.torsoGroup.rotation.y = damp(this.playerRig.torsoGroup.rotation.y, targetTorsoY, 17, dt);
      this.playerRig.torsoGroup.rotation.z = damp(this.playerRig.torsoGroup.rotation.z, targetTorsoZ, 17, dt);

      // Head stabilization counter-pitching & subtle idle micro-scan so operator feels alive
      const headPitchTarget = -targetTorsoX * 0.74 - this.camPitch * 0.44 + this.recoilKickPos * 0.42;
      const headYawTarget = -targetTorsoY * 0.84 + (idleAmt > 0.7 && !aiming ? Math.sin(nowSec * 0.9) * 0.05 : 0);
      this.playerRig.headGroup.rotation.x = damp(this.playerRig.headGroup.rotation.x, headPitchTarget, 18, dt);
      this.playerRig.headGroup.rotation.y = damp(this.playerRig.headGroup.rotation.y, headYawTarget, 18, dt);
      this.playerRig.headGroup.rotation.z = damp(this.playerRig.headGroup.rotation.z, -targetTorsoZ * 0.65, 16, dt);

      // Articulated arms: braced ADS weld, reload dip, or energetic Free Fire bent-elbow sprint pump
      if (this.reloading) {
        this.playerRig.leftArm.rotation.x = damp(this.playerRig.leftArm.rotation.x, 0.34 * reloadWave - 0.12, 16, dt);
        this.playerRig.leftElbow.rotation.x = damp(this.playerRig.leftElbow.rotation.x, -0.58 * reloadWave, 16, dt);
        this.playerRig.rightArm.rotation.x = damp(this.playerRig.rightArm.rotation.x, -0.18 + 0.14 * reloadWave, 14, dt);
        this.playerRig.rightElbow.rotation.x = damp(this.playerRig.rightElbow.rotation.x, -0.18 * reloadWave, 14, dt);
      } else if (aiming || firing || this.aimingThrow || this.aimingShield) {
        this.playerRig.leftArm.rotation.x = damp(
          this.playerRig.leftArm.rotation.x,
          -this.camPitch * 0.46 + this.currentRecoil * 1.45 + (this.aimingThrow ? -0.55 : this.aimingShield ? -0.48 : 0),
          20,
          dt
        );
        this.playerRig.leftElbow.rotation.x = damp(this.playerRig.leftElbow.rotation.x, -this.recoilKickPos * 0.9 - (this.aimingShield ? 0.32 : 0), 20, dt);
        this.playerRig.rightArm.rotation.x = damp(
          this.playerRig.rightArm.rotation.x,
          -this.camPitch * 0.64 + this.currentRecoil * 2.9 + (this.aimingThrow ? -0.92 : 0) + boltCycle * 0.22,
          22,
          dt
        );
        this.playerRig.rightElbow.rotation.x = damp(
          this.playerRig.rightElbow.rotation.x,
          -this.recoilKickPos * 1.7 - boltCycle * 0.38,
          22,
          dt
        );
      } else {
        const armPump = strideSin * (sprinting ? 0.72 : 0.28) * movingAmt;
        const leftBend = sprinting ? -(0.62 + Math.max(0, -strideSin) * 0.44) : -0.22 * movingAmt;
        const rightBend = sprinting ? -(0.54 + Math.max(0, strideSin) * 0.36) : -0.16 * movingAmt;
        this.playerRig.leftArm.rotation.x = damp(
          this.playerRig.leftArm.rotation.x,
          -armPump - (sprinting ? 0.24 : 0),
          17,
          dt
        );
        this.playerRig.leftElbow.rotation.x = damp(this.playerRig.leftElbow.rotation.x, leftBend, 18, dt);
        this.playerRig.rightArm.rotation.x = damp(
          this.playerRig.rightArm.rotation.x,
          -this.camPitch * 0.42 + armPump * 0.42 + (sprinting ? 0.16 : 0) + this.currentRecoil * 2.6 + boltCycle * 0.22,
          18,
          dt
        );
        this.playerRig.rightElbow.rotation.x = damp(
          this.playerRig.rightElbow.rotation.x,
          rightBend - this.recoilKickPos * 1.5 - boltCycle * 0.36,
          19,
          dt
        );
      }
    }

    // Dynamic throw whip-and-follow-through layered over arm & torso pose
    if (this.throwAnimTimer > 0) {
      const p = 1 - clamp(this.throwAnimTimer / 0.42, 0, 1);
      // Fast windup (0..0.28), explosive forward whip (0.28..0.62), smooth settle
      const whip =
        p < 0.28
          ? -Math.sin((p / 0.28) * Math.PI * 0.5) * 1.25
          : p < 0.62
            ? lerp(-1.25, 1.38, (p - 0.28) / 0.34)
            : lerp(1.38, 0, (p - 0.62) / 0.38);
      this.playerRig.rightArm.rotation.x = -whip * 1.15 - 0.25;
      this.playerRig.rightElbow.rotation.x = p < 0.35 ? -0.95 : -0.18;
      this.playerRig.leftArm.rotation.x = lerp(this.playerRig.leftArm.rotation.x, 0.35 * (p < 0.5 ? 1 : 0.3), 0.7);
      this.playerRig.torsoGroup.rotation.y += whip * 0.42;
      this.playerRig.torsoGroup.rotation.x += Math.max(0, whip) * 0.16;
    }

    // Energetic Free Fire cross-body tactical rifle carry during sprint + crisp recoil kickback
    const sprintCarry = sprinting && !aiming && !firing && !this.reloading && !this.aimingShield;
    const sprintCant = sprintCarry ? 0.44 + strideSin * 0.09 * movingAmt : 0;
    const sprintPitch = sprintCarry ? -0.14 + Math.abs(strideCos) * 0.06 * movingAmt : 0;
    const sprintShiftX = sprintCarry ? -0.055 + strideSin * 0.03 * movingAmt : 0;
    this.playerRig.gunGroup.position.x = damp(this.playerRig.gunGroup.position.x, sprintShiftX, 15, dt);
    this.playerRig.gunGroup.position.z = -0.38 + this.recoilKickPos * (isSniper ? 1.25 : 1.0);
    this.playerRig.gunGroup.rotation.x = damp(
      this.playerRig.gunGroup.rotation.x,
      this.recoilKickPos * (isSniper ? 2.1 : 1.65) - reloadWave * 0.28 + sprintPitch,
      16,
      dt
    );
    this.playerRig.gunGroup.rotation.z = damp(
      this.playerRig.gunGroup.rotation.z,
      sprintCant + reloadWave * 0.58 - boltCycle * 0.26,
      15,
      dt
    );

    if (this.playerFlinchTimer > 0) {
      this.playerFlinchTimer = Math.max(0, this.playerFlinchTimer - dt);
      const flinchAmt = this.playerFlinchTimer / 0.18;
      this.playerRig.torsoGroup.rotation.x += this.playerFlinchPitch * flinchAmt;
      this.playerRig.torsoGroup.rotation.z += this.playerFlinchRoll * flinchAmt;
    }
    this.hitKickYaw = damp(this.hitKickYaw, 0, 18, dt);
    this.hitKickPitch = damp(this.hitKickPitch, 0, 18, dt);
    for (let i = this.damageArcs.length - 1; i >= 0; i--) {
      this.damageArcs[i].timer -= dt;
      if (this.damageArcs[i].timer <= 0) {
        this.damageArcs.splice(i, 1);
      }
    }
  }

  private updateWeapon(dt: number): void {
    const spec = WEAPONS[this.weaponId];
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);

    if (this.reloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloading = false;
        const needed = spec.magSize - this.magAmmo[this.weaponId];
        const take = Math.min(needed, this.reserveAmmo[this.weaponId]);
        this.magAmmo[this.weaponId] += take;
        this.reserveAmmo[this.weaponId] -= take;
        this.emitHud();
      }
      return;
    }

    const firing = this.mouseDown || this.touchFire;
    const wantsFire = firing && (spec.automatic || !this.semiAutoLocked);
    if (wantsFire && this.fireCooldown <= 0) {
      if (this.magAmmo[this.weaponId] <= 0) {
        this.startReload();
        return;
      }
      this.firePlayerShot();
      if (!spec.automatic) this.semiAutoLocked = true;
    }
  }

  private firePlayerShot(): void {
    this.spawnGraceTimer = 0;
    const spec = WEAPONS[this.weaponId];
    this.magAmmo[this.weaponId] -= 1;
    this.fireCooldown = spec.fireInterval;

    // Visual & audio weapon kick (scaled per SMG / Carbine / DMR / Sniper)
    this.audio.playGunshot(spec.soundKind, 1);
    this.muzzleFlashTimer = spec.soundKind === 'sniper' ? 0.085 : 0.055;
    this.currentRecoil = Math.min(0.11, this.currentRecoil + spec.recoilKick);
    this.recoilKickPos = Math.min(0.16, this.recoilKickPos + (spec.soundKind === 'sniper' ? 0.14 : spec.soundKind === 'dmr' ? 0.095 : spec.soundKind === 'smg' ? 0.042 : 0.064));
    this.crosshairSpread = Math.min(28, this.crosshairSpread + (spec.soundKind === 'sniper' ? 22 : spec.soundKind === 'dmr' ? 14 : spec.soundKind === 'smg' ? 5.2 : 6.5));
    this.trauma = Math.min(1, this.trauma + (spec.soundKind === 'sniper' ? 0.42 : spec.soundKind === 'dmr' ? 0.24 : spec.soundKind === 'smg' ? 0.065 : 0.1));
    this.camPitch = clamp(this.camPitch + spec.recoilKick * 0.46, -0.58, 0.45);

    // Muzzle world position
    this.playerRig.muzzlePoint.getWorldPosition(_v1);
    const muzzlePos: Vec3 = { x: _v1.x, y: _v1.y, z: _v1.z };
    this.accentLight.position.copy(_v1);

    // Cast aim ray from center of camera crosshair (crouching tightens weapon stability)
    const aiming = this.isAiming();
    const baseSpread = aiming ? spec.spreadAds : spec.spreadHip;
    const spread = this.manualCrouch ? baseSpread * 0.78 : baseSpread;
    _v2.set((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, -1).normalize();
    _v2.applyQuaternion(this.camera.quaternion).normalize();

    const camOrigin: Vec3 = {
      x: this.camera.position.x,
      y: this.camera.position.y,
      z: this.camera.position.z,
    };
    const camDir: Vec3 = { x: _v2.x, y: _v2.y, z: _v2.z };

    // Determine exact aim point (world, enemy, or explosive barrel)
    let bestT = spec.range;
    let hitPoint: Vec3 = {
      x: camOrigin.x + camDir.x * spec.range,
      y: camOrigin.y + camDir.y * spec.range,
      z: camOrigin.z + camDir.z * spec.range,
    };
    let hitNormal: Vec3 = { x: 0, y: 1, z: 0 };
    let hitKind: 'none' | 'world' | 'enemy' | 'barrel' | 'shield' = 'none';
    let hitEnemy: EnemyEntity | null = null;
    let hitHeadshot = false;
    let hitBarrel: BarrelEntity | null = null;
    let hitShieldId: string | null = null;

    // 1. World colliders + deployed portable shields
    for (const box of this.bulletCollidersAll) {
      const hit = intersectRayAABB(camOrigin, camDir, box, bestT);
      if (hit && hit.t < bestT && hit.t > 0.4) {
        bestT = hit.t;
        hitPoint = {
          x: camOrigin.x + camDir.x * hit.t,
          y: camOrigin.y + camDir.y * hit.t,
          z: camOrigin.z + camDir.z * hit.t,
        };
        hitNormal = hit.normal;
        if (box.id.startsWith('shield-') || box.id.startsWith('coop-shield-')) {
          hitKind = 'shield';
          hitShieldId = box.id;
        } else {
          hitKind = 'world';
          hitShieldId = null;
        }
      }
    }

    // 2. Ground plane y = 0
    if (camDir.y < -0.001) {
      const gt = -camOrigin.y / camDir.y;
      if (gt > 0.5 && gt < bestT) {
        bestT = gt;
        hitPoint = {
          x: camOrigin.x + camDir.x * gt,
          y: 0.02,
          z: camOrigin.z + camDir.z * gt,
        };
        hitNormal = { x: 0, y: 1, z: 0 };
        hitKind = 'world';
      }
    }

    // 3. Explosive barrels
    for (const barrel of this.barrels) {
      if (barrel.exploded) continue;
      const hit = intersectRaySphere(
        camOrigin,
        camDir,
        { x: barrel.x, y: barrel.y + barrel.height * 0.5, z: barrel.z },
        barrel.radius * 1.45,
        bestT
      );
      if (hit !== null && hit < bestT) {
        bestT = hit;
        hitPoint = {
          x: camOrigin.x + camDir.x * hit,
          y: camOrigin.y + camDir.y * hit,
          z: camOrigin.z + camDir.z * hit,
        };
        hitKind = 'barrel';
        hitBarrel = barrel;
        hitEnemy = null;
      }
    }

    // 4. Enemies (head sphere + torso capsule approximation)
    for (const enemy of this.enemies) {
      if (enemy.dead) continue;
      const headY = enemy.y + enemy.height - 0.19 - (enemy.crouching ? 0.34 : 0);
      const headHit = intersectRaySphere(
        camOrigin,
        camDir,
        { x: enemy.x, y: headY, z: enemy.z },
        enemy.headRadius * 1.32, // Generous crisp headshot zone
        bestT
      );
      if (headHit !== null && headHit < bestT) {
        bestT = headHit;
        hitPoint = {
          x: camOrigin.x + camDir.x * headHit,
          y: camOrigin.y + camDir.y * headHit,
          z: camOrigin.z + camDir.z * headHit,
        };
        hitKind = 'enemy';
        hitEnemy = enemy;
        hitHeadshot = true;
        hitBarrel = null;
        continue;
      }

      const bodyHit = intersectRayAABB(
        camOrigin,
        camDir,
        {
          id: enemy.id,
          minX: enemy.x - enemy.radius * 1.05,
          maxX: enemy.x + enemy.radius * 1.05,
          minY: enemy.y,
          maxY: enemy.y + enemy.height - 0.25 - (enemy.crouching ? 0.28 : 0),
          minZ: enemy.z - enemy.radius * 1.05,
          maxZ: enemy.z + enemy.radius * 1.05,
          blocksBullets: true,
          blocksMovement: false,
          material: 'wood',
        },
        bestT
      );
      if (bodyHit && bodyHit.t < bestT) {
        bestT = bodyHit.t;
        hitPoint = {
          x: camOrigin.x + camDir.x * bodyHit.t,
          y: camOrigin.y + camDir.y * bodyHit.t,
          z: camOrigin.z + camDir.z * bodyHit.t,
        };
        hitKind = 'enemy';
        hitEnemy = enemy;
        hitHeadshot = false;
        hitBarrel = null;
      }
    }

    // Spawn bright brass tracer line from muzzle to hitPoint
    this.spawnTracer(muzzlePos, hitPoint, 0xffd578);
    if (this.coopActive && this.coopTransport) {
      this.coopTransport.sendShot({ mx: muzzlePos.x, my: muzzlePos.y, mz: muzzlePos.z, tx: hitPoint.x, ty: hitPoint.y, tz: hitPoint.z, weaponId: spec.id });
    }

    // Eject spinning physical brass shell casing from rifle ejection port
    this.spawnBrassCasing(muzzlePos.x, muzzlePos.y - 0.04, muzzlePos.z, this.playerYaw);

    if (hitKind === 'enemy' && hitEnemy) {
      const dmg = computeShotDamage(spec, hitHeadshot);
      const lethal = isLethalShot(hitEnemy.hp, dmg);
      hitEnemy.alerted = true; hitEnemy.detection = 1; hitEnemy.unseenTimer = 0;
      hitEnemy.fireCooldown = Math.min(hitEnemy.fireCooldown, 0.25);
      hitEnemy.lastKnownPlayerX = this.px; hitEnemy.lastKnownPlayerZ = this.pz;
      hitEnemy.hitFlashTimer = 0.09;
      this.audio.playHitMarker(hitHeadshot || lethal);
      this.hitMarkerKind = lethal ? 'kill' : hitHeadshot ? 'headshot' : 'hit';
      this.hitMarkerTimer = lethal ? 0.42 : 0.18;

      if (this.coopActive && this.coopTransport) {
        this.spawnImpactParticles(hitPoint, hitHeadshot ? 0xffd275 : 0xd65e40, 8, 4.2);
        this.coopTransport.sendEnemyDamage({ enemyId: hitEnemy.id, damage: dmg, isHeadshot: hitHeadshot, weaponName: spec.name, shotStartX: muzzlePos.x, shotStartY: muzzlePos.y, shotStartZ: muzzlePos.z, impactX: hitPoint.x, impactY: hitPoint.y, impactZ: hitPoint.z, triggerKillCam: true });
      } else {
        hitEnemy.hp = Math.max(0, hitEnemy.hp - dmg);
        if (hitHeadshot) this.headshots += 1;
        const hitPos: Vec3 = { x: hitEnemy.x, y: hitEnemy.y + 1.2, z: hitEnemy.z };
        for (const ally of this.enemies) {
          if (ally.dead || ally.id === hitEnemy.id || ally.alerted) continue;
          const dAlly = Math.hypot(ally.x - hitEnemy.x, ally.z - hitEnemy.z);
          if (dAlly <= 14.5) {
            const allySeesHit = hasLineOfSightCoords(ally.x, ally.y + 1.4, ally.z, hitPos.x, hitPos.y, hitPos.z, this.bulletCollidersAll);
            if (allySeesHit || dAlly <= 9.5) {
              ally.detection = Math.max(ally.detection, allySeesHit ? 0.88 : 0.65);
              ally.lastKnownPlayerX = this.px; ally.lastKnownPlayerZ = this.pz;
              if (allySeesHit && dAlly <= 10.5) { ally.alerted = true; ally.detection = 1; ally.unseenTimer = 0; }
            }
          }
        }
        if (lethal) this.defeatEnemy(hitEnemy, muzzlePos, hitPoint, hitHeadshot, spec.name, true);
        else this.spawnImpactParticles(hitPoint, hitHeadshot ? 0xffd275 : 0xd65e40, 8, 4.2);
      }
    } else if (hitKind === 'barrel' && hitBarrel) {
      hitBarrel.hp -= spec.damage;
      this.spawnImpactParticles(hitPoint, 0xffc864, 10, 5.0);
      this.audio.playHitMarker(false);
      if (hitBarrel.hp <= 0) {
        if (this.coopActive && this.coopTransport) this.coopTransport.sendBarrelExplode(hitBarrel.id);
        else this.explodeBarrel(hitBarrel);
      }
    } else if (hitKind === 'shield' && hitShieldId) {
      this.damagePortableShield(hitShieldId, spec.damage * 0.45, hitPoint);
    } else if (hitKind === 'world') {
      this.spawnImpactParticles(hitPoint, 0xd9c29c, 6, 3.6, hitNormal);
      this.spawnBulletDecal(hitPoint, hitNormal);
      this.spawnDustPlume(
        hitPoint.x + hitNormal.x * 0.15,
        hitPoint.y + hitNormal.y * 0.15,
        hitPoint.z + hitNormal.z * 0.15,
        hitNormal.x * 0.9,
        0.55,
        hitNormal.z * 0.9,
        0.52,
        0.35,
        1.15,
        0.24
      );
    }

    // Aggressive gunshot hearing so nearby squads react & coordinate rapidly
    const soundRadius = this.manualCrouch ? 18 : 26;
    const shotOrigin: Vec3 = { x: this.px, y: this.py, z: this.pz };
    for (const e of this.enemies) {
      if (e.dead || e.alerted) continue;
      if (canEnemyHearSound({ x: e.x, y: e.y, z: e.z }, shotOrigin, soundRadius, this.bulletCollidersAll)) {
        const d = Math.hypot(e.x - this.px, e.z - this.pz);
        e.detection = Math.max(e.detection, d < 18 ? 1 : 0.78);
        e.lastKnownPlayerX = this.px;
        e.lastKnownPlayerZ = this.pz;
        if (d < 18) {
          e.alerted = true;
          e.detection = 1;
          e.unseenTimer = 0;
        }
      }
    }

    this.emitHud();
  }

  private explodeBarrel(barrel: BarrelEntity): void {
    if (barrel.exploded) return;
    barrel.exploded = true;
    barrel.mesh.visible = false;
    this.audio.playExplosion();
    this.trauma = Math.min(1, this.trauma + 0.85);
    this.hitstopTimer = 0.05;

    const pos: Vec3 = { x: barrel.x, y: barrel.y + 0.7, z: barrel.z };
    this.spawnImpactParticles(pos, 0xff8d2e, 34, 9.5);
    this.spawnImpactParticles(pos, 0x3b3530, 18, 5.2);
    this.triggerShockwave(pos);

    const blastRadius = 7.2;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const dist = Math.hypot(e.x - barrel.x, e.z - barrel.z);
      if (dist <= blastRadius) {
        const dmg = Math.round(lerp(180, 45, dist / blastRadius));
        const lethal = isLethalShot(e.hp, dmg);
        e.hp = Math.max(0, e.hp - dmg);
        e.alerted = true;
        e.detection = 1;
        e.unseenTimer = 0;
        if (lethal) {
          if (this.coopActive && this.coopTransport && this.coopIsHost) {
            this.coopTransport.sendEnemyDamage({ enemyId: e.id, damage: 250, isHeadshot: false, weaponName: 'Fuel Blast', shotStartX: pos.x, shotStartY: pos.y, shotStartZ: pos.z, impactX: e.x, impactY: e.y + 1.1, impactZ: e.z, triggerKillCam: false });
          } else if (!this.coopActive) {
            this.defeatEnemy(e, pos, { x: e.x, y: e.y + 1.1, z: e.z }, false, 'Fuel Blast', false);
          }
        }
      } else if (dist <= 16 && canEnemyHearSound({ x: e.x, y: e.y, z: e.z }, pos, 16, WORLD_COLLIDERS)) {
        e.detection = Math.max(e.detection, 0.8);
        e.lastKnownPlayerX = barrel.x;
        e.lastKnownPlayerZ = barrel.z;
      }
    }
    const pDist = Math.hypot(this.px - barrel.x, this.pz - barrel.z);
    if (pDist < blastRadius * 0.75) {
      this.applyPlayerDamage(Math.round(lerp(34, 10, pDist / blastRadius)), undefined, { x: barrel.x, y: barrel.y + 0.6, z: barrel.z });
    }
  }

  private defeatEnemy(
    enemy: EnemyEntity,
    shotStart: Vec3,
    impactPos: Vec3,
    isHeadshot: boolean,
    weaponName: string,
    triggerKillCam: boolean
  ): void {
    enemy.dead = true;
    enemy.deathTime = 0;
    enemy.hasToken = false;
    enemy.windupTimer = 0;
    if (enemy.rig.telegraphLine) enemy.rig.telegraphLine.visible = false;

    const dx = impactPos.x - shotStart.x;
    const dz = impactPos.z - shotStart.z;
    const dl = Math.hypot(dx, dz) || 1;
    enemy.deathFallDirX = dx / dl;
    enemy.deathFallDirZ = dz / dl;

    const cfg = ARCHETYPE_CONFIG[enemy.archetype];
    this.kills += 1;
    this.score += cfg.score + (isHeadshot ? 100 : 0);
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      try {
        localStorage.setItem(BEST_SCORE_KEY, String(this.bestScore));
      } catch {
        // ignore storage restrictions
      }
    }

    // Drop enemy rifle pickup so the player can grab & throw it for a one-shot kill!
    const remaining = this.enemies.filter((e) => !e.dead).length;
    if (remaining > 0) {
      this.spawnDroppedRifle(enemy.x, enemy.y, enemy.z);
    }

    // Count remaining living enemies FIRST — kill-cam plays ONLY for the final enemy!
    const launchKillCam = shouldTriggerKillCam(remaining, triggerKillCam);

    if (launchKillCam) {
      // Immediately clear held fire & movement inputs so unmounting touch controls can never stick!
      this.clearFireInputs();
      this.touchMoveX = 0;
      this.touchMoveY = 0;
      this.touchLookPendingYaw = 0;
      this.touchLookPendingPitch = 0;
      this.killCam = createInitialKillCam({
        startPos: shotStart,
        impactPos,
        enemyId: enemy.id,
        enemyLabel: enemy.label,
        isHeadshot,
        weaponName,
      });
      this.killCamOrbitAngle = Math.atan2(shotStart.x - impactPos.x, shotStart.z - impactPos.z) + 0.45;
      this.bulletGroup.visible = true;
      document.body.dataset.killcam = 'active';
      this.audio.playKillCamStart();
    } else {
      this.hitstopTimer = Math.max(this.hitstopTimer, 0.032);
      this.trauma = Math.min(1, this.trauma + 0.28);
      this.spawnImpactParticles(impactPos, isHeadshot ? 0xf5c86b : 0xd65e40, 16, 5.8);
    }

    // Check victory condition — play win voice immediately alongside the final kill-cam
    if (remaining === 0) {
      this.outcomePending = 'victory';
      this.victoryDelayTimer = launchKillCam ? 0.35 : 0.7;
      if (!this.victoryAudioPlayed) {
        this.victoryAudioPlayed = true;
        this.audio.playOutcome(true);
      }
    }

    this.emitHud();
  }

  private triggerLocalHitReaction(attackerPos?: Vec3): void {
    this.playerHitFlash = 0.065;
    this.playerFlinchTimer = 0.16;
    this.trauma = Math.min(1, this.trauma + 0.15);

    let dirX = -Math.sin(this.camYaw);
    let dirZ = -Math.cos(this.camYaw);
    if (attackerPos) {
      const dx = attackerPos.x - this.px;
      const dz = attackerPos.z - this.pz;
      const d = Math.hypot(dx, dz) || 1;
      dirX = dx / d;
      dirZ = dz / d;
      // Register directional hit arc (keep up to 3 active arcs simultaneously)
      if (this.damageArcs.length >= 3) this.damageArcs.shift();
      this.damageArcs.push({
        worldX: attackerPos.x,
        worldZ: attackerPos.z,
        timer: 0.48,
        maxTimer: 0.48,
      });
    }

    // Physical torso flinch away from impact + subtle directional camera kick
    const cosY = Math.cos(this.camYaw);
    const sinY = Math.sin(this.camYaw);
    const sideDot = dirX * cosY - dirZ * sinY;
    const frontDot = -dirX * sinY - dirZ * cosY;
    this.playerFlinchPitch = -Math.sign(frontDot || 1) * 0.22;
    this.playerFlinchRoll = -sideDot * 0.24;
    this.hitKickYaw = -sideDot * 0.035;
    this.hitKickPitch = -0.022;

    // Bright tactical armor-hit sparks & fabric puff directly on the player rig
    const hitWorldX = this.px + dirX * 0.34;
    const hitWorldY = this.py + 1.18 - this.crouchBlend * 0.28;
    const hitWorldZ = this.pz + dirZ * 0.34;
    this.spawnImpactParticles({ x: hitWorldX, y: hitWorldY, z: hitWorldZ }, 0xffe4ad, 7, 3.6);
    this.spawnSingleParticle(hitWorldX, hitWorldY, hitWorldZ, dirX * 2.1, 0.8, dirZ * 2.1, 0.16, 0.22, 0.72, 0xffffff);
  }

  private applyPlayerDamage(amount: number, targetPlayerId?: string, attackerPos?: Vec3): void {
    if (this.outcomePending || amount <= 0) return;
    if (this.coopActive && this.coopTransport) {
      const targetId = targetPlayerId || this.coopMyId;
      if (targetId === this.coopMyId) {
        if (this.coopMyDowned) return;
        this.triggerLocalHitReaction(attackerPos);
        this.audio.playPlayerHurt();
      }
      this.coopTransport.sendPlayerDamage(amount, targetId);
      return;
    }
    if (this.coopMyDowned) return;
    this.playerHp = Math.max(0, this.playerHp - amount);
    this.damageTaken += amount;
    this.triggerLocalHitReaction(attackerPos);
    this.audio.playPlayerHurt();

    if (this.playerHp <= 0) {
      this.outcomePending = 'defeat';
      this.defeatDelayTimer = 0.65;
    }
    this.emitHud();
  }

  private completeRun(victory: boolean): void {
    document.exitPointerLock?.();
    this.phase = victory ? 'victory' : 'defeat';
    this.playerHitFlash = 0;
    this.playerFlashActive = false;
    this.setRigFlash(this.playerRig, null);
    this.dashTimer = 0;
    document.body.dataset.state = 'gameover';
    document.body.dataset.killcam = 'idle';
    this.finishKillCam();
    if (!victory || !this.victoryAudioPlayed) {
      if (victory) this.victoryAudioPlayed = true;
      this.audio.playOutcome(victory);
    }

    const summary: RunSummary = {
      victory,
      score: this.score,
      bestScore: this.bestScore,
      kills: this.kills,
      headshots: this.headshots,
      enemiesTotal: this.enemies.length,
      elapsedSeconds: Math.round(this.elapsedSeconds),
      damageTaken: Math.round(this.damageTaken),
    };
    this.emitHud();
    this.callbacks.onRunEnd(summary);
  }

  private updateEnemies(simDt: number, realDt: number): void {
    // Manage attack token pool (up to 3 aggressive concurrent shooters)
    let activeTokens = 0;
    for (const e of this.enemies) {
      if (!e.dead && e.hasToken) activeTokens++;
    }

    // Build list of living connected target players (local + co-op squadmate)
    type EnemyTarget = {
      id: string;
      x: number;
      y: number;
      z: number;
      eyeY: number;
      crouching: boolean;
      hiddenInCover: boolean;
      peeking: boolean;
      inCover: boolean;
    };
    const targets: EnemyTarget[] = [];
    const localHidden = Boolean(this.activeCover && !this.activeCover.peeking);
    const localCrouch = this.manualCrouch || Boolean(this.activeCover && this.activeCover.kind === 'low' && !this.activeCover.peeking);
    if (!this.coopActive || (!this.coopMyDowned && this.playerHp > 0)) {
      targets.push({
        id: this.coopActive ? this.coopMyId : 'local',
        x: this.px,
        y: this.py,
        z: this.pz,
        eyeY: this.py + (localCrouch ? 0.94 : 1.52),
        crouching: localCrouch,
        hiddenInCover: localHidden,
        peeking: Boolean(this.activeCover?.peeking),
        inCover: this.activeCover !== null,
      });
    }
    if (this.coopActive && this.coopPartner && this.coopPartner.connected && !this.coopPartner.downed && this.coopPartner.hp > 0) {
      const p = this.coopPartner;
      const pCrouch = p.crouching || p.inCover;
      targets.push({
        id: p.id,
        x: p.x,
        y: p.y,
        z: p.z,
        eyeY: p.y + (pCrouch ? 0.94 : 1.52),
        crouching: pCrouch,
        hiddenInCover: p.inCover && !p.firing,
        peeking: p.firing,
        inCover: p.inCover,
      });
    }

    for (const e of this.enemies) {
      e.ghostHp = damp(e.ghostHp, e.hp, 3.6, realDt);

      // Hit flash feedback
      if (e.hitFlashTimer > 0) {
        e.hitFlashTimer -= realDt;
        this.setRigFlash(e.rig, e.hitFlashTimer > 0 ? 0xffe4b5 : null);
      }

      if (e.dead) {
        // Multi-stage dramatic KO collapse: brief stumble → knee buckle → ground slump with head droop
        e.deathTime += simDt;
        const t = clamp(e.deathTime / 0.72, 0, 1);
        const stumble = clamp(t / 0.28, 0, 1);
        const fall = clamp((t - 0.18) / 0.82, 0, 1);
        const eased = 1 - Math.pow(1 - fall, 2.8);
        e.rig.bodyPivot.rotation.x = eased * (Math.PI * 0.49) - Math.sin(stumble * Math.PI) * 0.18;
        e.rig.bodyPivot.rotation.z = Math.sin(t * Math.PI * 0.5) * 0.14 * e.flankSign;
        e.rig.bodyPivot.position.y = Math.sin(stumble * Math.PI) * 0.08 - eased * 0.12 - stumble * 0.06;
        e.rig.torsoGroup.rotation.x = -Math.sin(stumble * Math.PI) * 0.22 + eased * 0.16;
        e.rig.headGroup.rotation.x = Math.sin(stumble * Math.PI) * -0.28 + eased * 0.24;
        e.rig.leftLeg.rotation.x = -eased * 0.28 + stumble * 0.32;
        e.rig.leftKnee.rotation.x = -eased * 0.52 - stumble * 0.4;
        e.rig.rightLeg.rotation.x = eased * 0.38;
        e.rig.rightKnee.rotation.x = -eased * 0.68;
        e.rig.rightArm.rotation.x = -eased * 1.18 - stumble * 0.25;
        e.rig.leftArm.rotation.x = -eased * 0.92;
        e.rig.rightElbow.rotation.x = -eased * 0.45;
        e.rig.leftElbow.rotation.x = -eased * 0.35;
        e.x += e.deathFallDirX * (1 - t) * 2.4 * simDt;
        e.z += e.deathFallDirZ * (1 - t) * 2.4 * simDt;
        e.rig.root.position.set(e.x, e.y, e.z);
        continue;
      }

      const cfg = ARCHETYPE_CONFIG[e.archetype];
      const enemyEyeY = e.y + 1.52 - (e.crouching ? 0.32 : 0);

      // Pick best visible target (or nearest living player if none directly spotted)
      let target: EnemyTarget | null = targets[0] ?? null;
      let seesPlayer = false;
      let bestScore = Infinity;
      let bestEffectiveRange: number = cfg.aggroRange;

      const allowSpot = this.spawnGraceTimer <= 0 || e.alerted;
      if (allowSpot) {
        for (const cand of targets) {
          const dCand = Math.hypot(cand.x - e.x, cand.z - e.z);
          const combatVision = e.alerted ? Math.max(cfg.aggroRange, 52) : cfg.aggroRange;
          const spot = canEnemySpotPlayer({
            enemyPos: { x: e.x, y: e.y, z: e.z },
            enemyYaw: e.yaw,
            enemyEyeY,
            playerPos: { x: cand.x, y: cand.y, z: cand.z },
            playerEyeY: cand.eyeY,
            visionRange: combatVision,
            visionHalfAngleRad: e.alerted ? Math.PI : (72 * Math.PI) / 180,
            crouching: e.alerted ? false : cand.crouching,
            hiddenInCover: e.alerted ? false : cand.hiddenInCover,
            colliders: this.bulletCollidersAll,
          });
          const score = spot.spotted ? dCand : dCand + 1000;
          if (score < bestScore) {
            bestScore = score;
            target = cand;
            seesPlayer = spot.spotted;
            bestEffectiveRange = spot.effectiveRange;
          }
        }
      }

      const txPos = target ? target.x : this.px;
      const tzPos = target ? target.z : this.pz;
      const dx = txPos - e.x;
      const dz = tzPos - e.z;
      const distToPlayer = Math.hypot(dx, dz);

      if (target && seesPlayer) {
        const proximityFactor = lerp(2.8, 1.25, clamp(distToPlayer / Math.max(1, bestEffectiveRange), 0, 1));
        const stanceFactor = target.crouching ? 0.85 : 1.0;
        e.detection = Math.min(1, e.detection + simDt * 3.4 * proximityFactor * stanceFactor);
        e.unseenTimer = 0;
        e.lastKnownPlayerX = txPos;
        e.lastKnownPlayerZ = tzPos;
        if (e.detection >= 1) {
          e.alerted = true;
        }
      } else {
        if (e.alerted) {
          e.unseenTimer += simDt;
          if (e.unseenTimer > 12.0) {
            e.alerted = false;
            e.detection = 0.3;
            e.hasToken = false;
            e.windupTimer = 0;
            e.burstRemaining = 0;
            if (e.rig.telegraphLine) e.rig.telegraphLine.visible = false;
          }
        } else {
          e.detection = Math.max(0, e.detection - simDt * 0.22);
        }
      }

      let moveX = 0;
      let moveZ = 0;
      let desiredYaw = Math.atan2(-dx, -dz);

      if (!e.alerted) {
        if (e.detection >= 0.28) {
          const ldx = e.lastKnownPlayerX - e.x;
          const ldz = e.lastKnownPlayerZ - e.z;
          const ldist = Math.hypot(ldx, ldz);
          if (ldist > 0.4) {
            desiredYaw = Math.atan2(-ldx, -ldz);
          }
          if (e.detection >= 0.45 && ldist > 5.0) {
            moveX = (ldx / ldist) * cfg.speed * 0.65;
            moveZ = (ldz / ldist) * cfg.speed * 0.65;
          }
          e.crouching = false;
        } else {
          const pt = e.patrolPoints[e.patrolIdx];
          const pdx = pt.x - e.x;
          const pdz = pt.z - e.z;
          const pdist = Math.hypot(pdx, pdz);
          if (pdist < 0.45) {
            e.patrolIdx = (e.patrolIdx + 1) % e.patrolPoints.length;
          } else {
            moveX = (pdx / pdist) * cfg.speed * 0.42;
            moveZ = (pdz / pdist) * cfg.speed * 0.42;
            desiredYaw = Math.atan2(-pdx, -pdz);
          }
          e.crouching = false;
        }
      } else {
        // Relentless tactical combat movement for all archetypes
        if (e.archetype === 'flanker') {
          const perpX = -dz / Math.max(distToPlayer, 0.1);
          const perpZ = dx / Math.max(distToPlayer, 0.1);
          const radial = distToPlayer > 11 ? 0.85 : distToPlayer < 6 ? -0.25 : 0.2;
          moveX = ((dx / Math.max(distToPlayer, 0.1)) * radial + perpX * e.flankSign * 0.9) * cfg.speed;
          moveZ = ((dz / Math.max(distToPlayer, 0.1)) * radial + perpZ * e.flankSign * 0.9) * cfg.speed;
          e.stateTimer -= simDt;
          if (e.stateTimer <= 0) {
            e.stateTimer = 1.8 + Math.random() * 1.4;
            e.flankSign *= -1;
          }
          e.crouching = false;
        } else if (e.archetype === 'heavy') {
          if (distToPlayer > 8.5 || !seesPlayer) {
            const tx = seesPlayer ? txPos : e.lastKnownPlayerX;
            const tz = seesPlayer ? tzPos : e.lastKnownPlayerZ;
            const tdx = tx - e.x;
            const tdz = tz - e.z;
            const td = Math.hypot(tdx, tdz) || 1;
            moveX = (tdx / td) * cfg.speed;
            moveZ = (tdz / td) * cfg.speed;
          }
          e.crouching = false;
        } else if (e.archetype === 'commander') {
          e.stateTimer -= simDt;
          if (e.stateTimer <= 0) {
            e.stateTimer = 1.5;
            e.flankSign *= -1;
          }
          const perpX = -dz / Math.max(distToPlayer, 0.1);
          const perpZ = dx / Math.max(distToPlayer, 0.1);
          const radial = distToPlayer > 14 ? 0.55 : distToPlayer < 7 ? -0.2 : 0.05;
          moveX = ((dx / Math.max(distToPlayer, 0.1)) * radial + perpX * e.flankSign * 0.85) * cfg.speed;
          moveZ = ((dz / Math.max(distToPlayer, 0.1)) * radial + perpZ * e.flankSign * 0.85) * cfg.speed;
          e.crouching = false;
        } else {
          // Aggressive rifleman: push toward target's last known position and strafe fiercely when in LOS
          if (!seesPlayer) {
            const tdx = e.lastKnownPlayerX - e.x;
            const tdz = e.lastKnownPlayerZ - e.z;
            const td = Math.hypot(tdx, tdz);
            if (td > 4.0) {
              moveX = (tdx / td) * cfg.speed * 0.85;
              moveZ = (tdz / td) * cfg.speed * 0.85;
              desiredYaw = Math.atan2(-tdx, -tdz);
            }
          } else {
            e.stateTimer -= simDt;
            if (e.stateTimer <= 0) {
              e.stateTimer = 2.0 + Math.random() * 1.3;
              e.flankSign *= -1;
            }
            const perpX = -dz / Math.max(distToPlayer, 0.1);
            const perpZ = dx / Math.max(distToPlayer, 0.1);
            const radial = distToPlayer > 15 ? 0.55 : distToPlayer < 7 ? -0.2 : 0.08;
            moveX = ((dx / Math.max(distToPlayer, 0.1)) * radial + perpX * e.flankSign * 0.65) * cfg.speed * 0.85;
            moveZ = ((dz / Math.max(distToPlayer, 0.1)) * radial + perpZ * e.flankSign * 0.65) * cfg.speed * 0.85;
          }
          e.crouching = false;
        }

        // Aggressive token-gated firing (up to 3 concurrent shooters with crisp snappy telegraph)
        e.fireCooldown -= simDt;
        if (target && seesPlayer && !this.killCam.active && !this.outcomePending) {
          if (!e.hasToken && activeTokens < 3 && e.fireCooldown <= 0) {
            e.hasToken = true;
            activeTokens++;
            e.windupTimer = 0.24;
          }
        } else if (e.hasToken && (!seesPlayer || !target)) {
          e.hasToken = false;
          e.windupTimer = 0;
          e.burstRemaining = 0;
        }

        if (e.hasToken && target) {
          if (e.windupTimer > 0) {
            e.windupTimer -= simDt;
            if (e.rig.telegraphLine) {
              e.rig.telegraphLine.visible = true;
              e.rig.telegraphLine.scale.z = Math.min(distToPlayer, 48);
            }
            if (e.windupTimer <= 0) {
              e.burstRemaining = cfg.burstSize;
              e.burstShotTimer = 0;
            }
          } else if (e.burstRemaining > 0) {
            if (e.rig.telegraphLine) e.rig.telegraphLine.visible = false;
            e.burstShotTimer -= simDt;
            if (e.burstShotTimer <= 0) {
              this.fireEnemyShot(e, cfg, target);
              e.burstRemaining -= 1;
              e.burstShotTimer = 0.105;
              if (e.burstRemaining <= 0) {
                e.hasToken = false;
                e.fireCooldown = cfg.fireInterval + Math.random() * 0.28;
              }
            }
          }
        } else if (e.rig.telegraphLine) {
          e.rig.telegraphLine.visible = false;
        }
      }

      // Slide movement against compound obstacles
      const res = resolveCylinderCollisions(
        { x: e.x + moveX * simDt, y: e.y, z: e.z + moveZ * simDt },
        e.radius,
        e.height,
        this.movementCollidersAll,
        PLAY_BOUNDS
      );
      const speed = Math.hypot(res.x - e.x, res.z - e.z) / Math.max(simDt, 0.001);
      e.x = res.x;
      e.z = res.z;
      e.yaw = dampAngle(e.yaw, desiredYaw, e.alerted || e.detection >= 0.28 ? 14 : 9, simDt);
      e.rig.root.position.set(e.x, e.y, e.z);
      e.rig.root.rotation.y = e.yaw;

      // Grounded crouch & knee-articulated stride + recoil kick & hit-stagger flinch
      const targetHip = e.crouching ? -0.24 : 0;
      const flinchAmt = e.hitFlashTimer > 0 ? clamp(e.hitFlashTimer / 0.14, 0, 1) : 0;
      const firingKick = e.burstRemaining > 0 ? 0.14 : 0;
      e.rig.bodyPivot.position.y = damp(e.rig.bodyPivot.position.y, targetHip, 10, simDt);
      if (speed > 0.3) {
        e.stridePhase += speed * simDt * 2.25;
        const swing = Math.sin(e.stridePhase) * 0.64;
        const lRec = Math.max(0, Math.sin(e.stridePhase - 0.85));
        const rRec = Math.max(0, -Math.sin(e.stridePhase - 0.85));
        e.rig.leftLeg.rotation.x = swing + (e.crouching ? 0.55 : 0);
        e.rig.leftKnee.rotation.x = -(0.12 + lRec * 0.82 + (e.crouching ? 0.5 : 0));
        e.rig.rightLeg.rotation.x = -swing + (e.crouching ? 0.2 : 0);
        e.rig.rightKnee.rotation.x = -(0.12 + rRec * 0.82 + (e.crouching ? 0.5 : 0));
        e.rig.torsoGroup.rotation.y = Math.sin(e.stridePhase) * 0.1;
        e.rig.torsoGroup.rotation.x = damp(e.rig.torsoGroup.rotation.x, (e.alerted ? 0.12 : 0.04) - flinchAmt * 0.34 - firingKick * 0.45, 16, simDt);
        e.rig.torsoGroup.rotation.z = damp(e.rig.torsoGroup.rotation.z, e.alerted ? e.flankSign * 0.075 : 0, 10, simDt);
      } else {
        e.rig.leftLeg.rotation.x = damp(e.rig.leftLeg.rotation.x, e.crouching ? 0.98 : 0, 8, simDt);
        e.rig.leftKnee.rotation.x = damp(e.rig.leftKnee.rotation.x, e.crouching ? -1.08 : 0, 8, simDt);
        e.rig.rightLeg.rotation.x = damp(e.rig.rightLeg.rotation.x, e.crouching ? 0.28 : 0, 8, simDt);
        e.rig.rightKnee.rotation.x = damp(e.rig.rightKnee.rotation.x, e.crouching ? -1.08 : 0, 8, simDt);
        e.rig.torsoGroup.rotation.x = damp(e.rig.torsoGroup.rotation.x, (e.crouching ? 0.34 : 0) - flinchAmt * 0.34 - firingKick * 0.45, 16, simDt);
        e.rig.torsoGroup.rotation.z = damp(e.rig.torsoGroup.rotation.z, 0, 10, simDt);
      }
      e.rig.rightArm.rotation.x = damp(e.rig.rightArm.rotation.x, -firingKick * 1.4 - flinchAmt * 0.28, 22, simDt);
    }
  }

  private fireEnemyShot(
    e: EnemyEntity,
    cfg: (typeof ARCHETYPE_CONFIG)[EnemyArchetype],
    target: { id: string; x: number; y: number; z: number; inCover: boolean; peeking: boolean }
  ): void {
    e.rig.muzzlePoint.getWorldPosition(_v1);
    const muzzle: Vec3 = { x: _v1.x, y: _v1.y, z: _v1.z };
    const distToLocal = Math.hypot(this.px - e.x, this.pz - e.z);
    const dist = Math.hypot(target.x - e.x, target.z - e.z);
    this.audio.playGunshot(e.archetype === 'heavy', clamp(1 - distToLocal / 70, 0.15, 0.72));

    const targetY = target.y + (target.inCover && !target.peeking ? 0.85 : 1.32);
    const dirX = target.x - muzzle.x;
    const dirY = targetY - muzzle.y;
    const dirZ = target.z - muzzle.z;
    const dl = Math.hypot(dirX, dirY, dirZ) || 1;
    const dir: Vec3 = {
      x: dirX / dl + (Math.random() - 0.5) * cfg.accuracy,
      y: dirY / dl + (Math.random() - 0.5) * cfg.accuracy * 0.65,
      z: dirZ / dl + (Math.random() - 0.5) * cfg.accuracy,
    };
    const normL = Math.hypot(dir.x, dir.y, dir.z) || 1;
    dir.x /= normL; dir.y /= normL; dir.z /= normL;

    // Check if cover/wall/shield blocks bullet before reaching target player
    let worldT = dist + 6;
    let blockedByCover = false;
    let hitPoint: Vec3 = {
      x: muzzle.x + dir.x * dist,
      y: muzzle.y + dir.y * dist,
      z: muzzle.z + dir.z * dist,
    };

    let hitShieldId: string | null = null;
    for (const box of this.bulletCollidersAll) {
      const hit = intersectRayAABB(muzzle, dir, box, dist);
      if (hit && hit.t < worldT) {
        worldT = hit.t;
        blockedByCover = true;
        hitShieldId = box.id.startsWith('shield-') || box.id.startsWith('coop-shield-') ? box.id : null;
        hitPoint = {
          x: muzzle.x + dir.x * hit.t,
          y: muzzle.y + dir.y * hit.t,
          z: muzzle.z + dir.z * hit.t,
        };
      }
    }

    this.spawnTracer(muzzle, hitPoint, 0xff7048);
    if (this.coopActive && this.coopIsHost && this.coopTransport) {
      this.coopTransport.sendEnemyShotFx(e.id, hitPoint.x, hitPoint.y, hitPoint.z);
    }

    if (blockedByCover) {
      if (hitShieldId) {
        this.damagePortableShield(hitShieldId, cfg.damage * 2.2, hitPoint);
        return;
      }
      this.spawnImpactParticles(hitPoint, 0xd8c3a0, 4, 2.8);
      return;
    }

    // Check distance from ray to targeted player center
    const toPx = target.x - muzzle.x;
    const toPy = targetY - muzzle.y;
    const toPz = target.z - muzzle.z;
    const proj = toPx * dir.x + toPy * dir.y + toPz * dir.z;
    if (proj > 0 && proj < dist + 2) {
      const closestX = muzzle.x + dir.x * proj;
      const closestZ = muzzle.z + dir.z * proj;
      const lateralErr = Math.hypot(closestX - target.x, closestZ - target.z);
      if (lateralErr < 0.72) {
        const dmg = computeIncomingDamage(
          cfg.damage,
          target.inCover,
          target.peeking,
          false
        );
        this.applyPlayerDamage(dmg, this.coopActive ? target.id : undefined, muzzle);
      }
    }
  }

  private setRigFlash(rig: SoldierRig, hex: number | null, intensity = 0.55): void {
    for (const mesh of rig.flashMeshes) {
      if (mesh.material instanceof THREE.MeshStandardMaterial) {
        if (hex !== null) {
          mesh.material.emissive.setHex(hex);
          mesh.material.emissiveIntensity = intensity;
        } else {
          mesh.material.emissive.setHex(0x000000);
          mesh.material.emissiveIntensity = 0;
        }
      }
    }
  }

  private spawnImpactParticles(
    pos: Vec3,
    color: number,
    count: number,
    speed: number,
    normal?: Vec3
  ): void {
    for (let i = 0; i < count; i++) {
      const nx = normal ? normal.x * 0.7 : 0;
      const ny = normal ? normal.y * 0.7 : 0.45;
      const nz = normal ? normal.z * 0.7 : 0;
      this.spawnSingleParticle(
        pos.x,
        pos.y,
        pos.z,
        (nx + (Math.random() - 0.5) * 1.4) * speed,
        (ny + Math.random() * 1.1) * speed,
        (nz + (Math.random() - 0.5) * 1.4) * speed,
        0.28 + Math.random() * 0.35,
        0.06 + Math.random() * 0.08,
        11,
        color
      );
    }
  }

  private spawnSingleParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxLife: number,
    size: number,
    gravity: number,
    color: number
  ): void {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.life = maxLife; p.maxLife = maxLife;
    p.size = size; p.gravity = gravity; p.color = color;
  }

  private updateParticles(dt: number): void {
    let dirtyMatrix = false;
    let dirtyColor = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        _mat4.makeScale(0, 0, 0);
        this.particleMesh.setMatrixAt(i, _mat4);
        dirtyMatrix = true;
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.03) {
        p.y = 0.03;
        p.vy *= -0.3;
        p.vx *= 0.65;
        p.vz *= 0.65;
      }
      const s = p.size * (p.life / p.maxLife);
      _v1.set(p.x, p.y, p.z);
      _quat.identity();
      _scale.set(s, s, s);
      _mat4.compose(_v1, _quat, _scale);
      this.particleMesh.setMatrixAt(i, _mat4);
      this.particleMesh.setColorAt(i, _color.setHex(p.color));
      dirtyMatrix = true;
      dirtyColor = true;
    }
    if (dirtyMatrix) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
    }
    if (dirtyColor && this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  private spawnTracer(start: Vec3, end: Vec3, color: number): void {
    const slot = this.tracers.find((t) => !t.active) || this.tracers[0];
    slot.active = true;
    slot.life = 0.095;
    slot.maxLife = 0.095;

    _v1.set(start.x, start.y, start.z);
    _v2.set(end.x, end.y, end.z);
    const len = _v1.distanceTo(_v2);
    slot.mesh.position.copy(_v1).add(_v2).multiplyScalar(0.5);
    slot.mesh.scale.set(1, 1, Math.max(0.2, len));
    slot.mesh.lookAt(_v2);
    (slot.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
    (slot.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9;
    slot.mesh.visible = true;
  }

  private updateTracers(dt: number): void {
    for (const t of this.tracers) {
      if (!t.active) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.active = false;
        t.mesh.visible = false;
      } else {
        (t.mesh.material as THREE.MeshBasicMaterial).opacity = (t.life / t.maxLife) * 0.9;
      }
    }
  }

  private spawnBrassCasing(mx: number, my: number, mz: number, yaw: number): void {
    const c = this.casings[this.casingCursor];
    this.casingCursor = (this.casingCursor + 1) % MAX_CASINGS;
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    c.active = true;
    c.x = mx + rightX * 0.14;
    c.y = my;
    c.z = mz + rightZ * 0.14;
    const sideSp = 1.9 + Math.random() * 1.1;
    c.vx = rightX * sideSp + (Math.random() - 0.5) * 0.6;
    c.vy = 2.1 + Math.random() * 0.85;
    c.vz = rightZ * sideSp + (Math.random() - 0.5) * 0.6;
    c.rx = Math.random() * 6;
    c.ry = Math.random() * 6;
    c.rz = Math.random() * 6;
    c.avx = (Math.random() - 0.5) * 26;
    c.avy = (Math.random() - 0.5) * 24;
    c.avz = (Math.random() - 0.5) * 26;
    c.life = 2.6;
  }

  private updateBrassCasings(dt: number): void {
    let dirty = false;
    for (let i = 0; i < MAX_CASINGS; i++) {
      const c = this.casings[i];
      if (!c.active) continue;
      c.life -= dt;
      if (c.life <= 0) {
        c.active = false;
        _mat4.makeScale(0, 0, 0);
        this.casingMesh.setMatrixAt(i, _mat4);
        dirty = true;
        continue;
      }
      c.vy -= 14.5 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      c.rx += c.avx * dt;
      c.ry += c.avy * dt;
      c.rz += c.avz * dt;
      if (c.y < 0.025) {
        c.y = 0.025;
        if (Math.abs(c.vy) > 0.45) {
          c.vy = -c.vy * 0.36;
          c.vx *= 0.62;
          c.vz *= 0.62;
          c.avx *= 0.55;
          c.avy *= 0.55;
          c.avz *= 0.55;
        } else {
          c.vy = 0; c.vx *= 0.8; c.vz *= 0.8;
          c.avx *= 0.7; c.avy *= 0.7; c.avz *= 0.7;
        }
      }
      const s = c.life < 0.35 ? c.life / 0.35 : 1;
      _v1.set(c.x, c.y, c.z);
      _quat.setFromEuler(_euler.set(c.rx, c.ry, c.rz));
      _scale.set(s, s, s);
      _mat4.compose(_v1, _quat, _scale);
      this.casingMesh.setMatrixAt(i, _mat4);
      dirty = true;
    }
    if (dirty) this.casingMesh.instanceMatrix.needsUpdate = true;
  }

  private spawnBulletDecal(pos: Vec3, normal: Vec3): void {
    const dm = this.decals[this.decalCursor];
    this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
    dm.position.set(
      pos.x + normal.x * 0.018,
      pos.y + normal.y * 0.018,
      pos.z + normal.z * 0.018
    );
    _v1.set(normal.x, normal.y, normal.z).normalize();
    _quat.setFromUnitVectors(_v2.set(0, 0, 1), _v1);
    dm.quaternion.copy(_quat);
    dm.rotateZ(Math.random() * Math.PI * 2);
    const s = 0.72 + Math.random() * 0.55;
    dm.scale.set(s, s, 1);
    dm.visible = true;
  }

  private spawnDustPlume(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    maxLife: number, baseSize: number, growSize: number, peakOpacity: number
  ): void {
    const pl = this.plumes[this.plumeCursor];
    this.plumeCursor = (this.plumeCursor + 1) % MAX_PLUMES;
    pl.active = true;
    pl.x = x; pl.y = y; pl.z = z;
    pl.vx = vx; pl.vy = vy; pl.vz = vz;
    pl.life = maxLife; pl.maxLife = maxLife;
    pl.baseSize = baseSize; pl.growSize = growSize; pl.peakOpacity = peakOpacity;
    pl.sprite.visible = true;
    pl.sprite.position.set(x, y, z);
    pl.sprite.scale.set(baseSize, baseSize, 1);
    pl.mat.rotation = Math.random() * Math.PI * 2;
    pl.mat.opacity = 0;
  }

  private updateDustPlumes(dt: number): void {
    for (let i = 0; i < MAX_PLUMES; i++) {
      const pl = this.plumes[i];
      if (!pl.active) continue;
      pl.life -= dt;
      if (pl.life <= 0) {
        pl.active = false;
        pl.sprite.visible = false;
        continue;
      }
      const p = 1 - pl.life / pl.maxLife;
      pl.vx *= 1 - dt * 1.1;
      pl.vz *= 1 - dt * 1.1;
      pl.x += pl.vx * dt;
      pl.y += pl.vy * dt;
      pl.z += pl.vz * dt;
      pl.sprite.position.set(pl.x, pl.y, pl.z);
      const sz = lerp(pl.baseSize, pl.growSize, Math.pow(p, 0.72));
      pl.sprite.scale.set(sz, sz, 1);
      pl.mat.opacity = p < 0.2 ? (p / 0.2) * pl.peakOpacity : (1 - (p - 0.2) / 0.8) * pl.peakOpacity;
    }
  }

  private triggerShockwave(pos: Vec3): void {
    this.shockwaveRing.position.set(pos.x, pos.y, pos.z);
    this.shockwaveRing.lookAt(this.camera.position);
    this.shockwaveRing.scale.setScalar(0.4);
    this.shockwaveRing.visible = true;
    this.shockwaveLife = 0.45;
  }

  private updateShockwave(dt: number): void {
    if (this.shockwaveLife <= 0) return;
    this.shockwaveLife -= dt;
    if (this.shockwaveLife <= 0) {
      this.shockwaveRing.visible = false;
      return;
    }
    const p = 1 - this.shockwaveLife / 0.45;
    this.shockwaveRing.scale.setScalar(0.5 + p * 4.8);
    this.shockwaveRing.lookAt(this.camera.position);
    (this.shockwaveRing.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.78;
  }

  private updateCamera(dt: number): void {
    if (this.killCam.active) {
      this.updateKillCamCamera(dt);
      return;
    }

    const aiming = this.isAiming();
    const aspect = this.camera.aspect || 1;
    const isPortrait = aspect < 1;
    const adsFov = WEAPONS[this.weaponId].adsFov;
    const sprintingNow =
      (this.keys.has('ShiftLeft') ||
        this.keys.has('ShiftRight') ||
        Math.hypot(this.touchMoveX, this.touchMoveY) > 0.78) &&
      !aiming &&
      !this.activeCover &&
      !this.manualCrouch;
    const dashFovBoost = this.dashTimer > 0 ? 7.5 * Math.sin(clamp(this.dashTimer / this.dashDuration, 0, 1) * Math.PI * 0.72) : 0;
    let targetFov = (aiming ? adsFov : sprintingNow ? 63.5 : 58) + this.throwFovPunch + dashFovBoost;
    if (isPortrait) {
      const portraitLerp = Math.min(1, (1 - aspect) / 0.55);
      targetFov = aiming
        ? targetFov + portraitLerp * (this.weaponId === 'sniper' ? 8 : 18)
        : Math.min(84, targetFov + portraitLerp * 24);
    }
    const nextFov = damp(this.camera.fov, targetFov, 13, dt);
    if (Math.abs(nextFov - this.camera.fov) > 0.008) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }

    // Tight, immersive over-the-shoulder TPP offset closer to the operator (drops sleekly low while sliding!)
    const portraitFactor = isPortrait ? Math.min(1, (1 - aspect) / 0.55) : 0;
    const slideDropCam = this.dashTimer > 0 ? 0.34 : 0;
    const shoulderDist = (aiming ? 1.85 : 3.1) + portraitFactor * (aiming ? 0.38 : 0.72);
    const shoulderRight = (aiming ? 0.66 : 0.78) * (1 - portraitFactor * 0.45);
    const shoulderHeight = (aiming ? 1.62 : 1.88 - this.crouchBlend * 0.32 - slideDropCam) + portraitFactor * 0.18;

    const sinY = Math.sin(this.camYaw);
    const cosY = Math.cos(this.camYaw);
    const anchorX = this.px + cosY * shoulderRight;
    const anchorY = this.py + shoulderHeight;
    const anchorZ = this.pz - sinY * shoulderRight;

    const backX = sinY * Math.cos(this.camPitch);
    const backY = -Math.sin(this.camPitch);
    const backZ = cosY * Math.cos(this.camPitch);

    // Zero-alloc wall pull-in raycast so camera never clips behind compound walls!
    let camDist = shoulderDist;
    for (let i = 0; i < this.movementCollidersAll.length; i++) {
      const t = intersectRayAABBDist(
        anchorX,
        anchorY,
        anchorZ,
        backX,
        backY,
        backZ,
        this.movementCollidersAll[i],
        camDist
      );
      if (t >= 0 && t < camDist) {
        camDist = Math.max(0.75, t - 0.32);
      }
    }

    const desiredX = anchorX + backX * camDist;
    const desiredY = Math.max(0.55, anchorY + backY * camDist);
    const desiredZ = anchorZ + backZ * camDist;

    this.currentCamPos.x = damp(this.currentCamPos.x, desiredX, 28, dt);
    this.currentCamPos.y = damp(this.currentCamPos.y, desiredY, 28, dt);
    this.currentCamPos.z = damp(this.currentCamPos.z, desiredZ, 28, dt);

    const lookAhead = 24;
    const lx = anchorX - backX * lookAhead;
    const ly = anchorY - backY * lookAhead;
    const lz = anchorZ - backZ * lookAhead;
    this.currentCamLook.set(lx, ly, lz);

    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentCamLook);

    // Subtle directional impact jolt on hit + decaying trauma^2 camera shake
    if (Math.abs(this.hitKickYaw) > 0.0005 || Math.abs(this.hitKickPitch) > 0.0005) {
      this.camera.rotation.y += this.hitKickYaw;
      this.camera.rotation.x += this.hitKickPitch;
    }
    if (this.trauma > 0.005) {
      const shake = this.trauma * this.trauma;
      this.camera.rotation.z += (Math.random() - 0.5) * shake * 0.042;
      this.camera.rotation.x += (Math.random() - 0.5) * shake * 0.032;
    }

    // Accent light decays naturally in updatePlaying when kill-cam is inactive
  }

  private updateKillCamCamera(dt: number): void {
    const kc = this.killCam;
    _v1.set(kc.startPos.x, kc.startPos.y, kc.startPos.z);
    _v2.set(kc.impactPos.x, kc.impactPos.y, kc.impactPos.z);
    _v3.set(kc.bulletPos.x, kc.bulletPos.y, kc.bulletPos.z);
    _v4.copy(_v2).sub(_v1).normalize();

    if (kc.phase === 'track') {
      // Phase 1: Tight dynamic over-the-bullet chase camera!
      this.bulletGroup.visible = true;
      this.bulletGroup.position.copy(_v3);
      this.bulletGroup.lookAt(_v2);
      this.bulletGroup.rotateZ(kc.elapsed * 22);

      _kcSide.crossVectors(_v4, _up).normalize();
      _kcTarget
        .copy(_v3)
        .addScaledVector(_v4, -1.65)
        .addScaledVector(_kcSide, 0.72)
        .addScaledVector(_up, 0.28);

      this.camera.position.lerp(_kcTarget, 1 - Math.exp(-16 * dt));
      _kcLook.copy(_v3).lerp(_v2, 0.4);
      this.camera.lookAt(_kcLook);
      const nextFov = damp(this.camera.fov, 44, 10, dt);
      if (Math.abs(nextFov - this.camera.fov) > 0.01) {
        this.camera.fov = nextFov;
        this.camera.updateProjectionMatrix();
      }

      this.accentLight.color.setHex(0xffd28a);
      this.accentLight.position.copy(_v3).addScaledVector(_up, 0.5);
      this.accentLight.intensity = 5.5;
    } else {
      // Phase 2 & 3: Dramatic low-angle hero orbit watching the defeated enemy topple!
      this.bulletGroup.visible = false;
      this.killCamOrbitAngle += dt * 0.9;
      const dist = kc.phase === 'impact' ? 4.4 : 5.8;
      const height = kc.phase === 'impact' ? 1.55 : 2.1;

      const camX = _v2.x + Math.sin(this.killCamOrbitAngle) * dist;
      const camZ = _v2.z + Math.cos(this.killCamOrbitAngle) * dist;
      this.camera.position.x = damp(this.camera.position.x, camX, 9, dt);
      this.camera.position.y = damp(this.camera.position.y, Math.max(0.9, height), 9, dt);
      this.camera.position.z = damp(this.camera.position.z, camZ, 9, dt);

      let enemyY: number | undefined;
      for (let i = 0; i < this.enemies.length; i++) {
        if (this.enemies[i].id === kc.enemyId) {
          enemyY = this.enemies[i].y;
          break;
        }
      }
      const lookY = enemyY !== undefined ? enemyY + 0.85 : _v2.y - 0.3;
      this.camera.lookAt(_v2.x, lookY, _v2.z);
      const nextFov = damp(this.camera.fov, kc.phase === 'impact' ? 48 : 56, 6, dt);
      if (Math.abs(nextFov - this.camera.fov) > 0.01) {
        this.camera.fov = nextFov;
        this.camera.updateProjectionMatrix();
      }

      // Dramatic warm rim spotlight highlighting the fallen target
      this.accentLight.color.setHex(0xffd28a);
      this.accentLight.position.set(_v2.x + 1.5, 3.2, _v2.z + 1.5);
      this.accentLight.intensity = kc.phase === 'impact' ? 8.5 : 3.2;
    }

    if (this.trauma > 0.01) {
      const s = this.trauma * this.trauma;
      this.camera.rotation.z += (Math.random() - 0.5) * s * 0.04;
    }
  }

  private clearEnemyBarPool(): void {
    this.enemyBarEls.forEach((dom) => dom.root.remove());
    this.enemyBarEls.clear();
  }

  private getOrCreateEnemyBarDom(e: EnemyEntity, layer: HTMLDivElement): PooledEnemyBarDom {
    let dom = this.enemyBarEls.get(e.id);
    if (dom) return dom;

    const isBoss = e.archetype === 'commander';
    const isHeavy = e.archetype === 'heavy';

    const root = document.createElement('div');
    root.dataset.enemyBar = e.id;
    root.className = 'fixed left-0 top-0 pointer-events-none';
    root.style.display = 'none';
    root.style.willChange = 'transform';

    const wrap = document.createElement('div');
    wrap.className = 'flex flex-col items-center gap-0.5';

    const header = document.createElement('div');
    header.className =
      'flex items-center gap-1.5 text-[10px] font-display tracking-[0.1em] uppercase text-[#f0e9dc] hud-text-shadow leading-none whitespace-nowrap';

    const labelSpan = document.createElement('span');
    labelSpan.textContent = e.label;
    labelSpan.style.color = isBoss ? '#f5b841' : isHeavy ? '#f08a4b' : '#f0e9dc';

    const distSpan = document.createElement('span');
    distSpan.className = 'text-[#d6cbb6]/85 tabular-nums';

    const alertSpan = document.createElement('span');
    alertSpan.className = 'font-bold';

    header.append(labelSpan, distSpan, alertSpan);

    const trackDiv = document.createElement('div');
    trackDiv.className = 'relative overflow-hidden';
    trackDiv.style.width = isBoss ? '74px' : isHeavy ? '62px' : '50px';
    trackDiv.style.height = isBoss ? '6px' : '5px';
    trackDiv.style.backgroundColor = 'rgba(14, 15, 16, 0.85)';

    const ghostDiv = document.createElement('div');
    ghostDiv.className = 'h-full';
    ghostDiv.style.backgroundColor = '#f5d27a';
    ghostDiv.style.position = 'absolute';
    ghostDiv.style.top = '0';
    ghostDiv.style.left = '0';

    const fillDiv = document.createElement('div');
    fillDiv.className = 'h-full';
    fillDiv.style.position = 'relative';

    trackDiv.append(ghostDiv, fillDiv);
    wrap.append(header, trackDiv);
    root.append(wrap);
    layer.append(root);

    dom = {
      root,
      labelSpan,
      distSpan,
      alertSpan,
      trackDiv,
      ghostDiv,
      fillDiv,
      lastAlertKey: '',
      lastDistStr: '',
      lastWidthPct: '',
      lastGhostPct: '',
      lastTransform: '',
      visible: false,
    };
    this.enemyBarEls.set(e.id, dom);
    return dom;
  }

  private updateEnemyHealthBarsDom(): void {
    const layer = this.domHooks.enemyBarsLayerEl;
    if (!layer) return;

    const w = this.viewportW;
    const h = this.viewportH;
    const playerEyeY = this.py + 1.5;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const existing = this.enemyBarEls.get(e.id);
      if (e.dead || this.killCam.active || this.introActive || this.extractActive) {
        if (existing && existing.visible) {
          existing.visible = false;
          existing.root.style.display = 'none';
        }
        continue;
      }

      const dist = Math.hypot(e.x - this.px, e.z - this.pz);
      const damaged = e.hp < e.maxHp;
      const showByRange =
        dist <= 13 || e.alerted || damaged || (e.archetype === 'commander' && dist <= 26);
      if (!showByRange) {
        if (existing && existing.visible) {
          existing.visible = false;
          existing.root.style.display = 'none';
        }
        continue;
      }

      let los = damaged;
      if (!los) {
        const nowMs = performance.now();
        const cached = this.enemyBarLosCache.get(e.id);
        if (cached && nowMs - cached.ts < 120) {
          los = cached.los;
        } else {
          los = hasLineOfSightCoords(
            this.px,
            playerEyeY,
            this.pz,
            e.x,
            e.y + e.height - 0.15,
            e.z,
            this.bulletCollidersAll
          );
          this.enemyBarLosCache.set(e.id, { los, ts: nowMs });
        }
      }
      if (!los) {
        if (existing && existing.visible) {
          existing.visible = false;
          existing.root.style.display = 'none';
        }
        continue;
      }

      _v1.set(e.x, e.y + e.height + 0.45 - (e.crouching ? 0.3 : 0), e.z);
      _v1.project(this.camera);
      const inFront = _v1.z >= -1 && _v1.z <= 1;
      const sx = (_v1.x * 0.5 + 0.5) * w;
      const sy = (-_v1.y * 0.5 + 0.5) * h;
      const onScreen = inFront && sx > -40 && sx < w + 40 && sy > -20 && sy < h + 20;

      if (!onScreen) {
        if (existing && existing.visible) {
          existing.visible = false;
          existing.root.style.display = 'none';
        }
        continue;
      }

      const dom = existing || this.getOrCreateEnemyBarDom(e, layer);
      if (!dom.visible) {
        dom.visible = true;
        dom.root.style.display = 'block';
      }

      const tx = `translate3d(${Math.round(sx)}px, ${Math.round(sy)}px, 0) translate(-50%, -100%)`;
      if (tx !== dom.lastTransform) {
        dom.lastTransform = tx;
        dom.root.style.transform = tx;
      }

      const distStr = `${Math.round(dist)}m`;
      if (distStr !== dom.lastDistStr) {
        dom.lastDistStr = distStr;
        dom.distSpan.textContent = distStr;
      }

      const alertKey = e.alerted ? 'A' : e.detection > 0.15 ? 'C' : 'H';
      if (alertKey !== dom.lastAlertKey) {
        dom.lastAlertKey = alertKey;
        const isBoss = e.archetype === 'commander';
        if (alertKey === 'A') {
          dom.alertSpan.textContent = '!';
          dom.alertSpan.style.color = '#e05246';
          dom.trackDiv.style.border = '1px solid rgba(224, 82, 70, 0.55)';
          dom.fillDiv.style.backgroundColor = isBoss ? '#e59d2e' : '#d9483b';
        } else if (alertKey === 'C') {
          dom.alertSpan.textContent = '?';
          dom.alertSpan.style.color = '#f5c25b';
          dom.trackDiv.style.border = '1px solid rgba(245, 194, 91, 0.6)';
          dom.fillDiv.style.backgroundColor = isBoss ? '#e59d2e' : '#b8894c';
        } else {
          dom.alertSpan.textContent = '';
          dom.trackDiv.style.border = '1px solid rgba(240, 233, 220, 0.28)';
          dom.fillDiv.style.backgroundColor = isBoss ? '#e59d2e' : '#b8894c';
        }
      }

      const pct = `${Math.max(0, Math.min(100, (e.hp / e.maxHp) * 100)).toFixed(1)}%`;
      if (pct !== dom.lastWidthPct) {
        dom.lastWidthPct = pct;
        dom.fillDiv.style.width = pct;
      }
      const gPct = `${Math.max(0, Math.min(100, (e.ghostHp / e.maxHp) * 100)).toFixed(1)}%`;
      if (gPct !== dom.lastGhostPct) {
        dom.lastGhostPct = gPct;
        dom.ghostDiv.style.width = gPct;
      }
    }
  }

  private drawMinimap(): void {
    const canvas = this.domHooks.minimapCanvas;
    if (!canvas) return;
    const ctx = this.minimapCtx;
    if (!ctx) return;

    // Skip redraw if player hasn't moved/turned meaningfully and less than 120ms elapsed
    const moved =
      isNaN(this.lastMinimapX) ||
      Math.abs(this.px - this.lastMinimapX) > 0.04 ||
      Math.abs(this.pz - this.lastMinimapZ) > 0.04 ||
      Math.abs(this.camYaw - this.lastMinimapYaw) > 0.015;
    if (!moved && this.minimapAccum < 0.12) return;

    this.minimapAccum = 0;
    this.lastMinimapX = this.px;
    this.lastMinimapZ = this.pz;
    this.lastMinimapYaw = this.camYaw;

    const size = canvas.width;
    ctx.clearRect(0, 0, size, size);

    // Subtle radar ground fill
    ctx.fillStyle = 'rgba(20, 22, 24, 0.88)';
    ctx.fillRect(0, 0, size, size);

    // Project real world coordinates centered on player
    const scale = 2.0; // pixels per meter
    const half = size / 2;

    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(this.camYaw);

    // Batch real navigable walls & cover blocks in 2 fill passes to slash canvas state churn
    ctx.fillStyle = 'rgba(155, 148, 134, 0.65)';
    for (let i = 0; i < MOVEMENT_COLLIDERS.length; i++) {
      const c = MOVEMENT_COLLIDERS[i];
      if (c.coverKind !== 'high') continue;
      ctx.fillRect(
        (c.minX - this.px) * scale,
        (c.minZ - this.pz) * scale,
        (c.maxX - c.minX) * scale,
        (c.maxZ - c.minZ) * scale
      );
    }
    ctx.fillStyle = 'rgba(199, 167, 98, 0.5)';
    for (let i = 0; i < MOVEMENT_COLLIDERS.length; i++) {
      const c = MOVEMENT_COLLIDERS[i];
      if (c.coverKind === 'high') continue;
      ctx.fillRect(
        (c.minX - this.px) * scale,
        (c.minZ - this.pz) * scale,
        (c.maxX - c.minX) * scale,
        (c.maxZ - c.minZ) * scale
      );
    }

    // Draw deployed portable shield walls ("gloo walls") at their true arbitrary angle!
    ctx.fillStyle = 'rgba(92, 225, 255, 0.92)';
    for (let i = 0; i < this.portableShields.length; i++) {
      const s = this.portableShields[i];
      if (s.broken) continue;
      const c = s.collider;
      const cx = ((c.centerX ?? (c.minX + c.maxX) * 0.5) - this.px) * scale;
      const cz = ((c.centerZ ?? (c.minZ + c.maxZ) * 0.5) - this.pz) * scale;
      const w = Math.max(3, (c.halfW ?? (c.maxX - c.minX) * 0.5) * 2 * scale);
      const d = Math.max(2, (c.halfD ?? (c.maxZ - c.minZ) * 0.5) * 2 * scale);
      ctx.save();
      ctx.translate(cx, cz);
      ctx.rotate(-(c.rotY ?? 0));
      ctx.fillRect(-w * 0.5, -d * 0.5, w, d);
      ctx.restore();
    }

    // Draw explosive barrels
    ctx.fillStyle = '#e86a35';
    for (let i = 0; i < this.barrels.length; i++) {
      const b = this.barrels[i];
      if (b.exploded) continue;
      ctx.beginPath();
      ctx.arc((b.x - this.px) * scale, (b.z - this.pz) * scale, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw living enemies
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.dead) continue;
      const ex = (e.x - this.px) * scale;
      const ez = (e.z - this.pz) * scale;
      ctx.fillStyle = e.archetype === 'commander' ? '#f5b841' : '#e0483b';
      ctx.beginPath();
      ctx.arc(ex, ez, e.archetype === 'commander' ? 4.2 : 3.1, 0, Math.PI * 2);
      ctx.fill();
    }

    if (this.coopActive && this.coopPartner && this.coopPartner.connected) {
      ctx.fillStyle = this.coopPartner.downed ? '#ff6b57' : '#38bdf8';
      ctx.beginPath();
      ctx.arc((this.coopPartnerSmooth.x - this.px) * scale, (this.coopPartnerSmooth.z - this.pz) * scale, 4.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f0e9dc'; ctx.lineWidth = 1.2; ctx.stroke();
    }

    ctx.restore();

    // Fixed north-facing player directional chevron in center
    ctx.fillStyle = '#f0e9dc';
    ctx.beginPath();
    ctx.moveTo(half, half - 6);
    ctx.lineTo(half + 4.5, half + 4);
    ctx.lineTo(half, half + 2);
    ctx.lineTo(half - 4.5, half + 4);
    ctx.closePath();
    ctx.fill();

    // Subtle crisp frame ring
    ctx.strokeStyle = 'rgba(240, 233, 220, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(1, 1, size - 2, size - 2);
  }

  private updateDynamicHudRefs(): void {
    if (this.domHooks.crosshairEl) {
      const spread = this.isAiming() ? 4 + this.crosshairSpread * 0.35 : 10 + this.crosshairSpread;
      const str = `${spread.toFixed(1)}px`;
      if (str !== this.lastSpreadStr) {
        this.lastSpreadStr = str;
        this.domHooks.crosshairEl.style.setProperty('--spread', str);
      }
    }
    // Drive directional curved hit-arc SVG pool at 60 FPS (replaces full-screen red wash!)
    if (this.domHooks.hitArcLayerEl) {
      const children = this.domHooks.hitArcLayerEl.children;
      const sinY = Math.sin(this.camYaw);
      const cosY = Math.cos(this.camYaw);
      for (let i = 0; i < children.length; i++) {
        const el = children[i] as HTMLElement;
        const arc = this.damageArcs[i];
        if (!arc || this.phase !== 'playing' || this.killCam.active || this.introActive || this.extractActive) {
          if (el.style.opacity !== '0') el.style.opacity = '0';
          continue;
        }
        const dx = arc.worldX - this.px;
        const dz = arc.worldZ - this.pz;
        // Relative to camera forward (0° = straight ahead/top, +90° = right, 180° = behind/bottom)
        const fwdDot = -dx * sinY - dz * cosY;
        const rightDot = dx * cosY - dz * sinY;
        const deg = (Math.atan2(rightDot, fwdDot) * 180) / Math.PI;
        const t = clamp(arc.timer / arc.maxTimer, 0, 1);
        el.style.opacity = (t * t).toFixed(2);
        el.style.transform = `translate(-50%, -50%) rotate(${deg.toFixed(1)}deg) scale(${(0.96 + (1 - t) * 0.14).toFixed(3)})`;
      }
    }
    // Keep damageVignetteEl cleared (no ugly red screen overlay)
    if (this.domHooks.damageVignetteEl && this.lastVignetteOpacity !== '0') {
      this.lastVignetteOpacity = '0';
      this.domHooks.damageVignetteEl.style.opacity = '0';
    }
  }

  private getSectorLabel(): string {
    if (this.px >= -33.6 && this.px <= -24.4 && this.pz >= 1.4 && this.pz <= 10.6) return 'West Barracks';
    if (this.px >= 24.4 && this.px <= 33.6 && this.pz >= -1.6 && this.pz <= 7.6) return 'East Armory';
    if (this.px >= -10.8 && this.px <= 10.8 && this.pz >= -37.2 && this.pz <= -25.8) return 'Command Bunker';
    if (this.pz > 16) return 'Breach Road';
    if (this.pz > -18) return 'Outer Courtyard';
    return 'Command Bunker';
  }

  private emitHud(): void {
    const spec = WEAPONS[this.weaponId];
    let remaining = 0;
    let maxDetection = 0;
    let anyAlerted = false;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.dead) continue;
      remaining++;
      if (e.alerted) anyAlerted = true;
      if (e.detection > maxDetection) maxDetection = e.detection;
    }

    const stealthStatus: HudSnapshot['stealthStatus'] = anyAlerted
      ? 'spotted'
      : maxDetection > 0.12
        ? 'caution'
        : 'hidden';
    const hpRound = Math.round(this.playerHp);
    const ghostRound = Math.round(this.playerGhostHp);
    const reloadProg = this.reloading ? clamp(1 - this.reloadTimer / spec.reloadTime, 0, 1) : 0;
    const reloadBucket = this.reloading ? Math.round(reloadProg * 20) : 0;
    const inCover = this.activeCover !== null;
    const peeking = this.activeCover?.peeking ?? false;
    const nearCoverPrompt = !inCover && this.coverCandidate !== null;
    const aiming = this.isAiming();
    const sprinting =
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && !aiming && !this.manualCrouch;
    const sectorLabel = this.getSectorLabel();
    const muted = this.audio.isMuted();

    const nearPickupPrompt = !this.hasThrowableGun && this.findNearestPickup() !== null;
    const throwLockedEnemy = this.aimingThrow && this.throwLockedEnemyId !== null;
    const dashing = this.dashTimer > 0;
    const dashCdBucket = Math.round(clamp(this.dashCooldown / this.dashCooldownDuration, 0, 1) * 20);
    const dashCooldownRatio = dashCdBucket / 20;
    const sig = `${this.phase}|${hpRound}|${ghostRound}|${this.weaponId}|${this.primaryWeaponId}|${this.secondaryWeaponId}|${this.magAmmo[this.weaponId]}|${this.reserveAmmo[this.weaponId]}|${this.reloading ? 1 : 0}|${reloadBucket}|${this.shieldsRemaining}|${this.aimingShield ? 1 : 0}|${inCover ? 1 : 0}|${peeking ? 1 : 0}|${this.manualCrouch ? 1 : 0}|${stealthStatus}|${nearCoverPrompt ? 1 : 0}|${aiming ? 1 : 0}|${sprinting ? 1 : 0}|${dashing ? 1 : 0}|${dashCdBucket}|${remaining}|${this.kills}|${this.score}|${this.killCam.active ? 1 : 0}|${this.introActive ? 1 : 0}|${this.extractActive ? 1 : 0}|${this.hitMarkerKind}|${muted ? 1 : 0}|${this.pointerLocked ? 1 : 0}|${sectorLabel}|${this.hasThrowableGun ? 1 : 0}|${nearPickupPrompt ? 1 : 0}|${this.aimingThrow ? 1 : 0}|${throwLockedEnemy ? 1 : 0}`;
    if (sig === this.lastHudSig) return;
    this.lastHudSig = sig;

    const kcDetail = this.killCam.active
      ? `${this.killCam.isHeadshot ? 'Headshot' : 'Confirmed'} · ${this.killCam.distanceMeters}m · ${this.killCam.weaponName}`
      : '';

    this.callbacks.onHudUpdate({
      phase: this.phase,
      hp: hpRound,
      maxHp: this.playerMaxHp,
      ghostHp: ghostRound,
      weaponId: this.weaponId,
      weaponName: spec.name,
      primaryWeaponId: this.primaryWeaponId,
      secondaryWeaponId: this.secondaryWeaponId,
      ammoInMag: this.magAmmo[this.weaponId],
      magSize: spec.magSize,
      reserveAmmo: this.reserveAmmo[this.weaponId],
      reloading: this.reloading,
      reloadProgress: reloadProg,
      shieldsRemaining: this.shieldsRemaining,
      shieldsMax: this.shieldsMax,
      aimingShield: this.aimingShield,
      inCover,
      coverKind: this.activeCover?.kind ?? null,
      peeking,
      crouching: this.manualCrouch,
      stealthStatus,
      nearCoverPrompt,
      aiming,
      sprinting,
      dashing,
      dashCooldownRatio,
      enemiesRemaining: remaining,
      enemiesTotal: this.enemies.length,
      kills: this.kills,
      headshots: this.headshots,
      damageTaken: Math.round(this.damageTaken),
      elapsedSeconds: Math.round(this.elapsedSeconds),
      score: this.score,
      bestScore: this.bestScore,
      killCamActive: this.killCam.active,
      killCamLabel: this.killCam.active ? `${this.killCam.enemyLabel} Eliminated` : '',
      killCamDetail: kcDetail,
      introActive: this.introActive,
      extractActive: this.extractActive,
      hitMarkerKind: this.hitMarkerKind,
      muted,
      pointerLocked: this.pointerLocked,
      sectorLabel,
      hasThrowableGun: this.hasThrowableGun,
      nearPickupPrompt,
      aimingThrow: this.aimingThrow,
      throwLockedEnemy,
    });
  }

  // ==================== 2-PLAYER CO-OP PUBLIC API & RUNTIME ====================

  public setCoopTransport(transport: EngineCoopTransport | null): void {
    this.coopTransport = transport;
  }

  public setTouchRevive(active: boolean): void {
    this.touchRevive = active;
  }

  public startCoopMatch(
    room: CoopRoomSnapshot,
    myPlayerId: string,
    mySlot: CoopSlot,
    isHost: boolean
  ): void {
    this.audio.unlock();
    this.coopActive = true;
    this.coopRoomCode = room.code;
    this.coopMyId = myPlayerId;
    this.coopMySlot = mySlot;
    this.coopIsHost = isHost;
    this.coopMyDowned = false;
    this.coopMyReviveProgress = 0;
    this.coopRevivingActive = false;
    this.coopReviveProgress = 0;
    this.touchRevive = false;
    this.coopVictoryAudioPlayed = false;
    this.coopStateSendAccum = 0;
    this.coopEnemySyncAccum = 0;
    this.coopHudEmitAccum = 0;
    this.coopReviveSendAccum = 0;
    this.coopEnemyTargets.clear();

    const partner = room.players.find((p) => p.id !== myPlayerId) ?? null;
    this.coopPartner = partner ? { ...partner } : null;

    this.resetWorldState();

    // Ensure side-by-side co-op spawn matches authoritative slot
    const spawn = COOP_SPAWN_OFFSETS[mySlot];
    this.px = spawn.x;
    this.py = spawn.y;
    this.pz = spawn.z;
    this.playerYaw = spawn.yaw;
    this.camYaw = spawn.yaw;
    this.playerRig.root.position.set(this.px, this.py, this.pz);
    this.playerRig.root.rotation.y = this.playerYaw;
    this.playerRig.root.visible = true;
    const sinY = Math.sin(this.camYaw);
    const cosY = Math.cos(this.camYaw);
    this.currentCamPos.set(this.px + sinY * 3.1 + cosY * 0.78, this.py + 2.2, this.pz + cosY * 3.1 - sinY * 0.78);
    this.currentCamLook.set(this.px - sinY * 14, this.py + 1.45, this.pz - cosY * 14);
    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentCamLook);

    // Co-op skips solo jeep drift so both players deploy together instantly
    this.introActive = false;
    document.body.dataset.intro = 'idle';
    if (this.desertJeep) {
      this.desertJeep.root.visible = true;
      this.desertJeep.root.position.set(this.jeepParkedX, 0, this.jeepParkedZ);
      this.desertJeep.root.rotation.y = this.jeepParkedYaw;
      this.desertJeep.bodyPivot.rotation.set(0, 0, 0);
      this.desertJeep.rightDoorPivot.rotation.y = 0;
      this.desertJeep.brakeGlowMat.emissiveIntensity = 0.25;
    }

    this.ensurePartnerRig();
    if (this.coopPartner) {
      this.coopPartnerSmooth.x = this.coopPartner.x;
      this.coopPartnerSmooth.y = this.coopPartner.y;
      this.coopPartnerSmooth.z = this.coopPartner.z;
      this.coopPartnerSmooth.yaw = this.coopPartner.yaw;
      this.coopPartnerSmooth.pitch = this.coopPartner.pitch;
      this.coopPartnerSmooth.vx = 0;
      this.coopPartnerSmooth.vz = 0;
      this.coopPartnerSmooth.lastPacketMs = performance.now();
      this.coopPartnerSmooth.recoil = 0;
      this.coopPartnerSmooth.stridePhase = 0;
      this.coopPartnerSmooth.muzzleTimer = 0;
      if (this.partnerRig) {
        this.partnerRig.root.visible = this.coopPartner.connected;
        this.partnerRig.root.position.set(this.coopPartner.x, this.coopPartner.y, this.coopPartner.z);
        this.partnerRig.root.rotation.y = this.coopPartner.yaw;
      }
    }

    this.applyCoopRoomState(room);

    this.phase = 'playing';
    document.body.dataset.state = 'playing';
    document.body.dataset.killcam = 'idle';
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.keys.clear();
    this.mouseDown = false;
    this.rightMouseDown = false;
    this.hasLastPointer = false;

    this.emitHud();
    this.emitCoopHudNow();
  }

  public leaveCoopMatch(): void {
    this.coopActive = false;
    this.coopRoomCode = '';
    this.coopMyId = '';
    this.coopMySlot = 1;
    this.coopIsHost = false;
    this.coopMyDowned = false;
    this.coopMyReviveProgress = 0;
    this.coopRevivingActive = false;
    this.coopReviveProgress = 0;
    this.touchRevive = false;
    this.coopPartner = null;
    this.coopEnemyTargets.clear();
    this.coopVictoryAudioPlayed = false;
    if (this.partnerRig) {
      this.partnerRig.root.visible = false;
    }
    if (this.partnerBarDom) {
      this.partnerBarDom.root.style.display = 'none';
    }
    this.emitCoopHudNow();
  }

  public applyCoopRoomState(room: CoopRoomSnapshot): void {
    if (!this.coopActive) return;
    this.coopIsHost = room.hostId === this.coopMyId;

    const me = room.players.find((p) => p.id === this.coopMyId);
    if (me) {
      this.playerHp = me.hp;
      this.playerMaxHp = me.maxHp;
      this.coopMyDowned = me.downed;
      this.coopMyReviveProgress = me.reviveProgress;
      this.kills = me.kills;
      this.headshots = me.headshots;
      this.score = me.score;
      this.damageTaken = me.damageTaken;
    }

    const partner = room.players.find((p) => p.id !== this.coopMyId) ?? null;
    if (partner) {
      this.coopPartner = { ...partner };
      this.ensurePartnerRig();
      if (this.partnerRig) {
        this.partnerRig.root.visible = partner.connected;
      }
    } else {
      this.coopPartner = null;
      if (this.partnerRig) this.partnerRig.root.visible = false;
      if (this.partnerBarDom) this.partnerBarDom.root.style.display = 'none';
    }

    for (const s of room.shields) {
      if (!s.broken) {
        this.spawnPortableShieldEntity(
          s.id,
          { x: s.x, z: s.z, yaw: s.yaw, width: s.width, depth: s.depth, height: s.height },
          s.hp,
          s.maxHp
        );
      }
    }

    for (const barrelId of room.explodedBarrels) {
      const barrel = this.barrels.find((b) => b.id === barrelId);
      if (barrel && !barrel.exploded) {
        barrel.exploded = true;
        barrel.mesh.visible = false;
      }
    }

    for (const p of room.pickups) {
      this.applyCoopPickupSpawned(p);
    }

    for (const remote of room.enemies) {
      const local = this.enemies.find((e) => e.id === remote.id);
      if (!local) continue;
      local.hp = remote.hp;
      local.maxHp = remote.maxHp;
      if (remote.dead && !local.dead) {
        local.dead = true;
        local.deathTime = 1.2;
        local.hasToken = false;
        local.windupTimer = 0;
        if (local.rig.telegraphLine) local.rig.telegraphLine.visible = false;
        local.rig.bodyPivot.rotation.x = Math.PI * 0.48;
        local.rig.bodyPivot.position.y = -0.08;
      }
      if (!this.coopIsHost) {
        this.coopEnemyTargets.set(remote.id, {
          id: remote.id,
          x: remote.x,
          z: remote.z,
          vx: 0,
          vz: 0,
          yaw: remote.yaw,
          alerted: remote.alerted,
          crouching: remote.crouching,
          detection: remote.detection,
          lastPacketMs: performance.now(),
        });
      }
    }

    this.emitCoopHudNow();
  }

  public applyCoopPartnerState(p: CoopPlayerState): void {
    if (!this.coopActive || p.id === this.coopMyId) return;
    const now = performance.now();
    const s = this.coopPartnerSmooth;
    const prev = this.coopPartner;
    if (prev && s.lastPacketMs > 0) {
      const dt = Math.max(0.016, (now - s.lastPacketMs) / 1000);
      if (dt < 0.35) {
        const rawVx = (p.x - prev.x) / dt;
        const rawVz = (p.z - prev.z) / dt;
        s.vx = Math.abs(rawVx) < 18 ? rawVx : 0;
        s.vz = Math.abs(rawVz) < 18 ? rawVz : 0;
      } else {
        s.vx = 0;
        s.vz = 0;
      }
      // Snap immediately on large teleport (match restart/spawn)
      if (Math.hypot(p.x - s.x, p.z - s.z) > 8) {
        s.x = p.x; s.y = p.y; s.z = p.z; s.yaw = p.yaw; s.vx = 0; s.vz = 0;
      }
    } else {
      s.x = p.x; s.y = p.y; s.z = p.z; s.yaw = p.yaw; s.vx = 0; s.vz = 0;
    }
    s.lastPacketMs = now;
    this.coopPartner = { ...p };
    this.ensurePartnerRig();
    if (this.partnerRig) {
      this.partnerRig.root.visible = p.connected;
    }
  }

  public applyCoopPartnerShot(
    mx: number,
    my: number,
    mz: number,
    tx: number,
    ty: number,
    tz: number,
    weaponId: WeaponId
  ): void {
    if (!this.coopActive) return;
    this.spawnTracer({ x: mx, y: my, z: mz }, { x: tx, y: ty, z: tz }, 0x7fd4ff);
    this.coopPartnerSmooth.muzzleTimer = 0.065;
    this.coopPartnerSmooth.recoil = 1.0;
    if (this.partnerMuzzleMesh) {
      this.partnerMuzzleMesh.visible = true;
      this.partnerMuzzleMesh.rotation.z = Math.random() * Math.PI * 2;
    }
    const dist = Math.hypot(mx - this.px, mz - this.pz);
    const spec = WEAPONS[weaponId] ?? WEAPONS.carbine;
    this.audio.playGunshot(spec.soundKind, clamp(1 - dist / 70, 0.14, 0.68));
    this.spawnImpactParticles({ x: tx, y: ty, z: tz }, 0xcfe7ff, 4, 3.2);
  }

  public applyCoopPlayerHp(
    playerId: string,
    hp: number,
    downed: boolean,
    reviveProgress: number
  ): void {
    if (!this.coopActive) return;
    if (playerId === this.coopMyId) {
      this.playerHp = hp;
      this.coopMyDowned = downed;
      this.coopMyReviveProgress = reviveProgress;
      if (downed) {
        this.clearFireInputs();
        this.aimingShield = false;
        this.aimingThrow = false;
        if (this.shieldPreviewGroup) this.shieldPreviewGroup.visible = false;
      }
      this.emitHud();
    } else if (this.coopPartner && this.coopPartner.id === playerId) {
      this.coopPartner.hp = hp;
      this.coopPartner.downed = downed;
      this.coopPartner.reviveProgress = reviveProgress;
    }
    this.emitCoopHudNow();
  }

  public applyCoopPlayerRevived(playerId: string, hp: number): void {
    if (!this.coopActive) return;
    if (playerId === this.coopMyId) {
      this.playerHp = hp;
      this.playerGhostHp = hp;
      this.coopMyDowned = false;
      this.coopMyReviveProgress = 0;
      this.audio.playPickup();
      this.emitHud();
    } else if (this.coopPartner && this.coopPartner.id === playerId) {
      this.coopPartner.hp = hp;
      this.coopPartner.downed = false;
      this.coopPartner.reviveProgress = 0;
      this.coopRevivingActive = false;
      this.coopReviveProgress = 0;
      this.audio.playPickup();
    }
    this.emitCoopHudNow();
  }

  public applyCoopEnemyHit(
    enemyId: string,
    hp: number,
    isHeadshot: boolean,
    impactPos: Vec3,
    attackerId?: string
  ): void {
    if (!this.coopActive) return;
    const enemy = this.enemies.find((e) => e.id === enemyId);
    if (!enemy || enemy.dead) return;
    enemy.hp = Math.max(0, hp);
    enemy.alerted = true;
    enemy.detection = 1;
    enemy.unseenTimer = 0;
    enemy.hitFlashTimer = 0.09;
    enemy.fireCooldown = Math.min(enemy.fireCooldown, 0.22);

    // Snap awareness toward whichever player (host or guest) landed the hit
    const atkFromPartner = attackerId && this.coopPartner && attackerId === this.coopPartner.id;
    const atkX = atkFromPartner ? this.coopPartner!.x : this.px;
    const atkZ = atkFromPartner ? this.coopPartner!.z : this.pz;
    enemy.lastKnownPlayerX = atkX;
    enemy.lastKnownPlayerZ = atkZ;

    if (this.coopIsHost) {
      for (const ally of this.enemies) {
        if (ally.dead || ally.id === enemy.id) continue;
        if (Math.hypot(ally.x - enemy.x, ally.z - enemy.z) <= 20) {
          ally.alerted = true;
          ally.detection = 1;
          ally.unseenTimer = 0;
          ally.lastKnownPlayerX = atkX;
          ally.lastKnownPlayerZ = atkZ;
        }
      }
    }

    this.spawnImpactParticles(impactPos, isHeadshot ? 0xf5c86b : 0xc97b51, isHeadshot ? 12 : 7, 4.8);
  }

  public applyCoopEnemyKilled(payload: {
    enemyId: string;
    attackerId: string;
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
  }): void {
    if (!this.coopActive) return;
    const enemy = this.enemies.find((e) => e.id === payload.enemyId);
    const shotStart: Vec3 = { x: payload.shotStartX, y: payload.shotStartY, z: payload.shotStartZ };
    const impactPos: Vec3 = { x: payload.impactX, y: payload.impactY, z: payload.impactZ };

    if (payload.attackerId === this.coopMyId) {
      this.kills = payload.kills;
      this.headshots = payload.headshots;
      this.score = payload.score;
      if (this.score > this.bestScore) {
        this.bestScore = this.score;
        try {
          localStorage.setItem(BEST_SCORE_KEY, String(this.bestScore));
        } catch {
          // ignore storage restrictions
        }
      }
    } else if (this.coopPartner && this.coopPartner.id === payload.attackerId) {
      this.coopPartner.kills = payload.kills;
      this.coopPartner.headshots = payload.headshots;
      this.coopPartner.score = payload.score;
    }

    if (enemy) {
      const wasDead = enemy.dead;
      enemy.dead = true;
      enemy.hp = 0;
      enemy.hasToken = false;
      enemy.windupTimer = 0;
      enemy.hitFlashTimer = 0.14;
      if (enemy.rig.telegraphLine) enemy.rig.telegraphLine.visible = false;
      if (!wasDead) {
        enemy.deathTime = 0;
        const dx = impactPos.x - shotStart.x;
        const dz = impactPos.z - shotStart.z;
        const dl = Math.hypot(dx, dz) || 1;
        enemy.deathFallDirX = dx / dl;
        enemy.deathFallDirZ = dz / dl;
        // Host spawns dropped rifle pickup so BOTH friends can grab & throw it!
        if (this.coopIsHost && payload.remaining > 0) {
          this.spawnDroppedRifle(enemy.x, enemy.y, enemy.z);
        }
      }
      this.coopEnemyTargets.delete(enemy.id);
    }

    if (payload.attackerId === this.coopMyId) {
      this.hitMarkerKind = 'kill';
      this.hitMarkerTimer = 0.45;
    }

    const launchKillCam = shouldTriggerKillCam(payload.remaining, payload.triggerKillCam);
    if (launchKillCam && enemy) {
      this.clearFireInputs();
      this.touchMoveX = 0;
      this.touchMoveY = 0;
      this.touchLookPendingYaw = 0;
      this.touchLookPendingPitch = 0;
      this.killCam = createInitialKillCam({
        startPos: shotStart,
        impactPos,
        enemyId: enemy.id,
        enemyLabel: enemy.label,
        isHeadshot: payload.isHeadshot,
        weaponName: payload.weaponName,
      });
      this.killCamOrbitAngle = Math.atan2(shotStart.x - impactPos.x, shotStart.z - impactPos.z) + 0.45;
      this.bulletGroup.visible = true;
      document.body.dataset.killcam = 'active';
      this.audio.playKillCamStart();
    } else {
      this.hitstopTimer = Math.max(this.hitstopTimer, 0.025);
      this.trauma = Math.min(1, this.trauma + 0.2);
      this.spawnImpactParticles(impactPos, payload.isHeadshot ? 0xf5c86b : 0xd65e40, 14, 5.4);
    }

    if (payload.remaining === 0 && !this.coopVictoryAudioPlayed) {
      this.coopVictoryAudioPlayed = true;
      this.victoryAudioPlayed = true;
      this.outcomePending = 'victory';
      this.victoryDelayTimer = launchKillCam ? 0.55 : 0.7;
      this.audio.playOutcome(true);
    }

    this.emitHud();
    this.emitCoopHudNow();
  }

  public applyCoopEnemySync(
    list: Array<{ id: string; x: number; z: number; yaw: number; alerted: boolean; crouching: boolean; detection: number }>
  ): void {
    if (!this.coopActive || this.coopIsHost) return;
    const now = performance.now();
    for (const item of list) {
      const prev = this.coopEnemyTargets.get(item.id);
      let vx = 0;
      let vz = 0;
      if (prev && prev.lastPacketMs > 0) {
        const dt = Math.max(0.02, (now - prev.lastPacketMs) / 1000);
        if (dt < 0.35) {
          const rx = (item.x - prev.x) / dt;
          const rz = (item.z - prev.z) / dt;
          vx = Math.abs(rx) < 14 ? rx : 0;
          vz = Math.abs(rz) < 14 ? rz : 0;
        }
      }
      this.coopEnemyTargets.set(item.id, { ...item, vx, vz, lastPacketMs: now });
    }
  }

  public applyCoopEnemyShotFx(enemyId: string, tx: number, ty: number, tz: number): void {
    if (!this.coopActive || this.coopIsHost) return;
    const enemy = this.enemies.find((e) => e.id === enemyId);
    if (!enemy || enemy.dead) return;
    enemy.rig.muzzlePoint.getWorldPosition(_v1);
    const start: Vec3 = { x: _v1.x, y: _v1.y, z: _v1.z };
    const end: Vec3 = { x: tx, y: ty, z: tz };
    this.spawnTracer(start, end, 0xffaa62);
    const dist = Math.hypot(enemy.x - this.px, enemy.z - this.pz);
    this.audio.playGunshot(enemy.archetype === 'heavy', clamp(1 - dist / 65, 0.14, 0.65));
    this.spawnImpactParticles(end, 0xd4c2a1, 4, 3.0);
  }

  public applyCoopBarrelExploded(barrelId: string): void {
    if (!this.coopActive) return;
    const barrel = this.barrels.find((b) => b.id === barrelId);
    if (!barrel || barrel.exploded) return;
    this.explodeBarrel(barrel);
  }

  public applyCoopShieldDeployed(s: {
    id: string;
    x: number;
    z: number;
    yaw: number;
    width: number;
    depth: number;
    height: number;
    hp: number;
    maxHp: number;
  }): void {
    if (!this.coopActive) return;
    this.spawnPortableShieldEntity(
      s.id,
      { x: s.x, z: s.z, yaw: s.yaw, width: s.width, depth: s.depth, height: s.height },
      s.hp,
      s.maxHp
    );
    this.audio.playShieldDeploy();
  }

  public applyCoopShieldDamaged(shieldId: string, hp: number, broken: boolean): void {
    if (!this.coopActive) return;
    const target = this.portableShields.find((s) => s.id === shieldId);
    if (!target) return;
    const hitPoint: Vec3 = {
      x: (target.collider.minX + target.collider.maxX) * 0.5,
      y: target.collider.maxY * 0.55,
      z: (target.collider.minZ + target.collider.maxZ) * 0.5,
    };
    this.applyLocalShieldDamage(shieldId, 0, hitPoint, hp, broken);
  }

  public applyCoopPickupSpawned(p: { id: string; x: number; y: number; z: number }): void {
    if (!this.coopActive) return;
    if (this.pickups.some((existing) => existing.id === p.id)) return;
    if (this.pickups.length >= 10) {
      const oldest = this.pickups.shift()!;
      this.scene.remove(oldest.handle.group);
      (oldest.handle.ring.material as THREE.Material).dispose();
    }
    const handle = buildDroppedRifleModel();
    handle.group.position.set(p.x, p.y, p.z);
    this.scene.add(handle.group);
    this.pickups.push({
      id: p.id,
      x: p.x,
      y: p.y,
      z: p.z,
      phase: Math.random() * Math.PI * 2,
      handle,
    });
  }

  public applyCoopPickupClaimed(pickupId: string): void {
    if (!this.coopActive) return;
    this.removePickup(pickupId);
  }

  public applyCoopRunEnded(
    victory: boolean,
    elapsedSeconds: number,
    players: CoopRunResultPlayer[]
  ): void {
    if (!this.coopActive) return;
    document.exitPointerLock?.();
    this.phase = victory ? 'victory' : 'defeat';
    document.body.dataset.state = 'gameover';
    document.body.dataset.killcam = 'idle';
    this.finishKillCam();
    if (!victory || !this.coopVictoryAudioPlayed) {
      if (victory) {
        this.coopVictoryAudioPlayed = true;
        this.victoryAudioPlayed = true;
      }
      this.audio.playOutcome(victory);
    }

    if (victory) {
      this.startExtractCutscene();
      return;
    }

    const totalKills = players.reduce((acc, p) => acc + p.kills, 0);
    const totalHeadshots = players.reduce((acc, p) => acc + p.headshots, 0);
    const totalScore = players.reduce((acc, p) => acc + p.score, 0);
    const totalDmg = players.reduce((acc, p) => acc + p.damageTaken, 0);

    const summary: RunSummary = {
      victory,
      score: totalScore,
      bestScore: this.bestScore,
      kills: totalKills,
      headshots: totalHeadshots,
      enemiesTotal: this.enemies.length,
      elapsedSeconds: Math.round(elapsedSeconds),
      damageTaken: Math.round(totalDmg),
      coop: {
        roomCode: this.coopRoomCode,
        players: players.map((p) => ({
          id: p.id,
          name: p.name,
          slot: p.slot,
          kills: p.kills,
          headshots: p.headshots,
          score: p.score,
          damageTaken: Math.round(p.damageTaken),
          isMe: p.id === this.coopMyId,
        })),
      },
    };
    this.emitHud();
    this.emitCoopHudNow();
    this.callbacks.onRunEnd(summary);
  }

  private canCurrentlyRevivePartner(): boolean {
    if (!this.coopActive || !this.coopPartner || !this.coopPartner.connected) return false;
    return canReviveTeammate(
      this.px,
      this.pz,
      this.coopMyDowned,
      this.coopPartner.x,
      this.coopPartner.z,
      this.coopPartner.downed
    );
  }

  private ensurePartnerRig(): void {
    if (this.partnerRig) return;
    this.partnerRig = buildSoldierModel('player', this.textures.contactShadow, this.textures);
    // Distinguish squadmate visually with cool sky-blue tactical shoulder/helmet accent
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0c4a6e,
      emissiveIntensity: 0.45,
      roughness: 0.4,
      metalness: 0.2,
    });
    const patch = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.042, 0.088), accentMat);
    patch.position.set(0.242, 0.548, 0.0);
    this.partnerRig.torsoGroup.add(patch);
    const patchL = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.042, 0.088), accentMat);
    patchL.position.set(-0.242, 0.548, 0.0);
    this.partnerRig.torsoGroup.add(patchL);
    const backBadge = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.036, 0.022), accentMat);
    backBadge.position.set(0, 0.52, 0.286);
    this.partnerRig.torsoGroup.add(backBadge);

    this.partnerMuzzleMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.16, 0),
      new THREE.MeshBasicMaterial({ color: 0x9be2ff, transparent: true, opacity: 0.92 })
    );
    this.partnerMuzzleMesh.visible = false;
    this.partnerRig.muzzlePoint.add(this.partnerMuzzleMesh);

    this.partnerRig.root.visible = false;
    this.scene.add(this.partnerRig.root);
  }

  private updateRemoteEnemies(simDt: number, realDt: number): void {
    const now = performance.now();
    for (const e of this.enemies) {
      e.ghostHp = damp(e.ghostHp, e.hp, 4.2, realDt);
      if (e.hitFlashTimer > 0) {
        e.hitFlashTimer -= realDt;
        this.setRigFlash(e.rig, e.hitFlashTimer > 0 ? 0xffe4b5 : null);
      }

      if (e.dead) {
        // Run the full dramatic KO topple fall animation on guest clients too!
        if (e.deathTime < 1.0) {
          e.deathTime += simDt;
          const t = clamp(e.deathTime / 0.58, 0, 1);
          const eased = 1 - Math.pow(1 - t, 2.6);
          e.rig.bodyPivot.rotation.x = eased * (Math.PI * 0.48);
          e.rig.bodyPivot.position.y = Math.sin(t * Math.PI) * 0.14 - eased * 0.08;
          e.rig.leftLeg.rotation.x = -eased * 0.25;
          e.rig.leftKnee.rotation.x = -eased * 0.45;
          e.rig.rightLeg.rotation.x = eased * 0.35;
          e.rig.rightKnee.rotation.x = -eased * 0.62;
          e.rig.rightArm.rotation.x = -eased * 1.1;
          e.rig.leftArm.rotation.x = -eased * 0.8;
          e.x += e.deathFallDirX * (1 - t) * 2.2 * simDt;
          e.z += e.deathFallDirZ * (1 - t) * 2.2 * simDt;
          e.rig.root.position.set(e.x, e.y, e.z);
        }
        continue;
      }

      const target = this.coopEnemyTargets.get(e.id);
      if (target) {
        const prevX = e.x;
        const prevZ = e.z;
        const leadSec = Math.min(0.085, Math.max(0, (now - target.lastPacketMs) / 1000));
        const predX = target.x + target.vx * leadSec;
        const predZ = target.z + target.vz * leadSec;
        if (Math.hypot(predX - e.x, predZ - e.z) > 8) {
          e.x = predX;
          e.z = predZ;
          e.yaw = target.yaw;
        } else {
          e.x = damp(e.x, predX, 16, realDt);
          e.z = damp(e.z, predZ, 16, realDt);
          e.yaw = dampAngle(e.yaw, target.yaw, 16, realDt);
        }
        e.alerted = target.alerted;
        e.crouching = target.crouching;
        e.detection = target.detection;

        const speed = Math.hypot(e.x - prevX, e.z - prevZ) / Math.max(realDt, 0.001);
        const flinchAmt = e.hitFlashTimer > 0 ? clamp(e.hitFlashTimer / 0.14, 0, 1) : 0;
        const targetHip = e.crouching ? -0.24 : 0;
        e.rig.bodyPivot.position.y = damp(e.rig.bodyPivot.position.y, targetHip, 12, realDt);
        if (speed > 0.25) {
          e.stridePhase += speed * realDt * 2.25;
          const swing = Math.sin(e.stridePhase) * 0.64;
          const lRec = Math.max(0, Math.sin(e.stridePhase - 0.85));
          const rRec = Math.max(0, -Math.sin(e.stridePhase - 0.85));
          e.rig.leftLeg.rotation.x = swing + (e.crouching ? 0.55 : 0);
          e.rig.leftKnee.rotation.x = -(0.12 + lRec * 0.82 + (e.crouching ? 0.5 : 0));
          e.rig.rightLeg.rotation.x = -swing + (e.crouching ? 0.2 : 0);
          e.rig.rightKnee.rotation.x = -(0.12 + rRec * 0.82 + (e.crouching ? 0.5 : 0));
          e.rig.torsoGroup.rotation.y = Math.sin(e.stridePhase) * 0.1;
          e.rig.torsoGroup.rotation.x = damp(e.rig.torsoGroup.rotation.x, (e.alerted ? 0.12 : 0.04) - flinchAmt * 0.34, 14, realDt);
        } else {
          e.rig.leftLeg.rotation.x = damp(e.rig.leftLeg.rotation.x, e.crouching ? 0.98 : 0, 10, realDt);
          e.rig.leftKnee.rotation.x = damp(e.rig.leftKnee.rotation.x, e.crouching ? -1.08 : 0, 10, realDt);
          e.rig.rightLeg.rotation.x = damp(e.rig.rightLeg.rotation.x, e.crouching ? 0.28 : 0, 10, realDt);
          e.rig.rightKnee.rotation.x = damp(e.rig.rightKnee.rotation.x, e.crouching ? -1.08 : 0, 10, realDt);
          e.rig.torsoGroup.rotation.x = damp(e.rig.torsoGroup.rotation.x, (e.crouching ? 0.34 : 0) - flinchAmt * 0.34, 14, realDt);
        }
        e.rig.rightArm.rotation.x = damp(e.rig.rightArm.rotation.x, -flinchAmt * 0.28, 20, realDt);
      }
      e.rig.root.position.set(e.x, e.y, e.z);
      e.rig.root.rotation.y = e.yaw;
    }
  }

  private updateCoopRuntime(realDt: number): void {
    if (!this.coopActive) return;

    // 1. Send local player state (30 Hz for silky-smooth teammate motion)
    if (this.coopTransport) {
      this.coopStateSendAccum += realDt;
      if (this.coopStateSendAccum >= 0.033) {
        this.coopStateSendAccum = 0;
        const speedSq = this.pvx * this.pvx + this.pvz * this.pvz;
        const sprinting = speedSq > 16 && !this.manualCrouch && !this.activeCover;
        this.coopTransport.sendState({
          x: this.px,
          y: this.py,
          z: this.pz,
          yaw: this.playerYaw,
          pitch: this.camPitch,
          weaponId: this.weaponId,
          sprinting,
          crouching: this.manualCrouch || this.crouchBlend > 0.45,
          inCover: Boolean(this.activeCover),
          onGround: this.onGround,
          firing: this.mouseDown || this.touchFire,
          reloading: this.reloading,
        });
      }

      // 2. Host broadcasts enemy positions & AI states (20 Hz for crisp enemy motion)
      if (this.coopIsHost) {
        this.coopEnemySyncAccum += realDt;
        if (this.coopEnemySyncAccum >= 0.05) {
          this.coopEnemySyncAccum = 0;
          const payload = this.enemies
            .filter((e) => !e.dead)
            .map((e) => ({
              id: e.id,
              x: e.x,
              z: e.z,
              yaw: e.yaw,
              alerted: e.alerted,
              crouching: e.crouching,
              detection: e.detection,
            }));
          this.coopTransport.sendEnemySync(payload);
        }
      }
    }

    // 3. Smoothly extrapolate & animate teammate 3D rig
    if (this.coopPartner && this.partnerRig) {
      const p = this.coopPartner;
      this.partnerRig.root.visible = p.connected;
      if (p.connected) {
        const s = this.coopPartnerSmooth;
        const prevX = s.x;
        const prevZ = s.z;
        const leadSec = Math.min(0.08, Math.max(0, (performance.now() - s.lastPacketMs) / 1000));
        const predX = p.x + s.vx * leadSec;
        const predZ = p.z + s.vz * leadSec;
        s.x = damp(s.x, predX, 18, realDt);
        s.y = damp(s.y, p.y, 18, realDt);
        s.z = damp(s.z, predZ, 18, realDt);
        s.yaw = dampAngle(s.yaw, p.yaw, 18, realDt);
        s.pitch = damp(s.pitch, p.pitch, 14, realDt);
        s.recoil = damp(s.recoil, 0, 14, realDt);
        const speed = Math.hypot(s.x - prevX, s.z - prevZ) / Math.max(realDt, 0.001);

        this.partnerRig.root.position.set(s.x, s.y, s.z);
        this.partnerRig.root.rotation.y = s.yaw;

        if (p.downed) {
          this.partnerRig.bodyPivot.position.y = damp(this.partnerRig.bodyPivot.position.y, -0.52, 12, realDt);
          this.partnerRig.torsoGroup.rotation.x = damp(this.partnerRig.torsoGroup.rotation.x, 0.42, 12, realDt);
          this.partnerRig.leftLeg.rotation.x = damp(this.partnerRig.leftLeg.rotation.x, 1.15, 12, realDt);
          this.partnerRig.leftKnee.rotation.x = damp(this.partnerRig.leftKnee.rotation.x, -1.65, 12, realDt);
          this.partnerRig.rightLeg.rotation.x = damp(this.partnerRig.rightLeg.rotation.x, 0.55, 12, realDt);
          this.partnerRig.rightKnee.rotation.x = damp(this.partnerRig.rightKnee.rotation.x, -1.45, 12, realDt);
        } else {
          const crouchOff = p.crouching || p.inCover ? -0.26 : 0;
          this.partnerRig.bodyPivot.position.y = damp(this.partnerRig.bodyPivot.position.y, crouchOff, 12, realDt);
          const aimPitch = clamp(s.pitch * 0.45, -0.35, 0.35);
          this.partnerRig.rightArm.rotation.x = damp(this.partnerRig.rightArm.rotation.x, aimPitch - s.recoil * 0.16, 16, realDt);
          this.partnerRig.leftArm.rotation.x = damp(this.partnerRig.leftArm.rotation.x, aimPitch - s.recoil * 0.12, 16, realDt);

          if (!p.onGround) {
            this.partnerRig.leftLeg.rotation.x = damp(this.partnerRig.leftLeg.rotation.x, 0.55, 12, realDt);
            this.partnerRig.leftKnee.rotation.x = damp(this.partnerRig.leftKnee.rotation.x, -0.88, 12, realDt);
            this.partnerRig.rightLeg.rotation.x = damp(this.partnerRig.rightLeg.rotation.x, -0.22, 12, realDt);
            this.partnerRig.rightKnee.rotation.x = damp(this.partnerRig.rightKnee.rotation.x, -0.45, 12, realDt);
            this.partnerRig.torsoGroup.rotation.x = damp(this.partnerRig.torsoGroup.rotation.x, 0.12, 10, realDt);
          } else if (speed > 0.22) {
            s.stridePhase += speed * realDt * (p.sprinting ? 2.6 : 2.15);
            const swingAmp = p.sprinting ? 0.88 : 0.6;
            const swing = Math.sin(s.stridePhase) * swingAmp;
            const lRec = Math.max(0, Math.sin(s.stridePhase - 0.85));
            const rRec = Math.max(0, -Math.sin(s.stridePhase - 0.85));
            this.partnerRig.leftLeg.rotation.x = swing + (p.crouching ? 0.45 : 0);
            this.partnerRig.leftKnee.rotation.x = -(0.12 + lRec * 0.92 + (p.crouching ? 0.45 : 0));
            this.partnerRig.rightLeg.rotation.x = -swing + (p.crouching ? 0.2 : 0);
            this.partnerRig.rightKnee.rotation.x = -(0.12 + rRec * 0.92 + (p.crouching ? 0.45 : 0));
            this.partnerRig.torsoGroup.rotation.x = damp(this.partnerRig.torsoGroup.rotation.x, p.sprinting ? 0.24 : 0.08, 12, realDt);
            this.partnerRig.torsoGroup.rotation.y = Math.sin(s.stridePhase) * 0.11;
          } else {
            this.partnerRig.leftLeg.rotation.x = damp(this.partnerRig.leftLeg.rotation.x, p.crouching ? 0.92 : 0, 10, realDt);
            this.partnerRig.leftKnee.rotation.x = damp(this.partnerRig.leftKnee.rotation.x, p.crouching ? -1.04 : 0, 10, realDt);
            this.partnerRig.rightLeg.rotation.x = damp(this.partnerRig.rightLeg.rotation.x, p.crouching ? 0.28 : 0, 10, realDt);
            this.partnerRig.rightKnee.rotation.x = damp(this.partnerRig.rightKnee.rotation.x, p.crouching ? -1.04 : 0, 10, realDt);
            this.partnerRig.torsoGroup.rotation.x = damp(this.partnerRig.torsoGroup.rotation.x, p.crouching ? 0.3 : 0, 10, realDt);
            this.partnerRig.torsoGroup.rotation.y = damp(this.partnerRig.torsoGroup.rotation.y, 0, 10, realDt);
          }
        }

        if (s.muzzleTimer > 0) {
          s.muzzleTimer -= realDt;
          if (s.muzzleTimer <= 0 && this.partnerMuzzleMesh) {
            this.partnerMuzzleMesh.visible = false;
          }
        }
      }
    }

    // 4. Hold-E / touch revive channel
    const canRevive = this.canCurrentlyRevivePartner();
    const wantRevive = canRevive && (this.keys.has('KeyE') || this.touchRevive);
    if (wantRevive && this.coopPartner) {
      this.coopRevivingActive = true;
      this.coopReviveProgress = Math.min(1, this.coopReviveProgress + realDt / COOP_REVIVE_DURATION);
      this.coopReviveSendAccum += realDt;
      if (this.coopReviveSendAccum >= 0.08 || this.coopReviveProgress >= 1) {
        this.coopReviveSendAccum = 0;
        this.coopTransport?.sendReviveTick(this.coopPartner.id, this.coopReviveProgress);
      }
    } else if (this.coopRevivingActive || this.coopReviveProgress > 0) {
      this.coopRevivingActive = false;
      this.coopReviveProgress = 0;
      this.coopReviveSendAccum = 0;
    }

    // 5. Throttled HUD emit (floating partner tag updates post-render)
    this.coopHudEmitAccum += realDt;
    if (this.coopHudEmitAccum >= 0.1) {
      this.coopHudEmitAccum = 0;
      this.emitCoopHudNow();
    }
  }

  private updatePartnerTagDom(): void {
    const layer = this.domHooks.enemyBarsLayerEl;
    if (!layer || !this.coopActive || !this.coopPartner || !this.coopPartner.connected || this.killCam.active || this.introActive || this.extractActive) {
      if (this.partnerBarDom) this.partnerBarDom.root.style.display = 'none';
      return;
    }
    if (!this.partnerBarDom) {
      const root = document.createElement('div');
      root.style.position = 'absolute';
      root.style.top = '0';
      root.style.left = '0';
      root.style.pointerEvents = 'none';
      root.style.willChange = 'transform';
      root.style.display = 'none';
      root.style.zIndex = '18';

      const card = document.createElement('div');
      card.style.display = 'flex';
      card.style.flexDirection = 'column';
      card.style.alignItems = 'center';
      card.style.gap = '2px';

      const header = document.createElement('div');
      header.style.display = 'flex';
      header.style.alignItems = 'center';
      header.style.gap = '5px';
      header.style.fontFamily = 'ui-sans-serif, system-ui, sans-serif';
      header.style.fontSize = '10px';
      header.style.fontWeight = '700';
      header.style.letterSpacing = '0.08em';
      header.style.textTransform = 'uppercase';
      header.style.textShadow = '0 1px 3px rgba(0,0,0,0.85)';

      const nameSpan = document.createElement('span');
      nameSpan.style.color = '#7dd3fc';
      const statusSpan = document.createElement('span');
      statusSpan.style.color = '#f8fafc';
      header.appendChild(nameSpan);
      header.appendChild(statusSpan);

      const track = document.createElement('div');
      track.style.width = '54px';
      track.style.height = '4px';
      track.style.background = 'rgba(10,14,18,0.78)';
      track.style.border = '1px solid rgba(56,189,248,0.55)';
      track.style.overflow = 'hidden';

      const fillDiv = document.createElement('div');
      fillDiv.style.height = '100%';
      fillDiv.style.width = '100%';
      fillDiv.style.background = '#38bdf8';
      track.appendChild(fillDiv);

      card.appendChild(header);
      card.appendChild(track);
      root.appendChild(card);
      layer.appendChild(root);
      this.partnerBarDom = { root, nameSpan, statusSpan, fillDiv, lastKey: '' };
    } else if (this.partnerBarDom.root.parentElement !== layer) {
      layer.appendChild(this.partnerBarDom.root);
    }

    const p = this.coopPartner;
    const s = this.coopPartnerSmooth;
    _v1.set(s.x, s.y + (p.downed ? 1.45 : 2.25), s.z);
    _v1.project(this.camera);
    const w = this.viewportW;
    const h = this.viewportH;
    const sx = (_v1.x * 0.5 + 0.5) * w;
    const sy = (-_v1.y * 0.5 + 0.5) * h;
    const inFront = _v1.z >= -1 && _v1.z <= 1;
    if (!inFront || sx < -60 || sx > w + 60 || sy < -30 || sy > h + 30) {
      this.partnerBarDom.root.style.display = 'none';
      return;
    }

    this.partnerBarDom.root.style.display = 'block';
    this.partnerBarDom.root.style.transform = `translate3d(${Math.round(sx)}px, ${Math.round(sy)}px, 0) translate(-50%, -100%)`;
    const dist = Math.round(Math.hypot(s.x - this.px, s.z - this.pz));
    const key = `${p.name}|${Math.round(p.hp)}|${p.downed ? 1 : 0}|${dist}`;
    if (key !== this.partnerBarDom.lastKey) {
      this.partnerBarDom.lastKey = key;
      this.partnerBarDom.nameSpan.textContent = p.name;
      this.partnerBarDom.statusSpan.textContent = p.downed ? 'DOWN' : `${dist}m`;
      this.partnerBarDom.statusSpan.style.color = p.downed ? '#fca5a5' : '#e2e8f0';
      const pct = Math.max(0, Math.min(100, (p.hp / Math.max(1, p.maxHp)) * 100));
      this.partnerBarDom.fillDiv.style.width = `${p.downed ? 100 : pct}%`;
      this.partnerBarDom.fillDiv.style.background = p.downed ? '#ef4444' : '#38bdf8';
    }
  }

  private emitCoopHudNow(): void {
    if (!this.callbacks.onCoopHudUpdate) return;
    const p = this.coopPartner;
    this.callbacks.onCoopHudUpdate({
      active: this.coopActive,
      roomCode: this.coopRoomCode,
      slot: this.coopMySlot,
      isHost: this.coopIsHost,
      myDowned: this.coopMyDowned,
      myReviveProgress: this.coopMyReviveProgress,
      revivingPartner: this.coopRevivingActive,
      revivingProgress: this.coopReviveProgress,
      partner: p
        ? {
            id: p.id,
            name: p.name,
            slot: p.slot,
            hp: Math.round(p.hp),
            maxHp: p.maxHp,
            downed: p.downed,
            reviveProgress: p.reviveProgress,
            connected: p.connected,
            kills: p.kills,
            headshots: p.headshots,
            score: p.score,
            canRevive: this.canCurrentlyRevivePartner(),
          }
        : null,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.clearEnemyBarPool();
    this.partnerBarDom?.root.remove();
    this.partnerBarDom = null;
    this.boundHandlers.forEach((fn) => fn());
    this.boundHandlers = [];
    this.audio.dispose();
    this.textures.dispose();
    this.clearIntroSkidMarks();
    this.introSkidGeo?.dispose();
    this.introSkidMat?.dispose();
    this.skyTex?.dispose();
    this.cloudTex?.dispose();
    this.lightPoolTex?.dispose();
    this.sunHaloTex?.dispose();
    this.decalTex?.dispose();
    this.decalGeo?.dispose();
    this.decalMat?.dispose();
    this.plumeTex?.dispose();
    this.composer?.dispose();
    document.exitPointerLock?.();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
