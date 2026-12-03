import {
  terrainHeight,
  flowAt,
  biomeAt,
  distanceToPath,
  WATER_LEVEL,
  CASTLE_PLATEAU,
  LAKE,
  DEFAULT_TERRAIN_SEED,
} from './Terrain.js';
import { fbm2D, makeRng } from '../util/noise.js';
import { DEFAULT_BIOME_SEED } from './Biomes.js';
import { poissonDiscSampling } from '../util/poisson.js';

// Ecosystem rules.
//
// Height alone is not enough to decide what grows where. These helpers expose
// continuous masks for moisture, temperature, slope and water flow, then splat
// them into biome/vegetation weights. Scattering code samples these masks and
// uses Poisson-disc points, so wet slopes grow dense forest while dry ridges
// stay rocky and sparse.

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function biomeSeedFor(seed) {
  return seed === DEFAULT_TERRAIN_SEED ? DEFAULT_BIOME_SEED : seed + 90;
}

export function slopeAt(x, z, seed = DEFAULT_TERRAIN_SEED, sample = 2) {
  const dx = (terrainHeight(x + sample, z, seed) - terrainHeight(x - sample, z, seed)) / (sample * 2);
  const dz = (terrainHeight(x, z + sample, seed) - terrainHeight(x, z - sample, seed)) / (sample * 2);
  return Math.hypot(dx, dz);
}

function temperatureFrom(x, z, seed, height, bio) {
  const latitudeWarmth = (z + 600) / 1200; // southern valley is a little warmer
  const variation = fbm2D(x * 0.0042, z * 0.0042, { octaves: 3, seed: seed + 57 }) * 0.2 - 0.1;
  const altitudeCooling = smoothstep(8, 125, height) * 0.72;
  const swampWarmth = bio.swamp * 0.09;
  return clamp01(0.74 + latitudeWarmth * 0.12 - altitudeCooling + variation + swampWarmth);
}

export function temperatureAt(x, z, seed = DEFAULT_TERRAIN_SEED) {
  const height = terrainHeight(x, z, seed);
  return temperatureFrom(x, z, seed, height, biomeAt(x, z, biomeSeedFor(seed)));
}

function moistureFrom(x, z, seed, height, slope, bio, flow) {
  const rain = fbm2D(x * 0.0065, z * 0.0065, { octaves: 4, seed: seed + 131 });
  const river = smoothstep(0.46, 0.8, flow);
  const lake = 1 - smoothstep(LAKE.radius * 0.72, LAKE.radius * 2.2,
    Math.hypot(x - LAKE.x, z - LAKE.z));
  const altitudeDryness = smoothstep(65, 140, height) * 0.2;

  return clamp01(
    0.14
    + rain * 0.34
    + river * 0.38
    + lake * 0.22
    + bio.swamp * 0.32
    - slope * 0.075
    - altitudeDryness,
  );
}

export function moistureAt(x, z, seed = DEFAULT_TERRAIN_SEED) {
  return moistureFrom(
    x,
    z,
    seed,
    terrainHeight(x, z, seed),
    slopeAt(x, z, seed),
    biomeAt(x, z, biomeSeedFor(seed)),
    flowAt(x, z, seed),
  );
}

/**
 * Samples the complete ecosystem at a point. `masks` are the raw rule values;
 * `splat` is a normalized blend suitable for picking a species or material.
 */
export function ecosystemAt(x, z, seed = DEFAULT_TERRAIN_SEED) {
  const height = terrainHeight(x, z, seed);
  const slope = slopeAt(x, z, seed);
  const flow = flowAt(x, z, seed);
  const bio = biomeAt(x, z, biomeSeedFor(seed));
  const moisture = moistureFrom(x, z, seed, height, slope, bio, flow);
  const temperature = temperatureFrom(x, z, seed, height, bio);

  const alpine = clamp01(
    smoothstep(48, 112, height) * 0.85
    + smoothstep(0.55, 1.35, slope) * 0.35
    - moisture * 0.18,
  );
  const wetland = clamp01(
    moisture * 0.72
    + bio.swamp * 0.54
    + smoothstep(0.55, 0.9, flow) * 0.28
    - slope * 0.3
    - smoothstep(55, 120, height) * 0.42,
  );
  const forest = clamp01(
    moisture * 0.58
    + temperature * 0.28
    + bio.magical * 0.34
    + bio.temperate * 0.22
    - slope * 0.72
    - alpine * 0.72
    - wetland * 0.12,
  );
  const arid = clamp01(
    (1 - moisture) * 0.76
    + slope * 0.48
    + smoothstep(55, 105, height) * 0.3
    - bio.swamp * 0.2
    - moisture * 0.3,
  );
  const meadow = clamp01(
    (1 - smoothstep(0.25, 0.85, slope)) * 0.55
    + moisture * 0.26
    + (1 - alpine) * 0.18
    - forest * 0.3
    - wetland * 0.18,
  );

  const masks = { forest, wetland, arid, alpine, meadow };
  const total = forest + wetland + arid + alpine + meadow;
  const splat = total > 0
    ? {
      forest: forest / total,
      wetland: wetland / total,
      arid: arid / total,
      alpine: alpine / total,
      meadow: meadow / total,
    }
    : { forest: 0.2, wetland: 0.2, arid: 0.2, alpine: 0.2, meadow: 0.2 };

  const treeSuitability = clamp01(
    forest * 1.18 + wetland * 0.52 + alpine * 0.24 - meadow * 0.12,
  );
  const resourceSuitability = clamp01(
    0.22 + forest * 0.36 + wetland * 0.3 + arid * 0.26 + alpine * 0.18,
  );
  const enemySuitability = clamp01(
    forest * 0.78 + wetland * 0.34 + alpine * 0.22 - meadow * 0.16,
  );

  return {
    x,
    z,
    height,
    slope,
    flow,
    moisture,
    temperature,
    biome: bio,
    masks,
    splat,
    suitability: {
      tree: treeSuitability,
      resource: resourceSuitability,
      enemy: enemySuitability,
    },
  };
}

/**
 * Deterministic ecosystem-aware enemy camps. Used to add wilderness spawns on
 * top of the authored encounters: only shaded, walkable, off-path ground.
 */
export function generateEnemySpawns({
  count = 4,
  seed = 7341,
  radius = 78,
  seedTerrain = DEFAULT_TERRAIN_SEED,
} = {}) {
  const points = poissonDiscSampling({
    x0: -430,
    z0: -430,
    width: 860,
    height: 860,
    radius,
    seed,
    maxAttempts: 20,
    maxPoints: count * 24,
  });
  const rng = makeRng(seed + 17);
  const spawns = [];

  for (const point of points) {
    if (spawns.length >= count) break;
    const eco = ecosystemAt(point.x, point.z, seedTerrain);
    if (eco.height < WATER_LEVEL + 2.5 || eco.height > 72) continue;
    if (eco.slope > 0.95) continue;
    if (distanceToPath(point.x, point.z) < 18) continue;
    const dCastle = Math.hypot(point.x - CASTLE_PLATEAU.x, point.z - CASTLE_PLATEAU.z);
    if (dCastle < CASTLE_PLATEAU.radius + 25) continue;
    if (Math.hypot(point.x - LAKE.x, point.z - LAKE.z) < LAKE.radius * 1.15) continue;
    if (eco.suitability.enemy < 0.3) continue;

    const golem = eco.masks.alpine > 0.46 || rng() < 0.22;
    spawns.push({
      x: point.x,
      z: point.z,
      kind: golem ? 'golem' : 'wisp',
      suitability: eco.suitability.enemy,
    });
  }

  return spawns;
}
