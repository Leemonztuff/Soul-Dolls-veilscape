// Hexagonal lattice used by the Wesnoth terrain skin.
//
// Wesnoth tiles are 72x72 images whose hexagon has left/right vertices and
// flat top/bottom edges. Their centres live on a staggered lattice with
// axial coordinates (col, row):
//
//   x = 0.75 * size * col
//   z = size * row - 0.5 * size * col
//
// The six neighbours are n, ne, se, s, sw and nw. This module is pure so it
// can be used by the texture baker, the world-gen studio and the tests
// without touching the DOM or WebGL.

export const DEFAULT_HEX_SIZE = 24;
export const DEFAULT_HEX_WORLD_SIZE = 1200;

export const HEX_DIRS = ['n', 'ne', 'se', 's', 'sw', 'nw'];

// Axial offsets for each prompt direction (matches the art transition names).
export const HEX_NEIGHBOR_OFFSETS = {
  n: [0, -1],
  ne: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 0],
  nw: [-1, -1],
};

/** Centre of a hex in world units. */
export function hexCenter(col, row, size = DEFAULT_HEX_SIZE, out = {}) {
  out.x = 0.75 * size * col;
  out.z = size * row - 0.5 * size * col;
  return out;
}

/** World position to fractional axial coordinates (before rounding). */
export function worldToHexFractional(x, z, size = DEFAULT_HEX_SIZE) {
  const col = x / (0.75 * size);
  const row = z / size + col * 0.5;
  return { col, row };
}

/** Squared distance from a point to a hex centre. */
export function hexCenterDistanceSq(x, z, col, row, size = DEFAULT_HEX_SIZE) {
  const dx = x - 0.75 * size * col;
  const dz = z - (size * row - 0.5 * size * col);
  return dx * dx + dz * dz;
}

/**
 * Hex containing a world point. We round by testing the 3x3 neighbourhood of
 * the fractional coordinate; the lattice is sheared, so cube rounding is not
 * directly applicable, but nearest-centre is exact for a Voronoi lattice.
 */
export function hexAt(x, z, size = DEFAULT_HEX_SIZE) {
  const { col, row } = worldToHexFractional(x, z, size);
  const c0 = Math.floor(col);
  const r0 = Math.floor(row);
  let bestCol = c0;
  let bestRow = r0;
  let bestDist = Infinity;

  for (let dc = -1; dc <= 1; dc++) {
    for (let dr = -1; dr <= 1; dr++) {
      const c = c0 + dc;
      const r = r0 + dr;
      const dist = hexCenterDistanceSq(x, z, c, r, size);
      if (
        dist < bestDist - 1e-12 ||
        (Math.abs(dist - bestDist) <= 1e-12 &&
          (c < bestCol || (c === bestCol && r < bestRow)))
      ) {
        bestDist = dist;
        bestCol = c;
        bestRow = r;
      }
    }
  }

  return { col: bestCol, row: bestRow };
}

/** Neighbour coordinates for one direction. */
export function hexNeighbor(col, row, dir) {
  const offset = HEX_NEIGHBOR_OFFSETS[dir];
  if (!offset) return null;
  return { col: col + offset[0], row: row + offset[1] };
}

/** All six neighbours, keyed by direction. */
export function hexNeighbors(col, row) {
  const out = {};
  for (const dir of HEX_DIRS) out[dir] = hexNeighbor(col, row, dir);
  return out;
}

/**
 * Six corners in world units, starting at the west vertex and going clockwise
 * when looking down at the XZ plane (west, north-west, north-east, east,
 * south-east, south-west). The tile image uses the same orientation.
 */
export function hexCorners(col, row, size = DEFAULT_HEX_SIZE) {
  const { x, z } = hexCenter(col, row, size);
  const h = size * 0.5;
  const q = size * 0.25;
  return [
    { x: x - h, z },
    { x: x - q, z: z - h },
    { x: x + q, z: z - h },
    { x: x + h, z },
    { x: x + q, z: z + h },
    { x: x - q, z: z + h },
  ];
}

/** Stable string key for a hex. */
export function hexKey(col, row) {
  return `${col}:${row}`;
}

/**
 * Hexes whose bounds intersect a world-space rectangle. A small margin can be
 * added so the baked texture still has art under the outermost pixels.
 */
export function* hexesInBounds({
  size = DEFAULT_HEX_SIZE,
  worldSize = DEFAULT_HEX_WORLD_SIZE,
  margin = 0,
} = {}) {
  const half = worldSize / 2;
  const minX = -half - margin;
  const maxX = half + margin;
  const minZ = -half - margin;
  const maxZ = half + margin;
  const stepX = 0.75 * size;
  const colMin = Math.floor((minX - size / 2) / stepX);
  const colMax = Math.ceil((maxX + size / 2) / stepX);

  for (let col = colMin; col <= colMax; col++) {
    const zOffset = 0.5 * size * col;
    const rowMin = Math.floor((minZ - size / 2 + zOffset) / size);
    const rowMax = Math.ceil((maxZ + size / 2 + zOffset) / size);
    for (let row = rowMin; row <= rowMax; row++) {
      const x = 0.75 * size * col;
      const z = size * row - zOffset;
      // Keep only hexes that actually touch the requested rectangle.
      if (x + size / 2 < minX || x - size / 2 > maxX) continue;
      if (z + size / 2 < minZ || z - size / 2 > maxZ) continue;
      yield { col, row, x, z };
    }
  }
}

/** Number of hexes covering a world square, useful for stats and tests. */
export function countHexes(options = {}) {
  let n = 0;
  for (const _ of hexesInBounds(options)) n++;
  return n;
}
