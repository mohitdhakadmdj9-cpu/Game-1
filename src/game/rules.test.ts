import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canEnemyHearSound,
  canEnemySpotPlayer,
  computeDashVelocity,
  computeIncomingDamage,
  computeShotDamage,
  computeThrowableArcPoints,
  createInitialKillCam,
  EXTRACT_BEAT_DROP_SEC,
  findBestCover,
  findMagneticThrowTarget,
  hasLineOfSight,
  hasLineOfSightCoords,
  intersectRayAABB,
  intersectRayAABBDist,
  intersectRaySphere,
  isLethalShot,
  computeAimedPortableCoverPlacement,
  computePortableCoverPlacement,
  isPortraitViewport,
  mapScreenDeltaToStage,
  mapScreenPointToStagePct,
  resolveCylinderCollisions,
  sampleExtractTimeline,
  shouldTriggerKillCam,
  slideAlongCover,
  stepKillCam,
} from './rules';
import { ENEMY_SPAWNS, PLAY_BOUNDS, PLAYER_MAX_HP, PLAYER_SPAWN, WEAPONS, WORLD_COLLIDERS } from './mapData';

test('player spawn sits in open space with clear sightline', () => {
  const res = resolveCylinderCollisions(
    PLAYER_SPAWN,
    0.45,
    1.8,
    WORLD_COLLIDERS,
    PLAY_BOUNDS
  );
  assert.equal(res.hitWall, false);
  assert.equal(res.x, PLAYER_SPAWN.x);
  assert.equal(res.z, PLAYER_SPAWN.z);

  const losToGate = hasLineOfSight(
    { x: PLAYER_SPAWN.x, y: 1.5, z: PLAYER_SPAWN.z },
    { x: 0, y: 1.5, z: 14 },
    WORLD_COLLIDERS
  );
  assert.equal(losToGate, true);
});

test('all enemy spawns sit outside solid obstacles', () => {
  for (const spawn of ENEMY_SPAWNS) {
    const res = resolveCylinderCollisions(
      { x: spawn.x, y: spawn.y, z: spawn.z },
      0.42,
      1.8,
      WORLD_COLLIDERS,
      PLAY_BOUNDS
    );
    assert.equal(res.hitWall, false, `Enemy ${spawn.id} overlaps collider`);
  }
});

test('cylinder collision slides cleanly against concrete barrier', () => {
  const barrier = [
    {
      id: 'b1',
      minX: -2,
      maxX: 2,
      minY: 0,
      maxY: 1.2,
      minZ: -0.5,
      maxZ: 0.5,
      coverKind: 'low' as const,
      blocksBullets: true,
      blocksMovement: true,
      material: 'concrete' as const,
    },
  ];
  const res = resolveCylinderCollisions(
    { x: 0.5, y: 0, z: 0.65 },
    0.45,
    1.8,
    barrier,
    PLAY_BOUNDS
  );
  assert.equal(res.hitWall, true);
  assert.ok(res.z >= 0.94, `Expected actor pushed outside +Z face, got ${res.z}`);
  assert.equal(res.x, 0.5);
});

test('tactical cover detection finds nearby barrier and slides along edge', () => {
  const barrier = WORLD_COLLIDERS.find((c) => c.id === 'sandbag-entry-c')!;
  const candidate = findBestCover(
    { x: 0.2, y: 0, z: barrier.maxZ + 0.9 },
    0.45,
    [barrier]
  );
  assert.ok(candidate, 'Should detect sandbag cover');
  assert.equal(candidate.kind, 'low');
  assert.equal(candidate.normalZ, 1);

  const slid = slideAlongCover(
    { x: candidate.snapX, y: 0, z: candidate.snapZ },
    {
      obstacleId: candidate.obstacleId,
      kind: candidate.kind,
      normalX: candidate.normalX,
      normalZ: candidate.normalZ,
      tangentX: candidate.tangentX,
      tangentZ: candidate.tangentZ,
      edgeMin: candidate.edgeMin,
      edgeMax: candidate.edgeMax,
      peeking: false,
    },
    1,
    0,
    50
  );
  assert.equal(slid.x, candidate.edgeMax);
  assert.equal(slid.z, candidate.snapZ);
});

