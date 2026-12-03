// Flow-map / hydraulic erosion field.
//
// A static heightfield made only of noise tends to produce rolling, uniform
// hills. This module runs a deterministic drainage simulation over a coarse
// version of the heightfield: rain accumulates downhill (D8 flow routing),
// fast water carves channels, and the sediment it carries is deposited on
// flatter ground. The resulting `delta` heightfield is sampled by Terrain.js,
// while the `flow` field is reused for moisture, vegetation and map layers.

const D8 = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0], [1, 0],
  [-1, 1], [0, 1], [1, 1],
];

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Builds a hydraulic erosion field.
 *
 * @param {{
 *   seed?: number,
 *   size?: number,
 *   resolution?: number,
 *   heightAt: (x: number, z: number) => number,
 *   protect?: (x: number, z: number) => number,
 *   iterations?: number,
 *   rainfall?: number,
 *   erosionStrength?: number,
 *   depositRate?: number,
 *   smoothing?: number,
 * }} options
 */
export function buildHydraulicField({
  seed = 1,
  size = 1200,
  resolution = 192,
  heightAt,
  protect = null,
  iterations = 4,
  rainfall = 1,
  erosionStrength = 1.45,
  depositRate = 0.2,
  smoothing = 0.16,
} = {}) {
  if (typeof heightAt !== 'function') {
    throw new Error('buildHydraulicField requires a heightAt(x, z) function');
  }

  const res = Math.max(8, Math.floor(resolution));
  const samples = res + 1;
  const count = samples * samples;
  const cellSize = size / res;
  const origin = -size / 2;

  const baseHeights = new Float32Array(count);
  const heights = new Float32Array(count);
  const weights = new Float32Array(count);
  const delta = new Float32Array(count);
  const flow = new Float32Array(count);
  const sediment = new Float32Array(count);

  for (let j = 0; j < samples; j++) {
    const z = origin + j * cellSize;
    for (let i = 0; i < samples; i++) {
      const x = origin + i * cellSize;
      const index = j * samples + i;
      const h = heightAt(x, z);
      baseHeights[index] = h;
      heights[index] = h;
      weights[index] = protect ? clamp01(protect(x, z)) : 1;
    }
  }

  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;

  const receiver = new Int32Array(count);
  const drop = new Float32Array(count);
  const accumulation = new Float32Array(count);
  const erosion = new Float32Array(count);
  const deposition = new Float32Array(count);
  const smoothed = new Float32Array(count);

  for (let iteration = 0; iteration < iterations; iteration++) {
    // Process high cells first so flow accumulation is a single descending
    // sweep. The receiver of every cell is its steepest lower neighbour.
    order.sort((a, b) => heights[b] - heights[a]);

    for (let k = 0; k < count; k++) {
      const index = order[k];
      const i = index % samples;
      const j = (index - i) / samples;
      let best = -1;
      let bestHeight = heights[index];

      for (let n = 0; n < D8.length; n++) {
        const nx = i + D8[n][0];
        const nz = j + D8[n][1];
        if (nx < 0 || nz < 0 || nx >= samples || nz >= samples) continue;
        const neighbour = nz * samples + nx;
        const nh = heights[neighbour];
        if (nh < bestHeight) {
          bestHeight = nh;
          best = neighbour;
        }
      }

      receiver[index] = best;
      drop[index] = best >= 0 ? heights[index] - bestHeight : 0;
    }

    accumulation.fill(rainfall);
    for (let k = 0; k < count; k++) {
      const index = order[k];
      const next = receiver[index];
      if (next >= 0) accumulation[next] += accumulation[index];
    }

    let maxAccumulation = rainfall;
    for (let i = 0; i < count; i++) {
      if (accumulation[i] > maxAccumulation) maxAccumulation = accumulation[i];
    }
    const logMax = Math.log1p(maxAccumulation);

    erosion.fill(0);
    deposition.fill(0);

    for (let k = 0; k < count; k++) {
      const index = order[k];
      const next = receiver[index];
      if (next < 0) continue;

      const flow01 = logMax > 0 ? Math.log1p(accumulation[index]) / logMax : 0;
      const slope = drop[index] / cellSize;
      const mask = weights[index];
      if (mask <= 0.0001) continue;

      // Fast, steep water erodes hardest. The cap keeps individual steps
      // from punching cliffs into the heightfield.
      let carve = erosionStrength
        * Math.pow(flow01, 1.35)
        * Math.min(1.6, slope)
        * mask;
      if (carve > 2.2) carve = 2.2;
      if (carve < 0) carve = 0;
      erosion[index] = carve;

      // Where the flow slows down, part of the sediment settles.
      const deposit = carve * depositRate * Math.max(0, 1 - slope * 2.2) * mask;
      deposition[next] += deposit;
      sediment[next] += deposit;
    }

    for (let i = 0; i < count; i++) {
      heights[i] += deposition[i] - erosion[i];
      smoothed[i] = heights[i];
    }

    // Gentle smoothing removes single-cell spikes while preserving the
    // broader valley shape cut by the drainage network.
    if (smoothing > 0) {
      for (let j = 1; j < samples - 1; j++) {
        for (let i = 1; i < samples - 1; i++) {
          const index = j * samples + i;
          const avg = (heights[index - 1] + heights[index + 1]
            + heights[index - samples] + heights[index + samples]) * 0.25;
          smoothed[index] = heights[index] + (avg - heights[index]) * smoothing;
        }
      }
      heights.set(smoothed);
    }
  }

  // Final flow pass: this is the map consumed by moisture/vegetation and the
  // visual flow layer in the world-gen studio.
  order.sort((a, b) => heights[b] - heights[a]);
  for (let k = 0; k < count; k++) {
    const index = order[k];
    const i = index % samples;
    const j = (index - i) / samples;
    let best = -1;
    let bestHeight = heights[index];
    for (let n = 0; n < D8.length; n++) {
      const nx = i + D8[n][0];
      const nz = j + D8[n][1];
      if (nx < 0 || nz < 0 || nx >= samples || nz >= samples) continue;
      const neighbour = nz * samples + nx;
      if (heights[neighbour] < bestHeight) {
        bestHeight = heights[neighbour];
        best = neighbour;
      }
    }
    receiver[index] = best;
  }

  accumulation.fill(rainfall);
  for (let k = 0; k < count; k++) {
    const index = order[k];
    const next = receiver[index];
    if (next >= 0) accumulation[next] += accumulation[index];
  }

  let maxAccumulation = rainfall;
  for (let i = 0; i < count; i++) {
    if (accumulation[i] > maxAccumulation) maxAccumulation = accumulation[i];
  }
  const logMax = Math.log1p(maxAccumulation);

  for (let i = 0; i < count; i++) {
    const weight = weights[i];
    let d = heights[i] - baseHeights[i];
    if (d > 2.2) d = 2.2;
    if (d < -18) d = -18;
    delta[i] = d * weight;
    flow[i] = logMax > 0 ? Math.log1p(accumulation[i]) / logMax : 0;
  }

  return {
    seed,
    size,
    resolution: res,
    samples,
    cellSize,
    origin,
    baseHeights,
    heights,
    delta,
    flow,
    sediment,
    iterations,
  };
}

