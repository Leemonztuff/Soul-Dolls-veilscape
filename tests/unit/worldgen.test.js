import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  terrainHeight,
  baseTerrainHeight,
  flowAt,
  erosionAt,
  WATER_LEVEL,
  DEFAULT_TERRAIN_SEED,
} from '../../src/world/Terrain.js';
import { buildHydraulicField, sampleHydraulicField } from '../../src/world/HydraulicErosion.js';
import {
  ecosystemAt,
  moistureAt,
  temperatureAt,
  slopeAt,
  generateEnemySpawns,
} from '../../src/world/Ecosystem.js';
import { poissonDiscSampling } from '../../src/util/poisson.js';
import { WorldPartition } from '../../src/world/WorldPartition.js';

describe('Hydraulic erosion and flow maps', () => {
  it('carves channels and accumulates flow on a synthetic hill', () => {
    const heightAt = (x, z) => (
      90 * Math.exp(-(x * x + z * z) / 12000)
      + 8 * Math.sin(x * 0.05) * Math.cos(z * 0.04)
    );
    const field = buildHydraulicField({
      seed: 5,
      size: 300,
      resolution: 64,
      heightAt,
      iterations: 4,
      protect: () => 1,
    });

    let minDelta = Infinity;
    let maxFlow = 0;
    for (let i = 0; i < field.delta.length; i++) {
      minDelta = Math.min(minDelta, field.delta[i]);
      maxFlow = Math.max(maxFlow, field.flow[i]);
      assert.ok(field.flow[i] >= 0 && field.flow[i] <= 1);
    }
    assert.ok(minDelta < -0.25, `Expected carved channels, got ${minDelta}`);
    assert.ok(maxFlow > 0.8, `Expected a strong drainage channel, got ${maxFlow}`);

    const sample = sampleHydraulicField(field, 0, 0);
    assert.ok(Number.isFinite(sample.delta));
    assert.ok(sample.flow >= 0 && sample.flow <= 1);
  });

  it('is deterministic and leaves authored landmarks intact', () => {
    const samples = [[30, 90], [-120, -20], [120, 60], [300, -100]];
    for (const [x, z] of samples) {
      assert.equal(terrainHeight(x, z), terrainHeight(x, z));
      assert.deepEqual(erosionAt(x, z), erosionAt(x, z));
    }

    // The castle plateau and lake basin are protected from the erosion pass.
    assert.equal(terrainHeight(0, -120), baseTerrainHeight(0, -120));
    assert.equal(terrainHeight(210, 150), baseTerrainHeight(210, 150));
    assert.ok(terrainHeight(210, 150) < WATER_LEVEL);

    // Somewhere in the wilderness the rain network has actually cut ground.
    let carved = 0;
    for (let x = -400; x <= 400; x += 25) {
      for (let z = -400; z <= 400; z += 25) {
        if (erosionAt(x, z, DEFAULT_TERRAIN_SEED).delta < -0.4) carved++;
      }
    }
    assert.ok(carved > 5, `Expected visible erosion, found ${carved} carved samples`);
  });
});

