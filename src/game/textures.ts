import * as THREE from 'three';

export interface ProceduralTexturePack {
  sandAlbedo: THREE.CanvasTexture;
  sandBump: THREE.CanvasTexture;
  sandNormal: THREE.CanvasTexture;
  concreteAlbedo: THREE.CanvasTexture;
  concreteBump: THREE.CanvasTexture;
  concreteNormal: THREE.CanvasTexture;
  corrugatedAlbedo: THREE.CanvasTexture;
  corrugatedBump: THREE.CanvasTexture;
  corrugatedNormal: THREE.CanvasTexture;
  sandbagAlbedo: THREE.CanvasTexture;
  sandbagBump: THREE.CanvasTexture;
  sandbagNormal: THREE.CanvasTexture;
  woodAlbedo: THREE.CanvasTexture;
  woodBump: THREE.CanvasTexture;
  woodNormal: THREE.CanvasTexture;
  helipadAlbedo: THREE.CanvasTexture;
  roadAlbedo: THREE.CanvasTexture;
  roadBump: THREE.CanvasTexture;
  roadNormal: THREE.CanvasTexture;
  barkAlbedo: THREE.CanvasTexture;
  barkBump: THREE.CanvasTexture;
  palmFrondAlbedo: THREE.CanvasTexture;
  canopyAlbedo: THREE.CanvasTexture;
  rockAlbedo: THREE.CanvasTexture;
  rockBump: THREE.CanvasTexture;
  rockNormal: THREE.CanvasTexture;
  fabricBump: THREE.CanvasTexture;
  fabricNormal: THREE.CanvasTexture;
  uniformPlayerAlbedo: THREE.CanvasTexture;
  uniformEnemyAlbedo: THREE.CanvasTexture;
  camoNetAlbedo: THREE.CanvasTexture;
  gateSignAlbedo: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  dispose: () => void;
}

/**
 * Converts a seamless grayscale height canvas into a tile-safe RGB tangent-space normal map
 * using a 3×3 Sobel operator so directional sunlight and rim light carve true 3D micro-relief.
 */
