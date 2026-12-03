// Deterministic hex-by-hex terrain classification for the Wesnoth skin.
//
// Each hex samples the same heightfield/ecosystem used by gameplay, then maps
// it to one of the curated Wesnoth families. This module is pure (no DOM, no
// textures) so the baker, the studio preview and the tests share one source of
// truth.

import {
  distanceToPath,
  WATER_LEVEL,
  CASTLE_PLATEAU,
  LAKE,
  DEFAULT_TERRAIN_SEED,
} from './Terrain.js';
import { ecosystemAt } from './Ecosystem.js';
import {
  DEFAULT_HEX_SIZE,
  DEFAULT_HEX_WORLD_SIZE,
  hexCenter,
  hexesInBounds,
} from './HexGrid.js';
import { WESNOTH_FAMILIES } from './wesnothTiles.js';

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Deterministic 32-bit hash for a hex + seed + salt. */
export function hashHex(col, row, seed = DEFAULT_TERRAIN_SEED, salt = 0) {
  let h = Math.imul(seed | 0, 0x9e3779b1);
  h ^= Math.imul(col | 0, 0x85ebca6b);
  h ^= Math.imul(row | 0, 0xc2b2ae35);
  h ^= Math.imul(salt | 0, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Pick one of a family's base stems deterministically. */
export function pickVariant(familyKey, col, row, seed = DEFAULT_TERRAIN_SEED) {
  const family = WESNOTH_FAMILIES[familyKey];
  if (!family || family.base.length === 0) return null;
  const index = hashHex(col, row, seed, 17) % family.base.length;
  return family.base[index];
}

/**
 * Classify a world point. Rules are ordered from highest to lowest visual
 * dominance so e.g. a snowy peak never becomes a beach just because it is
 * close to a lake.
 */
export function classifyTerrainPoint(x, z, seed = DEFAULT_TERRAIN_SEED) {
  const eco = ecosystemAt(x, z, seed);
  const height = eco.height;
  const slope = eco.slope;
  const flow = eco.flow;
  const moisture = eco.moisture;
  const temperature = eco.temperature;
  const biome = eco.biome;
  const masks = eco.masks;

  const pathDistance = distanceToPath(x, z);
  const lakeDistance = Math.hypot(x - LAKE.x, z - LAKE.z);
  const castleDistance = Math.hypot(x - CASTLE_PLATEAU.x, z - CASTLE_PLATEAU.z);
  const swampBias = biome.swamp ?? 0;
  const magicalBias = biome.magical ?? 0;

  const aboveWater = height - WATER_LEVEL;

  let family = 'green';

  // Frozen water / very cold, wet ground.
  if (aboveWater < 1.2 && temperature < 0.2 && moisture > 0.42) {
    family = 'ice';
  } else if (height > 96 || (temperature < 0.12 && height > 72)) {
    // Peaks and high alpine ground.
    family = 'snow';
  } else if (aboveWater < 0.45) {
    // Deep water. Swamp basins use murky water instead of ocean; the authored
    // lake keeps blue ocean water so it reads as a real lake.
    const inLake = lakeDistance < LAKE.radius * 0.95;
    family = !inLake && (swampBias > 0.42 || masks.wetland > 0.52 || lakeDistance > LAKE.radius * 1.15)
      ? 'swamp'
      : 'ocean';
  } else if (
    aboveWater < 1.1 &&
    moisture > 0.55 &&
    (swampBias > 0.35 || masks.wetland > 0.5)
  ) {
    family = 'swamp';
  } else if (aboveWater < 2.2 && slope < 0.62 && pathDistance > 6) {
    // Sandy shoreline. Paths crossing a shore keep their road art.
    family = 'beach';
  } else if (slope > 1.1 || height > 58) {
    // Rocky slopes. Alpine snow already won above.
    family = 'hills';
  } else if (
    moisture < 0.24 &&
    temperature > 0.48 &&
    masks.arid > 0.5 &&
    aboveWater > 2
  ) {
    family = 'desert';
  } else if (
    masks.wetland > 0.6 ||
    (swampBias > 0.55 && height < 20 && slope < 0.55)
  ) {
    family = 'swamp';
  } else if (castleDistance < CASTLE_PLATEAU.radius * 0.6) {
    // Interior del patio y plaza de armas del castillo: empedrado Wesnoth.
    family = 'castleStone';
  } else if (pathDistance < 5.5) {
    family = 'road';
  } else if (pathDistance < 9.5) {
    family = 'sandyPath';
  } else if (castleDistance < CASTLE_PLATEAU.radius * 0.74) {
    // Contorno inmediato de la muralla sobre la meseta del castillo.
    family = 'castleStone';
  } else if (lakeDistance > LAKE.radius * 1.05 && flow > 0.7) {
    family = 'dirtDark';
  } else if (
    (magicalBias > 0.5 && moisture > 0.28) ||
    (masks.forest > 0.72 && moisture > 0.4)
  ) {
    family = 'leafLitter';
  } else if (moisture > 0.44 || (masks.meadow > 0.58 && moisture > 0.38)) {
    family = 'green';
  } else if (moisture > 0.32) {
    family = 'semiDry';
  } else {
    family = 'dry';
  }

  // Small deterministic variety inside the grass families: occasional dry
  // patches in meadows, greener pockets in scrub.
  const variety = hashHex(Math.floor(x / 6), Math.floor(z / 6), seed, 91) / 0xffffffff;
  if (family === 'green' && variety < 0.08) family = 'semiDry';
  else if (family === 'semiDry' && variety < 0.1) family = 'dry';
  else if (family === 'dry' && variety < 0.07) family = 'semiDry';

  return {
    family,
    variant: pickVariant(family, Math.floor(x), Math.floor(z), seed),
    height,
    slope,
    flow,
    moisture,
    temperature,
    pathDistance,
    biome: biome.primary,
  };
}

/** Classify the hex containing a world point. */
export function classifyHexAt(x, z, seed = DEFAULT_TERRAIN_SEED) {
  return classifyTerrainPoint(x, z, seed);
}

/** Classify one lattice hex by its centre. */
export function classifyHex(
  col,
  row,
  {
    size = DEFAULT_HEX_SIZE,
    seed = DEFAULT_TERRAIN_SEED,
  } = {},
) {
  const { x, z } = hexCenter(col, row, size);
  const result = classifyTerrainPoint(x, z, seed);
  return {
    ...result,
    col,
    row,
    x,
    z,
    variant: pickVariant(result.family, col, row, seed),
  };
}

/** All classified hexes touching the world square. */
export function classifyHexes({
  size = DEFAULT_HEX_SIZE,
  worldSize = DEFAULT_HEX_WORLD_SIZE,
  seed = DEFAULT_TERRAIN_SEED,
  margin = 0,
} = {}) {
  const out = [];
  for (const { col, row } of hexesInBounds({ size, worldSize, margin })) {
    out.push(classifyHex(col, row, { size, seed }));
  }
  return out;
}

/** Family histogram for stats/UI. */
export function familyStats(hexes) {
  const counts = {};
  for (const hex of hexes) counts[hex.family] = (counts[hex.family] ?? 0) + 1;
  return counts;
}
