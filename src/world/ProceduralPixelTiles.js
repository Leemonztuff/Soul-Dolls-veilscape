// Procedural seed-driven pixel-art PBR tile synthesizer (Albedo + Normal + Roughness + Height).
//
// Every tile is generated on a wrapping toroidal N×N integer grid (default 64×64)
// using the SoulDolls - Veilspire Brand Kit palette, Bayer 4×4 ordered dithering,
// toroidal Voronoi cells, and staggered masonry courses — zero external image files
// and ~64× less VRAM than global baked atlases.

import * as THREE from 'three';
import { PIXEL_BIOME_RAMPS, quantizeRampColor } from './PixelArtPalette.js';

const BAYER_4X4 = [
  [ 0,  8,  2, 10],
  [12,  4, 14,  6],
  [ 3, 11,  1,  9],
  [15,  7, 13,  5],
];

function bayerOffset(x, y) {
  return (BAYER_4X4[y & 3][x & 3] / 15) - 0.5;
}

export function hash2D(ix, iy, seed = 11) {
  let h = Math.imul(seed | 0, 0x9e3779b1);
  h ^= Math.imul(ix | 0, 0x85ebca6b);
  h ^= Math.imul(iy | 0, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 0xffffffff;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

export function periodicNoise(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const wx0 = ((x0 % period) + period) % period;
  const wy0 = ((y0 % period) + period) % period;
  const wx1 = (wx0 + 1) % period;
  const wy1 = (wy0 + 1) % period;

  const a = hash2D(wx0, wy0, seed);
  const b = hash2D(wx1, wy0, seed);
  const c = hash2D(wx0, wy1, seed);
  const d = hash2D(wx1, wy1, seed);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}

export function periodicFbm(u, v, basePeriod = 4, octaves = 3, seed = 11) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += periodicNoise(u, v, p, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / Math.max(1e-5, norm);
}

function periodicVoronoi(u, v, cells, seed, jitter = 0.82) {
  const gx = u * cells;
  const gy = v * cells;
  const cx = Math.floor(gx);
  const cy = Math.floor(gy);
  let d1 = 99;
  let d2 = 99;
  let bestId = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx;
      const ny = cy + dy;
      const wx = ((nx % cells) + cells) % cells;
      const wy = ((ny % cells) + cells) % cells;
      const ox = 0.5 + (hash2D(wx, wy, seed + 13) - 0.5) * jitter;
      const oy = 0.5 + (hash2D(wx, wy, seed + 37) - 0.5) * jitter;
      const px = nx + ox - gx;
      const py = ny + oy - gy;
      const d = Math.hypot(px, py);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        bestId = hash2D(wx, wy, seed + 71);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return { d1, d2, edge: d2 - d1, id: bestId };
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Generates height [0..1], tone [0..1], roughness [0..1], and optional accent
 * mask per pixel for a named biome or architectural material.
 */
function evaluatePixelCell(kind, x, y, size, seed) {
  const u = (x + 0.5) / size;
  const v = (y + 0.5) / size;
  const hRand = hash2D(x, y, seed + 409);

  if (kind === 'castleWall') {
    // Staggered medieval ashlar masonry courses (4 or 8 courses per tile)
    const courses = size >= 96 ? 8 : 6;
    const rowF = v * courses;
    const row = Math.floor(rowF);
    const fy = rowF - row;
    const bricksInRow = (row % 2 === 0) ? 4 : 3;
    const offset = (row % 2) * 0.37 + hash2D(row, 0, seed + 5) * 0.25;
    const colF = (u + offset) * bricksInRow;
    const col = Math.floor(colF) % bricksInRow;
    const fx = colF - Math.floor(colF);

    const mortarY = Math.min(fy, 1 - fy) * (size / courses);
    const mortarX = Math.min(fx, 1 - fx) * (size / bricksInRow);
    const mortarDist = Math.min(mortarX, mortarY);

    const blockId = hash2D(col, row, seed + 29);
    const grain = periodicFbm(u, v, 8, 3, seed + 17);

    if (mortarDist < 1.05) {
      return { height: 0.06, tone: 0.08 + grain * 0.08, roughness: 0.96, accent: 0 };
    }
    const bevelTop = fy < 0.24 ? 0.14 : 0;
    const bevelBot = fy > 0.82 ? -0.14 : 0;
    const bevelSide = (fx < 0.12 ? 0.06 : (fx > 0.88 ? -0.08 : 0));
    const blockShade = 0.42 + blockId * 0.30 + grain * 0.18 + bevelTop + bevelBot + bevelSide;
    const accent = (blockId > 0.91 && fy > 0.3 && fy < 0.7 && hRand > 0.75) ? 0.38 : 0;
    return {
      height: clamp01(0.45 + blockId * 0.25 + grain * 0.22 + (mortarDist < 2.2 ? -0.1 : 0.08)),
      tone: clamp01(blockShade),
      roughness: clamp01(0.68 + (1 - blockId) * 0.14 + (1 - grain) * 0.1),
      accent,
    };
  }

  if (kind === 'castleCourtyard') {
    // Interlocking royal flagstones + corner trim cobbles
    const vor = periodicVoronoi(u, v, 5, seed + 61, 0.55);
    const grain = periodicFbm(u, v, 8, 3, seed + 93);
    const pxEdge = vor.edge * (size / 5);
    if (pxEdge < 1.15) {
      return { height: 0.08, tone: 0.10 + grain * 0.08, roughness: 0.94, accent: 0 };
    }
    const bevel = pxEdge < 2.2 ? 0.10 : 0.0;
    const face = 0.44 + vor.id * 0.30 + grain * 0.18 + bevel;
    const goldInlay = (vor.id > 0.86 && pxEdge > 2.2 && pxEdge < 3.2 && hRand > 0.5) ? 0.55 : 0;
    return {
      height: clamp01(0.50 + vor.id * 0.22 + grain * 0.18 + (pxEdge < 2.2 ? -0.06 : 0.08)),
      tone: clamp01(face),
      roughness: clamp01(0.56 + (1 - vor.id) * 0.18 + (pxEdge < 2.2 ? 0.12 : 0)),
      accent: goldInlay,
    };
  }

  if (kind === 'woodPlank') {
    const planks = 4;
    const rowF = v * planks;
    const row = Math.floor(rowF);
    const fy = rowF - row;
    const shift = (row % 2) * 0.5 + hash2D(row, 3, seed + 12) * 0.15;
    const colF = (u + shift) * 2;
    const col = Math.floor(colF) % 2;
    const fx = colF - Math.floor(colF);
    const seamY = Math.min(fy, 1 - fy) * (size / planks);
    const seamX = Math.min(fx, 1 - fx) * (size / 2);
    const plankId = hash2D(col, row, seed + 41);
    const woodGrain = Math.sin((v * 28 + periodicNoise(u, v, 4, seed) * 2.5) * Math.PI) * 0.5 + 0.5;

    if (seamY < 0.9 || seamX < 0.9) {
      return { height: 0.1, tone: 0.12, roughness: 0.92, accent: 0 };
    }
    // Iron nails near plank ends
    const nail = (Math.abs(fx - 0.1) < 0.045 || Math.abs(fx - 0.9) < 0.045) &&
      (Math.abs(fy - 0.25) < 0.07 || Math.abs(fy - 0.75) < 0.07);
    if (nail) {
      return { height: 0.92, tone: 0.22, roughness: 0.35, accent: 0.65 };
    }
    return {
      height: clamp01(0.45 + woodGrain * 0.25 + plankId * 0.2),
      tone: clamp01(0.36 + plankId * 0.28 + woodGrain * 0.24),
      roughness: clamp01(0.64 + (1 - woodGrain) * 0.18),
      accent: 0,
    };
  }

  if (kind === 'grass') {
    const n1 = periodicFbm(u, v, 4, 3, seed + 11);
    // Crisp 1px-wide, 2-3px-tall pixel grass blades on integer cell grid
    const tuftX = Math.floor(x / 3);
    const tuftY = Math.floor(y / 3);
    const hasTuft = hash2D(tuftX, tuftY, seed + 201) > 0.56;
    const bladeOffset = (y % 3 === 0 || (x % 2 === 0 && y % 3 === 1));
    const tuftBoost = (hasTuft && bladeOffset) ? 0.22 : 0;
    const flower = hash2D(x >> 1, y >> 1, seed + 999) > 0.985 && (x & 1) === 0 && (y & 1) === 0;
    return {
      height: clamp01(0.35 + n1 * 0.35 + tuftBoost),
      tone: clamp01(0.30 + n1 * 0.48 + tuftBoost),
      roughness: clamp01(0.84 - tuftBoost * 0.25),
      accent: flower ? 0.92 : 0,
    };
  }

  if (kind === 'magical') {
    const n1 = periodicFbm(u, v, 4, 3, seed + 303);
    const vor = periodicVoronoi(u, v, 4, seed + 311, 0.75);
    const mossVein = vor.edge < 0.11 ? 0.26 : 0;
    const pixieSpeck = hash2D(x, y, seed + 333) > 0.988;
    return {
      height: clamp01(0.30 + n1 * 0.4 + mossVein),
      tone: clamp01(0.24 + n1 * 0.45 + mossVein + (pixieSpeck ? 0.35 : 0)),
      roughness: clamp01(0.76 - mossVein * 0.6 - (pixieSpeck ? 0.4 : 0)),
      accent: pixieSpeck ? 0.95 : (vor.edge < 0.06 ? 0.35 : 0),
    };
  }

  if (kind === 'road') {
    const vor = periodicVoronoi(u, v, 6, seed + 501, 0.72);
    const grit = periodicFbm(u, v, 8, 3, seed + 509);
    const pebble = vor.d1 < 0.34 && vor.id > 0.42;
    const pebbleBump = pebble ? (0.34 - vor.d1) * 1.4 : 0;
    return {
      height: clamp01(0.28 + grit * 0.25 + pebbleBump),
      tone: clamp01(0.28 + grit * 0.34 + (pebble ? 0.24 + vor.id * 0.14 : 0)),
      roughness: clamp01(pebble ? 0.68 : 0.92),
      accent: (pebble && vor.id > 0.92) ? 0.45 : 0,
    };
  }

  if (kind === 'rock') {
    const vor = periodicVoronoi(u, v, 4, seed + 601, 0.85);
    const strata = periodicFbm(u, v * 1.8, 6, 3, seed + 613);
    const crack = vor.edge < 0.085;
    if (crack) {
      return { height: 0.08, tone: 0.10, roughness: 0.96, accent: 0 };
    }
    const facet = vor.id * 0.35 + strata * 0.45;
    return {
      height: clamp01(0.35 + facet + vor.edge * 0.3),
      tone: clamp01(0.26 + facet + (vor.edge < 0.15 ? 0.14 : 0)),
      roughness: clamp01(0.74 + (1 - strata) * 0.18),
      accent: (vor.id > 0.88 && strata > 0.68) ? 0.35 : 0,
    };
  }

  if (kind === 'sand') {
    const warp = periodicFbm(u, v, 4, 2, seed + 701);
    const ripple = Math.sin((u * 6 + v * 4 + warp * 1.35) * Math.PI * 2) * 0.5 + 0.5;
    const grain = (hRand - 0.5) * 0.12;
    return {
      height: clamp01(0.32 + ripple * 0.48 + grain),
      tone: clamp01(0.34 + ripple * 0.44 + grain),
      roughness: clamp01(0.86 - ripple * 0.12),
      accent: hRand > 0.992 ? 0.85 : 0,
    };
  }

  if (kind === 'leafLitter') {
    const base = periodicFbm(u, v, 6, 3, seed + 801);
    const lx = Math.floor(x / 2);
    const ly = Math.floor(y / 2);
    const leafHash = hash2D(lx, ly, seed + 811);
    const hasLeaf = leafHash > 0.66;
    const crimsonLeaf = leafHash > 0.90;
    return {
      height: clamp01(0.28 + base * 0.36 + (hasLeaf ? 0.28 : 0)),
      tone: clamp01(0.24 + base * 0.38 + (hasLeaf ? 0.32 : 0)),
      roughness: clamp01(hasLeaf ? 0.78 : 0.94),
      accent: crimsonLeaf ? 0.85 : 0,
    };
  }

  if (kind === 'swamp') {
    const mire = periodicFbm(u, v, 4, 3, seed + 901);
    const puddle = mire < 0.42;
    return {
      height: clamp01(puddle ? 0.15 : 0.35 + mire * 0.45),
      tone: clamp01(puddle ? 0.22 + mire * 0.2 : 0.32 + mire * 0.52),
      roughness: clamp01(puddle ? 0.22 : 0.88),
      accent: (!puddle && hRand > 0.985) ? 0.75 : 0,
    };
  }

  // 'snow'
  const drift = periodicFbm(u * 1.4, v, 4, 3, seed + 1001);
  const sparkle = hRand > 0.986;
  return {
    height: clamp01(0.4 + drift * 0.5),
    tone: clamp01(0.45 + drift * 0.48 + (sparkle ? 0.25 : 0)),
    roughness: clamp01(sparkle ? 0.20 : (0.64 - drift * 0.18)),
    accent: sparkle ? 0.85 : 0,
  };
}

/**
 * Computes wrapping tangent-space Sobel normal RGBA buffer from a heightfield.
 */
export function heightFieldToNormalRGBA(heightMap, size, strength = 2.6) {
  const out = new Uint8Array(size * size * 4);
  const mask = size - 1;
  const sample = (x, y) => heightMap[((y & mask) * size) + (x & mask)];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t  = sample(x,     y - 1);
      const tr = sample(x + 1, y - 1);
      const l  = sample(x - 1, y);
      const r  = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b  = sample(x,     y + 1);
      const br = sample(x + 1, y + 1);

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);
      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const idx = (y * size + x) * 4;
      out[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  return out;
}

/**
 * Generates raw RGBA Uint8Array buffers for one seamless pixel-art PBR tile.
 */
export function generatePixelPBRTile(
  kind,
  {
    seed = 11,
    size = 64,
    normalStrength = 2.6,
  } = {},
) {
  const ramp = PIXEL_BIOME_RAMPS[kind] ?? PIXEL_BIOME_RAMPS.grass;
  const count = size * size;
  const heightMap = new Float32Array(count);
  const albedo = new Uint8Array(count * 4);
  const roughness = new Uint8Array(count * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = evaluatePixelCell(kind, x, y, size, seed);
      const i = y * size + x;
      heightMap[i] = p.height;

      const dither = bayerOffset(x, y);
      let rgb = quantizeRampColor(ramp.stops, p.tone, dither);
      if (p.accent > 0 && ramp.accent) {
        const a = clamp01(p.accent);
        rgb = [
          Math.round(rgb[0] * (1 - a) + ramp.accent[0] * a),
          Math.round(rgb[1] * (1 - a) + ramp.accent[1] * a),
          Math.round(rgb[2] * (1 - a) + ramp.accent[2] * a),
        ];
      }

      const idx = i * 4;
      albedo[idx] = rgb[0];
      albedo[idx + 1] = rgb[1];
      albedo[idx + 2] = rgb[2];
      albedo[idx + 3] = 255;

      const rByte = Math.round(clamp01(p.roughness) * 255);
      roughness[idx] = rByte;
      roughness[idx + 1] = rByte;
      roughness[idx + 2] = rByte;
      roughness[idx + 3] = 255;
    }
  }

  const normal = heightFieldToNormalRGBA(heightMap, size, normalStrength);
  // Combined Normal (RGB) + Roughness (A) minimizes fragment texture fetches.
  const normalRough = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    normalRough[idx] = normal[idx];
    normalRough[idx + 1] = normal[idx + 1];
    normalRough[idx + 2] = normal[idx + 2];
    normalRough[idx + 3] = roughness[idx];
  }

  return { kind, size, seed, albedo, normal, roughness, normalRough, heightMap };
}

export function createPixelDataTexture(data, width, height, { srgb = false, repeat = true } = {}) {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export const TERRAIN_PIXEL_SLOTS = [
  'grass',           // 0: (col 0, row 0)
  'magical',         // 1: (col 1, row 0)
  'road',            // 2: (col 2, row 0)
  'castleCourtyard', // 3: (col 3, row 0)
  'rock',            // 4: (col 0, row 1)
  'sand',            // 5: (col 1, row 1)
  'leafLitter',      // 6: (col 2, row 1)
  'snow',            // 7: (col 3, row 1)
];

/**
 * Packs the 8 biome pixel-art PBR tiles into a compact 4×2 atlas (e.g. 256×128
 * at tileSize=64 -> 64 KB total for albedo + normalRough combined).
 */
export function buildTerrainPixelAtlas({
  seed = 11,
  tileSize = 64,
  normalStrength = 2.6,
} = {}) {
  const cols = 4;
  const rows = 2;
  const width = cols * tileSize;
  const height = rows * tileSize;
  const albedoBuf = new Uint8Array(width * height * 4);
  const normalRoughBuf = new Uint8Array(width * height * 4);

  const tiles = TERRAIN_PIXEL_SLOTS.map((kind, slotIdx) => {
    const tile = generatePixelPBRTile(kind, {
      seed: seed + slotIdx * 131,
      size: tileSize,
      normalStrength,
    });
    const col = slotIdx % cols;
    const row = Math.floor(slotIdx / cols);
    const ox = col * tileSize;
    const oy = row * tileSize;

    for (let y = 0; y < tileSize; y++) {
      for (let x = 0; x < tileSize; x++) {
        const src = (y * tileSize + x) * 4;
        const dst = ((oy + y) * width + (ox + x)) * 4;
        albedoBuf[dst] = tile.albedo[src];
        albedoBuf[dst + 1] = tile.albedo[src + 1];
        albedoBuf[dst + 2] = tile.albedo[src + 2];
        albedoBuf[dst + 3] = 255;

        normalRoughBuf[dst] = tile.normalRough[src];
        normalRoughBuf[dst + 1] = tile.normalRough[src + 1];
        normalRoughBuf[dst + 2] = tile.normalRough[src + 2];
        normalRoughBuf[dst + 3] = tile.normalRough[src + 3];
      }
    }
    return tile;
  });

  const albedoTex = createPixelDataTexture(albedoBuf, width, height, { srgb: true, repeat: false });
  albedoTex.name = 'terrain-pixel-albedo-atlas';
  const normalRoughTex = createPixelDataTexture(normalRoughBuf, width, height, { srgb: false, repeat: false });
  normalRoughTex.name = 'terrain-pixel-normal-rough-atlas';

  return {
    width,
    height,
    tileSize,
    cols,
    rows,
    tiles,
    albedoBuf,
    normalRoughBuf,
    albedoTex,
    normalRoughTex,
  };
}