test('ray intersections detect box hits and headshot spheres accurately', () => {
  const box = WORLD_COLLIDERS.find((c) => c.id === 'jersey-spawn-left')!;
  const hit = intersectRayAABB(
    { x: box.minX + 1, y: 0.6, z: box.maxZ + 4 },
    { x: 0, y: 0, z: -1 },
    box,
    20
  );
  assert.ok(hit);
  assert.ok(Math.abs(hit.t - 4) < 0.01);
  assert.equal(hit.normal.z, 1);

  const headHit = intersectRaySphere(
    { x: 0, y: 1.6, z: 10 },
    { x: 0, y: 0, z: -1 },
    { x: 0, y: 1.6, z: 0 },
    0.25,
    20
  );
  assert.ok(headHit !== null);
  assert.ok(Math.abs(headHit - 9.75) < 0.01);
});

test('damage calculation handles headshots, cover protection, and lethal detection', () => {
  const bodyDmg = computeShotDamage(WEAPONS.carbine, false);
  const headDmg = computeShotDamage(WEAPONS.carbine, true);
  assert.ok(headDmg > bodyDmg * 2);

  assert.equal(computeIncomingDamage(10, true, false, true), 0);
  assert.ok(computeIncomingDamage(10, true, false, false) < 5);
  assert.ok(computeIncomingDamage(10, true, true, false) < 10);
  assert.equal(computeIncomingDamage(10, false, false, false), 10);

  assert.equal(isLethalShot(20, 28), true);
  assert.equal(isLethalShot(50, 28), false);
  assert.equal(isLethalShot(0, 28), false);
});

test('last-bullet kill-cam transitions through track, impact, exit, and completion', () => {
  let kc = createInitialKillCam({
    startPos: { x: 0, y: 1.4, z: 10 },
    impactPos: { x: 0, y: 1.5, z: -10 },
    enemyId: 'enemy-1',
    enemyLabel: 'Rifleman',
    isHeadshot: true,
    weaponName: 'MK-14 Marksman',
  });
  assert.equal(kc.active, true);
  assert.equal(kc.distanceMeters, 20);

  const s1 = stepKillCam(kc, 0.25);
  assert.equal(s1.state.phase, 'track');
  assert.ok(s1.timeScale < 0.2);
  assert.ok(s1.state.bulletPos.z < 10 && s1.state.bulletPos.z > -10);

  const s2 = stepKillCam(s1.state, 0.4);
  assert.equal(s2.state.phase, 'impact');
  assert.equal(s2.justEnteredImpact, true);
  assert.equal(s2.state.bulletPos.z, -10);

  const s3 = stepKillCam(s2.state, 1.1);
  assert.equal(s3.state.phase, 'exit');

  const s4 = stepKillCam(s3.state, 0.5);
  assert.equal(s4.finished, true);
  assert.equal(s4.state.active, false);
});

test('stealth spotting respects facing cone, walls, crouch stance, and cover concealment', () => {
  const wall = [
    {
      id: 'w',
      minX: -4,
      maxX: 4,
      minY: 0,
      maxY: 2.5,
      minZ: 4,
      maxZ: 5,
      blocksBullets: true,
      blocksMovement: true,
      material: 'concrete' as const,
    },
  ];

  // Enemy facing +Z (yaw = PI) spots standing player directly in front with clear LOS
  const standingOpen = canEnemySpotPlayer({
    enemyPos: { x: 0, y: 0, z: 0 },
    enemyYaw: Math.PI,
    enemyEyeY: 1.5,
    playerPos: { x: 0, y: 0, z: 16 },
    playerEyeY: 1.5,
    visionRange: 21,
    crouching: false,
    hiddenInCover: false,
    colliders: [],
  });
  assert.equal(standingOpen.spotted, true);

  // Same distance while crouched -> outside reduced crouch vision range (hidden!)
  const crouchedOpen = canEnemySpotPlayer({
    enemyPos: { x: 0, y: 0, z: 0 },
    enemyYaw: Math.PI,
    enemyEyeY: 1.5,
    playerPos: { x: 0, y: 0, z: 16 },
    playerEyeY: 0.94,
    visionRange: 21,
    crouching: true,
    hiddenInCover: false,
    colliders: [],
  });
  assert.equal(crouchedOpen.spotted, false);

  // Player standing behind enemy's back (yaw = 0 faces -Z) -> not spotted!
  const behindBack = canEnemySpotPlayer({
    enemyPos: { x: 0, y: 0, z: 0 },
    enemyYaw: 0,
    enemyEyeY: 1.5,
    playerPos: { x: 0, y: 0, z: 12 },
    playerEyeY: 1.5,
    visionRange: 21,
    crouching: false,
    hiddenInCover: false,
    colliders: [],
  });
  assert.equal(behindBack.spotted, false);

  // Wall blocks line of sight -> hidden!
  const blocked = canEnemySpotPlayer({
    enemyPos: { x: 0, y: 0, z: 0 },
    enemyYaw: Math.PI,
    enemyEyeY: 1.5,
    playerPos: { x: 0, y: 0, z: 10 },
    playerEyeY: 1.5,
    visionRange: 21,
    crouching: false,
    hiddenInCover: false,
    colliders: wall,
  });
  assert.equal(blocked.spotted, false);

  // Hidden in cover cannot be spotted at medium range
  const inCover = canEnemySpotPlayer({
    enemyPos: { x: 0, y: 0, z: 0 },
    enemyYaw: Math.PI,
    enemyEyeY: 1.5,
    playerPos: { x: 0, y: 0, z: 10 },
    playerEyeY: 0.94,
    visionRange: 21,
    crouching: true,
    hiddenInCover: true,
    colliders: [],
  });
  assert.equal(inCover.spotted, false);

  // Hearing radius is localized and muffled by walls
  assert.equal(canEnemyHearSound({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 11 }, 13.5, []), true);
  assert.equal(canEnemyHearSound({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 25 }, 13.5, []), false);
  assert.equal(canEnemyHearSound({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 11 }, 13.5, wall), false);
});

