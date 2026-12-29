import {
  AABB,
  ActiveCoverState,
  CoverCandidate,
  KillCamState,
  Vec3,
  WeaponSpec,
} from './types';

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  const diff = wrapAngle(target - current);
  return current + diff * (1 - Math.exp(-lambda * dt));
}

/**
 * Resolves a vertical cylinder (actor) against a list of solid AABBs
 * using minimum-translation-vector sliding in XZ so movement never snags.
 */
export function resolveCylinderCollisions(
  pos: Vec3,
  radius: number,
  height: number,
  colliders: AABB[],
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number }
): { x: number; z: number; hitWall: boolean } {
  let x = clamp(pos.x, bounds.minX + radius, bounds.maxX - radius);
  let z = clamp(pos.z, bounds.minZ + radius, bounds.maxZ - radius);
  let hitWall = x !== pos.x || z !== pos.z;

  const actorMinY = pos.y;
  const actorMaxY = pos.y + height;

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i];
      if (!box.blocksMovement) continue;
      // Ignore boxes completely above or below actor
      if (box.maxY <= actorMinY + 0.05 || box.minY >= actorMaxY - 0.05) continue;

      if (box.rotY !== undefined && Math.abs(box.rotY) > 1e-4 && box.halfW !== undefined && box.halfD !== undefined) {
        const cx = box.centerX ?? (box.minX + box.maxX) * 0.5;
        const cz = box.centerZ ?? (box.minZ + box.maxZ) * 0.5;
        const hw = box.halfW;
        const hd = box.halfD;
        const cosR = Math.cos(box.rotY);
        const sinR = Math.sin(box.rotY);
        // World -> local box space (inverse of Three.js Y rotation: x' = x*cos - z*sin, z' = x*sin + z*cos)
        const relX = x - cx;
        const relZ = z - cz;
        const lx = relX * cosR - relZ * sinR;
        const lz = relX * sinR + relZ * cosR;
        const closestLx = clamp(lx, -hw, hw);
        const closestLz = clamp(lz, -hd, hd);
        const dlx = lx - closestLx;
        const dlz = lz - closestLz;
        const distSq = dlx * dlx + dlz * dlz;
        if (distSq < radius * radius) {
          hitWall = true;
          let pushLx = 0;
          let pushLz = 0;
          if (distSq > 1e-8) {
            const dist = Math.sqrt(distSq);
            const push = radius - dist;
            pushLx = (dlx / dist) * push;
            pushLz = (dlz / dist) * push;
          } else {
            const left = hw + lx;
            const right = hw - lx;
            const front = hd + lz;
            const back = hd - lz;
            const m = Math.min(left, right, front, back);
            if (m === left) pushLx = -(left + radius);
            else if (m === right) pushLx = right + radius;
            else if (m === front) pushLz = -(front + radius);
            else pushLz = back + radius;
          }
          // Local -> world space (Three.js Y rotation: x = lx*cos + lz*sin, z = -lx*sin + lz*cos)
          x += pushLx * cosR + pushLz * sinR;
          z += -pushLx * sinR + pushLz * cosR;
        }
        continue;
      }

      const closestX = clamp(x, box.minX, box.maxX);
      const closestZ = clamp(z, box.minZ, box.maxZ);
      const dx = x - closestX;
      const dz = z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < radius * radius) {
        hitWall = true;
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const push = radius - dist;
          x += (dx / dist) * push;
          z += (dz / dist) * push;
        } else {
          // Center is inside box: push out along nearest horizontal face
          const left = Math.abs(x - box.minX);
          const right = Math.abs(box.maxX - x);
          const front = Math.abs(z - box.minZ);
          const back = Math.abs(box.maxZ - z);
          const m = Math.min(left, right, front, back);
          if (m === left) x = box.minX - radius;
          else if (m === right) x = box.maxX + radius;
          else if (m === front) z = box.minZ - radius;
          else z = box.maxZ + radius;
        }
      }
    }
  }

  x = clamp(x, bounds.minX + radius, bounds.maxX - radius);
  z = clamp(z, bounds.minZ + radius, bounds.maxZ - radius);
  return { x, z, hitWall };
}

/**
 * Finds the best nearby tactical cover face the player can snap onto.
 */
