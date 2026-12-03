import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseHexAnisotropy,
  chooseHexTextureTier,
} from '../../src/world/HexTerrainSkin.js';

describe('Hex terrain texture quality tiers', () => {
  it('keeps eco phones at 1024²', () => {
    assert.equal(chooseHexTextureTier({ deviceTier: 'eco', maxTextureSize: 4096 }), 1024);
  });

  it('upgrades normal mobile tiers to 2048² when supported', () => {
    assert.equal(chooseHexTextureTier({ deviceTier: 'low', maxTextureSize: 4096 }), 2048);
    assert.equal(chooseHexTextureTier({ deviceTier: 'mid', maxTextureSize: 4096 }), 2048);
    assert.equal(chooseHexTextureTier({ deviceTier: 'high', maxTextureSize: 4096 }), 2048);
  });

  it('never asks for more than the device can hold', () => {
    assert.equal(chooseHexTextureTier({ deviceTier: 'low', maxTextureSize: 1536 }), 1536);
    assert.equal(chooseHexTextureTier({ deviceTier: 'high', maxTextureSize: 1024 }), 1024);
  });

  it('clamps anisotropy to the supported maximum', () => {
    assert.equal(chooseHexAnisotropy({ maxAnisotropy: 16 }), 8);
    assert.equal(chooseHexAnisotropy({ maxAnisotropy: 2 }), 2);
    assert.equal(chooseHexAnisotropy({ maxAnisotropy: 0 }), 1);
  });
});