test('player max health is 200 and zero-alloc ray/LOS helpers agree with slab intersection', () => {
  assert.equal(PLAYER_MAX_HP, 200);
  const box = WORLD_COLLIDERS.find((c) => c.id === 'jersey-spawn-left')!;
  const ox = box.minX + 1;
  const oz = box.maxZ + 4;
  const dist = intersectRayAABBDist(ox, 0.6, oz, 0, 0, -1, box, 20);
  assert.ok(Math.abs(dist - 4) < 0.01, `Expected 4m hit, got ${dist}`);
  assert.equal(intersectRayAABBDist(ox, 0.6, oz, 0, 0, 1, box, 20), -1);
  assert.equal(hasLineOfSightCoords(ox, 0.6, oz, ox, 0.6, box.minZ - 2, [box]), false);
  assert.equal(hasLineOfSightCoords(ox, 0.6, oz, ox, 0.6, box.maxZ + 1, [box]), true);
});

test('kill-cam triggers only for final enemy killed by bullet', () => {
  assert.equal(shouldTriggerKillCam(9, true), false);
  assert.equal(shouldTriggerKillCam(1, true), false);
  assert.equal(shouldTriggerKillCam(0, false), false);
  assert.equal(shouldTriggerKillCam(0, true), true);
});

test('portable cover placement spawns perpendicular at any angle inside play bounds', () => {
  const north = computePortableCoverPlacement(0, 10, 0, PLAY_BOUNDS, 2.65);
  assert.ok(north.z < 10 && Math.abs(north.z - 7.35) < 0.05);
  assert.equal(north.yaw, 0);
  assert.equal(north.width, 3.2);
  assert.equal(north.depth, 0.56);

  const east = computePortableCoverPlacement(0, 10, -Math.PI / 2, PLAY_BOUNDS, 2.65);
  assert.ok(east.x > 0 && Math.abs(east.x - 2.65) < 0.05);
  assert.ok(Math.abs(east.yaw + Math.PI / 2) < 1e-6);

  const diagYaw = Math.PI / 4; // 45 degrees!
  const diag = computePortableCoverPlacement(0, 10, diagYaw, PLAY_BOUNDS, 3.0);
  assert.ok(Math.abs(diag.yaw - diagYaw) < 1e-6, 'Wall must preserve exact 45° angle instead of snapping');
  assert.ok(diag.x < 0 && diag.z < 10);

  const clamped = computePortableCoverPlacement(PLAY_BOUNDS.maxX - 0.5, 0, -Math.PI / 4, PLAY_BOUNDS, 3);
  const absCos = Math.abs(Math.cos(clamped.yaw));
  const absSin = Math.abs(Math.sin(clamped.yaw));
  const boundHalfX = absCos * (clamped.width / 2) + absSin * (clamped.depth / 2);
  assert.ok(clamped.x + boundHalfX <= PLAY_BOUNDS.maxX);
});

