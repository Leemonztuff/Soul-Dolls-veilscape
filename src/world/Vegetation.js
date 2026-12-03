import * as THREE from 'three';
import { terrainHeight, WATER_LEVEL, CASTLE_PLATEAU, LAKE, distanceToPath, distanceToRiver, biomeAt, DEFAULT_TERRAIN_SEED } from './Terrain.js';
import { BIOMES, BIOME_TEMPERATE, BIOME_MAGICAL, BIOME_SWAMP } from './Biomes.js';
import { MOONSTONE_SANCTUARY, SUNKEN_WATCHTOWER, HERMIT_OVERLOOK } from './BiomeLandmarks.js';
import { makeRng } from '../util/noise.js';
import { poissonDiscSampling } from '../util/poisson.js';
import { ecosystemAt } from './Ecosystem.js';
import { isLowEndMobile, prefersTouchLayout } from '../util/deviceProfile.js';
import { createBillboard } from './Billboards.js';
import { WorldPartition } from './WorldPartition.js';

// Vegetación 2D mediante billboards (THREE.Sprite) para árboles, arbustos, rocas,
// cristales, setas y césped en los biomas Templado, Mágico y Pantano.
//
// Placement is ecosystem-driven: Poisson-disc points guarantee spacing, then
// moisture/temperature/slope masks decide whether a point becomes forest,
// wetland scrub, arid rock or meadow. The resulting sprites are streamed in
// 110-unit chunks by WorldPartition.

function canPlace(x, z, seed = DEFAULT_TERRAIN_SEED, options = {}) {
  const h = terrainHeight(x, z, seed, options);
  if (h < WATER_LEVEL + 1.1 || h > 65) return false;
  const slope = Math.abs(terrainHeight(x + 2, z, seed, options) - h) + Math.abs(terrainHeight(x, z + 2, seed, options) - h);
  if (slope > 2.3) return false;

  const dCastle = Math.hypot(x - CASTLE_PLATEAU.x, z - CASTLE_PLATEAU.z);
  if (dCastle < CASTLE_PLATEAU.radius + 12) return false;

  const dLake = Math.hypot(x - LAKE.x, z - LAKE.z);
  if (dLake < LAKE.radius * 0.52) return false;

  if (Math.hypot(x - MOONSTONE_SANCTUARY.x, z - MOONSTONE_SANCTUARY.z) < MOONSTONE_SANCTUARY.r + 4) return false;
  if (Math.hypot(x - SUNKEN_WATCHTOWER.x, z - SUNKEN_WATCHTOWER.z) < SUNKEN_WATCHTOWER.r + 4) return false;
  if (Math.hypot(x - HERMIT_OVERLOOK.x, z - HERMIT_OVERLOOK.z) < HERMIT_OVERLOOK.r + 4) return false;

  return true;
}

export function isInsideBuildingRect(x, z, buildingRects, margin = 0) {
  for (const r of buildingRects) {
    if (x > r.minX - margin && x < r.maxX + margin && z > r.minZ - margin && z < r.maxZ + margin) {
      return true;
    }
  }
  return false;
}

