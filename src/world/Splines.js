import * as THREE from 'three';

// Red de carreteras y cursos de agua basados en splines Catmull-Rom con
// deformación suave del terreno (terrain carving) y nivelación automática
// de cimientos para edificios y puntos de interés.

export const PATH_SEGMENTS = [
  // 1. Imperial Approach (South Meadow to Academy Gate)
  [
    [30, 120], [22, 80], [10, 52], [16, 34], [8, 6], [-2, -20], [2, -44], [5, -70], [2, -92],
  ],
  // 2. Village Fork (Main Road to Mirefall Village)
  [
    [22, 80], [55, 110], [90, 150], [125, 195], [146, 238],
  ],
  // 3. Swamp Causeway (Mirefall Village into Deep Swamp Watchtower)
  [
    [146, 238], [195, 205], [240, 145], [285, 75], [315, 15], [330, -30],
  ],
  // 4. Arcane Trail (Main Road west into Magical Forest & Moonstone Sanctuary)
  [
    [-2, -20], [-65, -32], [-130, -48], [-195, -58], [-235, -70], [-275, -115], [-310, -155], [-330, -190],
  ],
  // 5. Cavern Ridge Trail (Academy North Courtyard to Glimmerdeep Cavern)
  [
    [2, -92], [-15, -145], [-30, -195], [-45, -245], [-60, -300],
  ],
  // 6. Southern Hermit Overlook Trail
  [
    [30, 120], [-20, 150], [-70, 180], [-120, 210], [-170, 240],
  ],
];

export const RIVER_SPLINES = [
  {
    id: 'highland_creek',
    isElevatedStream: true,
    halfWidth: 2.5,
    shoulder: 7.2,
    depth: 1.65,
    points: [
      [135, -245], [148, -178], [142, -108], [156, -38], [178, 28], [202, 92], [210, 140],
    ],
  },
  {
    id: 'swamp_channel',
    isElevatedStream: false,
    halfWidth: 3.1,
    shoulder: 8.2,
    depth: 2.3,
    points: [
      [268, -75], [242, -25], [225, 32], [216, 88], [212, 138],
    ],
  },
  {
    id: 'outflow_river',
    isElevatedStream: false,
    halfWidth: 3.4,
    shoulder: 8.5,
    depth: 2.4,
    points: [
      [272, 206], [308, 252], [352, 302], [402, 355], [460, 415],
    ],
  },
];

// Plataformas de cimentación para edificaciones y puntos de interés.
// Garantizan que casas, torres y monumentos reposen nivelados sobre el terreno.
const MIREFALL_COTTAGES = [
  [-16, -10], [-4, -16], [10, -12], [18, 0],
  [12, 14], [-2, 18], [-16, 10],
];

export const BUILDING_PADS = [
  // Aldea de Mirefall: plaza central + 7 cabañas
  { id: 'mirefall_green', x: 150, z: 245, innerR: 5.5, outerR: 11.5, minClearance: 1.3 },
  ...MIREFALL_COTTAGES.map(([dx, dz], idx) => ({
    id: `mirefall_cottage_${idx}`,
    x: 150 + dx,
    z: 245 + dz,
    innerR: 4.4,
    outerR: 9.2,
    minClearance: 1.3,
  })),
  // Ruinas, Santuario, Caverna, Torres, Refugio del Ermitaño y Arena del Jefe
  { id: 'sunken_ring', x: -235, z: -70, innerR: 13.5, outerR: 20.5, minClearance: 0.6 },
  { id: 'moonstone_sanctuary', x: -330, z: -190, innerR: 11.5, outerR: 18.0, minClearance: 0.6 },
  { id: 'hermit_overlook', x: -170, z: 240, innerR: 5.5, outerR: 11.5, minClearance: 0.6 },
  { id: 'fork_watchtower', x: 54, z: 82, innerR: 4.8, outerR: 10.5, minClearance: 0.6 },
  { id: 'arcane_watchtower', x: -132, z: -26, innerR: 4.8, outerR: 10.5, minClearance: 0.6 },
  { id: 'sunken_watchtower', x: 330, z: -30, innerR: 5.0, outerR: 10.5, minClearance: 0.35 },
  { id: 'glimmerdeep_cavern', x: -60, z: -300, innerR: 15.0, outerR: 22.0, minClearance: 0.6 },
  { id: 'boss_arena', x: 250, z: -230, innerR: 18.0, outerR: 32.0, minClearance: 1.0 },
];

