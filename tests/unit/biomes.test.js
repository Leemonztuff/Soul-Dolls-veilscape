import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  terrainHeight,
  distanceToPath,
  WATER_LEVEL,
  CASTLE_PLATEAU,
  LAKE,
  PATH_SEGMENTS,
  DEFAULT_TERRAIN_SEED,
} from '../../src/world/Terrain.js';
import {
  biomeAt,
  BIOME_TEMPERATE,
  BIOME_MAGICAL,
  BIOME_SWAMP,
  BIOMES,
  FOREST_CLEARINGS,
  DEFAULT_BIOME_SEED,
} from '../../src/world/Biomes.js';
import {
  MOONSTONE_SANCTUARY,
  SUNKEN_WATCHTOWER,
  HERMIT_OVERLOOK,
} from '../../src/world/BiomeLandmarks.js';
import { canPlaceTreeAt, isInsideBuildingRect } from '../../src/world/Vegetation.js';
import { VILLAGE, RUINS } from '../../src/world/Settlements.js';
import { CAVERN } from '../../src/world/Cavern.js';
import { BOSS_ARENA } from '../../src/combat/Boss.js';

describe('Biomes & Procedural Expansion (Phase 1)', () => {
  it('evaluates deterministic biome weights and partitions', () => {
    const p1 = biomeAt(30, 90);
    const p1Again = biomeAt(30, 90);
    assert.deepEqual(p1, p1Again, 'Same coordinates must produce identical biome weights');

    // Check primary biome classification
    const temperateCenter = biomeAt(30, 90);
    assert.equal(temperateCenter.primary, BIOME_TEMPERATE, 'Southern valley must be Temperate Forest');
    assert.ok(temperateCenter.temperate > 0.45);

    const magicalCenter = biomeAt(-300, -160);
    assert.equal(magicalCenter.primary, BIOME_MAGICAL, 'Northwest expanse must be Magical Forest');
    assert.ok(magicalCenter.magical > 0.45);

    const swampCenter = biomeAt(310, -10);
    assert.equal(swampCenter.primary, BIOME_SWAMP, 'East lowlands must be Swamp');
    assert.ok(swampCenter.swamp > 0.45);
  });

  it('produces identical terrain for same seed and different worlds for different seeds', () => {
    const sampleCoords = [
      [30, 90],
      [-120, -20],
      [140, 20],
      [-150, 210],
      [180, -180],
    ];

    for (const [x, z] of sampleCoords) {
      assert.equal(
        terrainHeight(x, z, DEFAULT_TERRAIN_SEED),
        terrainHeight(x, z, DEFAULT_TERRAIN_SEED),
        `Same seed must produce identical terrain at (${x}, ${z})`
      );
      assert.deepEqual(
        biomeAt(x, z, DEFAULT_BIOME_SEED),
        biomeAt(x, z, DEFAULT_BIOME_SEED),
        `Same seed must produce identical biome weights at (${x}, ${z})`
      );
    }

    let terrainDiffs = 0;
    let biomeDiffs = 0;
    for (const [x, z] of sampleCoords) {
      const hA = terrainHeight(x, z, DEFAULT_TERRAIN_SEED);
      const hB = terrainHeight(x, z, 999);
      if (Math.abs(hA - hB) > 0.5) terrainDiffs++;

      const bA = biomeAt(x, z, DEFAULT_BIOME_SEED);
      const bB = biomeAt(x, z, 999);
      if (Math.abs(bA.magical - bB.magical) > 0.02 || Math.abs(bA.swamp - bB.swamp) > 0.02) {
        biomeDiffs++;
      }
    }
    assert.ok(terrainDiffs >= 3, 'Different terrain seeds must yield distinct heightfields');
    assert.ok(biomeDiffs >= 3, 'Different biome seeds must yield distinct biome distributions');
  });

  it('guarantees normalized weights and smooth continuous transitions without NaNs', () => {
    for (let x = -450; x <= 450; x += 30) {
      for (let z = -450; z <= 450; z += 30) {
        const bio = biomeAt(x, z);
        const wSum = bio.temperate + bio.magical + bio.swamp;
        assert.ok(!Number.isNaN(wSum), `Weight sum at (${x}, ${z}) is NaN`);
        assert.ok(Math.abs(wSum - 1.0) < 1e-4, `Weights at (${x}, ${z}) must sum to 1.0, got ${wSum}`);
        assert.ok(bio.temperate >= 0 && bio.temperate <= 1);
        assert.ok(bio.magical >= 0 && bio.magical <= 1);
        assert.ok(bio.swamp >= 0 && bio.swamp <= 1);
      }
    }
  });

  it('defines distinct biome palettes and continuous atmospheric profiles', () => {
    const keys = [BIOME_TEMPERATE, BIOME_MAGICAL, BIOME_SWAMP];
    for (const key of keys) {
      const b = BIOMES[key];
      assert.ok(b.grassBase instanceof THREE.Color);
      assert.ok(b.grassDry instanceof THREE.Color);
      assert.ok(b.rock instanceof THREE.Color);
      assert.ok(b.dirt instanceof THREE.Color);
      assert.ok(Array.isArray(b.flowerColors) && b.flowerColors.length >= 3);
      assert.ok(b.atmosphere, `${key} must define an atmosphere profile`);
      assert.ok(b.atmosphere.fogTint instanceof THREE.Color);
      assert.ok(b.atmosphere.hemiTint instanceof THREE.Color);
      assert.ok(b.atmosphere.fogDensityMult >= 1.0);
    }
    // Swamp has denser atmosphere than Temperate Forest
    assert.ok(BIOMES[BIOME_SWAMP].atmosphere.fogDensityMult > BIOMES[BIOME_TEMPERATE].atmosphere.fogDensityMult);
    // Natural clearings exist in all three biomes
    assert.equal(FOREST_CLEARINGS.length, 3);
    for (const clearing of FOREST_CLEARINGS) {
      assert.ok(clearing.r >= 12);
      assert.ok(Number.isFinite(terrainHeight(clearing.x, clearing.z)));
    }
  });

  it('guarantees no abrupt height cliffs on biome borders', () => {
    for (let t = 0; t <= 1; t += 0.05) {
      const x = 30 + (-300 - 30) * t;
      const z = 90 + (-160 - 90) * t;
      const h1 = terrainHeight(x, z);
      const h2 = terrainHeight(x + 2, z + 2);
      const slope = Math.abs(h2 - h1) / Math.hypot(2, 2);
      assert.ok(slope < 1.65, `Discontinuity detected at transition (${x}, ${z}): slope=${slope}`);
    }

    for (let t = 0; t <= 1; t += 0.05) {
      const x = 30 + (310 - 30) * t;
      const z = 90 + (-10 - 90) * t;
      const h1 = terrainHeight(x, z);
      const h2 = terrainHeight(x + 2, z + 2);
      const slope = Math.abs(h2 - h1) / Math.hypot(2, 2);
      assert.ok(slope < 1.65, `Discontinuity detected at transition (${x}, ${z}): slope=${slope}`);
    }
  });

  it('preserves existing critical landmarks, heights, and water level', () => {
    const castleH = terrainHeight(CASTLE_PLATEAU.x, CASTLE_PLATEAU.z);
    assert.ok(castleH > 22 && castleH < 30, `Castle plateau height must be ~26, got ${castleH}`);

    const lakeH = terrainHeight(LAKE.x, LAKE.z);
    assert.ok(lakeH < WATER_LEVEL, `Lake basin must be submerged, got ${lakeH} vs water ${WATER_LEVEL}`);
    assert.equal(WATER_LEVEL, -2.2);

    const villageH = terrainHeight(VILLAGE.x, VILLAGE.z);
    assert.ok(villageH > WATER_LEVEL + 1.0, `Mirefall village must be dry land`);

    const ruinsH = terrainHeight(RUINS.x, RUINS.z);
    assert.ok(Number.isFinite(ruinsH));

    const cavernH = terrainHeight(CAVERN.x, CAVERN.z);
    assert.ok(Number.isFinite(cavernH));

    const bossH = terrainHeight(BOSS_ARENA.x, BOSS_ARENA.z);
    assert.ok(bossH > WATER_LEVEL, `Boss arena must remain above water level, got ${bossH}`);
  });

  it('connects all regions and POIs via the path network', () => {
    assert.ok(PATH_SEGMENTS.length >= 6, 'Must have at least 6 path branches');

    assert.ok(distanceToPath(2, -92) < 0.2);
    assert.ok(distanceToPath(146, 238) < 0.2);
    assert.ok(distanceToPath(-235, -70) < 0.2);
    assert.ok(distanceToPath(MOONSTONE_SANCTUARY.x, MOONSTONE_SANCTUARY.z) < 0.2);
    assert.ok(distanceToPath(SUNKEN_WATCHTOWER.x, SUNKEN_WATCHTOWER.z) < 0.2);
    assert.ok(distanceToPath(HERMIT_OVERLOOK.x, HERMIT_OVERLOOK.z) < 0.2);
    assert.ok(distanceToPath(CAVERN.x, CAVERN.z) < 0.2);

    for (const seg of PATH_SEGMENTS) {
      for (let i = 0; i < seg.length - 1; i++) {
        const [ax, az] = seg[i], [bx, bz] = seg[i + 1];
        const hA = terrainHeight(ax, az);
        const hB = terrainHeight(bx, bz);
        const dist = Math.hypot(bx - ax, bz - az);
        const slope = Math.abs(hB - hA) / dist;
        assert.ok(slope < 1.15, `Path segment [${ax},${az}] -> [${bx},${bz}] too steep: ${slope}`);
      }
    }
  });

  it('keeps trees and obstacles out of buildings, clearings, and paths', () => {
    const sampleBuildings = [
      { minX: 140, maxX: 160, minZ: 235, maxZ: 255 },
      { minX: -245, maxX: -225, minZ: -80, maxZ: -60 },
    ];
    const sampleClearings = [
      ...FOREST_CLEARINGS.map(({ x, z, r }) => ({ x, z, r })),
      { x: MOONSTONE_SANCTUARY.x, z: MOONSTONE_SANCTUARY.z, r: MOONSTONE_SANCTUARY.r },
      { x: SUNKEN_WATCHTOWER.x, z: SUNKEN_WATCHTOWER.z, r: SUNKEN_WATCHTOWER.r },
      { x: HERMIT_OVERLOOK.x, z: HERMIT_OVERLOOK.z, r: HERMIT_OVERLOOK.r },
    ];

    // Inside buildings must be rejected
    assert.equal(isInsideBuildingRect(150, 245, sampleBuildings), true);
    assert.equal(canPlaceTreeAt(150, 245, sampleBuildings, sampleClearings), false);
    assert.equal(canPlaceTreeAt(-235, -70, sampleBuildings, sampleClearings), false);

    // On paths must be rejected
    assert.equal(canPlaceTreeAt(10, 52, sampleBuildings, sampleClearings), false);
    assert.equal(canPlaceTreeAt(285, 75, sampleBuildings, sampleClearings), false);
    assert.equal(canPlaceTreeAt(-130, -48, sampleBuildings, sampleClearings), false);

    // Inside clearings & POIs must be rejected
    for (const c of sampleClearings) {
      assert.equal(canPlaceTreeAt(c.x, c.z, sampleBuildings, sampleClearings), false);
    }

    // Open forest floor far from paths/buildings/clearings must be allowed
    assert.equal(canPlaceTreeAt(80, -40, sampleBuildings, sampleClearings), true);
  });
});