function heightCanvasToNormalCanvas(src: HTMLCanvasElement, strength = 2.6): HTMLCanvasElement {
  const w = src.width;
  const h = src.height;
  const sCtx = src.getContext('2d')!;
  const sData = sCtx.getImageData(0, 0, w, h).data;
  const [out, oCtx] = makeCanvas(w, h);
  const oImg = oCtx.createImageData(w, h);
  const dst = oImg.data;
  const sample = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return sData[(wy * w + wx) * 4] / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);
      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);
      let nx = -dx * strength;
      let ny = dy * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      const idx = (y * w + x) * 4;
      dst[idx] = clampByte((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = clampByte((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = clampByte((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  oCtx.putImageData(oImg, 0, 0);
  return out;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function configureTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

// Deterministic pseudo-random helper for sharp repeatable grain
function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// Tile-safe soft value noise
function valueNoise(x: number, y: number, period: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((yi % period) + period) % period;
  const y1 = (y0 + 1) % period;
  const a = hash2(x0, y0);
  const b = hash2(x1, y0);
  const c = hash2(x0, y1);
  const d = hash2(x1, y1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbmTile(u: number, v: number, baseFreq: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(u * freq, v * freq, freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTexturePack {
  const aniso = Math.max(1, Math.min(16, maxAnisotropy));

  // 1. Desert Sand, Wind Ripples & Packed Gravel
  const [sandC, sandCtx] = makeCanvas(512, 512);
  const [sandBC, sandBCtx] = makeCanvas(512, 512);
  const sandImg = sandCtx.createImageData(512, 512);
  const sandBImg = sandBCtx.createImageData(512, 512);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const u = x / 512;
      const v = y / 512;
      const n = fbmTile(u, v, 8, 3);
      const warp = fbmTile(u + 0.3, v + 0.7, 4, 2) * 0.55;
      const ripple = Math.sin((v * 18 + warp) * Math.PI * 2) * 0.5 + 0.5;
      const grit = hash2(x * 0.9, y * 1.1);
      const micro = fbmTile(u + 0.19, v + 0.41, 16, 2);
      const h = clamp01(n * 0.45 + ripple * 0.28 + micro * 0.15 + grit * 0.12);

      // Rich sunlit golden ochre crests blending into deep umber ripple troughs
      const r = clampByte(106 + h * 98 + (n - 0.5) * 28 + (ripple - 0.5) * 20);
      const g = clampByte(78 + h * 76 + (n - 0.5) * 18 + (ripple - 0.5) * 13);
      const b = clampByte(48 + h * 48 + (n - 0.5) * 12 + (ripple - 0.5) * 8);
      const idx = (y * 512 + x) * 4;
      sandImg.data[idx] = r;
      sandImg.data[idx + 1] = g;
      sandImg.data[idx + 2] = b;
      sandImg.data[idx + 3] = 255;

      const bv = clampByte(54 + h * 166);
      sandBImg.data[idx] = bv;
      sandBImg.data[idx + 1] = bv;
      sandBImg.data[idx + 2] = bv;
      sandBImg.data[idx + 3] = 255;
    }
  }
  sandCtx.putImageData(sandImg, 0, 0);
  sandBCtx.putImageData(sandBImg, 0, 0);

  // Scattered small desert pebbles & dry scrub specks
  for (let i = 0; i < 2400; i++) {
    const x = hash2(i, 1.3) * 512;
    const y = hash2(i, 7.9) * 512;
    const r = 1 + hash2(i, 3.7) * 3.2;
    const shade = hash2(i, 9.1);
    sandCtx.fillStyle =
      shade > 0.85
        ? 'rgba(104, 108, 66, 0.26)'
        : shade > 0.45
          ? 'rgba(208, 174, 126, 0.34)'
          : 'rgba(78, 56, 36, 0.36)';
    sandCtx.beginPath();
    sandCtx.ellipse(x, y, r, r * 0.72, hash2(i, 5.1) * Math.PI, 0, Math.PI * 2);
    sandCtx.fill();
    if (shade > 0.45 && shade < 0.85) {
      sandBCtx.fillStyle = 'rgba(225,225,225,0.45)';
      sandBCtx.fillRect(x, y, r, r * 0.7);
    }
  }

  // 2. Weathered Reinforced Concrete (formwork seams, tie holes, cracks, rust drips & base dust AO)
  const [concC, concCtx] = makeCanvas(512, 512);
  const [concBC, concBCtx] = makeCanvas(512, 512);
  const concImg = concCtx.createImageData(512, 512);
  const concBImg = concBCtx.createImageData(512, 512);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const u = x / 512;
      const v = y / 512;
      const macro = fbmTile(u, v, 6, 3);
      const spall = fbmTile(u + 0.37, v + 0.13, 14, 2);
      const fine = hash2(x * 1.2, y * 1.4);
      const dust = Math.pow(Math.max(0, (v - 0.54) / 0.46), 1.55);
      const topWeather = Math.pow(Math.max(0, (0.18 - v) / 0.18), 1.4);
      const base = macro * 0.54 + spall * 0.24 + fine * 0.22;

      let r = 88 + base * 74 - topWeather * 30;
      let g = 82 + base * 66 - topWeather * 27;
      let b = 72 + base * 56 - topWeather * 22;
      // Blend desert sand grime & contact AO along lower wall
      const baseAo = Math.pow(Math.max(0, (v - 0.72) / 0.28), 1.8) * 0.28;
      r = (r * (1 - dust * 0.56) + 112 * (dust * 0.56)) * (1 - baseAo);
      g = (g * (1 - dust * 0.56) + 84 * (dust * 0.56)) * (1 - baseAo);
      b = (b * (1 - dust * 0.56) + 52 * (dust * 0.56)) * (1 - baseAo);

      const idx = (y * 512 + x) * 4;
      concImg.data[idx] = clampByte(r);
      concImg.data[idx + 1] = clampByte(g);
      concImg.data[idx + 2] = clampByte(b);
      concImg.data[idx + 3] = 255;

      const bv = clampByte(70 + base * 128);
      concBImg.data[idx] = bv;
      concBImg.data[idx + 1] = bv;
      concBImg.data[idx + 2] = bv;
      concBImg.data[idx + 3] = 255;
    }
  }
  concCtx.putImageData(concImg, 0, 0);
  concBCtx.putImageData(concBImg, 0, 0);

  // Subtle horizontal concrete lift stains & vertical rain/rust streaks
  for (let i = 0; i < 24; i++) {
    const sx = hash2(i, 4.4) * 512;
    const len = 60 + hash2(i, 8.1) * 190;
    const sw = 4 + hash2(i, 2.7) * 14;
    const gr = concCtx.createLinearGradient(0, 0, 0, len);
    const rusty = hash2(i, 9.8) > 0.7;
    gr.addColorStop(0, rusty ? 'rgba(105, 62, 34, 0.28)' : 'rgba(42, 37, 31, 0.24)');
    gr.addColorStop(1, 'rgba(42, 37, 31, 0)');
    concCtx.fillStyle = gr;
    concCtx.fillRect(sx, 0, sw, len);
  }

  // Formwork panel joints & recessed bevel shadows
  concCtx.strokeStyle = 'rgba(34, 30, 26, 0.65)';
  concCtx.lineWidth = 4;
  concBCtx.strokeStyle = '#242424';
  concBCtx.lineWidth = 5;
  for (let x = 0; x <= 512; x += 128) {
    concCtx.beginPath(); concCtx.moveTo(x, 0); concCtx.lineTo(x, 512); concCtx.stroke();
    concCtx.strokeStyle = 'rgba(205, 194, 174, 0.22)';
    concCtx.lineWidth = 2;
    concCtx.beginPath(); concCtx.moveTo(x + 3, 0); concCtx.lineTo(x + 3, 512); concCtx.stroke();
    concCtx.strokeStyle = 'rgba(34, 30, 26, 0.65)';
    concCtx.lineWidth = 4;
    concBCtx.beginPath(); concBCtx.moveTo(x, 0); concBCtx.lineTo(x, 512); concBCtx.stroke();
  }
  for (let y = 128; y < 512; y += 128) {
    concCtx.beginPath(); concCtx.moveTo(0, y); concCtx.lineTo(512, y); concCtx.stroke();
    concBCtx.beginPath(); concBCtx.moveTo(0, y); concBCtx.lineTo(512, y); concBCtx.stroke();
  }

  // Tie-rod pinhole indentations in each panel
  for (let px = 0; px < 4; px++) {
    for (let py = 0; py < 4; py++) {
      const tx1 = px * 128 + 26;
      const tx2 = px * 128 + 102;
      const ty = py * 128 + 64;
      for (const tx of [tx1, tx2]) {
        concCtx.fillStyle = 'rgba(28, 24, 20, 0.72)';
        concCtx.beginPath(); concCtx.arc(tx, ty, 3.2, 0, Math.PI * 2); concCtx.fill();
        concBCtx.fillStyle = '#1e1e1e';
        concBCtx.beginPath(); concBCtx.arc(tx, ty, 3.5, 0, Math.PI * 2); concBCtx.fill();
      }
    }
  }

  // Hairline weathering cracks
  concCtx.strokeStyle = 'rgba(36, 31, 27, 0.45)';
  concCtx.lineWidth = 1.4;
  concBCtx.strokeStyle = 'rgba(25,25,25,0.65)';
  concBCtx.lineWidth = 2;
  for (let c = 0; c < 6; c++) {
    let cx = hash2(c, 3.3) * 512;
    let cy = hash2(c, 6.7) * 420;
    concCtx.beginPath(); concCtx.moveTo(cx, cy);
    concBCtx.beginPath(); concBCtx.moveTo(cx, cy);
    for (let s = 0; s < 6; s++) {
      cx += (hash2(c * 10 + s, 1.1) - 0.5) * 34;
      cy += 8 + hash2(c * 10 + s, 2.2) * 18;
      concCtx.lineTo(cx, cy);
      concBCtx.lineTo(cx, cy);
    }
    concCtx.stroke();
    concBCtx.stroke();
  }

  // 3. Corrugated Shipping Container Albedo (512x512 painted steel ribs + rust streaks + edge wear) + Bump
  const [corrAC, corrACtx] = makeCanvas(512, 512);
  const [corrC, corrCtx] = makeCanvas(512, 512);
  for (let x = 0; x < 512; x++) {
    const wave = Math.sin((x / 512) * Math.PI * 36);
    const bevel = Math.tanh(wave * 2.1);
    const bv = clampByte(128 + bevel * 108);
    corrCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    corrCtx.fillRect(x, 0, 1, 512);

    const shade = clampByte(200 + bevel * 40);
    corrACtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    corrACtx.fillRect(x, 0, 1, 512);
  }
  // Top & bottom welded frame rails + rivet strips
  corrACtx.fillStyle = 'rgba(28, 28, 28, 0.36)';
  corrACtx.fillRect(0, 0, 512, 22);
  corrACtx.fillRect(0, 488, 512, 24);
  corrCtx.fillStyle = '#e0e0e0';
  corrCtx.fillRect(0, 0, 512, 20);
  corrCtx.fillRect(0, 490, 512, 22);
  // Subtle vertical rust streaks, metallic paint chips & weathering
  for (let i = 0; i < 140; i++) {
    const x = hash2(i, 7.1) * 512;
    const y = hash2(i, 2.9) * 512;
    const w = 2 + hash2(i, 4.3) * 14;
    const h = 10 + hash2(i, 8.7) * 76;
    const kind = hash2(i, 6.2);
    corrACtx.fillStyle =
      kind > 0.56
        ? 'rgba(98, 48, 26, 0.32)'
        : kind > 0.28
          ? 'rgba(34, 30, 26, 0.16)'
          : 'rgba(248, 244, 236, 0.18)';
    corrACtx.fillRect(x, y, w, h);
  }
  // Faint military stencil serial code band
  corrACtx.fillStyle = 'rgba(240, 236, 222, 0.36)';
  corrACtx.font = 'bold 26px "Barlow Condensed", sans-serif';
  corrACtx.fillText('BZ-04  22G1', 38, 72);
  const cGrime = corrACtx.createLinearGradient(0, 320, 0, 512);
  cGrime.addColorStop(0, 'rgba(62, 48, 34, 0)');
  cGrime.addColorStop(1, 'rgba(54, 42, 30, 0.52)');
  corrACtx.fillStyle = cGrime;
  corrACtx.fillRect(0, 320, 512, 192);

  // 4. Woven Burlap Sandbag Texture
  const [bagC, bagCtx] = makeCanvas(256, 256);
  const [bagBC, bagBCtx] = makeCanvas(256, 256);
  bagCtx.fillStyle = '#5c4a30';
  bagCtx.fillRect(0, 0, 256, 256);
  bagBCtx.fillStyle = '#505050';
  bagBCtx.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 4; row++) {
    const y0 = row * 64;
    const offset = (row % 2) * 64;
    for (let col = -1; col < 3; col++) {
      const x0 = col * 128 + offset;
      const toneShift = (hash2(row, col + 5) - 0.5) * 18;
      const g = bagCtx.createLinearGradient(0, y0, 0, y0 + 64);
      g.addColorStop(0, `rgb(${94 + toneShift},${76 + toneShift},${48 + toneShift})`);
      g.addColorStop(0.45, `rgb(${156 + toneShift},${130 + toneShift},${88 + toneShift})`);
      g.addColorStop(1, `rgb(${78 + toneShift},${62 + toneShift},${38 + toneShift})`);
      bagCtx.fillStyle = g;
      bagCtx.fillRect(x0 + 3, y0 + 3, 122, 58);

      // Horizontal burlap weave crosshatch
      bagCtx.fillStyle = 'rgba(42, 30, 18, 0.14)';
      for (let wy = y0 + 6; wy < y0 + 58; wy += 6) {
        bagCtx.fillRect(x0 + 5, wy, 118, 1.5);
      }
      for (let wx = x0 + 8; wx < x0 + 120; wx += 8) {
        bagCtx.fillRect(wx, y0 + 5, 1.2, 52);
      }
      bagCtx.strokeStyle = 'rgba(34, 24, 14, 0.78)';
      bagCtx.lineWidth = 4;
      bagCtx.strokeRect(x0 + 3, y0 + 3, 122, 58);

      const bg = bagBCtx.createLinearGradient(0, y0, 0, y0 + 64);
      bg.addColorStop(0, '#282828');
      bg.addColorStop(0.5, '#f2f2f2');
      bg.addColorStop(1, '#282828');
      bagBCtx.fillStyle = bg;
      bagBCtx.fillRect(x0 + 4, y0 + 4, 120, 56);
    }
  }

  // 5. Military Wood Supply Crate with Wood Grain, Framing, Bolts & Stencil
  const [woodC, woodCtx] = makeCanvas(256, 256);
  const [woodBC, woodBCtx] = makeCanvas(256, 256);
  woodCtx.fillStyle = '#715334';
  woodCtx.fillRect(0, 0, 256, 256);
  woodBCtx.fillStyle = '#888888';
  woodBCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 32) {
    const shift = (hash2(y, 1.9) - 0.5) * 16;
    woodCtx.fillStyle = `rgb(${112 + shift},${82 + shift * 0.8},${50 + shift * 0.6})`;
    woodCtx.fillRect(0, y, 256, 30);
    // Fine horizontal wood grain fibers
    for (let f = 0; f < 6; f++) {
      woodCtx.fillStyle = f % 2 === 0 ? 'rgba(42,26,12,0.16)' : 'rgba(186,148,96,0.12)';
      woodCtx.fillRect(0, y + 3 + f * 4.5, 256, 1.5);
    }
    woodCtx.fillStyle = 'rgba(26,17,9,0.68)';
    woodCtx.fillRect(0, y + 30, 256, 2);
    woodBCtx.fillStyle = '#242424';
    woodBCtx.fillRect(0, y + 29, 256, 3);
  }
  // Outer frame + diagonal brace
  woodCtx.strokeStyle = '#4e3922';
  woodCtx.lineWidth = 22;
  woodCtx.strokeRect(11, 11, 234, 234);
  woodCtx.beginPath();
  woodCtx.moveTo(16, 16); woodCtx.lineTo(240, 240);
  woodCtx.stroke();
  woodBCtx.strokeStyle = '#d4d4d4';
  woodBCtx.lineWidth = 22;
  woodBCtx.strokeRect(11, 11, 234, 234);
  // Corner iron brackets & bolts
  woodCtx.fillStyle = '#2c2b29';
  [[10, 10], [226, 10], [10, 226], [226, 226]].forEach(([bx, by]) => {
    woodCtx.fillRect(bx, by, 20, 20);
    woodCtx.fillStyle = '#8b8880';
    woodCtx.beginPath(); woodCtx.arc(bx + 10, by + 10, 3, 0, Math.PI * 2); woodCtx.fill();
    woodCtx.fillStyle = '#2c2b29';
  });
  // Subtle military stencil text
  woodCtx.fillStyle = 'rgba(232, 212, 162, 0.55)';
  woodCtx.font = 'bold 20px sans-serif';
  woodCtx.fillText('5.56 · SUP', 32, 54);

  // 6. Ultra-Crisp 1024×1024 Tactical Helipad Surface (expansion joints, skid burns, stencil markings)
  const [heliC, heliCtx] = makeCanvas(1024, 1024);
  heliCtx.fillStyle = '#383632';
  heliCtx.fillRect(0, 0, 1024, 1024);
  // Subtle concrete slab variance
  const slabGrad = heliCtx.createRadialGradient(512, 512, 60, 512, 512, 540);
  slabGrad.addColorStop(0, 'rgba(72, 68, 60, 0.35)');
  slabGrad.addColorStop(0.65, 'rgba(46, 44, 40, 0.25)');
  slabGrad.addColorStop(1, 'rgba(30, 28, 24, 0.5)');
  heliCtx.fillStyle = slabGrad;
  heliCtx.fillRect(0, 0, 1024, 1024);
  // High-frequency asphalt/concrete aggregate
  for (let i = 0; i < 11000; i++) {
    const x = hash2(i, 6.1) * 1024;
    const y = hash2(i, 2.9) * 1024;
    const sz = hash2(i, 4.7) > 0.72 ? 3 : 2;
    heliCtx.fillStyle = hash2(i, 8.8) > 0.48 ? 'rgba(255,244,222,0.075)' : 'rgba(0,0,0,0.16)';
    heliCtx.fillRect(x, y, sz, sz);
  }
  // Expansion joint grid lines across concrete pad
  heliCtx.strokeStyle = 'rgba(18, 16, 14, 0.5)';
  heliCtx.lineWidth = 4;
  for (const pos of [256, 512, 768]) {
    heliCtx.beginPath();
    heliCtx.moveTo(pos, 0); heliCtx.lineTo(pos, 1024);
    heliCtx.moveTo(0, pos); heliCtx.lineTo(1024, pos);
    heliCtx.stroke();
  }
  // Subtle rotor/exhaust scorch and skid wear streaks
  for (let i = 0; i < 16; i++) {
    const x = 310 + hash2(i, 12.1) * 404;
    const y = 310 + hash2(i, 14.5) * 404;
    heliCtx.strokeStyle = 'rgba(16, 14, 12, 0.22)';
    heliCtx.lineWidth = 5 + hash2(i, 19.3) * 10;
    heliCtx.beginPath();
    heliCtx.moveTo(x - 28, y + (hash2(i, 3.1) - 0.5) * 20);
    heliCtx.lineTo(x + 28, y + (hash2(i, 5.1) - 0.5) * 20);
    heliCtx.stroke();
  }
  // Radial desert sand drift feathering around rim
  const padDrift = heliCtx.createRadialGradient(512, 512, 330, 512, 512, 520);
  padDrift.addColorStop(0, 'rgba(148, 114, 72, 0)');
  padDrift.addColorStop(1, 'rgba(156, 118, 72, 0.48)');
  heliCtx.fillStyle = padDrift;
  heliCtx.fillRect(0, 0, 1024, 1024);
  // Crisp yellow outer perimeter ring & dashed inner safety ticks
  heliCtx.strokeStyle = '#dfb24a';
  heliCtx.lineWidth = 28;
  heliCtx.beginPath();
  heliCtx.arc(512, 512, 412, 0, Math.PI * 2);
  heliCtx.stroke();
  heliCtx.save();
  heliCtx.strokeStyle = 'rgba(232, 212, 162, 0.52)';
  heliCtx.lineWidth = 8;
  heliCtx.setLineDash([28, 32]);
  heliCtx.beginPath();
  heliCtx.arc(512, 512, 366, 0, Math.PI * 2);
  heliCtx.stroke();
  heliCtx.restore();
  // Perimeter amber marker dot highlights
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const lx = 512 + Math.cos(a) * 452;
    const ly = 512 + Math.sin(a) * 452;
    heliCtx.fillStyle = '#ffe18e';
    heliCtx.beginPath();
    heliCtx.arc(lx, ly, 10, 0, Math.PI * 2);
    heliCtx.fill();
  }
  // Sharp bold painted H
  heliCtx.strokeStyle = 'rgba(238, 232, 220, 0.9)';
  heliCtx.lineWidth = 56;
  heliCtx.beginPath();
  heliCtx.moveTo(350, 290); heliCtx.lineTo(350, 734);
  heliCtx.moveTo(674, 290); heliCtx.lineTo(674, 734);
  heliCtx.moveTo(350, 512); heliCtx.lineTo(674, 512);
  heliCtx.stroke();
  // Subtle distressed stencil markings on apron
  heliCtx.fillStyle = 'rgba(226, 200, 128, 0.72)';
  heliCtx.font = 'bold 42px "Barlow Condensed", "Arial Narrow", sans-serif';
  heliCtx.textAlign = 'center';
  heliCtx.fillText('LZ-04  ·  MAX 10T', 512, 836);
  heliCtx.fillText('EXFIL', 512, 214);

  // 7. Weathered Asphalt Compound Road with Tar Cracks, Aggregate Bump & Sand Drift
  const [roadC, roadCtx] = makeCanvas(512, 512);
  const [roadBC, roadBCtx] = makeCanvas(512, 512);
  roadCtx.fillStyle = '#36322e';
  roadCtx.fillRect(0, 0, 512, 512);
  roadBCtx.fillStyle = '#808080';
  roadBCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 7200; i++) {
    const x = hash2(i, 4.7) * 512;
    const y = hash2(i, 9.5) * 512;
    const v = hash2(i, 1.8);
    roadCtx.fillStyle = v > 0.55 ? 'rgba(186,166,136,0.16)' : 'rgba(10,9,8,0.3)';
    roadCtx.fillRect(x, y, 2, 2.5);
    const bv = Math.floor(86 + v * 84);
    roadBCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    roadBCtx.fillRect(x, y, 2, 2);
  }
  // Darker worn tire ruts for realistic road depth
  roadCtx.fillStyle = 'rgba(14, 12, 10, 0.42)';
  roadCtx.fillRect(110, 0, 54, 512);
  roadCtx.fillRect(348, 0, 54, 512);
  // Subtle oil stain patch
  const oil = roadCtx.createRadialGradient(220, 310, 6, 220, 310, 46);
  oil.addColorStop(0, 'rgba(18, 16, 14, 0.32)');
  oil.addColorStop(1, 'rgba(18, 16, 14, 0)');
  roadCtx.fillStyle = oil;
  roadCtx.fillRect(160, 250, 120, 120);
  // Tar cracks
  roadCtx.strokeStyle = 'rgba(20, 18, 16, 0.6)';
  roadCtx.lineWidth = 2;
  roadBCtx.strokeStyle = '#252525';
  roadBCtx.lineWidth = 3;
  for (let c = 0; c < 4; c++) {
    let cx = 90 + hash2(c, 5.1) * 320;
    let cy = hash2(c, 8.3) * 512;
    roadCtx.beginPath(); roadCtx.moveTo(cx, cy);
    roadBCtx.beginPath(); roadBCtx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (hash2(c * 7 + s, 2.2) - 0.5) * 44;
      cy += 24 + hash2(c * 7 + s, 3.8) * 34;
      roadCtx.lineTo(cx, cy);
      roadBCtx.lineTo(cx, cy);
    }
    roadCtx.stroke();
    roadBCtx.stroke();
  }
  // Sand drifted heavily along road shoulders for seamless integration with desert floor
  const leftEdge = roadCtx.createLinearGradient(0, 0, 96, 0);
  leftEdge.addColorStop(0, 'rgba(154, 120, 78, 0.94)');
  leftEdge.addColorStop(0.5, 'rgba(154, 120, 78, 0.42)');
  leftEdge.addColorStop(1, 'rgba(154, 120, 78, 0)');
  roadCtx.fillStyle = leftEdge;
  roadCtx.fillRect(0, 0, 96, 512);
  const rightEdge = roadCtx.createLinearGradient(512, 0, 416, 0);
  rightEdge.addColorStop(0, 'rgba(154, 120, 78, 0.94)');
  rightEdge.addColorStop(0.5, 'rgba(154, 120, 78, 0.42)');
  rightEdge.addColorStop(1, 'rgba(154, 120, 78, 0)');
  roadCtx.fillStyle = rightEdge;
  roadCtx.fillRect(416, 0, 96, 512);
  // Subtle worn edge lines & center dashed tactical strip
  roadCtx.fillStyle = 'rgba(218, 206, 180, 0.25)';
  roadCtx.fillRect(72, 0, 8, 512);
  roadCtx.fillRect(432, 0, 8, 512);
  roadCtx.fillStyle = 'rgba(224, 182, 78, 0.78)';
  for (let y = 24; y < 512; y += 128) {
    roadCtx.fillRect(249, y, 14, 68);
  }

  // 8. Tree Bark (Ringed Date Palm / Gnarled Acacia Bark)
  const [barkC, barkCtx] = makeCanvas(256, 256);
  const [barkBC, barkBCtx] = makeCanvas(256, 256);
  barkCtx.fillStyle = '#5c432c';
  barkCtx.fillRect(0, 0, 256, 256);
  barkBCtx.fillStyle = '#7a7a7a';
  barkBCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 16) {
    const shade = (hash2(y, 3.1) - 0.5) * 20;
    barkCtx.fillStyle = `rgb(${84 + shade},${62 + shade * 0.8},${40 + shade * 0.6})`;
    barkCtx.fillRect(0, y, 256, 13);
    barkCtx.fillStyle = 'rgba(30, 20, 12, 0.62)';
    barkCtx.fillRect(0, y + 13, 256, 3);
    barkBCtx.fillStyle = '#d4d4d4';
    barkBCtx.fillRect(0, y + 2, 256, 9);
    barkBCtx.fillStyle = '#222222';
    barkBCtx.fillRect(0, y + 13, 256, 3);
    // Diamond palm frond scars
    for (let x = ((y / 16) % 2) * 16; x < 256; x += 32) {
      barkCtx.fillStyle = 'rgba(130, 102, 70, 0.35)';
      barkCtx.beginPath();
      barkCtx.moveTo(x + 12, y + 2);
      barkCtx.lineTo(x + 24, y + 7);
      barkCtx.lineTo(x + 12, y + 12);
      barkCtx.lineTo(x, y + 7);
      barkCtx.closePath();
      barkCtx.fill();
    }
  }

  // 9. Palm Frond Alpha-Cutout Blade Texture (crisp serrated leaflets!)
  const [palmC, palmCtx] = makeCanvas(256, 128);
  palmCtx.clearRect(0, 0, 256, 128);
  // Central stem midrib
  palmCtx.strokeStyle = '#6c7538';
  palmCtx.lineWidth = 6;
  palmCtx.beginPath();
  palmCtx.moveTo(0, 64);
  palmCtx.lineTo(246, 64);
  palmCtx.stroke();
  // Individual arching leaflets on both sides
  for (let i = 10; i < 248; i += 8) {
    const t = i / 256;
    const len = Math.sin(Math.pow(t, 0.72) * Math.PI) * 56;
    const gShade = Math.floor(104 + hash2(i, 2.5) * 44 - t * 18);
    const rShade = Math.floor(62 + hash2(i, 4.7) * 32);
    const bShade = Math.floor(34 + hash2(i, 6.1) * 16);
    palmCtx.fillStyle = `rgb(${rShade},${gShade},${bShade})`;
    // Upper leaflet
    palmCtx.beginPath();
    palmCtx.moveTo(i, 64);
    palmCtx.quadraticCurveTo(i + 12, 64 - len * 0.65, i + 26, 64 - len);
    palmCtx.quadraticCurveTo(i + 10, 64 - len * 0.45, i + 6, 64);
    palmCtx.closePath();
    palmCtx.fill();
    // Lower leaflet
    palmCtx.beginPath();
    palmCtx.moveTo(i, 64);
    palmCtx.quadraticCurveTo(i + 12, 64 + len * 0.65, i + 26, 64 + len);
    palmCtx.quadraticCurveTo(i + 10, 64 + len * 0.45, i + 6, 64);
    palmCtx.closePath();
    palmCtx.fill();
  }

  // 10. Painterly Olive / Acacia Leaf Canopy Texture
  const [canC, canCtx] = makeCanvas(256, 256);
  canCtx.fillStyle = '#3f522a';
  canCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 950; i++) {
    const x = hash2(i, 1.7) * 256;
    const y = hash2(i, 9.2) * 256;
    const rx = 5 + hash2(i, 3.1) * 9;
    const ry = 2.5 + hash2(i, 5.4) * 5;
    const v = hash2(i, 8.8);
    canCtx.fillStyle =
      v > 0.72
        ? 'rgba(128, 148, 72, 0.72)'
        : v > 0.35
          ? 'rgba(74, 98, 46, 0.78)'
          : 'rgba(38, 52, 24, 0.78)';
    canCtx.beginPath();
    canCtx.ellipse(x, y, rx, ry, hash2(i, 2.3) * Math.PI, 0, Math.PI * 2);
    canCtx.fill();
  }

  // 11. Realistic Sedimentary Sandstone Mountain / Mesa Albedo + Bump (512x512)
  const [rockC, rockCtx] = makeCanvas(512, 512);
  const [rockBC, rockBCtx] = makeCanvas(512, 512);
  const rockImg = rockCtx.createImageData(512, 512);
  const rockBImg = rockBCtx.createImageData(512, 512);

  for (let y = 0; y < 512; y++) {
    const v = y / 512;
    for (let x = 0; x < 512; x++) {
      const u = x / 512;
      // Geological strata warped by low-frequency folding
      const warp = (fbmTile(u, v, 4, 3) - 0.5) * 0.14;
      const sv = v + warp;
      const macroStrata = Math.sin(sv * Math.PI * 10) * 0.5 + 0.5;
      const midStrata = Math.sin(sv * Math.PI * 26 + 1.4) * 0.5 + 0.5;
      const fineStrata = Math.sin(sv * Math.PI * 62 + 0.7) * 0.5 + 0.5;

      // Craggy vertical erosion fissures carved by rain runoff
      const fissureNoise = fbmTile(u * 2.2, v * 0.45, 8, 3);
      const fissure = Math.pow(Math.abs(fissureNoise * 2 - 1), 0.55);
      const cliffGrain = hash2(x * 1.13, y * 1.07);
      const talus = Math.pow(Math.max(0, (v - 0.62) / 0.38), 1.4);

      const band = macroStrata * 0.5 + midStrata * 0.32 + fineStrata * 0.18;
      // Darker iron-rich slate & desert varnish crevices vs warm terracotta/ochre cliff faces
      const ledgeDark = fineStrata < 0.14 ? 0.55 : 1.0;
      const rockLit = clamp01(band * 0.62 + fissure * 0.28 + cliffGrain * 0.1) * ledgeDark;

      // Rich canyon palette: warm buff highlight, burnt terracotta mid, deep umber shadow
      let r = 82 + rockLit * 104 + (macroStrata - 0.5) * 28;
      let g = 56 + rockLit * 74 + (midStrata - 0.5) * 18;
      let b = 40 + rockLit * 48 + (fineStrata - 0.5) * 10;

      // Dusty ochre talus skirt blending cliffs smoothly into desert sand at base
      r = r * (1 - talus * 0.42) + 172 * (talus * 0.42);
      g = g * (1 - talus * 0.42) + 132 * (talus * 0.42);
      b = b * (1 - talus * 0.42) + 88 * (talus * 0.42);

      // Subtle cool slate desert-varnish shadow along deep vertical crevices
      const varnish = (1 - fissure) * 0.34;
      r = r * (1 - varnish) + 46 * varnish;
      g = g * (1 - varnish) + 40 * varnish;
      b = b * (1 - varnish) + 44 * varnish;

      const idx = (y * 512 + x) * 4;
      rockImg.data[idx] = clampByte(r);
      rockImg.data[idx + 1] = clampByte(g);
      rockImg.data[idx + 2] = clampByte(b);
      rockImg.data[idx + 3] = 255;

      const bumpH = clampByte(
        (band * 0.52 + fissure * 0.36 + cliffGrain * 0.12) * ledgeDark * 255
      );
      rockBImg.data[idx] = bumpH;
      rockBImg.data[idx + 1] = bumpH;
      rockBImg.data[idx + 2] = bumpH;
      rockBImg.data[idx + 3] = 255;
    }
  }
  rockCtx.putImageData(rockImg, 0, 0);
  rockBCtx.putImageData(rockBImg, 0, 0);

  // Sharp vertical erosion cracks & horizontal rock overhang ledges
  for (let i = 0; i < 42; i++) {
    let cx = hash2(i, 2.7) * 512;
    let cy = hash2(i, 7.3) * 180;
    const len = 12 + Math.floor(hash2(i, 4.9) * 18);
    rockCtx.strokeStyle = 'rgba(28, 18, 14, 0.38)';
    rockCtx.lineWidth = 1.4 + hash2(i, 9.1) * 2.4;
    rockBCtx.strokeStyle = '#181818';
    rockBCtx.lineWidth = 2.5 + hash2(i, 9.1) * 3;
    rockCtx.beginPath();
    rockBCtx.beginPath();
    rockCtx.moveTo(cx, cy);
    rockBCtx.moveTo(cx, cy);
    for (let s = 0; s < len; s++) {
      cx += (hash2(i * 17 + s, 1.3) - 0.5) * 14;
      cy += 10 + hash2(i * 17 + s, 6.1) * 14;
      rockCtx.lineTo(cx, cy);
      rockBCtx.lineTo(cx, cy);
    }
    rockCtx.stroke();
    rockBCtx.stroke();
  }
  for (let i = 0; i < 2000; i++) {
    const x = hash2(i, 1.4) * 512;
    const y = hash2(i, 5.7) * 512;
    const bright = hash2(i, 3.3) > 0.48;
    rockCtx.fillStyle = bright ? 'rgba(232,196,152,0.16)' : 'rgba(38,24,18,0.22)';
    rockCtx.fillRect(x, y, 4 + hash2(i, 8.1) * 14, 2 + hash2(i, 2.2) * 2);
    rockBCtx.fillStyle = bright ? 'rgba(235,235,235,0.25)' : 'rgba(32,32,32,0.28)';
    rockBCtx.fillRect(x, y, 4 + hash2(i, 8.1) * 14, 2);
  }

  // 12. High-Res Tactical Ripstop Fabric Bump (256px) + Multi-Scale Digital/MultiCam Uniforms (512px)
  const [fabBC, fabBCtx] = makeCanvas(256, 256);
  fabBCtx.fillStyle = '#808080';
  fabBCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 256; i += 4) {
    fabBCtx.fillStyle = 'rgba(225,225,225,0.28)';
    fabBCtx.fillRect(0, i, 256, 1);
    fabBCtx.fillRect(i, 0, 1, 256);
    fabBCtx.fillStyle = 'rgba(50,50,50,0.32)';
    fabBCtx.fillRect(0, i + 2, 256, 1);
    fabBCtx.fillRect(i + 2, 0, 1, 256);
  }
  for (let i = 0; i < 1600; i++) {
    const x = hash2(i, 1.7) * 256;
    const y = hash2(i, 3.3) * 256;
    fabBCtx.fillStyle = hash2(i, 6.2) > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.14)';
    fabBCtx.fillRect(x, y, 2, 2);
  }

  const [uPlayC, uPlayCtx] = makeCanvas(512, 512);
  uPlayCtx.fillStyle = '#344031'; // Deep tactical ranger olive drab
  uPlayCtx.fillRect(0, 0, 512, 512);
  // Broad organic base camo blotches
  for (let i = 0; i < 150; i++) {
    const x = hash2(i, 2.2) * 512;
    const y = hash2(i, 5.5) * 512;
    const w = 24 + hash2(i, 7.1) * 76;
    const h = 14 + hash2(i, 3.8) * 44;
    const t = hash2(i, 9.3);
    uPlayCtx.fillStyle =
      t > 0.68 ? 'rgba(104, 114, 78, 0.56)' : t > 0.34 ? 'rgba(26, 33, 22, 0.64)' : 'rgba(136, 122, 86, 0.44)';
    uPlayCtx.beginPath();
    uPlayCtx.ellipse(x, y, w * 0.5, h * 0.5, hash2(i, 4.4) * Math.PI, 0, Math.PI * 2);
    uPlayCtx.fill();
  }
  // Fine MultiCam micro-flecks & tactical stitch grain
  for (let i = 0; i < 520; i++) {
    const x = hash2(i + 900, 1.4) * 512;
    const y = hash2(i + 900, 8.7) * 512;
    const s = 3 + hash2(i + 900, 4.2) * 9;
    const t = hash2(i + 900, 6.1);
    uPlayCtx.fillStyle = t > 0.6 ? 'rgba(164, 152, 114, 0.38)' : 'rgba(18, 22, 16, 0.42)';
    uPlayCtx.fillRect(x, y, s * 1.4, s * 0.7);
  }
  // Subtle woven fabric cross-grain for close-up crispness
  uPlayCtx.fillStyle = 'rgba(0,0,0,0.06)';
  for (let i = 0; i < 512; i += 4) uPlayCtx.fillRect(0, i, 512, 1);

  const [uEnemyC, uEnemyCtx] = makeCanvas(512, 512);
  uEnemyCtx.fillStyle = '#856c4e'; // Richer desert militia khaki camo
  uEnemyCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 150; i++) {
    const x = hash2(i, 8.2) * 512;
    const y = hash2(i, 1.5) * 512;
    const w = 24 + hash2(i, 3.1) * 72;
    const h = 14 + hash2(i, 6.8) * 42;
    const t = hash2(i, 4.3);
    uEnemyCtx.fillStyle =
      t > 0.64 ? 'rgba(182, 156, 118, 0.54)' : t > 0.28 ? 'rgba(68, 48, 30, 0.58)' : 'rgba(112, 90, 58, 0.46)';
    uEnemyCtx.beginPath();
    uEnemyCtx.ellipse(x, y, w * 0.5, h * 0.5, hash2(i, 7.4) * Math.PI, 0, Math.PI * 2);
    uEnemyCtx.fill();
  }
  for (let i = 0; i < 420; i++) {
    const x = hash2(i + 400, 3.1) * 512;
    const y = hash2(i + 400, 7.2) * 512;
    const s = 3 + hash2(i + 400, 5.5) * 8;
    uEnemyCtx.fillStyle = hash2(i + 400, 2.9) > 0.55 ? 'rgba(206, 182, 140, 0.34)' : 'rgba(54, 38, 22, 0.38)';
    uEnemyCtx.fillRect(x, y, s * 1.4, s * 0.7);
  }
  uEnemyCtx.fillStyle = 'rgba(0,0,0,0.06)';
  for (let i = 0; i < 512; i += 4) uEnemyCtx.fillRect(0, i, 512, 1);

  // 13. Camouflage Canopy Netting (perforated olive/tan cutout mesh)
  const [netC, netCtx] = makeCanvas(256, 256);
  netCtx.fillStyle = '#6c6548';
  netCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 90; i++) {
    const x = hash2(i, 3.7) * 256;
    const y = hash2(i, 9.1) * 256;
    const s = 14 + hash2(i, 5.2) * 28;
    const v = hash2(i, 2.8);
    netCtx.fillStyle = v > 0.65 ? '#8d7b54' : v > 0.32 ? '#4d5239' : '#3a3b2a';
    netCtx.beginPath();
    netCtx.ellipse(x, y, s * 0.7, s * 0.45, v * Math.PI, 0, Math.PI * 2);
    netCtx.fill();
  }
  netCtx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 160; i++) {
    const x = hash2(i + 40, 1.9) * 256;
    const y = hash2(i + 40, 7.4) * 256;
    netCtx.beginPath();
    netCtx.ellipse(x, y, 5 + hash2(i, 6.6) * 6, 3 + hash2(i, 2.1) * 3, hash2(i, 8.9) * Math.PI, 0, Math.PI * 2);
    netCtx.fill();
  }
  netCtx.globalCompositeOperation = 'source-over';

  // 14. Compound Gate Hazard Sign ("SECTOR 04 · RESTRICTED COMPOUND")
  const [signC, signCtx] = makeCanvas(1024, 128);
  signCtx.fillStyle = '#20201f';
  signCtx.fillRect(0, 0, 1024, 128);
  signCtx.fillStyle = '#d4a33b';
  signCtx.fillRect(0, 96, 1024, 32);
  signCtx.fillStyle = '#1d1d1c';
  for (let x = -40; x < 1080; x += 64) {
    signCtx.beginPath();
    signCtx.moveTo(x, 128);
    signCtx.lineTo(x + 28, 128);
    signCtx.lineTo(x + 52, 96);
    signCtx.lineTo(x + 24, 96);
    signCtx.closePath();
    signCtx.fill();
  }
  // Subtle weathering grit across sign
  for (let i = 0; i < 320; i++) {
    signCtx.fillStyle = hash2(i, 2.1) > 0.5 ? 'rgba(130,90,48,0.16)' : 'rgba(255,240,210,0.06)';
    signCtx.fillRect(hash2(i, 1.1) * 1024, hash2(i, 7.3) * 128, 4 + hash2(i, 5.2) * 10, 2);
  }
  signCtx.strokeStyle = 'rgba(212, 163, 59, 0.55)';
  signCtx.lineWidth = 4;
  signCtx.strokeRect(4, 4, 1016, 120);
  // Corner rivets
  signCtx.fillStyle = '#8b8578';
  [[18, 18], [1006, 18], [18, 82], [1006, 82]].forEach(([rx, ry]) => {
    signCtx.beginPath(); signCtx.arc(rx, ry, 4.5, 0, Math.PI * 2); signCtx.fill();
  });
  signCtx.fillStyle = '#ece3d2';
  signCtx.font = 'bold 44px "Barlow Condensed", "Arial Narrow", sans-serif';
  signCtx.textAlign = 'center';
  signCtx.textBaseline = 'middle';
  signCtx.fillText('SECTOR 04  ·  RESTRICTED COMPOUND', 512, 52, 940);

  // 15. Soft Radial Contact Shadow Disc
  const [shC, shCtx] = makeCanvas(128, 128);
  const sGrad = shCtx.createRadialGradient(64, 64, 8, 64, 64, 62);
  sGrad.addColorStop(0, 'rgba(14, 11, 8, 0.84)');
  sGrad.addColorStop(0.55, 'rgba(14, 11, 8, 0.4)');
  sGrad.addColorStop(1, 'rgba(14, 11, 8, 0)');
  shCtx.fillStyle = sGrad;
  shCtx.fillRect(0, 0, 128, 128);

  const sandAlbedo = configureTex(sandC, true, aniso, 26, 26);
  const sandBump = configureTex(sandBC, false, aniso, 26, 26);
  const sandNormal = configureTex(heightCanvasToNormalCanvas(sandBC, 2.4), false, aniso, 26, 26);
  const concreteAlbedo = configureTex(concC, true, aniso, 2, 1);
  const concreteBump = configureTex(concBC, false, aniso, 2, 1);
  const concreteNormal = configureTex(heightCanvasToNormalCanvas(concBC, 2.8), false, aniso, 2, 1);
  const corrugatedAlbedo = configureTex(corrAC, true, aniso, 2, 1);
  const corrugatedBump = configureTex(corrC, false, aniso, 2, 1);
  const corrugatedNormal = configureTex(heightCanvasToNormalCanvas(corrC, 3.2), false, aniso, 2, 1);
  const sandbagAlbedo = configureTex(bagC, true, aniso, 2, 1);
  const sandbagBump = configureTex(bagBC, false, aniso, 2, 1);
  const sandbagNormal = configureTex(heightCanvasToNormalCanvas(bagBC, 3.0), false, aniso, 2, 1);
  const woodAlbedo = configureTex(woodC, true, aniso, 1, 1);
  const woodBump = configureTex(woodBC, false, aniso, 1, 1);
  const woodNormal = configureTex(heightCanvasToNormalCanvas(woodBC, 2.6), false, aniso, 1, 1);
  const helipadAlbedo = configureTex(heliC, true, aniso, 1, 1);
  const roadAlbedo = configureTex(roadC, true, aniso, 1, 5);
  const roadBump = configureTex(roadBC, false, aniso, 1, 5);
  const roadNormal = configureTex(heightCanvasToNormalCanvas(roadBC, 2.4), false, aniso, 1, 5);
  const barkAlbedo = configureTex(barkC, true, aniso, 1, 2.5);
  const barkBump = configureTex(barkBC, false, aniso, 1, 2.5);
  const palmFrondAlbedo = configureTex(palmC, true, aniso, 1, 1);
  palmFrondAlbedo.wrapS = THREE.ClampToEdgeWrapping;
  palmFrondAlbedo.wrapT = THREE.ClampToEdgeWrapping;
  const canopyAlbedo = configureTex(canC, true, aniso, 2, 2);
  const rockAlbedo = configureTex(rockC, true, aniso, 2, 1);
  const rockBump = configureTex(rockBC, false, aniso, 2, 1);
  const rockNormal = configureTex(heightCanvasToNormalCanvas(rockBC, 3.8), false, aniso, 2, 1);
  const fabricBump = configureTex(fabBC, false, aniso, 2, 2);
  const fabricNormal = configureTex(heightCanvasToNormalCanvas(fabBC, 2.0), false, aniso, 2, 2);
  const uniformPlayerAlbedo = configureTex(uPlayC, true, aniso, 1, 1);
  const uniformEnemyAlbedo = configureTex(uEnemyC, true, aniso, 1, 1);
  const camoNetAlbedo = configureTex(netC, true, aniso, 2, 2);
  const gateSignAlbedo = configureTex(signC, true, aniso, 1, 1);
  gateSignAlbedo.wrapS = THREE.ClampToEdgeWrapping;
  gateSignAlbedo.wrapT = THREE.ClampToEdgeWrapping;
  const contactShadow = configureTex(shC, true, 1, 1, 1);
  contactShadow.wrapS = THREE.ClampToEdgeWrapping;
  contactShadow.wrapT = THREE.ClampToEdgeWrapping;

  const all = [
    sandAlbedo,
    sandBump,
    sandNormal,
    concreteAlbedo,
    concreteBump,
    concreteNormal,
    corrugatedAlbedo,
    corrugatedBump,
    corrugatedNormal,
    sandbagAlbedo,
    sandbagBump,
    sandbagNormal,
    woodAlbedo,
    woodBump,
    woodNormal,
    helipadAlbedo,
    roadAlbedo,
    roadBump,
    roadNormal,
    barkAlbedo,
    barkBump,
    palmFrondAlbedo,
    canopyAlbedo,
    rockAlbedo,
    rockBump,
    rockNormal,
    fabricBump,
    fabricNormal,
    uniformPlayerAlbedo,
    uniformEnemyAlbedo,
    camoNetAlbedo,
    gateSignAlbedo,
    contactShadow,
  ];

  return {
    sandAlbedo,
    sandBump,
    sandNormal,
    concreteAlbedo,
    concreteBump,
    concreteNormal,
    corrugatedAlbedo,
    corrugatedBump,
    corrugatedNormal,
    sandbagAlbedo,
    sandbagBump,
    sandbagNormal,
    woodAlbedo,
    woodBump,
    woodNormal,
    helipadAlbedo,
    roadAlbedo,
    roadBump,
    roadNormal,
    barkAlbedo,
    barkBump,
    palmFrondAlbedo,
    canopyAlbedo,
    rockAlbedo,
    rockBump,
    rockNormal,
    fabricBump,
    fabricNormal,
    uniformPlayerAlbedo,
    uniformEnemyAlbedo,
    camoNetAlbedo,
    gateSignAlbedo,
    contactShadow,
    dispose: () => all.forEach((t) => t.dispose()),
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.floor(v);
}

