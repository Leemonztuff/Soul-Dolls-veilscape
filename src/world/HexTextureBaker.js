// Canvas compositor for the Wesnoth hex skin.
//
// Wesnoth transition PNGs are transparent overlays with the same 72x72 hex
// geometry as the base tile, so the most faithful reproduction is literal
// 2D compositing: draw every base tile on the lattice, then draw directional
// overlays on top in priority order.

import { WESNOTH_TILE_ROOT } from './wesnothTiles.js';

export const HEX_TEXTURE_TIERS = [1024, 2048, 4096];

export function isCanvasAvailable() {
  return (
    typeof OffscreenCanvas !== 'undefined' ||
    (typeof document !== 'undefined' && typeof document.createElement === 'function')
  );
}

export function createBakeCanvas(resolution) {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(resolution, resolution);
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = resolution;
    canvas.height = resolution;
    return canvas;
  }
  throw new Error('No canvas implementation available for the hex texture baker');
}

/** Top-left draw rectangle for an op, in texture pixels. */
export function tileRect(op, worldSize, resolution) {
  const scale = resolution / worldSize;
  const half = worldSize / 2;
  return {
    x: (op.x + half - op.size / 2) * scale,
    y: (op.z + half - op.size / 2) * scale,
    width: op.size * scale,
    height: op.size * scale,
  };
}

/**
 * Load every tile referenced by a plan. Returns a Map of relative path -> image.
 * The runtime never hits the network beyond the local `/assets` directory.
 */
export function loadTileImages(
  paths,
  {
    baseUrl = WESNOTH_TILE_ROOT,
    ImageCtor = typeof Image !== 'undefined' ? Image : null,
  } = {},
) {
  if (!ImageCtor) {
    return Promise.reject(new Error('Image is not available to load Wesnoth tiles'));
  }
  return Promise.all(paths.map((path) => new Promise((resolve, reject) => {
    const image = new ImageCtor();
    image.decoding = 'async';
    image.onload = () => resolve([path, image]);
    image.onerror = () => reject(new Error(`Failed to load terrain tile ${baseUrl}${path}`));
    image.src = baseUrl + path;
  }))).then((entries) => new Map(entries));
}

/**
 * Draw a plan into a canvas. The orientation matches the terrain UVs: canvas
 * y grows with world z (south), so the canvas top row is world north.
 */
export function bakeHexTexture(
  plan,
  images,
  {
    resolution = 2048,
    canvas = null,
    background = '#1a2418',
    onMissing = null,
  } = {},
) {
  const target = canvas ?? createBakeCanvas(resolution);
  const ctx = target.getContext('2d');
  if (!ctx) throw new Error('2D canvas context is not available for the hex texture baker');

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.fillStyle = background;
  ctx.fillRect(0, 0, target.width, target.height);

  let drawn = 0;
  let missing = 0;
  for (const op of plan.ops) {
    const image = images.get(op.tile);
    if (!image) {
      missing++;
      if (onMissing) onMissing(op);
      continue;
    }
    const rect = tileRect(op, plan.worldSize, target.width);
    ctx.drawImage(image, rect.x, rect.y, rect.width, rect.height);
    drawn++;
  }

  ctx.restore();

  return {
    canvas: target,
    stats: {
      ...plan.stats,
      resolution: target.width,
      drawn,
      missing,
    },
  };
}

/** Convenience: load tiles and bake in one call. */
export async function bakeHexTextureFromAssets(plan, options = {}) {
  const images = await loadTileImages(plan.stats.tiles, options);
  return bakeHexTexture(plan, images, options);
}
