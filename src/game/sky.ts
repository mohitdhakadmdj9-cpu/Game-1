import * as THREE from 'three';

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/** Seamless tileable 2D value noise along X (periodPx cells wide) for continuous sky wrap. */
function tileNoise(x: number, y: number, period: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const a = hash2(x0, yi);
  const b = hash2(x1, yi);
  const c = hash2(x0, yi + 1);
  const d = hash2(x1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function tileFbm(x: number, y: number, basePeriod: number, octaves: number): number {
  let sum = 0;
  let amp = 0.54;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(x * freq, y * freq, basePeriod * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Generates a crisp baked golden-hour Rayleigh sky gradient texture (no per-pixel FBM in WebGL!).
 */
export function createGoldenHourSkyTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const data = img.data;

  // Match sunDir = (0.55, 0.34, -0.76) normalized
  const sl = Math.hypot(0.55, 0.34, -0.76);
  const sdx = 0.55 / sl;
  const sdy = 0.34 / sl;
  const sdz = -0.76 / sl;

  for (let py = 0; py < h; py++) {
    const v = 1 - py / (h - 1); // 1 = zenith, 0 = nadir
    const phi = (1 - v) * Math.PI; // 0 = zenith, PI = nadir
    const sinP = Math.sin(phi);
    const dy = Math.cos(phi);
    const elev = Math.max(0, dy);

    // Multi-band Rayleigh gradient
    const tMid = smoothstep(0.0, 0.30, elev);
    const tTop = smoothstep(0.24, 0.88, elev);
    let br = lerp(207, 124, tMid);
    let bg = lerp(164, 162, tMid);
    let bb = lerp(114, 200, tMid);
    br = lerp(br, 47, tTop);
    bg = lerp(bg, 96, tTop);
    bb = lerp(bb, 158, tTop);

    // Warm golden-apricot atmospheric horizon belt
    const belt = Math.exp(-elev * 7.5) * 0.42;
    br = lerp(br, 232, belt);
    bg = lerp(bg, 184, belt);
    bb = lerp(bb, 122, belt);

    for (let px = 0; px < w; px++) {
      const u = px / w;
      const theta = u * Math.PI * 2;
      const dx = -Math.cos(theta) * sinP;
      const dz = Math.sin(theta) * sinP;
      const sunDot = Math.max(0, dx * sdx + dy * sdy + dz * sdz);

      const g1 = Math.pow(sunDot, 10) * 0.28;
      const g2 = Math.pow(sunDot, 42) * 0.42;
      const disc = smoothstep(0.9965, 0.9993, sunDot) * 0.95;

      const idx = (py * w + px) * 4;
      data[idx] = Math.min(255, br + 255 * (g1 + g2 + disc));
      data[idx + 1] = Math.min(255, bg + 199 * g1 + 227 * g2 + 247 * disc);
      data[idx + 2] = Math.min(255, bb + 122 * g1 + 168 * g2 + 224 * disc);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/**
 * Generates a tileable alpha-blended drifting cloud layer texture so clouds drift smoothly
 * via cheap UV offset scrolling (zero per-pixel procedural noise shader cost).
 */
export function createDriftingCloudsTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 192;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const data = img.data;

  const period = 6;
  for (let py = 0; py < h; py++) {
    const v = 1 - py / (h - 1); // 0 = horizon, 1 = zenith
    const horizonFade = smoothstep(0.05, 0.28, v);
    const zenithFade = 1 - smoothstep(0.84, 1.0, v) * 0.35;
    const bandFade = horizonFade * zenithFade;

    for (let px = 0; px < w; px++) {
      const u = px / w;
      const n1 = tileFbm(u * period, v * 3.8 + 1.2, period, 4);
      const n2 = tileFbm(u * period * 2 + 3.1, v * 7.2 + 5.7, period * 2, 3);
      const density = smoothstep(0.49, 0.78, n1 * 0.72 + n2 * 0.32);
      const alpha = density * bandFade * 0.72;

      const lightBias = Math.max(0, Math.min(1, n2 * 0.72 + v * 0.35));
      const r = lerp(152, 252, lightBias);
      const g = lerp(156, 234, lightBias);
      const b = lerp(172, 206, lightBias);

      const idx = (py * w + px) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/**
 * Soft warm radial light-pool texture placed inside enterable buildings instead of
 * expensive per-pixel PointLights that would run on every outdoor fragment.
 */
export function createWarmLightPoolTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 224, 156, 0.62)');
  g.addColorStop(0.45, 'rgba(255, 198, 108, 0.28)');
  g.addColorStop(1, 'rgba(255, 180, 90, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
