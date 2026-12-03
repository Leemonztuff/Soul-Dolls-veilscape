import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { generateCastlePixelPBRTextures } from '../../src/world/CastleTextures.js';
import { Castle, setCastlePixelTextures } from '../../src/world/Castle.js';
import { CASTLE_PLATEAU } from '../../src/world/Terrain.js';

describe('Castle seeded Pixel-Art PBR textures', () => {
  it('generates synchronous NearestFilter albedo and normal/roughness DataTextures for walls, courtyard, and wood', () => {
    const bundle = generateCastlePixelPBRTextures({ seed: 1337, tileSize: 64, normalStrength: 2.8 });
    assert.equal(bundle.tileSize, 64);

    for (const part of [bundle.wall, bundle.courtyard, bundle.wood]) {
      assert.equal(part.albedoTex.colorSpace, THREE.SRGBColorSpace);
      assert.equal(part.normalRoughTex.colorSpace, THREE.NoColorSpace);
      assert.equal(part.albedoTex.magFilter, THREE.NearestFilter);
      assert.equal(part.normalRoughTex.magFilter, THREE.NearestFilter);
      assert.equal(part.albedoTex.wrapS, THREE.RepeatWrapping);
      assert.equal(part.albedoTex.wrapT, THREE.RepeatWrapping);
      assert.equal(part.albedoTex.generateMipmaps, false);
    }

    const same = generateCastlePixelPBRTextures({ seed: 1337, tileSize: 64, normalStrength: 2.8 });
    assert.deepEqual(bundle.wall.tile.albedo, same.wall.tile.albedo);
    assert.deepEqual(bundle.courtyard.tile.normalRough, same.courtyard.tile.normalRough);
  });

  it('constructs Castle and re-seeds castle PBR uniforms safely in headless Node', () => {
    const bundle = setCastlePixelTextures({ seed: 2026, tileSize: 64, normalStrength: 1.15 });
    assert.ok(bundle.wall.albedoTex);

    const scene = new THREE.Scene();
    const castle = new Castle(scene);
    assert.ok(castle.group.children.length > 0);
    assert.ok(castle.colliders.length > 0);
    assert.ok(castle.hallBounds.minX < CASTLE_PLATEAU.x);
  });
});