export function findBestCover(
  pos: Vec3,
  playerRadius: number,
  colliders: AABB[],
  maxDetectDist = 1.65
): CoverCandidate | null {
  let bestDist = maxDetectDist;
  let bestId = '';
  let bestKind: CoverCandidate['kind'] = 'low';
  let bestSnapX = 0;
  let bestSnapZ = 0;
  let bestNormalX = 0;
  let bestNormalZ = 0;
  let bestEdgeMin = 0;
  let bestEdgeMax = 0;
  let bestTangentX = 0;
  let bestTangentZ = 0;
  let bestAnchorX: number | undefined;
  let bestAnchorZ: number | undefined;
  let found = false;

  const snapOffset = playerRadius + 0.14;
  const cornerMargin = 0.25;
  const px = pos.x;
  const py = pos.y;
  const pz = pos.z;

  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (!b.coverKind || !b.blocksMovement) continue;
    // Cover must sit roughly on the ground near actor feet
    if (b.minY > py + 0.4 || b.maxY < py + 0.85) continue;

    if (b.rotY !== undefined && Math.abs(b.rotY) > 1e-4 && b.halfW !== undefined && b.halfD !== undefined) {
      const cx = b.centerX ?? (b.minX + b.maxX) * 0.5;
      const cz = b.centerZ ?? (b.minZ + b.maxZ) * 0.5;
      const hw = b.halfW;
      const hd = b.halfD;
      const cosR = Math.cos(b.rotY);
      const sinR = Math.sin(b.rotY);
      const relX = px - cx;
      const relZ = pz - cz;
      const lx = relX * cosR - relZ * sinR;
      const lz = relX * sinR + relZ * cosR;
      const edgeHalf = hw - cornerMargin;
      if (edgeHalf >= 0 && lx >= -hw - 0.6 && lx <= hw + 0.6) {
        const xOutside = lx < -hw ? -hw - lx : lx > hw ? lx - hw : 0;
        const sideSign = lz >= 0 ? 1 : -1;
        const dist = Math.abs(Math.abs(lz) - hd) + xOutside;
        if (dist <= bestDist && (!found || dist < bestDist)) {
          found = true;
          bestDist = dist;
          bestId = b.id;
          bestKind = b.coverKind;
          const clampedLx = clamp(lx, -edgeHalf, edgeHalf);
          const snapLz = sideSign * (hd + snapOffset);
          bestSnapX = cx + clampedLx * cosR + snapLz * sinR;
          bestSnapZ = cz - clampedLx * sinR + snapLz * cosR;
          bestNormalX = sideSign * sinR;
          bestNormalZ = sideSign * cosR;
          bestTangentX = cosR;
          bestTangentZ = -sinR;
          bestEdgeMin = -edgeHalf;
          bestEdgeMax = edgeHalf;
          bestAnchorX = cx + snapLz * sinR;
          bestAnchorZ = cz + snapLz * cosR;
        }
      }
      continue;
    }

    const xEdgeMin = b.minX + cornerMargin;
    const xEdgeMax = b.maxX - cornerMargin;
    const zEdgeMin = b.minZ + cornerMargin;
    const zEdgeMax = b.maxZ - cornerMargin;

    if (xEdgeMax >= xEdgeMin && px >= b.minX - 0.6 && px <= b.maxX + 0.6) {
      const xOutside = px < b.minX ? b.minX - px : px > b.maxX ? px - b.maxX : 0;
      // +Z face
      if (pz >= b.maxZ - 0.15) {
        const dist = Math.abs(pz - b.maxZ) + xOutside;
        if (dist <= bestDist && (!found || dist < bestDist)) {
          found = true;
          bestDist = dist;
          bestId = b.id;
          bestKind = b.coverKind;
          bestSnapX = clamp(px, xEdgeMin, xEdgeMax);
          bestSnapZ = b.maxZ + snapOffset;
          bestNormalX = 0;
          bestNormalZ = 1;
          bestTangentX = 1;
          bestTangentZ = 0;
          bestEdgeMin = xEdgeMin;
          bestEdgeMax = xEdgeMax;
        }
      }
      // -Z face
      if (pz <= b.minZ + 0.15) {
        const dist = Math.abs(pz - b.minZ) + xOutside;
        if (dist <= bestDist && (!found || dist < bestDist)) {
          found = true;
          bestDist = dist;
          bestId = b.id;
          bestKind = b.coverKind;
          bestSnapX = clamp(px, xEdgeMin, xEdgeMax);
          bestSnapZ = b.minZ - snapOffset;
          bestNormalX = 0;
          bestNormalZ = -1;
          bestTangentX = 1;
          bestTangentZ = 0;
          bestEdgeMin = xEdgeMin;
          bestEdgeMax = xEdgeMax;
        }
      }
    }

    if (zEdgeMax >= zEdgeMin && pz >= b.minZ - 0.6 && pz <= b.maxZ + 0.6) {
      const zOutside = pz < b.minZ ? b.minZ - pz : pz > b.maxZ ? pz - b.maxZ : 0;
      // +X face
      if (px >= b.maxX - 0.15) {
        const dist = Math.abs(px - b.maxX) + zOutside;
        if (dist <= bestDist && (!found || dist < bestDist)) {
          found = true;
          bestDist = dist;
          bestId = b.id;
          bestKind = b.coverKind;
          bestSnapX = b.maxX + snapOffset;
          bestSnapZ = clamp(pz, zEdgeMin, zEdgeMax);
          bestNormalX = 1;
          bestNormalZ = 0;
          bestTangentX = 0;
          bestTangentZ = 1;
          bestEdgeMin = zEdgeMin;
          bestEdgeMax = zEdgeMax;
        }
      }
      // -X face
      if (px <= b.minX + 0.15) {
        const dist = Math.abs(px - b.minX) + zOutside;
        if (dist <= bestDist && (!found || dist < bestDist)) {
          found = true;
          bestDist = dist;
          bestId = b.id;
          bestKind = b.coverKind;
          bestSnapX = b.minX - snapOffset;
          bestSnapZ = clamp(pz, zEdgeMin, zEdgeMax);
          bestNormalX = -1;
          bestNormalZ = 0;
          bestTangentX = 0;
          bestTangentZ = 1;
          bestEdgeMin = zEdgeMin;
          bestEdgeMax = zEdgeMax;
        }
      }
    }
  }

  if (!found) return null;
  return {
    obstacleId: bestId,
    kind: bestKind,
    snapX: bestSnapX,
    snapZ: bestSnapZ,
    normalX: bestNormalX,
    normalZ: bestNormalZ,
    edgeMin: bestEdgeMin,
    edgeMax: bestEdgeMax,
    tangentX: bestTangentX,
    tangentZ: bestTangentZ,
    distance: bestDist,
    anchorX: bestAnchorX,
    anchorZ: bestAnchorZ,
  };
}

