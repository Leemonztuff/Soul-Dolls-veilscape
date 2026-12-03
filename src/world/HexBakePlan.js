// Pure draw plan for the Wesnoth hex skin.
//
// The plan is a flat list of canvas operations:
//   - one `base` op per hex (the full tile),
//   - `transition` ops that draw a neighbour family's directional overlay on
//     the destination hex.
//
// Keeping this pure makes seam coverage, priority and determinism testable
// without loading images or creating a canvas.

import {
  DEFAULT_HEX_SIZE,
  DEFAULT_HEX_WORLD_SIZE,
  HEX_DIRS,
  HEX_NEIGHBOR_OFFSETS,
  hexKey,
  hexesInBounds,
} from './HexGrid.js';
import { classifyHex } from './HexTerrainMap.js';
import { WESNOTH_FAMILIES, transitionStem } from './wesnothTiles.js';

export const DEFAULT_HEX_OPTIONS = Object.freeze({
  size: DEFAULT_HEX_SIZE,
  worldSize: DEFAULT_HEX_WORLD_SIZE,
  seed: 11,
  twoSided: false,
  styleOverrides: {},
  margin: 0,
});

function resolveStyle(familyKey, styleOverrides) {
  const family = WESNOTH_FAMILIES[familyKey];
  if (!family) return null;
  return styleOverrides?.[familyKey] ?? family.defaultStyle;
}

/**
 * Build the complete bake plan.
 *
 * @param {object} options
 * @param {number} [options.size] hex size in world units (tile width/height)
 * @param {number} [options.worldSize] world square extent
 * @param {number} [options.seed] terrain seed
 * @param {boolean} [options.twoSided] draw transitions from both sides of a
 *   boundary. One-sided (false) only lets the higher-priority family bleed into
 *   the lower-priority one, producing thinner, cleaner borders.
 * @param {Record<string,string>} [options.styleOverrides] family -> style key
 * @param {number} [options.margin] extra world margin for the hex search
 */
export function buildHexBakePlan({
  size = DEFAULT_HEX_SIZE,
  worldSize = DEFAULT_HEX_WORLD_SIZE,
  seed = 11,
  twoSided = false,
  styleOverrides = {},
  margin = 0,
} = {}) {
  const hexes = [];
  const byKey = new Map();
  for (const { col, row } of hexesInBounds({ size, worldSize, margin })) {
    const hex = classifyHex(col, row, { size, seed });
    hexes.push(hex);
    byKey.set(hexKey(col, row), hex);
  }

  const baseOps = [];
  const transitionOps = [];
  const families = {};
  const tiles = new Set();

  for (const hex of hexes) {
    families[hex.family] = (families[hex.family] ?? 0) + 1;
    const tile = `${hex.variant}.png`;
    tiles.add(tile);
    baseOps.push({
      kind: 'base',
      key: hexKey(hex.col, hex.row),
      col: hex.col,
      row: hex.row,
      x: hex.x,
      z: hex.z,
      size,
      family: hex.family,
      tile,
    });
  }

  for (const hex of hexes) {
    const family = WESNOTH_FAMILIES[hex.family];
    if (!family) continue;

    for (const dir of HEX_DIRS) {
      const [dc, dr] = HEX_NEIGHBOR_OFFSETS[dir];
      const neighbour = byKey.get(hexKey(hex.col + dc, hex.row + dr));
      if (!neighbour || neighbour.family === hex.family) continue;

      const neighbourFamily = WESNOTH_FAMILIES[neighbour.family];
      if (!neighbourFamily) continue;

      // One-sided mode: only the visually dominant family expands outwards.
      if (!twoSided && neighbourFamily.priority <= family.priority) continue;

      const style = resolveStyle(neighbour.family, styleOverrides);
      const stem = transitionStem(neighbour.family, style);
      if (!stem) continue;

      const tile = `${stem}-${dir}.png`;
      tiles.add(tile);
      transitionOps.push({
        kind: 'transition',
        key: hexKey(hex.col, hex.row),
        col: hex.col,
        row: hex.row,
        x: hex.x,
        z: hex.z,
        size,
        family: neighbour.family,
        direction: dir,
        priority: neighbourFamily.priority,
        tile,
      });
    }
  }

  // Higher-priority overlays are painted last so they win at shared corners.
  transitionOps.sort((a, b) => (
    a.priority - b.priority ||
    a.key.localeCompare(b.key) ||
    a.direction.localeCompare(b.direction)
  ));

  const ops = baseOps.concat(transitionOps);

  return {
    size,
    worldSize,
    seed,
    twoSided,
    hexes,
    ops,
    stats: {
      hexCount: hexes.length,
      baseCount: baseOps.length,
      transitionCount: transitionOps.length,
      families,
      uniqueTiles: tiles.size,
      tiles: [...tiles].sort(),
    },
  };
}