test('aimed portable cover placement scales distance with camera pitch and preserves arbitrary yaw', () => {
  const close = computeAimedPortableCoverPlacement(0, 10, 0, -0.45, PLAY_BOUNDS);
  const far = computeAimedPortableCoverPlacement(0, 10, 0, 0.25, PLAY_BOUNDS);
  assert.ok(close.distance < 2.5, `Expected close pitch wall < 2.5m, got ${close.distance}`);
  assert.ok(far.distance > 5.5, `Expected far pitch wall > 5.5m, got ${far.distance}`);
  assert.ok(far.z < close.z);

  const angled = computeAimedPortableCoverPlacement(0, 10, 0.61, -0.1, PLAY_BOUNDS);
  assert.ok(angled.x < 0 && Math.abs(angled.yaw - 0.61) < 1e-6);

  const clamped = computeAimedPortableCoverPlacement(PLAY_BOUNDS.maxX - 0.4, 0, -Math.PI / 2, 0.3, PLAY_BOUNDS);
  assert.ok(clamped.x + clamped.depth / 2 <= PLAY_BOUNDS.maxX);
});

test('diagonal oriented shield wall blocks rays, LOS, and resolves cylinder collisions accurately', () => {
  const yaw = Math.PI / 4; // 45° rotated wall at origin
  const halfW = 1.6;
  const halfD = 0.28;
  const diagWall = {
    id: 'shield-diag',
    minX: -1.4,
    maxX: 1.4,
    minY: 0,
    maxY: 1.62,
    minZ: -1.4,
    maxZ: 1.4,
    coverKind: 'low' as const,
    blocksBullets: true,
    blocksMovement: true,
    material: 'metal' as const,
    rotY: yaw,
    centerX: 0,
    centerZ: 0,
    halfW,
    halfD,
  };

  // Ray passing straight through center perpendicular to 45° wall hits near distance 2.72
  const hit = intersectRayAABB(
    { x: 2.12, y: 1.0, z: 2.12 },
    { x: -Math.SQRT1_2, y: 0, z: -Math.SQRT1_2 },
    diagWall,
    10
  );
  assert.ok(hit !== null, 'Expected diagonal ray hit');
  assert.ok(Math.abs(hit.t - (3.0 - halfD)) < 0.05, `Unexpected hit distance ${hit.t}`);
  assert.ok(hit.normal.x > 0.6 && hit.normal.z > 0.6, `Expected outward diagonal normal, got ${JSON.stringify(hit.normal)}`);

  // Empty corner (-1.25, -1.25) of enclosing AABB outside the rotated wall must NOT block rays!
  const missCorner = intersectRayAABB(
    { x: -1.25, y: 1.0, z: -1.25 },
    { x: 0, y: 0, z: 1 },
    diagWall,
    0.5
  );
  assert.equal(missCorner, null);

  // LOS blocked across wall center
  assert.equal(hasLineOfSight({ x: -2, y: 1.0, z: -2 }, { x: 2, y: 1.0, z: 2 }, [diagWall]), false);

  // Cylinder pushed cleanly outward along rotated normal
  const col = resolveCylinderCollisions({ x: 0.2, y: 0, z: 0.2 }, 0.45, 1.8, [diagWall], PLAY_BOUNDS);
  assert.equal(col.hitWall, true);
  assert.ok(col.x > 0.4 && col.z > 0.4);
});

test('enterable compound buildings have walkable doorways and clear interior space', () => {
  // West Barracks East doorway (x=-24.5, z=6.0) and South doorway (x=-29.0, z=10.5)
  const westEastDoor = resolveCylinderCollisions({ x: -24.5, y: 0, z: 6.0 }, 0.45, 1.8, WORLD_COLLIDERS, PLAY_BOUNDS);
  assert.equal(westEastDoor.hitWall, false);
  const westSouthDoor = resolveCylinderCollisions({ x: -29.0, y: 0, z: 10.5 }, 0.45, 1.8, WORLD_COLLIDERS, PLAY_BOUNDS);
  assert.equal(westSouthDoor.hitWall, false);
  const westInside = resolveCylinderCollisions({ x: -28.6, y: 0, z: 6.0 }, 0.45, 1.8, WORLD_COLLIDERS, PLAY_BOUNDS);
  assert.equal(westInside.hitWall, false);

  // East Armory West doorway (x=24.5, z=3.0) and North doorway (x=29.0, z=-1.5)
  const eastWestDoor = resolveCylinderCollisions({ x: 24.5, y: 0, z: 3.0 }, 0.45, 1.8, WORLD_COLLIDERS, PLAY_BOUNDS);
  assert.equal(eastWestDoor.hitWall, false);
  const eastNorthDoor = resolveCylinderCollisions({ x: 29.0, y: 0, z: -1.5 }, 0.45, 1.8, WORLD_COLLIDERS, PLAY_BOUNDS);
  assert.equal(eastNorthDoor.hitWall, false);
  const eastInside = resolveCylinderCollisions({ x: 28.5, y: 0, z: 2.5 }, 0.45, 1.8, WORLD_COLLIDERS, PLAY_BOUNDS);
  assert.equal(eastInside.hitWall, false);

  // Command Bunker West breach doorway (x=-10.5, z=-31.5)
  const bunkerWestDoor = resolveCylinderCollisions({ x: -10.5, y: 0, z: -31.5 }, 0.45, 1.8, WORLD_COLLIDERS, PLAY_BOUNDS);
  assert.equal(bunkerWestDoor.hitWall, false);
});