/**
 * Computes lateral slide movement locked along the active cover edge (axis-aligned or angled).
 */
export function slideAlongCover(
  pos: Vec3,
  cover: ActiveCoverState,
  inputRightX: number,
  inputRightZ: number,
  moveAmount: number
): { x: number; z: number } {
  // Project input vector onto cover tangent
  const proj = inputRightX * cover.tangentX + inputRightZ * cover.tangentZ;
  const delta = proj * moveAmount;

  if (cover.anchorX !== undefined && cover.anchorZ !== undefined) {
    const relX = pos.x - cover.anchorX;
    const relZ = pos.z - cover.anchorZ;
    const currentT = relX * cover.tangentX + relZ * cover.tangentZ;
    const nextT = clamp(currentT + delta, cover.edgeMin, cover.edgeMax);
    return {
      x: cover.anchorX + cover.tangentX * nextT,
      z: cover.anchorZ + cover.tangentZ * nextT,
    };
  }

  if (Math.abs(cover.tangentX) > 0.5) {
    return {
      x: clamp(pos.x + delta, cover.edgeMin, cover.edgeMax),
      z: pos.z,
    };
  }
  return {
    x: pos.x,
    z: clamp(pos.z + delta, cover.edgeMin, cover.edgeMax),
  };
}

/**
 * Exact slab method ray-AABB intersection returning entry t and face normal.
 */
export function intersectRayAABB(
  origin: Vec3,
  dir: Vec3,
  box: AABB,
  maxDist: number
): { t: number; normal: Vec3 } | null {
  const isRotated =
    box.rotY !== undefined && Math.abs(box.rotY) > 1e-4 && box.halfW !== undefined && box.halfD !== undefined;
  let ox = origin.x;
  let oy = origin.y;
  let oz = origin.z;
  let dx = dir.x;
  let dy = dir.y;
  let dz = dir.z;
  let minX = box.minX;
  let maxX = box.maxX;
  let minZ = box.minZ;
  let maxZ = box.maxZ;
  let cosR = 1;
  let sinR = 0;

  if (isRotated) {
    const cx = box.centerX ?? (box.minX + box.maxX) * 0.5;
    const cz = box.centerZ ?? (box.minZ + box.maxZ) * 0.5;
    cosR = Math.cos(box.rotY!);
    sinR = Math.sin(box.rotY!);
    const rox = ox - cx;
    const roz = oz - cz;
    ox = rox * cosR - roz * sinR;
    oz = rox * sinR + roz * cosR;
    const rdx = dx * cosR - dz * sinR;
    const rdz = dx * sinR + dz * cosR;
    dx = rdx;
    dz = rdz;
    minX = -box.halfW!;
    maxX = box.halfW!;
    minZ = -box.halfD!;
    maxZ = box.halfD!;
  }

  let tmin = 0;
  let tmax = maxDist;
  let nx = 0;
  let ny = 0;
  let nz = 0;

  // X slab
  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      nx = sign;
      ny = 0;
      nz = 0;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  // Y slab
  if (Math.abs(dy) < 1e-8) {
    if (oy < box.minY || oy > box.maxY) return null;
  } else {
    const inv = 1 / dy;
    let t1 = (box.minY - oy) * inv;
    let t2 = (box.maxY - oy) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      nx = 0;
      ny = sign;
      nz = 0;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  // Z slab
  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      nx = 0;
      ny = 0;
      nz = sign;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }

  if (tmin < 0 || tmin > maxDist) return null;
  if (isRotated) {
    const wnx = nx * cosR + nz * sinR;
    const wnz = -nx * sinR + nz * cosR;
    return { t: tmin, normal: { x: wnx, y: ny, z: wnz } };
  }
  return { t: tmin, normal: { x: nx, y: ny, z: nz } };
}

