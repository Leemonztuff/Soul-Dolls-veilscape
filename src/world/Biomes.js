import * as THREE from 'three';
import { fbm2D } from '../util/noise.js';

/**
 * Biomes System for SoulDolls / Veilspire.
 * Single source of truth for biome calculations, continuous weight blending,
 * procedural palettes, atmospheric profiles, and natural clearings.
 */

export const BIOME_TEMPERATE = 'temperate';
export const BIOME_MAGICAL = 'magical';
export const BIOME_SWAMP = 'swamp';
export const DEFAULT_BIOME_SEED = 101;

export const BIOMES = {
  [BIOME_TEMPERATE]: {
    id: BIOME_TEMPERATE,
    name: 'Bosque Templado',
    description: 'Valles fértiles, pinares umbríos y prados salpicados de flores silvestres.',
    grassBase: new THREE.Color(0x5e9440),
    grassDry: new THREE.Color(0x8fa04e),
    rock: new THREE.Color(0x7d766e),
    dirt: new THREE.Color(0x7a6248),
    foliagePine: 0x2d4a28,
    foliageBroad: 0x3f6631,
    flowerColors: [0xf5f0e0, 0xf7d54a, 0xb07ae0, 0xe07a9a, 0x8ab6f0],
    atmosphere: {
      fogTint: new THREE.Color(0xa8c8e8),
      fogTintWeight: 0.0,
      fogDensityMult: 1.0,
      hemiTint: new THREE.Color(0xa8c8e8),
      hemiTintWeight: 0.0,
    },
  },
  [BIOME_MAGICAL]: {
    id: BIOME_MAGICAL,
    name: 'Bosque Mágico',
    description: 'Tierras crepusculares impregnadas de maná, hongos fluorescentes y arboledas astrales.',
    grassBase: new THREE.Color(0x275558),
    grassDry: new THREE.Color(0x493466),
    rock: new THREE.Color(0x504868),
    dirt: new THREE.Color(0x2c253e),
    foliagePine: 0x224d55,
    foliageBroad: 0x583482,
    flowerColors: [0x7be2ff, 0xbe7eff, 0x5affdf, 0xd09eff, 0x8ef5e8],
    atmosphere: {
      fogTint: new THREE.Color(0x4b5c8e),
      fogTintWeight: 0.42,
      fogDensityMult: 1.35,
      hemiTint: new THREE.Color(0x7d8de0),
      hemiTintWeight: 0.35,
    },
  },
  [BIOME_SWAMP]: {
    id: BIOME_SWAMP,
    name: 'Pantano Sombrío',
    description: 'Ciénagas de aguas oscuras, turba húmeda, cipreses musgosos y restos de antiguos naufragios.',
    grassBase: new THREE.Color(0x384224),
    grassDry: new THREE.Color(0x484620),
    rock: new THREE.Color(0x3c3b2f),
    dirt: new THREE.Color(0x32281a),
    foliagePine: 0x293522,
    foliageBroad: 0x364022,
    flowerColors: [0xb88836, 0xc0562e, 0x768832, 0xa6603a, 0x90823c],
    atmosphere: {
      fogTint: new THREE.Color(0x5a684a),
      fogTintWeight: 0.58,
      fogDensityMult: 2.05,
      hemiTint: new THREE.Color(0x8a996e),
      hemiTintWeight: 0.4,
    },
  },
};

// Small natural clearings distributed across the three biomes to reward off-path exploration
export const FOREST_CLEARINGS = [
  { id: 'temperate-glade', biome: BIOME_TEMPERATE, x: -75, z: 145, r: 15 },
  { id: 'magical-glade', biome: BIOME_MAGICAL, x: -245, z: -155, r: 16 },
  { id: 'swamp-glade', biome: BIOME_SWAMP, x: 255, z: 42, r: 15 },
];

// Biome regional anchor centres in world coordinates:
// - Temperate: Central/Southern Valley around the Academy gate and meadows
// - Magical: Northwest expanse beyond the Sunken Ring Ruins and northern crystal bluffs
// - Swamp: East & Northeast lowlands around the lake shores and eastern marsh basin
const CENTRES = {
  [BIOME_TEMPERATE]: { x: 30, z: 90, radius: 240 },
  [BIOME_MAGICAL]: { x: -280, z: -150, radius: 260 },
  [BIOME_SWAMP]: { x: 290, z: -10, radius: 250 },
};

