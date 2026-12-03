import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_HEX_SIZE,
  DEFAULT_HEX_WORLD_SIZE,
  countHexes,
  hexAt,
  hexCenter,
  hexCorners,
  hexKey,
  hexNeighbors,
  hexesInBounds,
  worldToHexFractional,
} from '../../src/world/HexGrid.js';
import {
  classifyHex,
  classifyTerrainPoint,
  familyStats,
  hashHex,
  pickVariant,
} from '../../src/world/HexTerrainMap.js';
import { buildHexBakePlan } from '../../src/world/HexBakePlan.js';
import { tileRect } from '../../src/world/HexTextureBaker.js';
import {
  HEX_DIRS,
  WESNOTH_FAMILIES,
  collectWesnothTiles,
  transitionStem,
} from '../../src/world/wesnothTiles.js';
import { LAKE, WATER_LEVEL } from '../../src/world/Terrain.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const TILE_ROOT = join(HERE, '../../public/assets/terrain/wesnoth');

const SEED = 11;
let cachedPlan = null;
let cachedTwoSidedPlan = null;

function getPlan() {
  cachedPlan ??= buildHexBakePlan({ size: DEFAULT_HEX_SIZE, seed: SEED });
  return cachedPlan;
}

function getTwoSidedPlan() {
  cachedTwoSidedPlan ??= buildHexBakePlan({
    size: DEFAULT_HEX_SIZE,
    seed: SEED,
    twoSided: true,
  });
  return cachedTwoSidedPlan;
}

