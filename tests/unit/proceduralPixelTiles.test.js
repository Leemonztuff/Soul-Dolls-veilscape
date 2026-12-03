import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { PIXEL_BIOME_RAMPS, BRAND_KIT, quantizeRampColor } from '../../src/world/PixelArtPalette.js';
import {
  TERRAIN_PIXEL_SLOTS,
  buildTerrainPixelAtlas,
  generatePixelPBRTile,
} from '../../src/world/ProceduralPixelTiles.js';
import {
  buildTerrainControlData,
  previewBrandPixelColor,
  ProceduralTerrainSkin,
} from '../../src/world/ProceduralTerrainSkin.js';
import { CASTLE_PLATEAU, LAKE, PATH_POINTS } from '../../src/world/Terrain.js';

describe('Procedural Brand-Kit Pixel-Art PBR tile & terrain system', () => {
  it('defines 4-stop Brand Kit ramps and quantizes cleanly within ramp RGB bounds', () => {
    assert.ok(BRAND_KIT.obsidian);
    assert.ok(BRAND_KIT.arcanePurple);
    assert.ok(BRAND_KIT.sunGold);
    assert.ok(BRAND_KIT.aetherTeal);

    for (const key of ['grass', 'magical', 'road', 'castleWall', 'castleCourtyard', 'woodPlank', 'rock', 'sand', 'snow']) {
      const ramp = PIXEL_BIOME_RAMPS[key];
      assert.equal(ramp.stops.length, 4, `${key} stops`);
      const q = quantizeRampColor(ramp.stops, 0.5, 0.0);
      assert.equal(q.length, 3);
      for (let c = 0; c < 3; c++) {
        assert.ok(q[c] >= 0 && q[c] <= 255, `${key} channel ${c} in bounds`);
      }
      // At exact stops with zero dither, quantizeRampColor snaps strictly onto ramp stops
      const lo = quantizeRampColor(ramp.stops, 0, 0);
      assert.deepEqual(lo, ramp.stops[0]);
    }
  });

  it('synthesizes deterministic toroidal pixel-art PBR buffers with valid unit normals', () => {
    const a = generatePixelPBRTile('castleWall', { seed: 42, size: 64 });
    const b = generatePixelPBRTile('castleWall', { seed: 42, size: 64 });
    const c = generatePixelPBRTile('castleWall', { seed: 99, size: 64 });

    assert.equal(a.albedo.byteLength, 64 * 64 * 4);
    assert.equal(a.normal.byteLength, 64 * 64 * 4);
    assert.equal(a.roughness.byteLength, 64 * 64 * 4);
    assert.deepEqual(a.albedo, b.albedo);
    assert.deepEqual(a.normalRough, b.normalRough);

    let diffs = 0;
    for (let i = 0; i < a.albedo.length; i += 4) {
      if (a.albedo[i] !== c.albedo[i]) diffs++;
    }
    assert.ok(diffs > 50, 'different seeds must produce distinct stone layouts');

    // Verify Sobel normal vectors decode to unit length and roughness varies realistically
    let minR = 255;
    let maxR = 0;
    for (let i = 0; i < a.normalRough.length; i += 4) {
      const nx = (a.normalRough[i] / 255) * 2 - 1;
      const ny = (a.normalRough[i + 1] / 255) * 2 - 1;
      const nz = (a.normalRough[i + 2] / 255) * 2 - 1;
      const len = Math.hypot(nx, ny, nz);
      assert.ok(len > 0.92 && len < 1.08, `unit normal length=${len}`);
      minR = Math.min(minR, a.normalRough[i + 3]);
      maxR = Math.max(maxR, a.normalRough[i + 3]);
    }
    assert.ok(maxR - minR >= 25, 'roughness channel should differentiate mortar from stone');
  });

  it('packs 8 biome PBR tiles into a crisp NearestFilter 4x2 atlas under 0.5 MB', () => {
    const atlas = buildTerrainPixelAtlas({ seed: 11, tileSize: 64 });
    assert.equal(TERRAIN_PIXEL_SLOTS.length, 8);
    assert.equal(atlas.width, 256);
    assert.equal(atlas.height, 128);
    assert.equal(atlas.albedoTex.colorSpace, THREE.SRGBColorSpace);
    assert.equal(atlas.normalRoughTex.colorSpace, THREE.NoColorSpace);
    assert.equal(atlas.albedoTex.magFilter, THREE.NearestFilter);
    assert.equal(atlas.normalRoughTex.magFilter, THREE.NearestFilter);
    assert.equal(atlas.albedoTex.generateMipmaps, false);

    const totalKB = (atlas.albedoBuf.byteLength + atlas.normalRoughBuf.byteLength) / 1024;
    assert.ok(totalKB <= 300, `expected compact atlas, got ${totalKB} KB`);
  });

  it('builds terrain splat control data matching castle, roads, lake shores, and studio preview', () => {
    const ctrl = buildTerrainControlData({ resolution: 128, seed: 11 });
    assert.equal(ctrl.data.byteLength, 128 * 128 * 4);

    const sampleAt = (x, z) => {
      const px = Math.max(0, Math.min(127, Math.floor(((x + 600) / 1200) * 128)));
      const py = Math.max(0, Math.min(127, Math.floor(((z + 600) / 1200) * 128)));
      const idx = (py * 128 + px) * 4;
      return {
        r: ctrl.data[idx],
        g: ctrl.data[idx + 1],
        b: ctrl.data[idx + 2],
        a: ctrl.data[idx + 3],
      };
    };

    const castleSample = sampleAt(CASTLE_PLATEAU.x, CASTLE_PLATEAU.z);
    assert.ok(castleSample.r > 200, `expected castle plaza channel > 200, got ${castleSample.r}`);

    const [rx, rz] = PATH_POINTS[2];
    const roadSample = sampleAt(rx, rz);
    assert.ok(roadSample.r > 25 && roadSample.r <= 170, `expected road band on R channel, got ${roadSample.r}`);

    // At least one point on the lake shore ring or riverbank carries strong sand/wetland signal
    let maxShoreB = 0;
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const sx = LAKE.x + Math.cos(ang) * (LAKE.radius * 0.55);
      const sz = LAKE.z + Math.sin(ang) * (LAKE.radius * 0.55);
      maxShoreB = Math.max(maxShoreB, sampleAt(sx, sz).b);
    }
    assert.ok(maxShoreB >= 40, `expected lake shore band on B channel, got ${maxShoreB}`);

    assert.match(previewBrandPixelColor(CASTLE_PLATEAU.x, CASTLE_PLATEAU.z, 11), /^#[0-9a-f]{6}$/i);
  });

  it('wires ProceduralTerrainSkin enable, live parameter updates, and disable cleanly', () => {
    let activeCfg = null;
    const mockTerrain = {
      seed: 11,
      pixelSkinEnabled: false,
      setProceduralPixelSkin(cfg) {
        this.pixelSkinEnabled = true;
        activeCfg = cfg;
      },
      setProceduralPixelParams(patch) {
        Object.assign(activeCfg, patch);
      },
      clearProceduralPixelSkin() {
        this.pixelSkinEnabled = false;
        activeCfg = null;
      },
    };

    const skin = new ProceduralTerrainSkin(mockTerrain, { seed: 77, tileSize: 64, tileMeters: 6 });
    const res = skin.enable();
    assert.equal(skin.enabled, true);
    assert.equal(mockTerrain.pixelSkinEnabled, true);
    assert.ok(res.stats.vramKB <= 512);

    skin.setTileScale(8.5);
    skin.setNormalStrength(1.4);
    assert.equal(activeCfg.tileMeters, 8.5);
    assert.equal(activeCfg.normalStrength, 1.4);

    skin.disable();
    assert.equal(skin.enabled, false);
    assert.equal(mockTerrain.pixelSkinEnabled, false);
  });
});
