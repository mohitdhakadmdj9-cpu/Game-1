import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

interface BatchBucket {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
  geometries: THREE.BufferGeometry[];
  renderOrder: number;
}

function normalizeGeometryForMerge(
  source: THREE.BufferGeometry,
  matrix: THREE.Matrix4
): THREE.BufferGeometry | null {
  if (!source.attributes.position) return null;
  let g = source.index ? source.toNonIndexed() : source.clone();
  g.applyMatrix4(matrix);

  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  const vertCount = g.attributes.position.count;
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vertCount * 2), 2));
  }

  // Strip mismatched extra attributes so mergeGeometries never returns null
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

/**
 * Recursively merges static descendant THREE.Mesh objects inside `root` by
 * (material, castShadow, receiveShadow, renderOrder). Skips any object in `skip`
 * (and its subtree), InstancedMesh, Lines, Points, and multi-material meshes.
 * Preserves exact world visuals while collapsing draw calls dramatically.
 */
export function batchGroupByMaterial(
  root: THREE.Group,
  skip?: Set<THREE.Object3D>,
  options?: { disposeSources?: boolean; markStatic?: boolean }
): THREE.Mesh[] {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const relMatrix = new THREE.Matrix4();

  const toRemove: THREE.Mesh[] = [];
  const buckets = new Map<string, BatchBucket>();

  const walk = (node: THREE.Object3D) => {
    if (skip?.has(node)) return;
    if (node !== root && node instanceof THREE.Mesh) {
      if (
        node instanceof THREE.InstancedMesh ||
        Array.isArray(node.material) ||
        !node.visible
      ) {
        return;
      }
      relMatrix.multiplyMatrices(invRoot, node.matrixWorld);
      const norm = normalizeGeometryForMerge(node.geometry, relMatrix);
      if (!norm) return;

      const key = `${node.material.uuid}|${node.castShadow ? 1 : 0}|${node.receiveShadow ? 1 : 0}|${node.renderOrder}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          material: node.material,
          castShadow: node.castShadow,
          receiveShadow: node.receiveShadow,
          renderOrder: node.renderOrder,
          geometries: [],
        };
        buckets.set(key, bucket);
      }
      bucket.geometries.push(norm);
      toRemove.push(node);
      return;
    }

    // Recurse into child snapshot since we don't mutate during walk
    for (let i = 0; i < node.children.length; i++) {
      walk(node.children[i]);
    }
  };

  walk(root);

  const created: THREE.Mesh[] = [];
  if (toRemove.length <= buckets.size) {
    // Nothing would actually shrink — clean up temporary cloned geometries
    buckets.forEach((b) => b.geometries.forEach((g) => g.dispose()));
    return created;
  }

  for (const mesh of toRemove) {
    mesh.parent?.remove(mesh);
    if (options?.disposeSources) {
      mesh.geometry.dispose();
    }
  }

  // Prune empty intermediate Groups created by removing their meshes
  const pruneEmpty = (node: THREE.Object3D) => {
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i];
      if (skip?.has(child)) continue;
      if (child instanceof THREE.Group) {
        pruneEmpty(child);
        if (child.children.length === 0) {
          node.remove(child);
        }
      }
    }
  };
  pruneEmpty(root);

  const markStatic = options?.markStatic ?? false;
  buckets.forEach((b) => {
    const merged =
      b.geometries.length === 1 ? b.geometries[0] : mergeGeometries(b.geometries, false);
    if (b.geometries.length > 1) {
      b.geometries.forEach((g) => g.dispose());
    }
    if (!merged) return;
    merged.computeBoundingSphere();
    const out = new THREE.Mesh(merged, b.material);
    out.castShadow = b.castShadow;
    out.receiveShadow = b.receiveShadow;
    out.renderOrder = b.renderOrder;
    if (markStatic) {
      out.updateMatrix();
      out.matrixAutoUpdate = false;
    }
    root.add(out);
    created.push(out);
  });

  return created;
}

/**
 * Merges static meshes directly attached to an articulated limb group (and non-skipped
 * decorative child groups) while keeping skipped dynamic child pivots intact.
 */
export function batchSoldierRig(
  rigRoot: THREE.Group,
  pivots: THREE.Group[],
  skip: Set<THREE.Object3D>
): THREE.Mesh[] {
  const pivotSet = new Set<THREE.Object3D>(pivots);
  const allMeshes: THREE.Mesh[] = [];
  for (const p of pivots) {
    const localSkip = new Set<THREE.Object3D>(skip);
    // Don't swallow another articulated pivot nested under this pivot
    for (const other of pivotSet) {
      if (other !== p) localSkip.add(other);
    }
    // Keep non-static special items (muzzle flash, shadow disc, telegraph line) untouched
    const merged = batchGroupByMaterial(p, localSkip, { disposeSources: true });
    if (merged.length > 0) {
      allMeshes.push(...merged);
    } else {
      // Collect untouched direct meshes so caller can register hit-flash colors
      for (const ch of p.children) {
        if (ch instanceof THREE.Mesh && !localSkip.has(ch) && !Array.isArray(ch.material)) {
          allMeshes.push(ch);
        }
      }
    }
  }
  void rigRoot;
  return allMeshes;
}