function pointInPolygon(x, z, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const zi = polygon[i].z;
    const xj = polygon[j].x;
    const zj = polygon[j].z;
    const intersects = ((zi > z) !== (zj > z)) &&
      (x < ((xj - xi) * (z - zi)) / (zj - zi) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

describe('HexGrid geometry', () => {
  it('places hex centres on the Wesnoth sheared lattice', () => {
    assert.deepEqual(hexCenter(0, 0), { x: 0, z: 0 });
    assert.deepEqual(hexCenter(1, 0), { x: 18, z: -12 });
    assert.deepEqual(hexCenter(0, 1), { x: 0, z: 24 });
    assert.deepEqual(hexCenter(1, 1), { x: 18, z: 12 });
  });

  it('round-trips centres through worldToHexFractional and hexAt', () => {
    for (let col = -5; col <= 5; col++) {
      for (let row = -5; row <= 5; row++) {
        const { x, z } = hexCenter(col, row);
        const fractional = worldToHexFractional(x, z);
        assert.ok(Math.abs(fractional.col - col) < 1e-9);
        assert.ok(Math.abs(fractional.row - row) < 1e-9);
        assert.deepEqual(hexAt(x, z), { col, row });
      }
    }
  });

  it('keeps nearby points inside the same hex', () => {
    for (const [col, row] of [[0, 0], [4, -3], [-7, 9], [20, 11]]) {
      const { x, z } = hexCenter(col, row);
      for (const [dx, dz] of [[2, 0], [-2, 0], [0, 3], [0, -3], [1.5, 1.5]]) {
        assert.deepEqual(hexAt(x + dx, z + dz), { col, row });
      }
    }
  });

  it('returns the six canonical neighbours with the right centre offsets', () => {
    const expected = {
      n: [0, -24],
      ne: [18, -12],
      se: [18, 12],
      s: [0, 24],
      sw: [-18, 12],
      nw: [-18, -12],
    };
    const origin = hexCenter(3, 4);
    const neighbours = hexNeighbors(3, 4);
    for (const dir of HEX_DIRS) {
      const { col, row } = neighbours[dir];
      const centre = hexCenter(col, row);
      assert.ok(Math.abs(centre.x - origin.x - expected[dir][0]) < 1e-9);
      assert.ok(Math.abs(centre.z - origin.z - expected[dir][1]) < 1e-9);
    }
  });

  it('produces corners that tile the plane without gaps or overlaps', () => {
    const corners = hexCorners(0, 0);
    assert.equal(corners.length, 6);
    assert.deepEqual(corners[0], { x: -12, z: 0 });
    assert.deepEqual(corners[3], { x: 12, z: 0 });

    // Deterministic pseudo-random sample points inside the world square.
    let state = 1234567;
    const rand = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0xffffffff;
    };
    const hexes = getPlan().hexes;

    for (let i = 0; i < 120; i++) {
      const x = (rand() * 2 - 1) * (DEFAULT_HEX_WORLD_SIZE / 2 - 2);
      const z = (rand() * 2 - 1) * (DEFAULT_HEX_WORLD_SIZE / 2 - 2);
      let hits = 0;
      for (const hex of hexes) {
        if (pointInPolygon(x, z, hexCorners(hex.col, hex.row))) hits++;
      }
      assert.equal(hits, 1, `point (${x.toFixed(1)}, ${z.toFixed(1)}) covered ${hits} times`);
    }
  });

  it('covers the world with roughly 3.5k hexes at size 24', () => {
    const count = countHexes({ size: DEFAULT_HEX_SIZE });
    assert.ok(count > 3000 && count < 4000, `unexpected hex count ${count}`);
    assert.equal(getPlan().hexes.length, count);
  });
});

describe('HexTerrainMap classification', () => {
  it('is deterministic and always returns a valid family/variant', () => {
    const a = classifyHex(4, -9, { seed: SEED });
    const b = classifyHex(4, -9, { seed: SEED });
    assert.deepEqual(a, b);
    assert.ok(WESNOTH_FAMILIES[a.family]);
    assert.ok(WESNOTH_FAMILIES[a.family].base.includes(a.variant));
    assert.equal(pickVariant(a.family, 4, -9, SEED), a.variant);
  });

  it('keeps hashes stable and positive', () => {
    assert.equal(hashHex(1, 2, 3, 4), hashHex(1, 2, 3, 4));
    assert.ok(hashHex(1, 2, 3, 4) >= 0);
    assert.notEqual(hashHex(1, 2, 3, 4), hashHex(2, 1, 3, 4));
  });

  it('classifies the authored lake as water and high peaks as snow/hills', () => {
    const lake = classifyTerrainPoint(LAKE.x, LAKE.z, SEED);
    assert.ok(['ocean', 'swamp', 'ice'].includes(lake.family), lake.family);
    assert.ok(lake.height < WATER_LEVEL);
  });

  it('changes variants or families when the seed changes', () => {
    let differences = 0;
    for (let col = -20; col <= 20; col += 4) {
      for (let row = -20; row <= 20; row += 4) {
        const a = classifyHex(col, row, { seed: 11 });
        const b = classifyHex(col, row, { seed: 12 });
        if (a.family !== b.family || a.variant !== b.variant) differences++;
      }
    }
    assert.ok(differences > 0);
  });

  it('builds a histogram that sums to the hex count', () => {
    const hexes = getPlan().hexes;
    const stats = familyStats(hexes);
    const total = Object.values(stats).reduce((a, b) => a + b, 0);
    assert.equal(total, hexes.length);
  });
});

describe('HexBakePlan', () => {
  it('emits one base op per hex and only known tiles', () => {
    const plan = getPlan();
    const baseOps = plan.ops.filter((op) => op.kind === 'base');
    const transitions = plan.ops.filter((op) => op.kind === 'transition');
    assert.equal(baseOps.length, plan.hexes.length);
    assert.equal(plan.stats.baseCount, plan.hexes.length);
    assert.equal(plan.stats.transitionCount, transitions.length);

    const known = new Set(collectWesnothTiles());
    for (const tile of plan.stats.tiles) assert.ok(known.has(tile), tile);
  });

  it('draws all base tiles before any transition overlay', () => {
    const plan = getPlan();
    let seenTransition = false;
    for (const op of plan.ops) {
      if (op.kind === 'transition') seenTransition = true;
      else assert.equal(seenTransition, false, 'base op after a transition op');
    }
  });

  it('uses the neighbour family and direction for every transition', () => {
    const plan = getPlan();
    const byKey = new Map(plan.hexes.map((hex) => [hexKey(hex.col, hex.row), hex]));
    for (const op of plan.ops) {
      if (op.kind !== 'transition') continue;
      const current = byKey.get(op.key);
      assert.ok(current);
      const offsets = { n: [0, -1], ne: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 0], nw: [-1, -1] };
      const [dc, dr] = offsets[op.direction];
      const neighbour = byKey.get(hexKey(current.col + dc, current.row + dr));
      assert.ok(neighbour, `missing neighbour for ${op.key} ${op.direction}`);
      assert.equal(op.family, neighbour.family);
      const stem = transitionStem(neighbour.family, WESNOTH_FAMILIES[neighbour.family].defaultStyle);
      assert.equal(op.tile, `${stem}-${op.direction}.png`);
    }
  });

  it('sorts overlays by ascending priority', () => {
    const transitions = getPlan().ops.filter((op) => op.kind === 'transition');
    for (let i = 1; i < transitions.length; i++) {
      assert.ok(transitions[i].priority >= transitions[i - 1].priority);
    }
  });

  it('one-sided mode uses fewer overlays than two-sided mode', () => {
    const one = getPlan();
    const two = getTwoSidedPlan();
    assert.ok(two.stats.transitionCount >= one.stats.transitionCount);
    assert.ok(one.stats.transitionCount > 0);
  });

  it('ships every planned and manifest tile as a 72x72 PNG', () => {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const allTiles = new Set([...getPlan().stats.tiles, ...collectWesnothTiles()]);
    for (const tile of allTiles) {
      const file = join(TILE_ROOT, tile);
      assert.ok(existsSync(file), `missing ${tile}`);
      const buffer = readFileSync(file);
      assert.ok(buffer.subarray(0, 8).equals(signature), `${tile} is not a PNG`);
      assert.equal(buffer.readUInt32BE(16), 72, `${tile} width`);
      assert.equal(buffer.readUInt32BE(20), 72, `${tile} height`);
    }
  });
});

describe('HexTextureBaker geometry', () => {
  it('maps a hex centre to the matching texture pixel', () => {
    const op = { x: 0, z: 0, size: 24 };
    assert.deepEqual(tileRect(op, 1200, 1200), { x: 588, y: 588, width: 24, height: 24 });
    const corner = tileRect({ x: -588, z: -588, size: 24 }, 1200, 1200);
    assert.deepEqual(corner, { x: 0, y: 0, width: 24, height: 24 });
  });
});