/**
 * Generates crisp 512×512 riveted military gunship armor panel albedo, bump, normal & roughness maps
 * for the MH-60 extraction helicopter close-up shots.
 */
export function createAircraftHullTextures(): {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const [alC, alCtx] = makeCanvas(512, 512);
  const [bmC, bmCtx] = makeCanvas(512, 512);
  const [rgC, rgCtx] = makeCanvas(512, 512);
  alCtx.fillStyle = '#474d44';
  alCtx.fillRect(0, 0, 512, 512);
  bmCtx.fillStyle = '#808080';
  bmCtx.fillRect(0, 0, 512, 512);
  rgCtx.fillStyle = '#7c7c7c'; // ~0.48 base satin olive armor roughness
  rgCtx.fillRect(0, 0, 512, 512);

  // Subtle brushed aluminum grain & sun-bleached olive paint modulation
  for (let i = 0; i < 6500; i++) {
    const x = hash2(i, 3.1) * 512;
    const y = hash2(i, 8.4) * 512;
    const w = 4 + hash2(i, 1.9) * 18;
    alCtx.fillStyle = hash2(i, 5.7) > 0.5 ? 'rgba(115, 122, 102, 0.08)' : 'rgba(20, 22, 18, 0.09)';
    alCtx.fillRect(x, y, w, 1.5);
  }

  // Armor panel grid with slight tonal variance between sheet metal plates
  const cols = [0, 128, 280, 384, 512];
  const rows = [0, 128, 256, 360, 512];
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < cols.length - 1; c++) {
      const x = cols[c];
      const y = rows[r];
      const w = cols[c + 1] - x;
      const h = rows[r + 1] - y;
      const shade = hash2(r * 13 + c, 4.9);
      alCtx.fillStyle =
        shade > 0.55 ? 'rgba(112, 118, 98, 0.14)' : 'rgba(22, 24, 20, 0.14)';
      alCtx.fillRect(x + 2, y + 2, w - 4, h - 4);

      // Subtle exhaust/oil streak below horizontal seams
      const g = alCtx.createLinearGradient(0, y, 0, y + 30);
      g.addColorStop(0, 'rgba(18, 16, 14, 0.24)');
      g.addColorStop(1, 'rgba(18, 16, 14, 0)');
      alCtx.fillStyle = g;
      alCtx.fillRect(x, y, w, 30);

      // Panel seam groove & panel-to-panel roughness variation (satin vs weathered matte)
      const rgVal = Math.floor(106 + shade * 68);
      rgCtx.fillStyle = `rgb(${rgVal},${rgVal},${rgVal})`;
      rgCtx.fillRect(x + 2, y + 2, w - 4, h - 4);
      rgCtx.strokeStyle = '#c8c8c8'; // Matte dark oil-trapped seam crease
      rgCtx.lineWidth = 3;
      rgCtx.strokeRect(x, y, w, h);

      alCtx.strokeStyle = 'rgba(14, 16, 14, 0.72)';
      alCtx.lineWidth = 2;
      alCtx.strokeRect(x, y, w, h);
      alCtx.strokeStyle = 'rgba(155, 162, 142, 0.22)';
      alCtx.lineWidth = 1;
      alCtx.strokeRect(x + 2, y + 2, w - 4, h - 4);

      bmCtx.strokeStyle = '#383838';
      bmCtx.lineWidth = 3;
      bmCtx.strokeRect(x, y, w, h);

      // Crisp aircraft flush rivets lining every panel perimeter
      for (let rx = x + 10; rx < x + w - 8; rx += 14) {
        for (const ry of [y + 7, y + h - 7]) {
          alCtx.fillStyle = 'rgba(22, 24, 22, 0.52)';
          alCtx.beginPath(); alCtx.arc(rx, ry, 1.5, 0, Math.PI * 2); alCtx.fill();
          bmCtx.fillStyle = '#c8c8c8';
          bmCtx.beginPath(); bmCtx.arc(rx, ry, 1.6, 0, Math.PI * 2); bmCtx.fill();
        }
      }
      for (let ry = y + 18; ry < y + h - 12; ry += 14) {
        for (const rx of [x + 7, x + w - 7]) {
          alCtx.fillStyle = 'rgba(22, 24, 22, 0.52)';
          alCtx.beginPath(); alCtx.arc(rx, ry, 1.5, 0, Math.PI * 2); alCtx.fill();
          bmCtx.fillStyle = '#c8c8c8';
          bmCtx.beginPath(); bmCtx.arc(rx, ry, 1.6, 0, Math.PI * 2); bmCtx.fill();
        }
      }
    }
  }

  // Subtle tactical maintenance stencil
  alCtx.fillStyle = 'rgba(224, 198, 128, 0.65)';
  alCtx.font = 'bold 12px monospace';
  alCtx.fillText('NO STEP · DANGER ROTOR', 138, 118);
  alCtx.fillText('EXFIL-04', 292, 248);

  const albedo = configureTex(alC, true, 16, 1.5, 1.5);
  const bump = configureTex(bmC, false, 16, 1.5, 1.5);
  const normal = configureTex(heightCanvasToNormalCanvas(bmC, 3.2), false, 16, 1.5, 1.5);
  const roughness = configureTex(rgC, false, 16, 1.5, 1.5);
  return { albedo, bump, normal, roughness };
}

