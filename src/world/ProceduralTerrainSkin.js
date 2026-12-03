// Procedural seed-driven Pixel-Art PBR Terrain Skin.
//
// Synthesizes a compact 4×2 biome pixel-art PBR atlas (albedo + normal/roughness)
// and a 256×256 world splat control map directly from the world seed, ecosystem,
// rivers/roads, and castle plateau — zero external tile PNGs and < 0.5 MB VRAM.

import * as THREE from 'three';
import {
  DEFAULT_TERRAIN_SEED,
  WATER_LEVEL,
  CASTLE_PLATEAU,
  LAKE,
  TERRAIN_SIZE,
  distanceToPath,
  distanceToRiver,
} from './Terrain.js';
import { ecosystemAt } from './Ecosystem.js';
import { buildTerrainPixelAtlas } from './ProceduralPixelTiles.js';
import { PIXEL_BIOME_RAMPS } from './PixelArtPalette.js';

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * 255)));
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Computes a 256×256 RGBA control/splat buffer mapping every world coordinate
 * smoothly to procedural material channels without blocky grid artifacts:
 *   R: 0..0.55 packed road -> 0.65..1.0 castle stone plaza
 *   G: 0..0.35 grass -> 0.45..0.68 leaf litter / dry meadow -> 0.78..1.0 arcane moss
 *   B: 0..0.55 sand shore -> 0.65..1.0 wet swamp mire
 *   A: 0..0.55 cliff rock -> 0.65..1.0 alpine snow
 */
export function buildTerrainControlData({
  resolution = 256,
  worldSize = TERRAIN_SIZE,
  seed = DEFAULT_TERRAIN_SEED,
  waterLevel = WATER_LEVEL,
  elevationScale = 0.004,
  octaves = 5,
  biomeThreshold = 0.5,
} = {}) {
  const data = new Uint8Array(resolution * resolution * 4);
  const half = worldSize * 0.5;
  const step = worldSize / resolution;
  const opts = { elevationScale, octaves };

  for (let py = 0; py < resolution; py++) {
    const z = -half + (py + 0.5) * step;
    for (let px = 0; px < resolution; px++) {
      const x = -half + (px + 0.5) * step;
      const eco = ecosystemAt(x, z, seed, opts);
      const h = eco.height;
      const slope = eco.slope;
      const aboveWater = h - waterLevel;

      const dPath = distanceToPath(x, z);
      const dRiver = distanceToRiver(x, z);
      const dCastle = Math.hypot(x - CASTLE_PLATEAU.x, z - CASTLE_PLATEAU.z);
      const dLake = Math.hypot(x - LAKE.x, z - LAKE.z);

      // Channel R: Road vs Castle plaza
      let rVal = 0;
      const castleWeight = 1 - smoothstep(CASTLE_PLATEAU.radius * 0.54, CASTLE_PLATEAU.radius * 0.74, dCastle);
      const roadWeight = 1 - smoothstep(2.6, 6.2, dPath);
      if (castleWeight > 0.05) {
        rVal = 0.64 + 0.36 * castleWeight;
      } else if (roadWeight > 0.05) {
        rVal = 0.12 + 0.46 * roadWeight;
      }

      // Channel G: Grass vs Leaf Litter / Dry Meadow vs Magical Arcane Moss
      const magicMask = smoothstep(Math.max(0.25, biomeThreshold - 0.15), Math.min(0.85, biomeThreshold + 0.25), eco.biome.magical ?? 0);
      const forestLeafMask = smoothstep(0.45, 0.85, (eco.masks.forest ?? 0) * 0.75 + (eco.masks.arid ?? 0) * 0.45);
      let gVal = forestLeafMask * 0.62;
      if (magicMask > 0.2) {
        gVal = Math.max(gVal, 0.72 + 0.28 * magicMask);
      }

      // Channel B: Sand shoreline/riverbank vs Swamp mire
      const shoreMask = Math.max(
        1 - smoothstep(0.0, 2.8, Math.max(0, aboveWater)),
        1 - smoothstep(4.5, 11.5, dRiver),
        (1 - smoothstep(0.15, 0.65, eco.moisture)) * smoothstep(0.25, 0.75, eco.masks.arid ?? 0) * 0.8,
      );
      const swampMask = smoothstep(0.32, 0.72, eco.biome.swamp ?? 0) *
        (1 - smoothstep(14, 34, Math.max(0, aboveWater))) *
        smoothstep(LAKE.radius * 0.8, LAKE.radius * 1.15, dLake);

      let bVal = shoreMask * 0.52;
      if (swampMask > 0.18) {
        bVal = 0.62 + 0.38 * swampMask;
      }

      // Channel A: Rock cliff vs Snow peak
      const rockMask = Math.max(
        smoothstep(0.62, 1.35, slope),
        smoothstep(52, 74, h) * 0.85,
      );
      const snowMask = Math.max(
        smoothstep(84, 106, h),
        (1 - smoothstep(0.08, 0.26, eco.temperature)) * smoothstep(64, 86, h),
      );

      let aVal = rockMask * 0.52;
      if (snowMask > 0.12) {
        aVal = 0.60 + 0.40 * snowMask;
      }

      const idx = (py * resolution + px) * 4;
      data[idx] = clampByte(rVal);
      data[idx + 1] = clampByte(gVal);
      data[idx + 2] = clampByte(bVal);
      data[idx + 3] = clampByte(aVal);
    }
  }

  return { resolution, data };
}

/**
 * Returns representative Brand Kit preview color for a point (used by WorldGen Studio).
 */
