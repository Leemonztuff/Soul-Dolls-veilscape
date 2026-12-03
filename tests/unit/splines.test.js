import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PATH_SEGMENTS,
  RIVER_SPLINES,
  BUILDING_PADS,
  SAMPLED_ROAD_SPLINES,
  catmullRomPoint,
  sampleCatmullRomChain,
  getCarvingField,
  evaluateCarvedHeight,
} from '../../src/world/Splines.js';
import {
  terrainHeight,
  baseTerrainHeight,
  distanceToPath,
  distanceToRiver,
  WATER_LEVEL,
  CASTLE_PLATEAU,
  LAKE,
  DEFAULT_TERRAIN_SEED,
} from '../../src/world/Terrain.js';
import { canPlaceTreeAt } from '../../src/world/Vegetation.js';

describe('Spline Roads, Rivers & Terrain Carving', () => {
  it('evaluates Catmull-Rom splines exactly through all control points with smooth curvature', () => {
    const pts = [[0, 0], [10, 0], [20, 12], [35, 10]];
    const mid = catmullRomPoint(pts[0], pts[1], pts[2], pts[3], 0.5);
    assert.ok(Math.hypot(mid[0] - 15, mid[1] - 6) > 0.1, 'Midpoint should curve smoothly rather than stay strictly linear');

    const chain = sampleCatmullRomChain(pts, 2.5);
    assert.ok(chain.length > pts.length);
    for (const [cx, cz] of pts) {
      const minD = Math.min(...chain.map((s) => Math.hypot(s.x - cx, s.z - cz)));
      assert.ok(minD < 1e-6, `Sampled chain must pass through control point (${cx}, ${cz})`);
    }
  });

  it('keeps road and river spline distances accurate and smooth along bends', () => {
    for (const branch of PATH_SEGMENTS) {
      for (const [cx, cz] of branch) {
        assert.ok(distanceToPath(cx, cz) < 1e-3, `Control point (${cx}, ${cz}) must lie on road spline`);
      }
    }

    for (const river of RIVER_SPLINES) {
      for (const [rx, rz] of river.points) {
        assert.ok(distanceToRiver(rx, rz) < 1e-3, `River point (${rx}, ${rz}) must lie on river spline`);
      }
    }

    // Check sampled road tangent normals are unit-length
    for (const poly of SAMPLED_ROAD_SPLINES) {
      for (const s of poly.samples) {
        const len = Math.hypot(s.nx, s.nz);
        assert.ok(Math.abs(len - 1) < 1e-5, `Normal must be unit length, got ${len}`);
      }
    }
  });

  it('carves monotonic downstream elevated river channel feeding into the lake', () => {
    const field = getCarvingField(
      DEFAULT_TERRAIN_SEED,
      {},
      (px, pz) => baseTerrainHeight(px, pz, DEFAULT_TERRAIN_SEED, {}),
      { waterLevel: WATER_LEVEL, castlePlateau: CASTLE_PLATEAU }
    );

    const creek = field.riverProfiles.find((r) => r.river.id === 'highland_creek');
    assert.ok(creek && creek.surfaceH, 'highland_creek must produce an elevated water surface profile');

    for (let i = 1; i < creek.surfaceH.length; i++) {
      assert.ok(
        creek.surfaceH[i] <= creek.surfaceH[i - 1] + 1e-6,
        `River surface must flow monotonically downhill at step ${i}: ${creek.surfaceH[i]} > ${creek.surfaceH[i - 1]}`
      );
    }

    const tailSurface = creek.surfaceH[creek.surfaceH.length - 1];
    assert.ok(Math.abs(tailSurface - WATER_LEVEL) < 0.2, `River tail should meet lake level (${WATER_LEVEL}), got ${tailSurface}`);

    // Riverbed along the creek must sit below the water surface
    for (let i = 0; i < creek.samples.length; i += 6) {
      const s = creek.samples[i];
      const baseH = baseTerrainHeight(s.x, s.z, DEFAULT_TERRAIN_SEED, {});
      const h = evaluateCarvedHeight(s.x, s.z, baseH, field);
      assert.ok(h < creek.surfaceH[i] - 0.5, `Carved riverbed (${h}) must sit below water surface (${creek.surfaceH[i]})`);
    }
  });

  it('smooths road centerlines and preserves submerged lake basin on swamp causeway', () => {
    // Check lake basin remains submerged even though Path 3 passes near/through it
    const lakeH = terrainHeight(LAKE.x, LAKE.z);
    assert.ok(lakeH < WATER_LEVEL - 2.0, `Lake center must remain deeply submerged: ${lakeH}`);
    assert.ok(terrainHeight(240, 145) < WATER_LEVEL, 'Submerged causeway point (240, 145) must stay underwater');

    // Cross-slope across Imperial Approach dry road should be gently leveled near centerline
    const roadSamples = SAMPLED_ROAD_SPLINES[0].samples;
    let maxCenterTilt = 0;
    for (const s of roadSamples) {
      const hCenter = terrainHeight(s.x, s.z);
      if (hCenter < WATER_LEVEL) continue;
      const hL = terrainHeight(s.x - s.nx * 1.4, s.z - s.nz * 1.4);
      const hR = terrainHeight(s.x + s.nx * 1.4, s.z + s.nz * 1.4);
      maxCenterTilt = Math.max(maxCenterTilt, Math.abs(hL - hR));
    }
    assert.ok(maxCenterTilt < 1.2, `Road cross-section should be smoothly leveled, max tilt=${maxCenterTilt}`);
  });

  it('levels foundation pads around Mirefall cottages, ruins, and landmarks', () => {
    const field = getCarvingField(
      DEFAULT_TERRAIN_SEED,
      {},
      (px, pz) => baseTerrainHeight(px, pz, DEFAULT_TERRAIN_SEED, {}),
      { waterLevel: WATER_LEVEL, castlePlateau: CASTLE_PLATEAU }
    );
    const carvedHeight = (x, z) => evaluateCarvedHeight(
      x,
      z,
      baseTerrainHeight(x, z, DEFAULT_TERRAIN_SEED, {}),
      field,
    );

    for (const pad of BUILDING_PADS) {
      const centerH = carvedHeight(pad.x, pad.z);
      if (pad.minClearance != null) {
        assert.ok(
          centerH >= WATER_LEVEL + pad.minClearance - 0.15,
          `Pad ${pad.id} must clear water level: ${centerH}`
        );
      }

      const rTest = Math.max(1.5, pad.innerR * 0.7);
      const offsets = [[rTest, 0], [-rTest, 0], [0, rTest], [0, -rTest]];
      for (const [dx, dz] of offsets) {
        const edgeH = carvedHeight(pad.x + dx, pad.z + dz);
        assert.ok(
          Math.abs(edgeH - centerH) < 0.75,
          `Pad ${pad.id} foundation must be flat within innerR: center=${centerH}, edge=${edgeH}`
        );
      }
    }
  });

  it('blocks tree placement inside carved river channels while keeping determinism', () => {
    const riverPt = RIVER_SPLINES[0].points[2];
    assert.equal(canPlaceTreeAt(riverPt[0], riverPt[1], [], []), false);

    assert.equal(
      terrainHeight(148, -178, DEFAULT_TERRAIN_SEED),
      terrainHeight(148, -178, DEFAULT_TERRAIN_SEED)
    );
    assert.notEqual(
      terrainHeight(148, -178, DEFAULT_TERRAIN_SEED),
      terrainHeight(148, -178, 999)
    );
  });
});
