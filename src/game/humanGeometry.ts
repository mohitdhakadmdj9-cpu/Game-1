import * as THREE from 'three';

export interface LoftSlice {
  y: number;
  rx: number;
  rz: number;
  ox?: number;
  oz?: number;
  /** Deform function for anatomical cross-sections (theta=0 is +X, +PI/2 is +Z back, -PI/2 is -Z front) */
  deform?: (theta: number, x: number, z: number) => [number, number];
}

/**
 * Generates a smooth, capped, outward-winding lofted BufferGeometry with proper UVs
 * and vertex normals for realistic organic human anatomy (zero primitive cylinders).
 */
export function createLoftedGeometry(slices: LoftSlice[], radialSegs = 18): THREE.BufferGeometry {
  const rings = slices.length;
  const cols = radialSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const yMin = slices[0].y;
  const yMax = slices[rings - 1].y;
  const ySpan = Math.max(0.0001, yMax - yMin);

  for (let r = 0; r < rings; r++) {
    const sl = slices[r];
    const ox = sl.ox ?? 0;
    const oz = sl.oz ?? 0;
    const v = (sl.y - yMin) / ySpan;

    for (let s = 0; s <= radialSegs; s++) {
      const u = s / radialSegs;
      const theta = u * Math.PI * 2;
      let x = Math.cos(theta) * sl.rx;
      let z = Math.sin(theta) * sl.rz;
      if (sl.deform) {
        const res = sl.deform(theta, x, z);
        x = res[0];
        z = res[1];
      }
      positions.push(x + ox, sl.y, z + oz);
      uvs.push(u, v);
    }
  }

  for (let r = 0; r < rings - 1; r++) {
    for (let s = 0; s < radialSegs; s++) {
      const a = r * cols + s;
      const b = a + 1;
      const d = (r + 1) * cols + s;
      const c = d + 1;
      // Verified outward CCW winding (+Y cross +Z = +X)
      indices.push(a, d, b);
      indices.push(d, c, b);
    }
  }

  // Bottom cap
  const botCenterIdx = positions.length / 3;
  positions.push(slices[0].ox ?? 0, slices[0].y, slices[0].oz ?? 0);
  uvs.push(0.5, 0.5);
  for (let s = 0; s < radialSegs; s++) {
    indices.push(botCenterIdx, s, s + 1);
  }

  // Top cap
  const topCenterIdx = positions.length / 3;
  const topBase = (rings - 1) * cols;
  positions.push(slices[rings - 1].ox ?? 0, slices[rings - 1].y, slices[rings - 1].oz ?? 0);
  uvs.push(0.5, 0.5);
  for (let s = 0; s < radialSegs; s++) {
    indices.push(topCenterIdx, topBase + s + 1, topBase + s);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted athletic male torso with broad lats, pectorals, spine valley, narrow waist, and trapezius slope. */
export function createTorsoGeo(heavy = false): THREE.BufferGeometry {
  const b = heavy ? 1.12 : 1.0;
  return createLoftedGeometry(
    [
      // Lower waist / abdomen tucked into belt
      { y: 0.08, rx: 0.168 * b, rz: 0.122 * b, oz: 0.0 },
      // Natural iliac / oblique taper
      {
        y: 0.18,
        rx: 0.172 * b,
        rz: 0.126 * b,
        oz: -0.004,
        deform: (t, x, z) => {
          const back = Math.max(0, Math.sin(t));
          const spine = Math.pow(back, 6) * 0.014;
          return [x, z - spine];
        },
      },
      // Ribcage widening + subtle lower lat flare
      {
        y: 0.30,
        rx: 0.205 * b,
        rz: 0.138 * b,
        oz: -0.006,
        deform: (t, x, z) => {
          const back = Math.max(0, Math.sin(t));
          const front = Math.max(0, -Math.sin(t));
          const lat = Math.pow(Math.abs(Math.cos(t)), 2) * 0.012;
          const spine = Math.pow(back, 6) * 0.016;
          return [x + Math.sign(x) * lat, z - spine - front * 0.008];
        },
      },
      // Broad upper chest / pectorals & shoulder blades (scapulae)
      {
        y: 0.44,
        rx: 0.236 * b,
        rz: 0.15 * b,
        oz: -0.008,
        deform: (t, x, z) => {
          const back = Math.max(0, Math.sin(t));
          const front = Math.max(0, -Math.sin(t));
          const pecs = Math.pow(front, 2) * Math.abs(Math.sin(t * 2)) * 0.016;
          const scapula = Math.pow(back, 2) * Math.abs(Math.sin(t * 2)) * 0.015;
          const spine = Math.pow(back, 8) * 0.018;
          return [x, z - pecs + scapula - spine];
        },
      },
      // Upper clavicle / deltoid base
      {
        y: 0.54,
        rx: 0.228 * b,
        rz: 0.128 * b,
        oz: -0.004,
        deform: (t, x, z) => {
          const back = Math.max(0, Math.sin(t));
          const spine = Math.pow(back, 6) * 0.01;
          return [x, z - spine];
        },
      },
      // Trapezius slope into neck collar
      { y: 0.605, rx: 0.145 * b, rz: 0.1 * b, oz: 0.004 },
      { y: 0.635, rx: 0.095, rz: 0.088, oz: 0.006 },
    ],
    22
  );
}

/** Sculpted pelvis / hip structure with realistic curved glutes (+Z) and tapered hip joints. */
export function createPelvisGeo(heavy = false): THREE.BufferGeometry {
  const b = heavy ? 1.09 : 1.0;
  return createLoftedGeometry(
    [
      // Lower crotch / upper thigh saddle
      {
        y: -0.06,
        rx: 0.155 * b,
        rz: 0.115 * b,
        oz: 0.012,
        deform: (t, x, z) => {
          const back = Math.max(0, Math.sin(t));
          return [x, z + back * 0.018];
        },
      },
      // Full gluteal curve
      {
        y: 0.025,
        rx: 0.184 * b,
        rz: 0.132 * b,
        oz: 0.014,
        deform: (t, x, z) => {
          const back = Math.max(0, Math.sin(t));
          const gluteLobe = Math.pow(back, 1.8) * (0.024 + 0.012 * Math.abs(Math.sin(t * 2)));
          const crack = Math.pow(back, 10) * 0.014;
          return [x, z + gluteLobe - crack];
        },
      },
      // Upper hip crest
      {
        y: 0.11,
        rx: 0.18 * b,
        rz: 0.126 * b,
        oz: 0.004,
        deform: (t, x, z) => {
          const back = Math.max(0, Math.sin(t));
          return [x, z + Math.pow(back, 3) * 0.01];
        },
      },
      { y: 0.165, rx: 0.168 * b, rz: 0.12 * b, oz: 0.0 },
    ],
    20
  );
}

/** Sculpted organic thigh with quadriceps curve (-Z) and hamstring sweep (+Z). */
export function createThighGeo(): THREE.BufferGeometry {
  return createLoftedGeometry(
    [
      // Above knee joint
      { y: -0.43, rx: 0.068, rz: 0.072, oz: -0.004 },
      // Lower vastus bulge
      {
        y: -0.32,
        rx: 0.078,
        rz: 0.088,
        oz: -0.008,
        deform: (t, x, z) => [x, z - Math.max(0, -Math.sin(t)) * 0.008],
      },
      // Mid thigh peak (quads forward, hamstrings back)
      {
        y: -0.19,
        rx: 0.092,
        rz: 0.104,
        oz: -0.006,
        deform: (t, x, z) => {
          const front = Math.max(0, -Math.sin(t));
          const back = Math.max(0, Math.sin(t));
          return [x, z - front * 0.011 + back * 0.01];
        },
      },
      // Upper hip flare
      { y: -0.06, rx: 0.1, rz: 0.108, oz: 0.002 },
      // Hip socket tuck
      { y: 0.03, rx: 0.088, rz: 0.092, oz: 0.004 },
    ],
    16
  );
}

/** Sculpted lower leg with prominent calf muscle (gastrocnemius +Z) tapering into slim Achilles ankle. */
export function createCalfGeo(): THREE.BufferGeometry {
  return createLoftedGeometry(
    [
      // Slim ankle tucked into combat boot
      { y: -0.35, rx: 0.052, rz: 0.058, oz: 0.004 },
      // Achilles tendon taper
      {
        y: -0.26,
        rx: 0.059,
        rz: 0.066,
        oz: 0.01,
        deform: (t, x, z) => [x, z + Math.max(0, Math.sin(t)) * 0.01],
      },
      // Full gastrocnemius calf belly
      {
        y: -0.145,
        rx: 0.074,
        rz: 0.082,
        oz: 0.016,
        deform: (t, x, z) => {
          const back = Math.max(0, Math.sin(t));
          const shin = Math.max(0, -Math.sin(t));
          return [x, z + Math.pow(back, 1.5) * 0.016 - shin * 0.006];
        },
      },
      // Upper shin / below patella
      { y: -0.05, rx: 0.068, rz: 0.072, oz: 0.002 },
      // Knee cap overlap
      { y: 0.025, rx: 0.066, rz: 0.068, oz: -0.004 },
    ],
    16
  );
}

/** Sculpted upper arm with deltoid cap & bicep/tricep fullness tapering cleanly into the elbow. */
export function createUpperArmGeo(): THREE.BufferGeometry {
  return createLoftedGeometry(
    [
      // Elbow
      { y: -0.15, rx: 0.052, rz: 0.055 },
      // Lower bicep
      { y: -0.08, rx: 0.06, rz: 0.064 },
      // Bicep / tricep peak
      {
        y: 0.0,
        rx: 0.068,
        rz: 0.072,
        deform: (t, x, z) => [x, z + Math.sin(t) * 0.006],
      },
      // Full deltoid shoulder cap
      { y: 0.085, rx: 0.078, rz: 0.08 },
      { y: 0.14, rx: 0.054, rz: 0.056 },
    ],
    14
  );
}

/** Sculpted tapered forearm from thick brachioradialis near elbow down to slim wrist. */
export function createForearmGeo(): THREE.BufferGeometry {
  return createLoftedGeometry(
    [
      // Slim wrist
      { y: -0.125, rx: 0.039, rz: 0.044 },
      // Mid forearm
      { y: -0.04, rx: 0.049, rz: 0.052 },
      // Upper forearm muscle bell
      { y: 0.055, rx: 0.056, rz: 0.058 },
      // Elbow tuck
      { y: 0.12, rx: 0.048, rz: 0.05 },
    ],
    14
  );
}

/** Contoured human neck rising organically from trapezius base. */
export function createNeckGeo(): THREE.BufferGeometry {
  return createLoftedGeometry(
    [
      { y: 0.0, rx: 0.078, rz: 0.08, oz: 0.006 },
      { y: 0.045, rx: 0.062, rz: 0.066, oz: 0.002 },
      { y: 0.095, rx: 0.058, rz: 0.062, oz: -0.002 },
      { y: 0.125, rx: 0.066, rz: 0.068, oz: -0.004 },
    ],
    14
  );
}

/** Sculpted human head with tapered jaw, chin, cheekbones, brow ridge, and realistic cranium. */
export function createHeadGeo(): THREE.BufferGeometry {
  return createLoftedGeometry(
    [
      // Chin tip / submental bottom
      { y: 0.07, rx: 0.042, rz: 0.048, oz: -0.048 },
      // Jawline & chin forward projection
      {
        y: 0.105,
        rx: 0.078,
        rz: 0.092,
        oz: -0.025,
        deform: (t, x, z) => {
          const front = Math.max(0, -Math.sin(t));
          // Taper front toward chin, square jaw corners slightly
          return [x * (1 - front * 0.22), z - Math.pow(front, 2.5) * 0.022];
        },
      },
      // Lower face / cheekbones
      {
        y: 0.155,
        rx: 0.096,
        rz: 0.114,
        oz: -0.008,
        deform: (t, x, z) => {
          const front = Math.max(0, -Math.sin(t));
          return [x * (1 - front * 0.1), z - Math.pow(front, 3) * 0.014];
        },
      },
      // Brow ridge & fuller rear occiput skull
      {
        y: 0.21,
        rx: 0.106,
        rz: 0.128,
        oz: 0.008,
        deform: (t, x, z) => {
          const front = Math.max(0, -Math.sin(t));
          const back = Math.max(0, Math.sin(t));
          return [x, z - Math.pow(front, 5) * 0.012 + Math.pow(back, 2) * 0.012];
        },
      },
      // Forehead / temples
      { y: 0.268, rx: 0.102, rz: 0.124, oz: 0.012 },
      // Crown curve
      { y: 0.308, rx: 0.078, rz: 0.095, oz: 0.014 },
      { y: 0.326, rx: 0.032, rz: 0.038, oz: 0.012 },
    ],
    20
  );
}

/** Authentic shooter-cut SAPI ballistic armor plate (chamfered upper shoulder edges). */
export function createBeveledPlateGeo(width: number, height: number, depth: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const bevelTop = width * 0.22;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh * 0.42);
  shape.lineTo(hw - bevelTop, hh);
  shape.lineTo(-hw + bevelTop, hh);
  shape.lineTo(-hw, hh * 0.42);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.014,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

/** Contoured ergonomic assault backpack with rounded upper crest & tapered lower profile. */
export function createAssaultPackGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.115, -0.17);
  shape.quadraticCurveTo(-0.145, -0.15, -0.145, -0.09);
  shape.lineTo(-0.135, 0.10);
  shape.quadraticCurveTo(-0.12, 0.185, -0.055, 0.195);
  shape.lineTo(0.055, 0.195);
  shape.quadraticCurveTo(0.12, 0.185, 0.135, 0.10);
  shape.lineTo(0.145, -0.09);
  shape.quadraticCurveTo(0.145, -0.15, 0.115, -0.17);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.095,
    bevelEnabled: true,
    bevelThickness: 0.028,
    bevelSize: 0.02,
    bevelSegments: 3,
  });
  geo.center();
  return geo;
}