/**
 * Zero-allocation slab method ray-AABB intersection returning entry distance t (or -1 on miss).
 */
export function intersectRayAABBDist(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  box: AABB,
  maxDist: number
): number {
  let minX = box.minX;
  let maxX = box.maxX;
  let minZ = box.minZ;
  let maxZ = box.maxZ;
  if (box.rotY !== undefined && Math.abs(box.rotY) > 1e-4 && box.halfW !== undefined && box.halfD !== undefined) {
    const cx = box.centerX ?? (box.minX + box.maxX) * 0.5;
    const cz = box.centerZ ?? (box.minZ + box.maxZ) * 0.5;
    const cosR = Math.cos(box.rotY);
    const sinR = Math.sin(box.rotY);
    const rox = ox - cx;
    const roz = oz - cz;
    ox = rox * cosR - roz * sinR;
    oz = rox * sinR + roz * cosR;
    const rdx = dx * cosR - dz * sinR;
    const rdz = dx * sinR + dz * cosR;
    dx = rdx;
    dz = rdz;
    minX = -box.halfW;
    maxX = box.halfW;
    minZ = -box.halfD;
    maxZ = box.halfD;
  }

  let tmin = 0;
  let tmax = maxDist;

  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return -1;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < box.minY || oy > box.maxY) return -1;
  } else {
    const inv = 1 / dy;
    let t1 = (box.minY - oy) * inv;
    let t2 = (box.maxY - oy) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return -1;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }

  return tmin >= 0 && tmin <= maxDist ? tmin : -1;
}

/**
 * Ray-sphere intersection for enemy head/hitbox precision shots.
 */
export function intersectRaySphere(
  origin: Vec3,
  dir: Vec3,
  center: Vec3,
  radius: number,
  maxDist: number
): number | null {
  const ocx = origin.x - center.x;
  const ocy = origin.y - center.y;
  const ocz = origin.z - center.z;
  const b = ocx * dir.x + ocy * dir.y + ocz * dir.z;
  const c = ocx * ocx + ocy * ocy + ocz * ocz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t = -b - sq;
  if (t >= 0 && t <= maxDist) return t;
  return null;
}

/**
 * Calculates damage dealt by a player weapon shot.
 */
export function computeShotDamage(
  weapon: WeaponSpec,
  isHeadshot: boolean
): number {
  return Math.round(weapon.damage * (isHeadshot ? weapon.headshotMultiplier : 1));
}

/**
 * Calculates incoming damage on player taking tactical cover into account.
 */
export function computeIncomingDamage(
  baseDamage: number,
  inCover: boolean,
  peeking: boolean,
  coverBlocksLineOfSight: boolean
): number {
  if (inCover && !peeking && coverBlocksLineOfSight) {
    return 0;
  }
  if (inCover && !peeking) {
    return Math.max(1, Math.round(baseDamage * 0.25));
  }
  if (inCover && peeking) {
    return Math.max(1, Math.round(baseDamage * 0.55));
  }
  return baseDamage;
}

/**
 * Returns true if the shot reduces the target from alive (>0) to defeated (<=0).
 */
export function isLethalShot(currentHp: number, damage: number): boolean {
  return currentHp > 0 && currentHp - damage <= 0;
}

/**
 * Zero-allocation line-of-sight test between two 3D points against bullet-blocking AABBs.
 */
export function hasLineOfSightCoords(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  colliders: AABB[]
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist < 1e-4) return true;
  const inv = 1 / dist;
  const ndx = dx * inv;
  const ndy = dy * inv;
  const ndz = dz * inv;
  const maxT = dist - 0.12;

  for (let i = 0; i < colliders.length; i++) {
    const box = colliders[i];
    if (!box.blocksBullets) continue;
    const t = intersectRayAABBDist(ax, ay, az, ndx, ndy, ndz, box, maxT);
    if (t > 0.05) {
      return false;
    }
  }
  return true;
}

/**
 * Checks whether a clear line of sight exists between two points against bullet-blocking AABBs.
 */
export function hasLineOfSight(
  a: Vec3,
  b: Vec3,
  colliders: AABB[]
): boolean {
  return hasLineOfSightCoords(a.x, a.y, a.z, b.x, b.y, b.z, colliders);
}

/**
 * Pure directional stealth vision test: respects enemy facing cone, line of sight,
 * player crouch stance, and tactical cover concealment.
 */
