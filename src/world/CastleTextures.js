// Procedural seed-driven Pixel-Art PBR texture generator for Veilspire Castle:
// synthesizes crisp NearestFilter albedo + Sobel tangent-space normal + roughness
// DataTextures using the SoulDolls - Veilspire Brand Kit palette.
// Runs synchronously in both browser and headless Node without external PNG assets.

import { generatePixelPBRTile, createPixelDataTexture } from './ProceduralPixelTiles.js';

export function generateCastlePixelPBRTextures({
  seed = 1337,
  tileSize = 64,
  normalStrength = 2.8,
} = {}) {
  const wallTile = generatePixelPBRTile('castleWall', {
    seed,
    size: tileSize,
    normalStrength,
  });
  const wallAlbedoTex = createPixelDataTexture(wallTile.albedo, tileSize, tileSize, {
    srgb: true,
    repeat: true,
  });
  wallAlbedoTex.name = 'castle-pixel-wall-albedo';
  const wallNRTex = createPixelDataTexture(wallTile.normalRough, tileSize, tileSize, {
    srgb: false,
    repeat: true,
  });
  wallNRTex.name = 'castle-pixel-wall-normal-rough';

  const courtTile = generatePixelPBRTile('castleCourtyard', {
    seed: seed + 1103,
    size: tileSize,
    normalStrength: normalStrength * 0.9,
  });
  const courtyardAlbedoTex = createPixelDataTexture(courtTile.albedo, tileSize, tileSize, {
    srgb: true,
    repeat: true,
  });
  courtyardAlbedoTex.name = 'castle-pixel-courtyard-albedo';
  const courtyardNRTex = createPixelDataTexture(courtTile.normalRough, tileSize, tileSize, {
    srgb: false,
    repeat: true,
  });
  courtyardNRTex.name = 'castle-pixel-courtyard-normal-rough';

  const woodTile = generatePixelPBRTile('woodPlank', {
    seed: seed + 2207,
    size: tileSize,
    normalStrength: normalStrength * 0.85,
  });
  const woodAlbedoTex = createPixelDataTexture(woodTile.albedo, tileSize, tileSize, {
    srgb: true,
    repeat: true,
  });
  woodAlbedoTex.name = 'castle-pixel-wood-albedo';
  const woodNRTex = createPixelDataTexture(woodTile.normalRough, tileSize, tileSize, {
    srgb: false,
    repeat: true,
  });
  woodNRTex.name = 'castle-pixel-wood-normal-rough';

  return {
    seed,
    tileSize,
    wall: { albedoTex: wallAlbedoTex, normalRoughTex: wallNRTex, tile: wallTile },
    courtyard: { albedoTex: courtyardAlbedoTex, normalRoughTex: courtyardNRTex, tile: courtTile },
    wood: { albedoTex: woodAlbedoTex, normalRoughTex: woodNRTex, tile: woodTile },
  };
}
