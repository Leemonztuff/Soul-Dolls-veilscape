// Curated subset of Battle for Wesnoth core terrain art.
//
// Wesnoth terrain tiles are 72x72 RGBA PNGs shaped as hexagons. Adjacent
// hexes live on a staggered lattice: x step = 0.75 * hexSize, z step =
// hexSize, with the col axis sheared by -0.5 * hexSize. Directional
// transition overlays (for example `grass/green-long-n`) paint the terrain
// of the neighbour named by the suffix over the destination hex, which is
// exactly the artwork this project composites into its ground texture.
//
// The core terrain art is GPL v2+ (see public/assets/terrain/wesnoth/COPYING
// and THIRD_PARTY_NOTICES.md).

export { HEX_DIRS } from './HexGrid.js';

export const WESNOTH_TILE_ROOT = '/assets/terrain/wesnoth/';
export const WESNOTH_SOURCE_ROOT =
  'https://raw.githubusercontent.com/wesnoth/wesnoth/master/data/core/images/terrain/';

/**
 * Terrain families used by the hex classification.
 *
 * - `base`: PNG stems (without extension) usable as full hexes.
 * - `styles`: transition style -> stem whose `-<dir>.png` variants overlay.
 * - `priority`: higher bleeds over lower when two overlays share an edge.
 * - `color`: representative colour for editor previews and stats.
 */
export const WESNOTH_FAMILIES = {
  ocean: {
    label: 'Océano',
    priority: 0.5,
    color: '#2f6f9f',
    base: ['water/ocean-A01', 'water/ocean-A02', 'water/ocean-A03', 'water/ocean-A04'],
    styles: { base: 'water/ocean-A01' },
    defaultStyle: 'base',
  },
  swamp: {
    label: 'Pantano',
    priority: 1,
    color: '#42523a',
    base: ['swamp/water', 'swamp/water2', 'swamp/water3'],
    styles: { base: 'swamp/water' },
    defaultStyle: 'base',
  },
  beach: {
    label: 'Playa',
    priority: 2,
    color: '#d9c489',
    base: ['sand/beach', 'sand/beach2', 'sand/beach3'],
    styles: { base: 'sand/beach' },
    defaultStyle: 'base',
  },
  desert: {
    label: 'Desierto',
    priority: 3,
    color: '#d9bf7f',
    base: ['sand/desert', 'sand/desert2', 'sand/desert3'],
    styles: { base: 'sand/desert' },
    defaultStyle: 'base',
  },
  dirt: {
    label: 'Tierra',
    priority: 4,
    color: '#8a6f50',
    base: ['flat/dirt', 'flat/dirt2', 'flat/dirt3'],
    styles: { base: 'flat/dirt' },
    defaultStyle: 'base',
  },
  dirtDark: {
    label: 'Tierra oscura',
    priority: 4.2,
    color: '#5e4a38',
    base: ['flat/dirt-dark', 'flat/dirt-dark2', 'flat/dirt-dark3'],
    styles: { base: 'flat/dirt-dark' },
    defaultStyle: 'base',
  },
  dry: {
    label: 'Hierba seca',
    priority: 5,
    color: '#a89a58',
    base: ['grass/dry', 'grass/dry2', 'grass/dry3'],
    styles: {
      long: 'grass/dry-long',
      medium: 'grass/dry-medium',
      abrupt: 'grass/dry-abrupt',
    },
    defaultStyle: 'long',
  },
  semiDry: {
    label: 'Hierba semiárida',
    priority: 5.2,
    color: '#8f9a52',
    base: ['grass/semi-dry', 'grass/semi-dry2', 'grass/semi-dry3'],
    styles: {
      long: 'grass/semi-dry-long',
      medium: 'grass/semi-dry-medium',
      abrupt: 'grass/semi-dry-abrupt',
    },
    defaultStyle: 'long',
  },
  leafLitter: {
    label: 'Hojarasca',
    priority: 5.4,
    color: '#6d5b3e',
    base: ['grass/leaf-litter', 'grass/leaf-litter2', 'grass/leaf-litter3'],
    styles: { long: 'grass/leaf-litter-long' },
    defaultStyle: 'long',
  },
  green: {
    label: 'Hierba',
    priority: 5.6,
    color: '#5d8d3f',
    base: ['grass/green', 'grass/green2', 'grass/green3'],
    styles: {
      long: 'grass/green-long',
      medium: 'grass/green-medium',
      abrupt: 'grass/green-abrupt',
    },
    defaultStyle: 'long',
  },
  sandyPath: {
    label: 'Sendero arenoso',
    priority: 6.4,
    color: '#b89a68',
    base: ['flat/sandy-path', 'flat/sandy-path2', 'flat/sandy-path3'],
    styles: { base: 'flat/sandy-path' },
    defaultStyle: 'base',
  },
  road: {
    label: 'Camino',
    priority: 6.6,
    color: '#9a7b55',
    base: ['flat/road', 'flat/road2', 'flat/road3'],
    styles: { base: 'flat/road' },
    defaultStyle: 'base',
  },
  castleStone: {
    label: 'Piedra de castillo',
    priority: 6.8,
    color: '#8f8b84',
    base: [
      'interior/stone-regular',
      'interior/stone-regular2',
      'interior/stone-regular3',
      'interior/stone-regular4',
      'interior/stone-regular5',
      'castle/cobbles-keep',
    ],
    styles: { base: 'interior/stone-regular' },
    defaultStyle: 'base',
  },
  hills: {
    label: 'Colinas',
    priority: 7,
    color: '#7d766e',
    base: ['hills/regular', 'hills/regular2', 'hills/regular3'],
    styles: { base: 'hills/regular' },
    defaultStyle: 'base',
  },
  snow: {
    label: 'Nieve',
    priority: 8,
    color: '#e8edf2',
    base: ['frozen/snow', 'frozen/snow2', 'frozen/snow3'],
    styles: { base: 'frozen/snow' },
    defaultStyle: 'base',
  },
  ice: {
    label: 'Hielo',
    priority: 8.2,
    color: '#bcd8e8',
    base: ['frozen/ice', 'frozen/ice2', 'frozen/ice3'],
    styles: { base: 'frozen/ice' },
    defaultStyle: 'base',
  },
};