test('permanent landscape rotation maps portrait screen coordinates accurately', () => {
  assert.equal(isPortraitViewport(390, 844), true);
  assert.equal(isPortraitViewport(844, 390), false);
  assert.equal(isPortraitViewport(1280, 720), false);

  // Unrotated passthrough
  assert.deepEqual(mapScreenDeltaToStage(12, -8, false), { dx: 12, dy: -8 });
  // 90° CW rotated stage: dragging down on portrait screen moves +X right; dragging right moves -Y up (forward)
  assert.deepEqual(mapScreenDeltaToStage(0, 40, true), { dx: 40, dy: 0 });
  assert.deepEqual(mapScreenDeltaToStage(40, 0, true), { dx: 0, dy: -40 });

  // Button editor mapping on 390x844 portrait screen
  const rect = { left: 0, top: 0, width: 390, height: 844 };
  const topRight = mapScreenPointToStagePct(390, 844, rect, true);
  assert.equal(Math.round(topRight.x), 100);
  assert.equal(Math.round(topRight.y), 0);
  const bottomLeft = mapScreenPointToStagePct(0, 0, rect, true);
  assert.equal(Math.round(bottomLeft.x), 0);
  assert.equal(Math.round(bottomLeft.y), 100);
});

test('central security hub blocks direct spawn-to-bunker sightline while keeping west/east doors walkable', () => {
  // Straight shot from spawn to HQ bunker interior must be blocked by the center building
  const straightLos = hasLineOfSightCoords(
    PLAYER_SPAWN.x,
    1.6,
    PLAYER_SPAWN.z,
    0,
    1.6,
    -31.8,
    WORLD_COLLIDERS
  );
  assert.equal(straightLos, false);

  // West & East breach doorways into the Central Security Hub must be walkable
  const westDoor = resolveCylinderCollisions({ x: -5.0, y: 0, z: -3.8 }, 0.45, 1.8, WORLD_COLLIDERS, PLAY_BOUNDS);
  assert.equal(westDoor.hitWall, false);
  const eastDoor = resolveCylinderCollisions({ x: 5.0, y: 0, z: -3.8 }, 0.45, 1.8, WORLD_COLLIDERS, PLAY_BOUNDS);
  assert.equal(eastDoor.hitWall, false);
});

test('loadout includes fast SMG and one-shot Sniper specifications', () => {
  assert.ok(WEAPONS.smg);
  assert.ok(WEAPONS.sniper);
  assert.ok(WEAPONS.smg.fireInterval < WEAPONS.carbine.fireInterval);
  assert.ok(WEAPONS.sniper.damage >= 120);
  assert.ok(WEAPONS.sniper.adsFov < WEAPONS.dmr.adsFov);
  assert.equal(isLethalShot(100, computeShotDamage(WEAPONS.sniper, false)), true);
});

test('magnetic throw targeting picks closest clear-LOS enemy inside cone and generates parabolic arc', () => {
  const enemies = [
    { id: 'far', x: 0, y: 0, z: -26, height: 1.8 },
    { id: 'near-cone', x: 2.2, y: 0, z: -12, height: 1.8 },
    { id: 'behind', x: 0, y: 0, z: 10, height: 1.8 },
  ];
  const locked = findMagneticThrowTarget({
    origin: { x: 0, y: 1.4, z: 0 },
    aimDir: { x: 0, y: 0, z: -1 },
    targets: enemies,
    colliders: [],
    maxRange: 38,
  });
  assert.ok(locked);
  assert.equal(locked.id, 'near-cone');

  const wall = [
    {
      id: 'blocker',
      minX: -5,
      maxX: 5,
      minY: 0,
      maxY: 4,
      minZ: -6,
      maxZ: -5,
      blocksBullets: true,
      blocksMovement: true,
      material: 'concrete' as const,
    },
  ];
  const blocked = findMagneticThrowTarget({
    origin: { x: 0, y: 1.4, z: 0 },
    aimDir: { x: 0, y: 0, z: -1 },
    targets: enemies,
    colliders: wall,
    maxRange: 38,
  });
  assert.equal(blocked, null);

  const pts = computeThrowableArcPoints({ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: -10 }, 20);
  assert.equal(pts.length, 21);
  assert.equal(pts[0].z, 0);
  assert.equal(pts[20].z, -10);
  assert.ok(pts[10].y > 2.2, `Expected parabolic peak lift, got ${pts[10].y}`);
});