export function catmullRomPoint(p0, p1, p2, p3, t, tension = 0.5) {
  const t2 = t * t;
  const t3 = t2 * t;
  const v0x = (p2[0] - p0[0]) * tension;
  const v0z = (p2[1] - p0[1]) * tension;
  const v1x = (p3[0] - p1[0]) * tension;
  const v1z = (p3[1] - p1[1]) * tension;
  const x = (2 * p1[0] - 2 * p2[0] + v0x + v1x) * t3
    + (-3 * p1[0] + 3 * p2[0] - 2 * v0x - v1x) * t2
    + v0x * t
    + p1[0];
  const z = (2 * p1[1] - 2 * p2[1] + v0z + v1z) * t3
    + (-3 * p1[1] + 3 * p2[1] - 2 * v0z - v1z) * t2
    + v0z * t
    + p1[1];
  return [x, z];
}

/**
 * Muestrea una cadena de puntos de control con spline Catmull-Rom continua,
 * garantizando que cada punto de control forme parte exacta de la polilínea.
 */
export function sampleCatmullRomChain(points, stepSize = 2.6, tension = 0.5) {
  if (!points || points.length < 2) return [];
  const n = points.length;
  const rawPts = [];

  for (let i = 0; i < n - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const p0 = i > 0 ? points[i - 1] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
    const p3 = i + 2 < n ? points[i + 2] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];

    const chord = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const steps = Math.max(4, Math.ceil(chord / stepSize));
    const startStep = i === 0 ? 0 : 1;

    for (let s = startStep; s <= steps; s++) {
      const t = s / steps;
      const [x, z] = s === 0 ? p1 : (s === steps ? p2 : catmullRomPoint(p0, p1, p2, p3, t, tension));
      rawPts.push({ x, z, isControlPoint: s === 0 || s === steps });
    }
  }

  let accS = 0;
  for (let i = 0; i < rawPts.length; i++) {
    const curr = rawPts[i];
    if (i > 0) {
      const prev = rawPts[i - 1];
      accS += Math.hypot(curr.x - prev.x, curr.z - prev.z);
    }
    const a = rawPts[Math.max(0, i - 1)];
    const b = rawPts[Math.min(rawPts.length - 1, i + 1)];
    let dx = b.x - a.x;
    let dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    curr.s = accS;
    curr.tx = dx;
    curr.tz = dz;
    curr.nx = -dz;
    curr.nz = dx;
  }

  return rawPts;
}

function buildChunkedPolyline(samples, chunkSize = 8) {
  const segments = [];
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-8) continue;
    segments.push({
      ax: a.x,
      az: a.z,
      bx: b.x,
      bz: b.z,
      dx,
      dz,
      lenSq,
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minZ: Math.min(a.z, b.z),
      maxZ: Math.max(a.z, b.z),
    });
  }

  const chunks = [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < segments.length; i += chunkSize) {
    const end = Math.min(segments.length, i + chunkSize);
    let cMinX = Infinity, cMaxX = -Infinity, cMinZ = Infinity, cMaxZ = -Infinity;
    for (let j = i; j < end; j++) {
      const s = segments[j];
      if (s.minX < cMinX) cMinX = s.minX;
      if (s.maxX > cMaxX) cMaxX = s.maxX;
      if (s.minZ < cMinZ) cMinZ = s.minZ;
      if (s.maxZ > cMaxZ) cMaxZ = s.maxZ;
    }
    if (cMinX < minX) minX = cMinX;
    if (cMaxX > maxX) maxX = cMaxX;
    if (cMinZ < minZ) minZ = cMinZ;
    if (cMaxZ > maxZ) maxZ = cMaxZ;
    chunks.push({ start: i, end, minX: cMinX, maxX: cMaxX, minZ: cMinZ, maxZ: cMaxZ });
  }

  return { samples, segments, chunks, minX, maxX, minZ, maxZ };
}

function pointToBoxDistSq(x, z, box) {
  const dx = x < box.minX ? box.minX - x : (x > box.maxX ? x - box.maxX : 0);
  const dz = z < box.minZ ? box.minZ - z : (z > box.maxZ ? z - box.maxZ : 0);
  return dx * dx + dz * dz;
}

function closestDistanceSqToPolylines(x, z, polylines) {
  let bestSq = Infinity;
  for (let p = 0; p < polylines.length; p++) {
    const poly = polylines[p];
    if (pointToBoxDistSq(x, z, poly) >= bestSq) continue;
    const { chunks, segments } = poly;
    for (let c = 0; c < chunks.length; c++) {
      const ch = chunks[c];
      if (pointToBoxDistSq(x, z, ch) >= bestSq) continue;
      for (let i = ch.start; i < ch.end; i++) {
        const seg = segments[i];
        let t = ((x - seg.ax) * seg.dx + (z - seg.az) * seg.dz) / seg.lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const px = seg.ax + seg.dx * t;
        const pz = seg.az + seg.dz * t;
        const ddx = x - px;
        const ddz = z - pz;
        const dSq = ddx * ddx + ddz * ddz;
        if (dSq < bestSq) bestSq = dSq;
      }
    }
  }
  return bestSq;
}