export function canEnemySpotPlayer(params: {
  enemyPos: Vec3;
  enemyYaw: number;
  enemyEyeY: number;
  playerPos: Vec3;
  playerEyeY: number;
  visionRange: number;
  visionHalfAngleRad?: number;
  crouching: boolean;
  hiddenInCover: boolean;
  colliders: AABB[];
}): { spotted: boolean; distance: number; withinCone: boolean; effectiveRange: number } {
  const dx = params.playerPos.x - params.enemyPos.x;
  const dz = params.playerPos.z - params.enemyPos.z;
  const distance = Math.hypot(dx, dz);

  // Stance modifies how far away an enemy can notice the player
  const stanceMult = params.hiddenInCover ? 0.28 : params.crouching ? 0.62 : 1.0;
  const effectiveRange = params.visionRange * stanceMult;

  if (distance > effectiveRange) {
    return { spotted: false, distance, withinCone: false, effectiveRange };
  }

  // Forward unit vector matching engine convention (yaw = 0 faces -Z)
  const fx = -Math.sin(params.enemyYaw);
  const fz = -Math.cos(params.enemyYaw);
  const dot = distance > 1e-4 ? (dx * fx + dz * fz) / distance : 1;
  const halfAngle = params.visionHalfAngleRad ?? (62 * Math.PI) / 180;
  // Close-range bump sense (still requires line of sight!)
  const withinCone = dot >= Math.cos(halfAngle) || distance <= 3.8;

  if (!withinCone) {
    return { spotted: false, distance, withinCone: false, effectiveRange };
  }

  const los = hasLineOfSightCoords(
    params.enemyPos.x,
    params.enemyEyeY,
    params.enemyPos.z,
    params.playerPos.x,
    params.playerEyeY,
    params.playerPos.z,
    params.colliders
  );

  return { spotted: los, distance, withinCone, effectiveRange };
}

/**
 * Localized hearing test for gunshots/explosions so distant squads don't all rush at once.
 */
export function canEnemyHearSound(
  enemyPos: Vec3,
  soundPos: Vec3,
  openRadius: number,
  colliders: AABB[]
): boolean {
  const dist = Math.hypot(enemyPos.x - soundPos.x, enemyPos.z - soundPos.z);
  if (dist > openRadius) return false;
  const muffled = !hasLineOfSightCoords(
    soundPos.x,
    soundPos.y + 1.2,
    soundPos.z,
    enemyPos.x,
    enemyPos.y + 1.4,
    enemyPos.z,
    colliders
  );
  return dist <= (muffled ? openRadius * 0.65 : openRadius);
}

/**
 * Advances the slow-motion last-bullet cinematic kill-cam state machine.
 */
export function stepKillCam(
  state: KillCamState,
  realDt: number
): { state: KillCamState; timeScale: number; justEnteredImpact: boolean; finished: boolean } {
  if (!state.active) {
    return { state, timeScale: 1, justEnteredImpact: false, finished: false };
  }

  const nextElapsed = state.elapsed + realDt;
  const trackEnd = 0.58;
  const impactEnd = 1.62;
  const totalDuration = state.duration || 1.95;

  let justEnteredImpact = false;
  let phase: KillCamState['phase'] = state.phase;
  let timeScale = 1;
  let bulletT = 1;

  if (nextElapsed < trackEnd) {
    phase = 'track';
    timeScale = 0.12;
    bulletT = clamp(nextElapsed / trackEnd, 0, 1);
    // Ease out slightly for dramatic arrival
    bulletT = 1 - Math.pow(1 - bulletT, 1.8);
  } else if (nextElapsed < impactEnd) {
    if (state.phase === 'track') {
      justEnteredImpact = true;
    }
    phase = 'impact';
    timeScale = 0.22;
    bulletT = 1;
  } else if (nextElapsed < totalDuration) {
    phase = 'exit';
    timeScale = lerp(0.35, 1.0, (nextElapsed - impactEnd) / (totalDuration - impactEnd));
    bulletT = 1;
  } else {
    return {
      state: { ...state, active: false, elapsed: totalDuration },
      timeScale: 1,
      justEnteredImpact: false,
      finished: true,
    };
  }

  const nextBulletPos: Vec3 = {
    x: lerp(state.startPos.x, state.impactPos.x, bulletT),
    y: lerp(state.startPos.y, state.impactPos.y, bulletT),
    z: lerp(state.startPos.z, state.impactPos.z, bulletT),
  };

  return {
    state: {
      ...state,
      phase,
      elapsed: nextElapsed,
      bulletPos: nextBulletPos,
    },
    timeScale,
    justEnteredImpact,
    finished: false,
  };
}