/** High-cut Ops-Core FAST ballistic helmet shell with rear nape extension & ear cutout. */
export function createHighCutHelmetGeo(): THREE.BufferGeometry {
  return createLoftedGeometry(
    [
      // Lower rear/front rim flare
      {
        y: 0.165,
        rx: 0.128,
        rz: 0.15,
        oz: 0.018,
        deform: (t, x, z) => {
          // Gently arch over the ears while protecting rear nape
          const back = Math.max(0, Math.sin(t));
          const front = Math.max(0, -Math.sin(t));
          return [x * (1.03 - front * 0.05), z + back * 0.014];
        },
      },
      {
        y: 0.215,
        rx: 0.134,
        rz: 0.156,
        oz: 0.016,
        deform: (t, x, z) => {
          const back = Math.max(0, Math.sin(t));
          return [x, z + back * 0.01];
        },
      },
      { y: 0.275, rx: 0.126, rz: 0.146, oz: 0.012 },
      { y: 0.325, rx: 0.094, rz: 0.11, oz: 0.01 },
      { y: 0.352, rx: 0.042, rz: 0.052, oz: 0.01 },
    ],
    22
  );
}

/** Curved banana rifle magazine silhouette (realistic AK/STANAG profile). */
export function createCurvedMagGeo(akStyle: boolean): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  if (akStyle) {
    shape.moveTo(-0.032, 0.09);
    shape.lineTo(0.032, 0.09);
    shape.quadraticCurveTo(0.042, -0.02, 0.088, -0.095);
    shape.lineTo(0.022, -0.11);
    shape.quadraticCurveTo(-0.018, -0.03, -0.032, 0.09);
  } else {
    shape.moveTo(-0.032, 0.085);
    shape.lineTo(0.032, 0.085);
    shape.quadraticCurveTo(0.036, -0.01, 0.055, -0.09);
    shape.lineTo(-0.008, -0.098);
    shape.quadraticCurveTo(-0.025, -0.015, -0.032, 0.085);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.028,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 1,
  });
  geo.center();
  // Rotate so magazine curve sweeps along Z-Y plane (-Z forward)
  geo.rotateY(Math.PI / 2);
  return geo;
}