// Polilíneas estáticas pre-muestreadas para consultas geométricas (independientes de la semilla)
export const SAMPLED_ROAD_SPLINES = PATH_SEGMENTS.map((pts) =>
  buildChunkedPolyline(sampleCatmullRomChain(pts, 2.5, 0.5))
);

export const SAMPLED_RIVER_SPLINES = RIVER_SPLINES.map((river) => ({
  ...river,
  ...buildChunkedPolyline(sampleCatmullRomChain(river.points, 3.0, 0.5)),
}));

/**
 * Distancia exacta desde (x, z) hasta la red de caminos suaves Catmull-Rom.
 */
export function distanceToSplinePath(x, z) {
  return Math.sqrt(closestDistanceSqToPolylines(x, z, SAMPLED_ROAD_SPLINES));
}

/**
 * Distancia exacta desde (x, z) hasta cualquier río de la red fluvial.
 */
export function distanceToSplineRiver(x, z) {
  return Math.sqrt(closestDistanceSqToPolylines(x, z, SAMPLED_RIVER_SPLINES));
}

// ---------------- Caché de Campos de Deformación (Terrain Carving) ----------------
const GRID_HALF_EXTENT = 624;
const CELL_SIZE = 24;
const GRID_COLS = Math.ceil((GRID_HALF_EXTENT * 2) / CELL_SIZE); // 52
const CARVE_CACHE = new Map();
const MAX_CARVE_CACHE = 4;

function smoothElevationCurve(rawH, samples, { passes = 4, pinnedMask = null, maxSlope = 0.55 } = {}) {
  const n = rawH.length;
  let curr = Float64Array.from(rawH);
  let next = new Float64Array(n);

  for (let pass = 0; pass < passes; pass++) {
    next[0] = curr[0];
    next[n - 1] = curr[n - 1];
    for (let i = 1; i < n - 1; i++) {
      if (pinnedMask && pinnedMask[i]) {
        next[i] = rawH[i];
        continue;
      }
      next[i] = curr[i - 1] * 0.25 + curr[i] * 0.5 + curr[i + 1] * 0.25;
    }
    const tmp = curr;
    curr = next;
    next = tmp;
  }

  // Limitar pendiente máxima longitudinal suavemente cuando el terreno no es acantilado de meseta
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < n; i++) {
      if (pinnedMask && pinnedMask[i]) continue;
      const ds = Math.max(0.5, samples[i].s - samples[i - 1].s);
      const maxDelta = ds * maxSlope;
      const diff = curr[i] - curr[i - 1];
      if (Math.abs(diff) > maxDelta) {
        curr[i] = curr[i - 1] + Math.sign(diff) * maxDelta;
      }
    }
  }

  return curr;
}

function insertIntoSpatialGrid(grid, minX, maxX, minZ, maxZ, radius, item) {
  const x0 = Math.max(0, Math.floor((minX - radius + GRID_HALF_EXTENT) / CELL_SIZE));
  const x1 = Math.min(GRID_COLS - 1, Math.floor((maxX + radius + GRID_HALF_EXTENT) / CELL_SIZE));
  const z0 = Math.max(0, Math.floor((minZ - radius + GRID_HALF_EXTENT) / CELL_SIZE));
  const z1 = Math.min(GRID_COLS - 1, Math.floor((maxZ + radius + GRID_HALF_EXTENT) / CELL_SIZE));

  for (let gz = z0; gz <= z1; gz++) {
    const rowOff = gz * GRID_COLS;
    for (let gx = x0; gx <= x1; gx++) {
      const idx = rowOff + gx;
      let cell = grid[idx];
      if (!cell) {
        cell = [];
        grid[idx] = cell;
      }
      cell.push(item);
    }
  }
}

/**
 * Construye o recupera de caché el campo de tallado (caminos, ríos y cimientos)
 * para una semilla y configuración de terreno concretas.
 */