describe('Ecosystem rules and Poisson scattering', () => {
  it('keeps Poisson points spaced and deterministic', () => {
    const options = {
      x0: -50,
      z0: -20,
      width: 100,
      height: 60,
      radius: 8,
      seed: 3,
      maxPoints: 160,
    };
    const points = poissonDiscSampling(options);
    const again = poissonDiscSampling(options);
    assert.deepEqual(points, again);
    assert.ok(points.length > 10, `Expected scattered points, got ${points.length}`);

    const minDist2 = 8 * 8;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      assert.ok(p.x >= options.x0 && p.x < options.x0 + options.width);
      assert.ok(p.z >= options.z0 && p.z < options.z0 + options.height);
      for (let j = i + 1; j < points.length; j++) {
        const q = points[j];
        const dx = p.x - q.x;
        const dz = p.z - q.z;
        assert.ok(dx * dx + dz * dz >= minDist2 - 1e-6, `Points ${i} and ${j} are too close`);
      }
    }
  });

  it('produces continuous moisture, temperature, slope and normalized splats', () => {
    let minMoisture = 1;
    let maxMoisture = 0;
    let minTemp = 1;
    let maxTemp = 0;

    for (let x = -420; x <= 420; x += 60) {
      for (let z = -420; z <= 420; z += 60) {
        const eco = ecosystemAt(x, z);
        assert.ok(eco.moisture >= 0 && eco.moisture <= 1);
        assert.ok(eco.temperature >= 0 && eco.temperature <= 1);
        assert.ok(eco.slope >= 0);
        assert.ok(eco.flow >= 0 && eco.flow <= 1);
        assert.ok(eco.suitability.tree >= 0 && eco.suitability.tree <= 1);

        const sum = Object.values(eco.splat).reduce((a, b) => a + b, 0);
        assert.ok(Math.abs(sum - 1) < 1e-6, `Splat sum must be 1, got ${sum}`);
        for (const value of Object.values(eco.masks)) {
          assert.ok(value >= 0 && value <= 1);
        }

        minMoisture = Math.min(minMoisture, eco.moisture);
        maxMoisture = Math.max(maxMoisture, eco.moisture);
        minTemp = Math.min(minTemp, eco.temperature);
        maxTemp = Math.max(maxTemp, eco.temperature);
      }
    }

    assert.ok(maxMoisture - minMoisture > 0.2, 'Moisture should vary across the world');
    assert.ok(maxTemp - minTemp > 0.2, 'Temperature should vary with altitude');
  });

  it('places wilderness enemies on dry, walkable, off-path ground', () => {
    const spawns = generateEnemySpawns({ count: 4, seed: 123 });
    assert.ok(spawns.length > 0);
    assert.ok(spawns.length <= 4);
    for (const spawn of spawns) {
      assert.ok(spawn.kind === 'wisp' || spawn.kind === 'golem');
      assert.ok(terrainHeight(spawn.x, spawn.z) > WATER_LEVEL + 2);
      assert.ok(slopeAt(spawn.x, spawn.z) <= 0.95);
      assert.ok(moistureAt(spawn.x, spawn.z) >= 0);
      assert.ok(temperatureAt(spawn.x, spawn.z) >= 0);
    }
  });
});

describe('World partition chunk streaming', () => {
  it('loads nearby sectors, keeps LOD state and unloads distant ones', () => {
    const scene = new THREE.Scene();
    let disposed = 0;
    let built = 0;
    const partition = new WorldPartition(scene, {
      chunkSize: 100,
      loadRadius: 1,
      unloadRadius: 2,
      lodDistances: [60, 200],
      name: 'test-partition',
      dispose: () => { disposed++; },
    });

    const builder = () => {
      built++;
      return new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshBasicMaterial(),
      );
    };
    partition.add(10, 10, builder);
    const revisionBefore = partition.revision;
    partition.update({ x: 10, z: 10 }, true);

    let stats = partition.getStats();
    assert.equal(stats.loadedChunks, 1);
    assert.equal(stats.loadedObjects, 1);
    assert.equal(built, 1);
    assert.equal(partition.root.children.length, 1);
    assert.ok(partition.revision > revisionBefore);

    // Forcing the same position must not rebuild an already loaded chunk.
    partition.update({ x: 10, z: 10 }, true);
    assert.equal(built, 1);

    partition.update({ x: 800, z: 800 });
    stats = partition.getStats();
    assert.equal(stats.loadedChunks, 0);
    assert.equal(stats.loadedObjects, 0);
    assert.equal(disposed, 1);
    assert.equal(partition.root.children.length, 0);
  });

  it('hides detail objects outside their LOD band', () => {
    const scene = new THREE.Scene();
    const partition = new WorldPartition(scene, {
      chunkSize: 100,
      loadRadius: 2,
      unloadRadius: 3,
      lodDistances: [10, 500],
    });

    let detail = null;
    partition.add(0, 0, () => {
      detail = new THREE.Object3D();
      return detail;
    }, { maxLod: 0 });
    partition.update({ x: 50, z: 50 }, true);

    const stats = partition.getStats();
    assert.equal(stats.loadedChunks, 1);
    assert.equal(detail.visible, true);

    partition.update({ x: 300, z: 0 }, true);
    assert.equal(detail.visible, false);
  });
});