export function createInitialKillCam(params: {
  startPos: Vec3;
  impactPos: Vec3;
  enemyId: string;
  enemyLabel: string;
  isHeadshot: boolean;
  weaponName: string;
}): KillCamState {
  const dx = params.impactPos.x - params.startPos.x;
  const dy = params.impactPos.y - params.startPos.y;
  const dz = params.impactPos.z - params.startPos.z;
  const distanceMeters = Math.max(1, Math.round(Math.sqrt(dx * dx + dy * dy + dz * dz)));

  return {
    active: true,
    phase: 'track',
    elapsed: 0,
    duration: 1.95,
    startPos: { ...params.startPos },
    impactPos: { ...params.impactPos },
    bulletPos: { ...params.startPos },
    enemyId: params.enemyId,
    enemyLabel: params.enemyLabel,
    isHeadshot: params.isHeadshot,
    distanceMeters,
    weaponName: params.weaponName,
  };
}

/**
 * Only the final enemy defeated by a bullet triggers the slow-motion cinematic kill-cam.
 */
export function shouldTriggerKillCam(remainingAlive: number, isBulletKill: boolean): boolean {
  return isBulletKill && remainingAlive === 0;
}

/**
 * Computes a deployable portable cover (gloo wall) placement in front of the player,
 * oriented continuously at ANY yaw angle perpendicular to the player's camera facing
 * and clamped with its rotated footprint safely inside play bounds.
 */
export function computePortableCoverPlacement(
  px: number,
  pz: number,
  camYaw: number,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  distance = 2.65
): { x: number; z: number; yaw: number; width: number; depth: number; height: number } {
  const fx = -Math.sin(camYaw);
  const fz = -Math.cos(camYaw);
  const width = 3.2;
  const depth = 0.56;
  const height = 1.62;
  const yaw = camYaw;

  const absCos = Math.abs(Math.cos(yaw));
  const absSin = Math.abs(Math.sin(yaw));
  const boundHalfX = absCos * (width * 0.5) + absSin * (depth * 0.5) + 0.2;
  const boundHalfZ = absSin * (width * 0.5) + absCos * (depth * 0.5) + 0.2;
  const x = clamp(px + fx * distance, bounds.minX + boundHalfX, bounds.maxX - boundHalfX);
  const z = clamp(pz + fz * distance, bounds.minZ + boundHalfZ, bounds.maxZ - boundHalfZ);
  return { x, z, yaw, width, depth, height };
}

/**
 * Computes portable cover placement dynamically from camera yaw AND pitch while
 * holding/aiming the wall button: looking down pulls the wall close for instant
 * personal defense; looking forward/up projects it further downrange.
 */
export function computeAimedPortableCoverPlacement(
  px: number,
  pz: number,
  camYaw: number,
  camPitch: number,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number }
): { x: number; z: number; yaw: number; width: number; depth: number; height: number; distance: number } {
  // Pitch range roughly [-0.65 .. +0.35]: map cleanly to [2.1m .. 6.2m]
  const t = clamp((camPitch + 0.42) / 0.62, 0, 1);
  const distance = 2.1 + t * 4.1;
  const base = computePortableCoverPlacement(px, pz, camYaw, bounds, distance);
  return { ...base, distance };
}

/**
 * Returns true when the physical viewport is taller than it is wide, so the
 * permanent landscape stage rotates 90° clockwise to keep landscape active.
 */
export function isPortraitViewport(width: number, height: number): boolean {
  return height > width;
}

/**
 * Maps a physical screen pointer delta (dx, dy) into the permanent landscape
 * stage's local coordinate system (90° CW rotated when viewport is portrait).
 */
export function mapScreenDeltaToStage(
  dx: number,
  dy: number,
  rotated: boolean
): { dx: number; dy: number } {
  if (!rotated) return { dx, dy };
  return { dx: dy, dy: dx === 0 ? 0 : -dx };
}

/**
 * Maps a physical screen pointer coordinate into percentage coordinates (0..100)
 * inside a container element, accounting for 90° CW stage rotation on portrait screens.
 */
export function mapScreenPointToStagePct(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  rotated: boolean
): { x: number; y: number } {
  if (!rotated) {
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * 100,
      y: ((clientY - rect.top) / Math.max(1, rect.height)) * 100,
    };
  }
  const cx = rect.left + rect.width * 0.5;
  const cy = rect.top + rect.height * 0.5;
  const local = mapScreenDeltaToStage(clientX - cx, clientY - cy, true);
  return {
    x: 50 + (local.dx / Math.max(1, rect.height)) * 100,
    y: 50 + (local.dy / Math.max(1, rect.width)) * 100,
  };
}

export interface ThrowTargetCandidate {
  id: string;
  x: number;
  y: number;
  z: number;
  height: number;
}

/**
 * Generous magnetic aim-assist for throwable enemy guns: finds the best living enemy
 * near the crosshair cone (preferring clear line-of-sight targets) so throwing feels easy & fun.
 */