export const HEX_FAMILY_KEYS = Object.keys(WESNOTH_FAMILIES);

/** Resolve the transition stem for a family + requested style. */
export function transitionStem(familyKey, style = null) {
  const family = WESNOTH_FAMILIES[familyKey];
  if (!family) return null;
  return family.styles[style] ?? family.styles[family.defaultStyle] ?? null;
}

/**
 * Pure Wesnoth cut-stone tiles (no embedded 2D castle/archway sprites) cached
 * locally by `fetch:wesnoth` for 3D castle courtyard and masonry wall baking.
 */
export const WESNOTH_CASTLE_WALL_TILES = [
  'castle/cobbles-keep.png',
  'interior/stone-regular.png',
  'interior/stone-regular2.png',
  'interior/stone-regular3.png',
  'interior/stone-regular4.png',
  'interior/stone-regular5.png',
];

/** All PNG paths (relative to the terrain root) required by the manifest. */
export function collectWesnothTiles(
  families = WESNOTH_FAMILIES,
  extraTiles = families === WESNOTH_FAMILIES ? WESNOTH_CASTLE_WALL_TILES : [],
) {
  const paths = new Set();
  for (const family of Object.values(families)) {
    for (const stem of family.base) paths.add(`${stem}.png`);
    for (const stem of Object.values(family.styles)) {
      for (const dir of ['n', 'ne', 'se', 's', 'sw', 'nw']) {
        paths.add(`${stem}-${dir}.png`);
      }
    }
  }
  for (const extra of extraTiles) paths.add(extra);
  return [...paths].sort();
}

/** Re-export the grid constant so callers only need this module. */
export const FAMILY_COUNT = HEX_FAMILY_KEYS.length;