export function previewBrandPixelColor(x, z, seed = DEFAULT_TERRAIN_SEED, opts = {}) {
  const eco = ecosystemAt(x, z, seed, opts);
  const waterLevel = opts.waterLevel ?? WATER_LEVEL;
  const aboveWater = eco.height - waterLevel;
  const dPath = distanceToPath(x, z);
  const dCastle = Math.hypot(x - CASTLE_PLATEAU.x, z - CASTLE_PLATEAU.z);

  if (aboveWater < 0.3) return '#1f6c66';
  if (eco.height > 88 || (eco.temperature < 0.16 && eco.height > 68)) return PIXEL_BIOME_RAMPS.snow.preview;
  if (dCastle < CASTLE_PLATEAU.radius * 0.66) return PIXEL_BIOME_RAMPS.castleCourtyard.preview;
  if (dPath < 5.5) return PIXEL_BIOME_RAMPS.road.preview;
  if (eco.slope > 0.9 || eco.height > 58) return PIXEL_BIOME_RAMPS.rock.preview;
  if (aboveWater < 2.2 || (eco.masks.arid ?? 0) > 0.6) return PIXEL_BIOME_RAMPS.sand.preview;
  if ((eco.biome.swamp ?? 0) > 0.42) return PIXEL_BIOME_RAMPS.swamp.preview;
  if ((eco.biome.magical ?? 0) > 0.44) return PIXEL_BIOME_RAMPS.magical.preview;
  if ((eco.masks.forest ?? 0) > 0.62) return PIXEL_BIOME_RAMPS.leafLitter.preview;
  if (eco.moisture < 0.36) return PIXEL_BIOME_RAMPS.meadow.preview;
  return PIXEL_BIOME_RAMPS.grass.preview;
}

export class ProceduralTerrainSkin {
  constructor(terrain, {
    seed = terrain?.seed ?? DEFAULT_TERRAIN_SEED,
    tileSize = 64,
    tileMeters = 6.0,
    normalStrength = 1.05,
    controlResolution = 256,
    worldOptions = {},
  } = {}) {
    this.terrain = terrain;
    this.options = {
      seed,
      tileSize,
      tileMeters,
      normalStrength,
      controlResolution,
      worldOptions,
    };
    this.atlas = null;
    this.controlTex = null;
    this.stats = null;
  }

  get enabled() {
    return !!this.atlas && this.terrain?.pixelSkinEnabled === true;
  }

  enable(overrides = {}) {
    this.options = { ...this.options, ...overrides };
    const {
      seed,
      tileSize,
      tileMeters,
      normalStrength,
      controlResolution,
      worldOptions,
    } = this.options;

    const prevAtlas = this.atlas;
    const prevControl = this.controlTex;

    const atlas = buildTerrainPixelAtlas({
      seed,
      tileSize,
      normalStrength: 2.6 * Math.max(0.2, normalStrength),
    });

    const control = buildTerrainControlData({
      resolution: controlResolution,
      seed,
      waterLevel: worldOptions?.waterLevel ?? WATER_LEVEL,
      elevationScale: worldOptions?.elevationScale ?? 0.004,
      octaves: worldOptions?.octaves ?? 5,
      biomeThreshold: worldOptions?.biomeThreshold ?? 0.5,
    });

    const controlTex = new THREE.DataTexture(
      control.data,
      control.resolution,
      control.resolution,
      THREE.RGBAFormat,
    );
    controlTex.name = 'terrain-pixel-control-map';
    controlTex.colorSpace = THREE.NoColorSpace;
    controlTex.wrapS = THREE.ClampToEdgeWrapping;
    controlTex.wrapT = THREE.ClampToEdgeWrapping;
    controlTex.magFilter = THREE.LinearFilter;
    controlTex.minFilter = THREE.LinearFilter;
    controlTex.generateMipmaps = false;
    controlTex.needsUpdate = true;

    this.atlas = atlas;
    this.controlTex = controlTex;
    this.stats = {
      seed,
      tileSize,
      tileMeters,
      normalStrength,
      controlResolution,
      vramKB: Math.round(
        (atlas.albedoBuf.byteLength + atlas.normalRoughBuf.byteLength + control.data.byteLength) / 1024,
      ),
    };

    this.terrain?.setProceduralPixelSkin?.({
      albedoTex: atlas.albedoTex,
      normalRoughTex: atlas.normalRoughTex,
      controlTex,
      tileSize,
      tileMeters,
      normalStrength,
    });

    if (prevAtlas) {
      prevAtlas.albedoTex.dispose();
      prevAtlas.normalRoughTex.dispose();
    }
    if (prevControl) prevControl.dispose();

    return {
      albedoTex: atlas.albedoTex,
      normalRoughTex: atlas.normalRoughTex,
      controlTex,
      stats: this.stats,
    };
  }

  rebake(overrides = {}) {
    return this.enable(overrides);
  }

  setTileScale(tileMeters) {
    this.options.tileMeters = tileMeters;
    this.terrain?.setProceduralPixelParams?.({ tileMeters });
  }

  setNormalStrength(normalStrength) {
    this.options.normalStrength = normalStrength;
    this.terrain?.setProceduralPixelParams?.({ normalStrength });
  }

  disable() {
    this.terrain?.clearProceduralPixelSkin?.();
    if (this.atlas) {
      this.atlas.albedoTex.dispose();
      this.atlas.normalRoughTex.dispose();
      this.atlas = null;
    }
    if (this.controlTex) {
      this.controlTex.dispose();
      this.controlTex = null;
    }
    this.stats = null;
  }

  dispose() {
    this.disable();
  }
}