export function findMagneticThrowTarget(params: {
  origin: Vec3;
  aimDir: Vec3;
  targets: ThrowTargetCandidate[];
  colliders: AABB[];
  maxRange?: number;
  coneCos?: number;
}): { id: string; point: Vec3; distance: number } | null {
  const maxRange = params.maxRange ?? 38;
  const coneCos = params.coneCos ?? Math.cos((24 * Math.PI) / 180);
  const { origin, aimDir, targets, colliders } = params;

  let bestScore = -Infinity;
  let best: { id: string; point: Vec3; distance: number } | null = null;

  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const tx = t.x;
    const ty = t.y + t.height * 0.62;
    const tz = t.z;
    const dx = tx - origin.x;
    const dy = ty - origin.y;
    const dz = tz - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.8 || dist > maxRange) continue;

    const inv = 1 / dist;
    const dot = (dx * aimDir.x + dy * aimDir.y + dz * aimDir.z) * inv;
    if (dot < coneCos) continue;

    const hasLos = hasLineOfSightCoords(origin.x, origin.y, origin.z, tx, ty, tz, colliders);
    if (!hasLos) continue;

    // Heavily favor dead-center alignment, lightly favor closer threats
    const score = dot * 3.0 - (dist / maxRange) * 0.45;
    if (score > bestScore) {
      bestScore = score;
      best = { id: t.id, point: { x: tx, y: ty, z: tz }, distance: dist };
    }
  }

  return best;
}

/**
 * Generates smooth parabolic trajectory arc points between throw origin and landing/target point.
 */
export function computeThrowableArcPoints(
  start: Vec3,
  end: Vec3,
  segments = 16
): Vec3[] {
  const dist = Math.hypot(end.x - start.x, end.z - start.z);
  const arcPeak = clamp(dist * 0.14, 0.55, 3.2);
  const pts: Vec3[] = [];
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const lift = 4 * arcPeak * u * (1 - u);
    pts.push({
      x: lerp(start.x, end.x, u),
      y: lerp(start.y, end.y, u) + lift,
      z: lerp(start.z, end.z, u),
    });
  }
  return pts;
}

/**
 * Pure tactical slide-dash velocity profile: explosive forward burst (~16.8 m/s)
 * smoothly tapering down into a knee-slide exit (~4.6 m/s) covering ~5m in 0.46s.
 */
export function computeDashVelocity(
  remainingTimer: number,
  duration: number,
  dirX: number,
  dirZ: number
): { vx: number; vz: number; speed: number } {
  if (remainingTimer <= 0 || duration <= 0) {
    return { vx: 0, vz: 0, speed: 0 };
  }
  const len = Math.hypot(dirX, dirZ) || 1;
  const nx = dirX / len;
  const nz = dirZ / len;
  const p = clamp(1 - remainingTimer / duration, 0, 1);
  const speed = lerp(16.8, 4.6, p * p * 0.72 + p * 0.28);
  return { vx: nx * speed, vz: nz * speed, speed };
}

/** Exact beat drop timestamp in public/assets/aistudio/victory_extract.mp3 (22.90s - 10.85s trim offset). */
export const EXTRACT_BEAT_DROP_SEC = 12.05;

export type ExtractPhase = 'approach' | 'flyby' | 'grab' | 'ascent' | 'closeup' | 'drop';

export interface ExtractTimelineSample {
  phase: ExtractPhase;
  progress: number;          // 0..1 across full build-up to beat drop
  flybyProgress: number;     // 0..1 strictly monotonic continuous helicopter motion (never stops!)
  chopperApproach: number;   // 0..1 approach blend leading up to pickup pass
  chopperAscent: number;     // 0..1 climb-out blend accelerating after pickup pass
  chopperBank: number;       // roll angle (radians)
  chopperPitch: number;      // pitch angle (radians)
  ropeDrop: number;          // 0..1 fast-rope deploying down from open bay
  playerRun: number;         // 0..1 sprint matching helicopter velocity toward moving rope
  playerGrabbed: boolean;    // true once hands latch firmly onto moving carabiner mid-stride
  playerHang: number;        // 0..1 dangling/swing blend
  characterOrbit: number;    // 0..1 final round close-up orbit around airborne character
  downdraft: number;         // 0..1 ground rotor wash dust ring intensity
  flashAlpha: number;        // 0..1 golden cinema pre-drop flare ramping into the beat drop
  reachedDrop: boolean;
}

/**
 * Pure choreography curve for the 12.05s continuous non-stop helicopter rope extraction:
 * 1) Close-up oncoming chopper (0.0 -> 2.9s)
 * 2) Low non-stop fly-by pass & rope drop (2.9 -> 5.1s)
 * 3) Running mid-motion leap & grab (5.1 -> 6.4s, grab at 5.65s — chopper never stops!)
 * 4) Wide surging climb-out over canyon (6.4 -> 8.0s)
 * 5) Round 360° cinematic close-up orbiting the dangling operator into the beat drop (8.0 -> 12.05s)
 */