/**
 * Generates crisp helical braided nylon/hemp cordage texture & tangent normal map for the fast-rope close-up.
 */
export function createBraidedRopeTexture(): {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  const [c, ctx] = makeCanvas(128, 256);
  const [b, bCtx] = makeCanvas(128, 256);
  ctx.fillStyle = '#6c5a3e';
  ctx.fillRect(0, 0, 128, 256);
  bCtx.fillStyle = '#666666';
  bCtx.fillRect(0, 0, 128, 256);

  // Diagonal woven helical strands
  for (let y = -128; y < 384; y += 16) {
    ctx.strokeStyle = 'rgba(148, 128, 92, 0.72)';
    ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(128, y + 64); ctx.stroke();

    ctx.strokeStyle = 'rgba(46, 36, 22, 0.56)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, y + 6); ctx.lineTo(128, y + 70); ctx.stroke();

    ctx.strokeStyle = 'rgba(128, 108, 76, 0.45)';
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(128, y); ctx.lineTo(0, y + 64); ctx.stroke();

    bCtx.strokeStyle = '#d8d8d8';
    bCtx.lineWidth = 7;
    bCtx.beginPath(); bCtx.moveTo(0, y); bCtx.lineTo(128, y + 64); bCtx.stroke();
    bCtx.strokeStyle = '#282828';
    bCtx.lineWidth = 3;
    bCtx.beginPath(); bCtx.moveTo(0, y + 6); bCtx.lineTo(128, y + 70); bCtx.stroke();
  }

  const albedo = configureTex(c, true, 16, 1, 2.2);
  const bump = configureTex(b, false, 16, 1, 2.2);
  const normal = configureTex(heightCanvasToNormalCanvas(b, 3.6), false, 16, 1, 2.2);
  return { albedo, bump, normal };
}