export function getCarvingField(seed, options, baseHeightFn, { waterLevel = -2.2, castlePlateau = { x: 0, z: -120, radius: 95 } } = {}) {
  const scale = options?.elevationScale ?? 0.004;
  const oct = options?.octaves ?? 5;
  const key = `${seed}|${scale}|${oct}|${waterLevel}`;

  if (CARVE_CACHE.has(key)) {
    const hit = CARVE_CACHE.get(key);
    // Actualizar orden LRU
    CARVE_CACHE.delete(key);
    CARVE_CACHE.set(key, hit);
    return hit;
  }

  const grid = new Array(GRID_COLS * GRID_COLS);

  // 1. Precalcular alturas suavizadas de caminos
  const roadHalfW = 1.9;
  const roadShoulder = 6.2;
  const roadMaxR = roadHalfW + roadShoulder;

  for (const poly of SAMPLED_ROAD_SPLINES) {
    const samples = poly.samples;
    const n = samples.length;
    const rawH = new Float64Array(n);
    const pinned = new Uint8Array(n);

    for (let i = 0; i < n; i++) {
      const s = samples[i];
      const h = baseHeightFn(s.x, s.z);
      rawH[i] = h;
      const dCastle = Math.hypot(s.x - castlePlateau.x, s.z - castlePlateau.z);
      if (dCastle < castlePlateau.radius * 0.62) {
        pinned[i] = 1;
      }
    }

    const smoothH = smoothElevationCurve(rawH, samples, { passes: 5, pinnedMask: pinned, maxSlope: 0.48 });

    for (let i = 0; i < n - 1; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 1e-8) continue;

      const hA = smoothH[i];
      const hB = smoothH[i + 1];
      // Desvanecer el tallado si el camino cruza el fondo profundo del lago
      const rawMid = (rawH[i] + rawH[i + 1]) * 0.5;
      const activeA = THREE.MathUtils.smoothstep(rawH[i], waterLevel - 0.8, waterLevel + 0.45);
      const activeB = THREE.MathUtils.smoothstep(rawH[i + 1], waterLevel - 0.8, waterLevel + 0.45);
      if (rawMid < waterLevel - 0.9 && activeA < 0.01 && activeB < 0.01) continue;

      const item = {
        kind: 'road',
        ax: a.x,
        az: a.z,
        dx,
        dz,
        lenSq,
        hA,
        hB,
        activeA,
        activeB,
        innerR: roadHalfW,
        outerR: roadMaxR,
      };
      insertIntoSpatialGrid(
        grid,
        Math.min(a.x, b.x),
        Math.max(a.x, b.x),
        Math.min(a.z, b.z),
        Math.max(a.z, b.z),
        roadMaxR,
        item,
      );
    }
  }

  // 2. Precalcular canales y cauces de ríos
  const riverProfiles = [];
  for (const river of SAMPLED_RIVER_SPLINES) {
    const samples = river.samples;
    const n = samples.length;
    const rawH = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      rawH[i] = baseHeightFn(samples[i].x, samples[i].z);
    }

    let bedH = smoothElevationCurve(rawH, samples, { passes: 5, maxSlope: 0.35 });
    let surfaceH = null;

    if (river.isElevatedStream) {
      // Garantizar descenso monotónico aguas abajo hacia el nivel del lago (sin sumergirse antes de llegar)
      const targetEnd = waterLevel + 0.02;
      surfaceH = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        surfaceH[i] = Math.max(targetEnd, bedH[i] - 0.35);
      }
      for (let i = 1; i < n; i++) {
        if (surfaceH[i] > surfaceH[i - 1]) {
          surfaceH[i] = surfaceH[i - 1];
        }
      }
      // Suavizar la unión final al entrar en el lago preservando descenso monotónico
      const tailCount = Math.min(n, 16);
      for (let k = 0; k < tailCount; k++) {
        const idx = n - tailCount + k;
        const t = THREE.MathUtils.smoothstep(k / Math.max(1, tailCount - 1), 0, 1);
        surfaceH[idx] = THREE.MathUtils.lerp(surfaceH[idx], targetEnd, t);
        if (idx > 0 && surfaceH[idx] > surfaceH[idx - 1]) {
          surfaceH[idx] = surfaceH[idx - 1];
        }
      }
      for (let i = 0; i < n; i++) {
        bedH[i] = surfaceH[i] - river.depth;
      }
    } else {
      for (let i = 0; i < n; i++) {
        bedH[i] = Math.min(rawH[i], waterLevel - river.depth);
      }
    }

    riverProfiles.push({ river, samples, bedH, surfaceH });

    const outerR = river.halfWidth + river.shoulder;
    for (let i = 0; i < n - 1; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 1e-8) continue;

      const item = {
        kind: 'river',
        ax: a.x,
        az: a.z,
        dx,
        dz,
        lenSq,
        bedA: bedH[i],
        bedB: bedH[i + 1],
        innerR: river.halfWidth,
        outerR,
      };
      insertIntoSpatialGrid(
        grid,
        Math.min(a.x, b.x),
        Math.max(a.x, b.x),
        Math.min(a.z, b.z),
        Math.max(a.z, b.z),
        outerR,
        item,
      );
    }
  }

  // 3. Precalcular plataformas de nivelación para edificios y POIs
  for (const pad of BUILDING_PADS) {
    const rawPadH = baseHeightFn(pad.x, pad.z);
    const padH = pad.minClearance != null
      ? Math.max(waterLevel + pad.minClearance, rawPadH)
      : rawPadH;
    const item = {
      kind: 'pad',
      x: pad.x,
      z: pad.z,
      h: padH,
      innerR: pad.innerR,
      outerR: pad.outerR,
    };
    insertIntoSpatialGrid(grid, pad.x, pad.x, pad.z, pad.z, pad.outerR, item);
  }

  const field = { grid, riverProfiles, waterLevel };
  CARVE_CACHE.set(key, field);
  if (CARVE_CACHE.size > MAX_CARVE_CACHE) {
    const oldestKey = CARVE_CACHE.keys().next().value;
    CARVE_CACHE.delete(oldestKey);
  }
  return field;
}