export function canPlaceTreeAt(x, z, buildingRects = [], clearings = [], seed = DEFAULT_TERRAIN_SEED, options = {}) {
  if (!canPlace(x, z, seed, options)) return false;
  if (distanceToPath(x, z) < 4.2) return false;
  if (distanceToRiver(x, z) < 4.8) return false;
  if (clearings.some((c) => Math.hypot(x - c.x, z - c.z) < c.r)) return false;
  if (isInsideBuildingRect(x, z, buildingRects, 1.8)) return false;
  return true;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

const PROP_TYPES = [
  { name: 'boulder.png', w: 1.8, h: 1.5 },
  { name: 'crystal.png', w: 1.2, h: 1.8 },
  { name: 'mushroom.png', w: 0.9, h: 0.9 },
  { name: 'stump.png', w: 1.0, h: 1.0 },
  { name: 'arbusto_espinoso.png', w: 1.4, h: 1.2 },
];

function pickPropType(eco, rng) {
  const scores = [
    0.16 + eco.masks.arid * 1.1 + eco.masks.alpine * 0.9 + eco.slope * 0.5,
    Math.max(0, eco.biome.magical - 0.28) * 2.0 + eco.masks.alpine * 0.6,
    eco.masks.wetland * 1.35 + eco.moisture * 0.45,
    eco.masks.forest * 0.8,
    eco.masks.meadow * 0.7 + eco.masks.arid * 0.5,
  ];
  const total = scores.reduce((a, b) => a + b, 0);
  let roll = rng() * total;
  for (let i = 0; i < scores.length; i++) {
    roll -= scores[i];
    if (roll <= 0) return PROP_TYPES[i];
  }
  return PROP_TYPES[PROP_TYPES.length - 1];
}

function pickTreeTexture(eco, rng) {
  if (eco.masks.alpine > 0.5) {
    return rng() < 0.58 ? 'arbol_pino_nieve.png' : 'arbol_pino.png';
  }
  if (eco.biome.primary === BIOME_MAGICAL) {
    return rng() < 0.55 ? 'arbol_hongo_arcano.png' : 'arbol_hongo.png';
  }
  if (eco.biome.primary === BIOME_SWAMP || eco.masks.wetland > 0.58) {
    return rng() < 0.5 ? 'arbol_sauce.png' : 'arbol_pino.png';
  }
  if (eco.temperature < 0.44) {
    return rng() < 0.48 ? 'arbol_pino_nieve.png' : 'arbol_pino.png';
  }
  return rng() < 0.5 ? 'arbol_roble.png' : 'arbol_pino.png';
}

export class Vegetation {
  constructor(
    scene,
    buildingRects = [],
    clearings = [],
    vegDensityMultiplier = 1.0,
    terrainSeed = DEFAULT_TERRAIN_SEED,
    terrainOptions = {}
  ) {
    this.buildingRects = buildingRects;
    this.clearings = clearings;
    this.vegDensityMultiplier = Number.isFinite(vegDensityMultiplier) ? vegDensityMultiplier : 1.0;
    this.terrainSeed = terrainSeed ?? DEFAULT_TERRAIN_SEED;
    this.terrainOptions = terrainOptions ?? {};
    const inClearing = (x, z) =>
      clearings.some((c) => Math.hypot(x - c.x, z - c.z) < c.r);

    const self = this;
    this.treeSprites = [];
    this.propSprites = [];
    this.grassSprites = [];
    // Legacy profiler counters: treeSprites already tracks currently streamed
    // trees, so the near-LOD accessor can point at it directly.
    this.treeLodNear = this.treeSprites;
    this.treeLodFar = [];
    this.grass = { get count() { return self.grassSprites.length; } };
    this.colliders = [];
    this.resourceSites = [];
    this._grassVisible = true;

    this.partition = new WorldPartition(scene, {
      chunkSize: 110,
      loadRadius: 3.4,
      unloadRadius: 4.4,
      lodDistances: [170, 340, 900],
      name: 'vegetation-partition',
      dispose: (group) => this._disposeChunk(group),
    });
    this.group = this.partition.root;

    const rng = makeRng(4242);
    const lowEnd = isLowEndMobile();
    const mobile = prefersTouchLayout();

    this._scatterTrees(rng, lowEnd, mobile);
    this._scatterProps(rng, lowEnd, mobile, buildingRects, inClearing);
    this._scatterGrass(rng, lowEnd, mobile, buildingRects);

    // Prime the academy-side sectors so the first rendered frame is dressed.
    this.partition.update({ x: 0, z: 0 }, true);
  }

  _scatterTrees(rng, lowEnd, mobile) {
    const maxTrees = Math.round((lowEnd ? 350 : (mobile ? 600 : 900)) * this.vegDensityMultiplier);
    const radius = lowEnd ? 21 : (mobile ? 16.5 : 13);
    const points = poissonDiscSampling({
      x0: -490,
      z0: -490,
      width: 980,
      height: 980,
      radius,
      seed: 4242,
      maxAttempts: 18,
      maxPoints: maxTrees * 9,
    });

    let placed = 0;
    for (const point of points) {
      if (placed >= maxTrees) break;
      const { x, z } = point;
      if (!canPlaceTreeAt(x, z, this.buildingRects, this.clearings, this.terrainSeed, this.terrainOptions)) continue;

      const eco = ecosystemAt(x, z, this.terrainSeed);
      const chance = clamp01(eco.suitability.tree * 1.32);
      if (rng() > chance) continue;

      const s = 2.4 + rng() * 2.2;
      const texture = pickTreeTexture(eco, rng);
      const y = eco.height + s * 0.75;

      this._placeSprite(x, z, y, texture, s * 0.9, s * 1.6, 'tree', 2);
      this.colliders.push({
        type: 'cylinder', x, z, r: 0.35 * (s / 2.5), topY: eco.height + s * 1.4, camBlock: false,
      });
      placed++;
    }
  }

  _scatterProps(rng, lowEnd, mobile, buildingRects, inClearing) {
    const maxProps = Math.round((lowEnd ? 280 : (mobile ? 480 : 700)) * this.vegDensityMultiplier);
    const radius = lowEnd ? 15 : (mobile ? 12 : 9.5);
    const points = poissonDiscSampling({
      x0: -500,
      z0: -500,
      width: 1000,
      height: 1000,
      radius,
      seed: 7331,
      maxAttempts: 16,
      maxPoints: maxProps * 14,
    });

    let placed = 0;
    for (const point of points) {
      if (placed >= maxProps) break;
      const { x, z } = point;
      const h = terrainHeight(x, z, this.terrainSeed, this.terrainOptions);
      if (h < WATER_LEVEL + 0.4 || h > 80) continue;
      if (distanceToPath(x, z) < 3.0) continue;
      if (distanceToRiver(x, z) < 4.2) continue;
      if (inClearing(x, z)) continue;
      if (isInsideBuildingRect(x, z, buildingRects, 0.8)) continue;

      const eco = ecosystemAt(x, z, this.terrainSeed);
      const chance = clamp01(0.16 + eco.suitability.resource * 0.82);
      if (rng() > chance) continue;

      const chosen = pickPropType(eco, rng);
      const s = 0.7 + rng() * 0.9;
      const y = eco.height + (chosen.h * s) * 0.4;
      this._placeSprite(x, z, y, chosen.name, chosen.w * s, chosen.h * s, 'prop', 2);

      if (chosen.name === 'mushroom.png' || chosen.name === 'crystal.png') {
        this.resourceSites.push({
          x,
          z,
          kind: chosen.name === 'mushroom.png' ? 'mushroom' : 'crystal',
          moisture: eco.moisture,
          slope: eco.slope,
        });
      }
      placed++;
    }
  }

  _scatterGrass(rng, lowEnd, mobile, buildingRects) {
    const count = Math.round((lowEnd ? 1200 : (mobile ? 2200 : 4500)) * this.vegDensityMultiplier);
    const radius = lowEnd ? 9 : (mobile ? 5.2 : 3.9);
    const points = poissonDiscSampling({
      x0: -154,
      z0: -138,
      width: 350,
      height: 350,
      radius,
      seed: 5151,
      maxAttempts: 14,
      maxPoints: Math.ceil(count * 2.2),
    });

    const grassTypes = ['hierba_alta_clump.png', 'hierba_alta_flower.png', 'flower_patch.png'];
    let placed = 0;
    for (const point of points) {
      if (placed >= count) break;
      const { x, z } = point;
      const h = terrainHeight(x, z, this.terrainSeed, this.terrainOptions);
      if (h < WATER_LEVEL + 0.5 || h > 65) continue;
      if (distanceToPath(x, z) < 2.0) continue;
      if (distanceToRiver(x, z) < 3.4) continue;
      if (isInsideBuildingRect(x, z, buildingRects)) continue;

      const eco = ecosystemAt(x, z, this.terrainSeed);
      const chance = clamp01(eco.masks.meadow * 0.88 + eco.masks.wetland * 0.5 + eco.masks.forest * 0.24);
      if (rng() > chance) continue;

      const texture = grassTypes[Math.floor(rng() * grassTypes.length)];
      const s = 0.6 + rng() * 0.8;
      this._placeSprite(x, z, h + 0.45 * s, texture, 1.1 * s, 1.1 * s, 'grass', 1);
      placed++;
    }
  }

  _placeSprite(x, z, y, texture, width, height, kind, maxLod) {
    this.partition.add(x, z, () => {
      const sprite = createBillboard(texture, width, height);
      sprite.position.set(x, y, z);
      sprite.userData.vegetationKind = kind;
      if (kind === 'grass') {
        sprite.userData.forceHidden = !this._grassVisible;
        this.grassSprites.push(sprite);
      } else if (kind === 'tree') {
        this.treeSprites.push(sprite);
      } else {
        this.propSprites.push(sprite);
      }
      return sprite;
    }, { minLod: 0, maxLod });
  }

  _disposeChunk(group) {
    const sprites = new Set();
    group.traverse((object) => {
      if (object.isSprite) sprites.add(object);
    });
    if (sprites.size === 0) return;

    const prune = (list) => {
      for (let i = list.length - 1; i >= 0; i--) {
        if (sprites.has(list[i])) list.splice(i, 1);
      }
    };
    prune(this.treeSprites);
    prune(this.propSprites);
    prune(this.grassSprites);

    for (const sprite of sprites) {
      sprite.material?.dispose?.();
    }
  }

  setSnow(_s) {
    // Compatible con llamadas de clima
  }

  setQuality({ grass = 1, lowDetailTrees = false, shadows = true, simpleGrass = false } = {}) {
    this._grassVisible = grass > 0.1;
    for (const gs of this.grassSprites) {
      gs.userData.forceHidden = !this._grassVisible;
    }
    this.partition.refreshVisibility();
    void lowDetailTrees;
    void shadows;
    void simpleGrass;
  }

  update(dt, elapsed, playerPos = null) {
    void dt;
    void elapsed;
    if (playerPos) this.partition.update(playerPos);
  }
}