/** Realistic combat boot sculpted profile (heel counter, arch, vamp, rounded toe box). */
export function createBootGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Side profile in X-Y (X will become -Z forward after rotateY)
  shape.moveTo(-0.09, 0.0); // heel back bottom
  shape.lineTo(0.18, 0.0); // sole front
  shape.quadraticCurveTo(0.205, 0.018, 0.19, 0.055); // rounded toe cap
  shape.quadraticCurveTo(0.13, 0.075, 0.055, 0.095); // instep vamp slope
  shape.lineTo(0.025, 0.155); // front tongue collar
  shape.lineTo(-0.075, 0.155); // ankle collar back
  shape.quadraticCurveTo(-0.105, 0.095, -0.09, 0.0); // heel counter
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.096,
    bevelEnabled: true,
    bevelThickness: 0.016,
    bevelSize: 0.01,
    bevelSegments: 2,
  });
  geo.center();
  geo.rotateY(Math.PI / 2);
  return geo;
}

/** Sculpted gloved tactical hand silhouette (palm + slightly curled fingers block). */
export function createHandGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.03, 0.04);
  shape.lineTo(0.03, 0.04);
  shape.quadraticCurveTo(0.04, 0.0, 0.032, -0.052);
  shape.quadraticCurveTo(0.0, -0.068, -0.032, -0.052);
  shape.quadraticCurveTo(-0.04, 0.0, -0.03, 0.04);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.008,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}
