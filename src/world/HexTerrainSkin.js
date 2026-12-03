// Runtime integration: builds the hex bake plan, loads the curated tiles,
// composites a global texture and hands it to the terrain material.

import * as THREE from 'three';
import { buildHexBakePlan } from './HexBakePlan.js';
import { bakeHexTexture, loadTileImages } from './HexTextureBaker.js';
import { WESNOTH_TILE_ROOT } from './wesnothTiles.js';
import { DEFAULT_HEX_SIZE, DEFAULT_HEX_WORLD_SIZE } from './HexGrid.js';
import { detectGpuProfile, getDeviceTier } from '../util/deviceProfile.js';

/**
 * Mobile phones used to get a 1024² world-sized bake, which is only ~15 texels
 * per hex and reads as mush up close. `eco` still uses 1024², but `low`/`mid`
 * get the sharper 2048² bake whenever the GPU advertises that size.
 */
export function chooseHexTextureTier({
  deviceTier = getDeviceTier(),
  maxTextureSize = detectGpuProfile().maxTextureSize,
} = {}) {
  const wanted = deviceTier === 'eco' ? 1024 : 2048;
  return Math.max(512, Math.min(wanted, Math.floor(maxTextureSize)));
}

export function chooseHexAnisotropy({
  maxAnisotropy = detectGpuProfile().maxAnisotropy,
} = {}) {
  return Math.max(1, Math.min(8, Math.floor(maxAnisotropy)));
}

export class HexTerrainSkin {
  constructor(terrain, {
    size = DEFAULT_HEX_SIZE,
    worldSize = DEFAULT_HEX_WORLD_SIZE,
    seed = terrain?.seed ?? 11,
    resolution = chooseHexTextureTier(),
    twoSided = false,
    styleOverrides = {},
    tileRoot = WESNOTH_TILE_ROOT,
    blend = 0.72,
  } = {}) {
    this.terrain = terrain;
    this.options = {
      size,
      worldSize,
      seed,
      resolution,
      twoSided,
      styleOverrides,
      tileRoot,
      blend,
    };
    this.texture = null;
    this.plan = null;
    this.stats = null;
    this._images = new Map();
    this._jobId = 0;
    this._loading = null;
  }

  get enabled() {
    return !!this.texture && this.terrain?.hexSkinEnabled === true;
  }

  /**
   * Build and apply the skin. Returns `{ texture, plan, stats }`, or null if a
   * newer bake superseded this one.
   */
  async enable(overrides = {}) {
    this.options = { ...this.options, ...overrides };
    const jobId = ++this._jobId;
    const options = this.options;
    const plan = buildHexBakePlan({
      size: options.size,
      worldSize: options.worldSize,
      seed: options.seed,
      twoSided: options.twoSided,
      styleOverrides: options.styleOverrides,
    });

    const missing = plan.stats.tiles.filter((path) => !this._images.has(path));
    if (missing.length > 0) {
      const loaded = await loadTileImages(missing, { baseUrl: options.tileRoot });
      for (const [path, image] of loaded) this._images.set(path, image);
    }
    if (jobId !== this._jobId) return null;

    const { canvas, stats } = bakeHexTexture(plan, this._images, {
      resolution: options.resolution,
    });

    const texture = new THREE.CanvasTexture(canvas);
    texture.name = 'hex-terrain-skin';
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.flipY = false;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = chooseHexAnisotropy();
    texture.needsUpdate = true;

    const previous = this.texture;
    this.texture = texture;
    this.plan = plan;
    this.stats = stats;
    this.terrain.setHexTexture(texture, options.blend);
    if (previous) previous.dispose();

    return { texture, plan, stats };
  }

  /** Rebuild with new options (used by the studio). */
  async rebake(overrides = {}) {
    return this.enable(overrides);
  }

  setBlend(blend) {
    this.options.blend = blend;
    this.terrain?.setHexBlend?.(blend);
  }

  disable() {
    this._jobId++;
    this.terrain?.clearHexTexture?.();
    if (this.texture) {
      this.texture.dispose();
      this.texture = null;
    }
    this.stats = null;
  }

  dispose() {
    this.disable();
    this._images.clear();
    this.plan = null;
  }
}