function sampleArray(array, field, x, z) {
  const { resolution: res, cellSize, origin } = field;
  let fx = (x - origin) / cellSize;
  let fz = (z - origin) / cellSize;
  if (fx < 0) fx = 0;
  if (fz < 0) fz = 0;
  if (fx > res) fx = res;
  if (fz > res) fz = res;

  const x0 = Math.min(res - 1, Math.floor(fx));
  const z0 = Math.min(res - 1, Math.floor(fz));
  const tx = fx - x0;
  const tz = fz - z0;
  const stride = field.samples;
  const i00 = z0 * stride + x0;
  const i10 = i00 + 1;
  const i01 = i00 + stride;
  const i11 = i01 + 1;

  const a = array[i00] + (array[i10] - array[i00]) * tx;
  const b = array[i01] + (array[i11] - array[i01]) * tx;
  return a + (b - a) * tz;
}

export function sampleHydraulicField(field, x, z) {
  return {
    delta: sampleArray(field.delta, field, x, z),
    flow: sampleArray(field.flow, field, x, z),
    sediment: sampleArray(field.sediment, field, x, z),
  };
}

export function sampleFlow(field, x, z) {
  return sampleArray(field.flow, field, x, z);
}

export function sampleDelta(field, x, z) {
  return sampleArray(field.delta, field, x, z);
}