export function sampleExtractTimeline(elapsedSec: number): ExtractTimelineSample {
  const dur = EXTRACT_BEAT_DROP_SEC;
  const t = Math.max(0, elapsedSec);
  const progress = clamp(t / dur, 0, 1);

  if (t >= dur) {
    return {
      phase: 'drop',
      progress: 1,
      flybyProgress: 1,
      chopperApproach: 1,
      chopperAscent: 1,
      chopperBank: -0.22,
      chopperPitch: -0.28,
      ropeDrop: 1,
      playerRun: 1,
      playerGrabbed: true,
      playerHang: 1,
      characterOrbit: 1,
      downdraft: 0.12,
      flashAlpha: 1,
      reachedDrop: true,
    };
  }

  // Strictly monotonic continuous flight progress: cruise fast on approach, stay in motion through grab, accelerate on climb!
  // Normalized integral guarantees helicopter velocity is NEVER zero at any point in [0, dur].
  const baseLinear = progress * 0.72;
  const climbBoost = Math.pow(clamp((t - 5.65) / (dur - 5.65), 0, 1), 1.85) * 0.28;
  const flybyProgress = clamp(baseLinear + climbBoost, 0, 1);

  // Separate convenience curves anchored at the exact moving pickup moment (t = 5.65s)
  const pickupT = 5.65;
  const chopperApproach = clamp(t / pickupT, 0, 1);
  const ascRaw = clamp((t - pickupT) / (dur - pickupT), 0, 1);
  const chopperAscent = Math.pow(ascRaw, 1.45);

  // Fast-rope deploys early during the close-up approach so it is fully extended & trailing cleanly during the fly-by
  const ropeRaw = clamp((t - 2.15) / 2.25, 0, 1);
  const ropeDrop = 1 - Math.pow(1 - ropeRaw, 3.0);

  // Operator sprints along the helipad matching the moving chopper, leaps & grabs mid-motion at t = 5.65s
  const runRaw = clamp((t - 3.65) / 2.0, 0, 1);
  const playerRun = runRaw * runRaw * (3 - 2 * runRaw);
  const playerGrabbed = t >= pickupT;
  const hangRaw = clamp((t - 5.55) / 0.45, 0, 1);
  const playerHang = hangRaw * hangRaw * (3 - 2 * hangRaw);

  // Final round close-up orbit around the airborne character (8.0 -> 12.05s) with silky motorized ease
  const orbitRaw = clamp((t - 8.0) / (dur - 8.0), 0, 1);
  const orbitEase = orbitRaw * orbitRaw * (3 - 2 * orbitRaw);
  const characterOrbit = lerp(orbitRaw, orbitEase, 0.35);

  // Dynamic continuous-flight roll & nose-down thrust attitude (always banked into the sweeping canyon arc!)
  let chopperBank = -0.2;
  let chopperPitch = -0.18;
  if (t < pickupT) {
    const a = t / pickupT;
    // Slight inward bank sweeping left-to-right; slight flare pitch easing as it screams past pickup (never hovering flat!)
    chopperBank = lerp(-0.34, -0.16, a) + Math.sin(a * Math.PI) * -0.06;
    chopperPitch = lerp(-0.24, -0.07, a * a);
  } else {
    // Bank cleanly into climbing turn & pitch nose down hard for rocket escape
    chopperBank = lerp(-0.16, -0.28, Math.sin(ascRaw * Math.PI * 0.65));
    chopperPitch = lerp(-0.07, -0.29, clamp(ascRaw * 1.4, 0, 1));
  }

  // Intense ground rotor wash sweeping across the helipad during the low fly-by pass
  const washIn = clamp((t - 1.6) / 1.8, 0, 1);
  const washOut = 1 - clamp((t - 6.8) / 2.6, 0, 1);
  const downdraft = washIn * washOut;

  // Crisp golden pre-drop bloom ramping sharply across the final 0.55s right into the beat drop!
  const flashRaw = clamp((t - (dur - 0.55)) / 0.55, 0, 1);
  const flashAlpha = flashRaw * flashRaw * 0.94;

  const phase: ExtractPhase =
    t < 2.9
      ? 'approach'
      : t < 5.1
      ? 'flyby'
      : t < 6.4
      ? 'grab'
      : t < 8.0
      ? 'ascent'
      : 'closeup';

  return {
    phase,
    progress,
    flybyProgress,
    chopperApproach,
    chopperAscent,
    chopperBank,
    chopperPitch,
    ropeDrop,
    playerRun,
    playerGrabbed,
    playerHang,
    characterOrbit,
    downdraft,
    flashAlpha,
    reachedDrop: false,
  };
}