test('forward slide-dash velocity tapers smoothly across ~5m and cuts off cleanly', () => {
  const duration = 0.46;
  const start = computeDashVelocity(duration, duration, 0, -1);
  assert.ok(Math.abs(start.vz + 16.8) < 0.05, `Expected initial burst -16.8 m/s, got ${start.vz}`);
  assert.equal(start.vx, 0);

  const end = computeDashVelocity(0.001, duration, 0, -1);
  assert.ok(Math.hypot(end.vx, end.vz) > 4.4 && Math.hypot(end.vx, end.vz) < 4.8);

  const expired = computeDashVelocity(0, duration, 0, -1);
  assert.equal(expired.vx, 0);
  assert.equal(expired.vz, 0);

  // Diagonal normalized slide covers roughly 4.5-5.5 meters over 0.46s
  const dt = 1 / 60;
  let dist = 0;
  for (let t = duration; t > 0; t -= dt) {
    const v = computeDashVelocity(t, duration, Math.SQRT1_2, -Math.SQRT1_2);
    dist += Math.hypot(v.vx, v.vz) * dt;
  }
  assert.ok(dist >= 4.2 && dist <= 6.2, `Expected ~5-6m slide distance, got ${dist.toFixed(2)}m`);
});

test('helicopter extraction timeline progresses smoothly and hits beat drop cleanly', () => {
  const s0 = sampleExtractTimeline(0);
  assert.equal(s0.phase, 'approach');
  assert.equal(s0.playerGrabbed, false);
  assert.equal(s0.ropeDrop, 0);
  assert.equal(s0.reachedDrop, false);

  // Verify helicopter NEVER stops throughout the entire sequence (strictly increasing flybyProgress)
  let prevFlyby = -1;
  for (let t = 0; t <= EXTRACT_BEAT_DROP_SEC; t += 0.25) {
    const sample = sampleExtractTimeline(t);
    assert.ok(
      sample.flybyProgress > prevFlyby,
      `helicopter must stay in motion at t=${t.toFixed(2)}s (${sample.flybyProgress} <= ${prevFlyby})`
    );
    prevFlyby = sample.flybyProgress;
  }

  const sFlyby = sampleExtractTimeline(4.2);
  assert.equal(sFlyby.phase, 'flyby');
  assert.ok(sFlyby.ropeDrop > 0.75 && sFlyby.ropeDrop <= 1);
  assert.ok(sFlyby.downdraft > 0.8);

  const sGrab = sampleExtractTimeline(5.8);
  assert.equal(sGrab.phase, 'grab');
  assert.equal(sGrab.playerGrabbed, true);
  assert.ok(sGrab.playerRun > 0.99);

  const sAscent = sampleExtractTimeline(7.2);
  assert.equal(sAscent.phase, 'ascent');
  assert.ok(sAscent.chopperAscent > 0.1);

  const sCloseupMid = sampleExtractTimeline(10.0);
  assert.equal(sCloseupMid.phase, 'closeup');
  assert.ok(sCloseupMid.characterOrbit > 0.4 && sCloseupMid.characterOrbit < 0.65);

  const sCloseupEnd = sampleExtractTimeline(EXTRACT_BEAT_DROP_SEC - 0.15);
  assert.equal(sCloseupEnd.phase, 'closeup');
  assert.ok(sCloseupEnd.characterOrbit > 0.95);
  assert.ok(sCloseupEnd.flashAlpha > 0.45);
  assert.equal(sCloseupEnd.reachedDrop, false);

  const sDrop = sampleExtractTimeline(EXTRACT_BEAT_DROP_SEC);
  assert.equal(sDrop.phase, 'drop');
  assert.equal(sDrop.reachedDrop, true);
  assert.equal(sDrop.flashAlpha, 1);
});