/**
 * Aplica la deformación suave de caminos, cimientos y cauces de ríos sobre la altura base.
 */
export function evaluateCarvedHeight(x, z, baseH, field) {
  if (x < -GRID_HALF_EXTENT || x >= GRID_HALF_EXTENT || z < -GRID_HALF_EXTENT || z >= GRID_HALF_EXTENT) {
    return baseH;
  }
  const gx = Math.floor((x + GRID_HALF_EXTENT) / CELL_SIZE);
  const gz = Math.floor((z + GRID_HALF_EXTENT) / CELL_SIZE);
  const cell = field.grid[gz * GRID_COLS + gx];
  if (!cell) return baseH;

  let roadWeightSum = 0;
  let roadTargetSum = 0;
  let roadMaxMask = 0;

  let padWeightSum = 0;
  let padTargetSum = 0;
  let padMaxMask = 0;

  let riverWeightSum = 0;
  let riverTargetSum = 0;
  let riverMaxMask = 0;

  for (let i = 0; i < cell.length; i++) {
    const item = cell[i];
    if (item.kind === 'pad') {
      const d = Math.hypot(x - item.x, z - item.z);
      if (d >= item.outerR) continue;
      const mask = 1 - THREE.MathUtils.smoothstep(d, item.innerR, item.outerR);
      if (mask > 0.0001) {
        const w = mask * mask;
        padWeightSum += w;
        padTargetSum += item.h * w;
        if (mask > padMaxMask) padMaxMask = mask;
      }
      continue;
    }

    let t = ((x - item.ax) * item.dx + (z - item.az) * item.dz) / item.lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const px = item.ax + item.dx * t;
    const pz = item.az + item.dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d >= item.outerR) continue;

    if (item.kind === 'road') {
      const active = item.activeA + (item.activeB - item.activeA) * t;
      if (active <= 0.001) continue;
      const mask = (1 - THREE.MathUtils.smoothstep(d, item.innerR, item.outerR)) * active;
      if (mask > 0.0001) {
        const target = item.hA + (item.hB - item.hA) * t;
        const w = mask * mask;
        roadWeightSum += w;
        roadTargetSum += target * w;
        if (mask > roadMaxMask) roadMaxMask = mask;
      }
    } else if (item.kind === 'river') {
      const mask = 1 - THREE.MathUtils.smoothstep(d, item.innerR, item.outerR);
      if (mask > 0.0001) {
        const bed = item.bedA + (item.bedB - item.bedA) * t;
        const w = mask * mask;
        riverWeightSum += w;
        riverTargetSum += bed * w;
        if (mask > riverMaxMask) riverMaxMask = mask;
      }
    }
  }

  let h = baseH;
  if (roadMaxMask > 0 && roadWeightSum > 0) {
    const roadH = roadTargetSum / roadWeightSum;
    h = THREE.MathUtils.lerp(h, roadH, roadMaxMask * 0.94);
  }
  if (padMaxMask > 0 && padWeightSum > 0) {
    const padH = padTargetSum / padWeightSum;
    h = THREE.MathUtils.lerp(h, padH, padMaxMask);
  }
  if (riverMaxMask > 0 && riverWeightSum > 0) {
    const bedH = riverTargetSum / riverWeightSum;
    if (bedH < h) {
      h = THREE.MathUtils.lerp(h, bedH, riverMaxMask);
    }
  }
  return h;
}
