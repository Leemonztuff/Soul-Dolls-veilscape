import * as THREE from 'three';
import { terrainHeight, WATER_LEVEL, CASTLE_PLATEAU, LAKE, distanceToPath, distanceToRiver, biomeAt, DEFAULT_TERRAIN_SEED } from './Terrain.js';
import { BIOMES, BIOME_TEMPERATE, BIOME_MAGICAL, BIOME_SWAMP } from './Biomes.js';
import { MOONSTONE_SANCTUARY, SUNKEN_WATCHTOWER, HERMIT_OVERLOOK } from './BiomeLandmarks.js';
import { makeRng, fbm2D } from '../util/noise.js';
import { opt } from '../util/perfFlags.js';
import { isLowEndMobile, prefersTouchLayout } from '../util/deviceProfile.js';
import { createBillboard } from './Billboards.js';

// Vegetación 2D mediante billboards (THREE.Sprite) para árboles, arbustos, rocas,
// cristales, setas y césped en los biomas Templado, Mágico y Pantano.

function canPlace(x, z, seed = DEFAULT_TERRAIN_SEED, options = {}) {
  const waterLevel = options?.waterLevel ?? WATER_LEVEL;
  const h = terrainHeight(x, z, seed, options);
  if (h < waterLevel + 1.1 || h > 65) return false;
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
    const waterLevel = terrainOptions?.waterLevel ?? WATER_LEVEL;
    const inClearing = (x, z) =>
      clearings.some((c) => Math.hypot(x - c.x, z - c.z) < c.r);

    this.group = new THREE.Group();
    this.treeSprites = [];
    this.propSprites = [];
    this.grassSprites = [];
    this.treeLodNear = [];
    this.treeLodFar = [];
    const self = this;
    this.grass = { get count() { return self.grassSprites.length; } };
    this.colliders = [];

    const rng = makeRng(4242);
    const lowEnd = isLowEndMobile();
    const mobile = prefersTouchLayout();

    // 1. Árboles en Billboard por Bioma
    const MAX_TREES = Math.round((lowEnd ? 350 : (mobile ? 600 : 900)) * vegDensityMultiplier);
    let attempts = 0;

    while (this.treeSprites.length < MAX_TREES && attempts < MAX_TREES * 16) {
      attempts++;
      const x = (rng() - 0.5) * 980;
      const z = (rng() - 0.5) * 980;

      if (!canPlaceTreeAt(x, z, buildingRects, clearings, terrainSeed, terrainOptions)) continue;

      const bio = biomeAt(x, z);
      const density = fbm2D(x * 0.0075, z * 0.0075, { octaves: 3, seed: 77 });
      if (rng() > density * 1.3) continue;

      const h = terrainHeight(x, z, terrainSeed, terrainOptions);
      const s = 2.4 + rng() * 2.2;

      let texName = 'arbol_roble.png';
      if (bio.primary === BIOME_MAGICAL) {
        texName = rng() < 0.5 ? 'arbol_hongo_arcano.png' : 'arbol_hongo.png';
      } else if (bio.primary === BIOME_SWAMP) {
        texName = rng() < 0.5 ? 'arbol_sauce.png' : 'arbol_pino.png';
      } else {
        const cold = h > 35 || fbm2D(x * 0.004, z * 0.004, { seed: 42 }) > 0.6;
        if (cold) texName = rng() < 0.5 ? 'arbol_pino_nieve.png' : 'arbol_pino.png';
        else texName = rng() < 0.5 ? 'arbol_roble.png' : 'arbol_pino.png';
      }

      const sprite = createBillboard(texName, s * 0.9, s * 1.6);
      sprite.position.set(x, h + s * 0.75, z);
      this.group.add(sprite);
      this.treeSprites.push(sprite);

      this.colliders.push({
        type: 'cylinder', x, z, r: 0.35 * (s / 2.5), topY: h + s * 1.4, camBlock: false,
      });
    }

    // 2. Rocas, cristales, arbustos y setas decorativas
    const PROP_TYPES = [
      { name: 'boulder.png', w: 1.8, h: 1.5, prob: 0.35 },
      { name: 'crystal.png', w: 1.2, h: 1.8, prob: 0.15 },
      { name: 'mushroom.png', w: 0.9, h: 0.9, prob: 0.2 },
      { name: 'stump.png', w: 1.0, h: 1.0, prob: 0.15 },
      { name: 'arbusto_espinoso.png', w: 1.4, h: 1.2, prob: 0.15 },
    ];

    for (let i = 0; i < 700; i++) {
      const x = (rng() - 0.5) * 1000;
      const z = (rng() - 0.5) * 1000;
      const h = terrainHeight(x, z, terrainSeed, terrainOptions);
      if (h < waterLevel + 0.4 || h > 80) continue;
      if (distanceToPath(x, z) < 3.0) continue;
      if (distanceToRiver(x, z) < 4.2) continue;
      if (inClearing(x, z)) continue;
      if (isInsideBuildingRect(x, z, buildingRects, 0.8)) continue;

      const rVal = rng();
      let accum = 0;
      let chosen = PROP_TYPES[0];
      for (const pt of PROP_TYPES) {
        accum += pt.prob;
        if (rVal <= accum) { chosen = pt; break; }
      }

      const s = 0.7 + rng() * 0.9;
      const sprite = createBillboard(chosen.name, chosen.w * s, chosen.h * s);
      sprite.position.set(x, h + (chosen.h * s) * 0.4, z);
      this.group.add(sprite);
      this.propSprites.push(sprite);
    }

    // 3. Césped alto y flores en 2D (billboards distribuidos)
    const GRASS_COUNT = Math.round((lowEnd ? 1200 : (mobile ? 2200 : 4500)) * vegDensityMultiplier);
    this.grassSprites = [];
    const GRASS_TYPES = ['hierba_alta_clump.png', 'hierba_alta_flower.png', 'flower_patch.png'];

    for (let i = 0; i < GRASS_COUNT; i++) {
      const x = 21 + (rng() - 0.5) * 350;
      const z = 37 + (rng() - 0.5) * 350;
      const h = terrainHeight(x, z, terrainSeed, terrainOptions);
      if (h < waterLevel + 0.5 || h > 65) continue;
      if (distanceToPath(x, z) < 2.0) continue;
      if (distanceToRiver(x, z) < 3.4) continue;
      if (isInsideBuildingRect(x, z, buildingRects)) continue;

      const tName = GRASS_TYPES[Math.floor(rng() * GRASS_TYPES.length)];
      const s = 0.6 + rng() * 0.8;
      const sprite = createBillboard(tName, 1.1 * s, 1.1 * s);
      sprite.position.set(x, h + 0.45 * s, z);
      this.group.add(sprite);
      this.grassSprites.push(sprite);
    }

    scene.add(this.group);
  }

  setSnow(_s) {
    // Compatible con llamadas de clima
  }

  setQuality({ grass = 1, lowDetailTrees = false, shadows = true, simpleGrass = false } = {}) {
    const showGrass = grass > 0.1;
    for (const gs of this.grassSprites) gs.visible = showGrass;
    void lowDetailTrees;
    void shadows;
    void simpleGrass;
  }

  update(dt, elapsed, playerPos = null) {
    void dt;
    void elapsed;
    void playerPos;
  }
}