/**
 * Calculates continuous, normalized biome weights at coordinates (x, z).
 * Includes smooth transitions with organic low-frequency noise boundaries.
 *
 * @param {number} x World X coordinate
 * @param {number} z World Z coordinate
 * @param {number} [seed=DEFAULT_BIOME_SEED] Deterministic noise seed
 * @returns {{
 *   primary: string,
 *   weights: { temperate: number, magical: number, swamp: number },
 *   temperate: number,
 *   magical: number,
 *   swamp: number
 * }}
 */
export function biomeAt(x, z, seed = DEFAULT_BIOME_SEED) {
  // Low-frequency noise creates natural meandering borders instead of geometric circles
  const borderNoise = fbm2D(x * 0.0032, z * 0.0032, { octaves: 2, seed }) * 48 - 24;
  const nx = x + borderNoise;
  const nz = z + borderNoise * 0.7;

  // Calculate distance factors to each regional anchor
  const dTemp = Math.hypot(nx - CENTRES[BIOME_TEMPERATE].x, nz - CENTRES[BIOME_TEMPERATE].z);
  const dMagi = Math.hypot(nx - CENTRES[BIOME_MAGICAL].x, nz - CENTRES[BIOME_MAGICAL].z);
  const dSwmp = Math.hypot(nx - CENTRES[BIOME_SWAMP].x, nz - CENTRES[BIOME_SWAMP].z);

  const rTemp = CENTRES[BIOME_TEMPERATE].radius;
  const rMagi = CENTRES[BIOME_MAGICAL].radius;
  const rSwmp = CENTRES[BIOME_SWAMP].radius;

  let aTemp = Math.max(0.001, Math.exp(-Math.pow(dTemp / rTemp, 2.2)));
  let aMagi = Math.max(0.001, Math.exp(-Math.pow(dMagi / rMagi, 2.2)));
  let aSwmp = Math.max(0.001, Math.exp(-Math.pow(dSwmp / rSwmp, 2.2)));

  // Directional biases reinforce distinct regional identity
  if (x < -60 && z < 60) {
    aMagi *= 1.0 + Math.min(2.5, (-x - 60) * 0.007);
  }
  if (x > 110) {
    aSwmp *= 1.0 + Math.min(2.5, (x - 110) * 0.007);
  }
  if (z > 30 && x > -140 && x < 210) {
    aTemp *= 1.0 + Math.min(2.2, (z - 30) * 0.006);
  }

  // Deterministic seed shift for alternate-world tests and custom seeds
  if (seed !== DEFAULT_BIOME_SEED) {
    const sBias1 = fbm2D(x * 0.0045, z * 0.0045, { octaves: 2, seed: seed + 17 });
    const sBias2 = fbm2D(x * 0.0045, z * 0.0045, { octaves: 2, seed: seed + 73 });
    aTemp *= 0.45 + sBias1 * 1.25;
    aMagi *= 0.45 + sBias2 * 1.35;
    aSwmp *= 1.55 - (sBias1 + sBias2) * 0.55;
  }

  const total = aTemp + aMagi + aSwmp;
  const wTemp = aTemp / total;
  const wMagi = aMagi / total;
  const wSwmp = aSwmp / total;

  let primary = BIOME_TEMPERATE;
  if (wMagi > wTemp && wMagi > wSwmp) primary = BIOME_MAGICAL;
  else if (wSwmp > wTemp && wSwmp > wMagi) primary = BIOME_SWAMP;

  return {
    primary,
    weights: {
      [BIOME_TEMPERATE]: wTemp,
      [BIOME_MAGICAL]: wMagi,
      [BIOME_SWAMP]: wSwmp,
    },
    temperate: wTemp,
    magical: wMagi,
    swamp: wSwmp,
  };
}

/**
 * Biome-specific terrain elevation modifier.
 * Keeps Swamp low and marshy near water level, adds undulating mystic knolls
 * to Magical Forest, and preserves rolling hills in Temperate Forest.
 */
export function biomeElevationModifier(x, z, weights, seed = DEFAULT_BIOME_SEED) {
  let mod = 0;

  if (weights.swamp > 0.05) {
    const swampPondNoise = fbm2D(x * 0.012, z * 0.012, { octaves: 2, seed: seed + 232 });
    const swampTarget = -1.2 + swampPondNoise * 4.2;
    mod += (swampTarget * 0.55 - 4.5) * weights.swamp;
  }

  if (weights.magical > 0.05) {
    const magicKnoll = fbm2D(x * 0.009, z * 0.009, { octaves: 3, seed: seed + 676 }) * 12.0 - 2.0;
    mod += magicKnoll * weights.magical * 0.65;
  }

  return mod;
}
