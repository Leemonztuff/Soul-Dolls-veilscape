import { makeRng } from './noise.js';

// Bridson's Poisson-disc sampling in 2D. Returns well-spaced points inside the
// requested rectangle, which is what ecosystem scattering uses instead of
// independent random rolls (those clump and leave bald patches).
export function poissonDiscSampling({
  x0 = 0,
  z0 = 0,
  width = 1,
  height = 1,
  radius = 1,
  seed = 1,
  maxAttempts = 24,
  maxPoints = Infinity,
} = {}) {
  if (!(radius > 0) || !(width > 0) || !(height > 0)) return [];

  const rng = makeRng(seed);
  const cellSize = radius / Math.SQRT2;
  const cols = Math.max(1, Math.ceil(width / cellSize));
  const rows = Math.max(1, Math.ceil(height / cellSize));
  const grid = new Int32Array(cols * rows).fill(-1);
  const points = [];
  const active = [];

  const toCellX = (x) => Math.max(0, Math.min(cols - 1, Math.floor((x - x0) / cellSize)));
  const toCellZ = (z) => Math.max(0, Math.min(rows - 1, Math.floor((z - z0) / cellSize)));

  const addPoint = (x, z) => {
    const index = points.length;
    points.push({ x, z });
    active.push(index);
    grid[toCellZ(z) * cols + toCellX(x)] = index;
    return index;
  };

  const fits = (x, z) => {
    if (x < x0 || z < z0 || x >= x0 + width || z >= z0 + height) return false;
    const cx = toCellX(x);
    const cz = toCellZ(z);
    const minDist2 = radius * radius;
    for (let gz = Math.max(0, cz - 2); gz <= Math.min(rows - 1, cz + 2); gz++) {
      for (let gx = Math.max(0, cx - 2); gx <= Math.min(cols - 1, cx + 2); gx++) {
        const other = grid[gz * cols + gx];
        if (other < 0) continue;
        const p = points[other];
        const dx = p.x - x;
        const dz = p.z - z;
        if (dx * dx + dz * dz < minDist2) return false;
      }
    }
    return true;
  };

  addPoint(x0 + rng() * width, z0 + rng() * height);

  while (active.length && points.length < maxPoints) {
    const activeIndex = Math.floor(rng() * active.length);
    const origin = points[active[activeIndex]];
    let placed = false;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const angle = rng() * Math.PI * 2;
      const distance = radius * (1 + rng());
      const x = origin.x + Math.cos(angle) * distance;
      const z = origin.z + Math.sin(angle) * distance;
      if (!fits(x, z)) continue;

      addPoint(x, z);
      placed = true;
      break;
    }

    if (!placed) {
      active[activeIndex] = active[active.length - 1];
      active.pop();
    }
  }

  return points;
}