/**
 * Generates a crisp radial bullet-hole & scorch impact decal texture with dusty spall halo.
 */
export function createBulletDecalTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(64, 64);
  ctx.clearRect(0, 0, 64, 64);
  const outer = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  outer.addColorStop(0.0, 'rgba(12, 10, 8, 0.96)');
  outer.addColorStop(0.28, 'rgba(26, 22, 18, 0.85)');
  outer.addColorStop(0.55, 'rgba(84, 72, 56, 0.36)');
  outer.addColorStop(1.0, 'rgba(84, 72, 56, 0.0)');
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, 64, 64);
  // Subtle micro fracture rays
  ctx.strokeStyle = 'rgba(18, 15, 12, 0.65)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.25;
    ctx.beginPath();
    ctx.moveTo(32 + Math.cos(a) * 6, 32 + Math.sin(a) * 6);
    ctx.lineTo(32 + Math.cos(a) * 20, 32 + Math.sin(a) * 20);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Generates a soft billowy layered desert dust puff sprite texture for rotor wash & explosions.
 */
export function createDustPuffTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.clearRect(0, 0, 128, 128);
  const lobes = [
    { x: 64, y: 64, r: 54, a: 0.42 },
    { x: 46, y: 56, r: 34, a: 0.30 },
    { x: 82, y: 58, r: 36, a: 0.28 },
    { x: 58, y: 78, r: 32, a: 0.24 },
  ];
  for (const lb of lobes) {
    const g = ctx.createRadialGradient(lb.x, lb.y, 4, lb.x, lb.y, lb.r);
    g.addColorStop(0.0, `rgba(222, 184, 128, ${lb.a})`);
    g.addColorStop(0.55, `rgba(196, 154, 102, ${lb.a * 0.55})`);
    g.addColorStop(1.0, 'rgba(176, 134, 86, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(lb.x, lb.y, lb.r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}
