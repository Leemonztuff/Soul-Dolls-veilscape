import * as THREE from 'three';
import { fbm2D, ridgedFbm2D } from '../util/noise.js';
import { biomeAt, biomeElevationModifier, BIOMES, BIOME_TEMPERATE, BIOME_MAGICAL, BIOME_SWAMP, DEFAULT_BIOME_SEED } from './Biomes.js';
import { isLowEndMobile, prefersTouchLayout } from '../util/deviceProfile.js';
import { buildHydraulicField, sampleHydraulicField, sampleDelta, sampleFlow } from './HydraulicErosion.js';
import { WorldPartition } from './WorldPartition.js';
import { distanceToSplineRiver } from './Splines.js';

// Heightfield terrain around the academy and the expanded regions.
// Height sampling is a pure deterministic function so gameplay code
// (player collision, prop scattering) can query it anywhere.

const SIZE = 1200;          // world units, square
const SEGMENTS = 256;
const CHUNK_GRID = 8;       // 8x8 visual sectors
const CASTLE_PLATEAU = { x: 0, z: -120, radius: 95, height: 26 };
const LAKE = { x: 210, z: 150, radius: 130, depth: 10 };
export const DEFAULT_TERRAIN_SEED = 11;

const EROSION_RESOLUTION = 192;
const EROSION_ITERATIONS = 4;
const _erosionFields = new Map();

function angleDiff(a, b) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

/**
 * Calculates the directional mountain threshold distance from center.
 * Widens valleys in the Northwest (Magical Forest) and East (Swamp)
 * to expand the playable exploration territory while keeping outer bounds secure.
 */
function mountainThresholdDistance(x, z) {
  const angle = Math.atan2(z, x); // -PI to PI
  // Low-frequency harmonic modulation opens wide passes toward northwest, east, and south
  const passNW = Math.exp(-Math.pow(angleDiff(angle, -2.62) / 0.75, 2)) * 140; // northwest Magical Forest pass
  const passE  = Math.exp(-Math.pow(angleDiff(angle, -0.05) / 0.72, 2)) * 130; // east Swamp basin pass
  const passS  = Math.exp(-Math.pow(angleDiff(angle, 1.65) / 0.85, 2)) * 90;   // southern valley pass

  const baseThreshold = 420;
  return baseThreshold + passNW + passE + passS;
}

/**
 * The raw noise/plateau/lake heightfield before hydraulic erosion. The erosion
 * field must be simulated against this stable surface to stay deterministic.
 */
export function baseTerrainHeight(x, z, seed = DEFAULT_TERRAIN_SEED, options = {}) {
  const bioSeed = seed === DEFAULT_TERRAIN_SEED ? DEFAULT_BIOME_SEED : seed + 90;
  const scale = options?.elevationScale ?? 0.004;
  const oct = options?.octaves ?? 5;

  // Base rolling hills
  let h = fbm2D(x * scale, z * scale, { octaves: oct, seed }) * 34 - 10;

  // Biome-specific elevation modification with continuous organic blending
  const bio = biomeAt(x, z, bioSeed);
  h += biomeElevationModifier(x, z, bio.weights, bioSeed);

  // Distant mountain boundaries ring the expanded playable area
  const distFromCenter = Math.hypot(x, z);
  const mountainStart = mountainThresholdDistance(x, z);
  const mountainMask = THREE.MathUtils.smoothstep(distFromCenter, mountainStart, mountainStart + 160);
  h += ridgedFbm2D(x * 0.0035, z * 0.0035, { octaves: oct, seed: seed + 12 }) * 190 * mountainMask;

  // Castle plateau: smooth raised disc (preserved exactly at original position and radius)
  const dCastle = Math.hypot(x - CASTLE_PLATEAU.x, z - CASTLE_PLATEAU.z);
  const plateauMask = 1 - THREE.MathUtils.smoothstep(dCastle, CASTLE_PLATEAU.radius * 0.55, CASTLE_PLATEAU.radius);
  h = THREE.MathUtils.lerp(h, CASTLE_PLATEAU.height, plateauMask);

  // Lake basin (preserved exactly at original position and depth)
  const dLake = Math.hypot(x - LAKE.x, z - LAKE.z);
  const lakeMask = 1 - THREE.MathUtils.smoothstep(dLake, LAKE.radius * 0.4, LAKE.radius);
  h = THREE.MathUtils.lerp(h, -LAKE.depth, lakeMask * 0.9);

  return h;
}

// Hydraulic erosion is suppressed around authored landmarks and the road
// network, so carvings enrich the wilderness without moving the castle,
// flooding the village, or turning paths into ravines.
function erosionProtection(x, z) {
  let mask = 1;
  const dCastle = Math.hypot(x - CASTLE_PLATEAU.x, z - CASTLE_PLATEAU.z);
  mask *= THREE.MathUtils.smoothstep(dCastle, CASTLE_PLATEAU.radius * 1.02, CASTLE_PLATEAU.radius * 1.5);

  const dLake = Math.hypot(x - LAKE.x, z - LAKE.z);
  mask *= THREE.MathUtils.smoothstep(dLake, LAKE.radius * 0.82, LAKE.radius * 1.38);

  const dPath = distanceToPath(x, z);
  mask *= THREE.MathUtils.smoothstep(dPath, 3.5, 11);

  return mask;
}

function erosionFieldKey(seed, options = {}) {
  const scale = options?.elevationScale ?? 0.004;
  const oct = options?.octaves ?? 5;
  return `${seed}:${scale}:${oct}`;
}

function getErosionField(seed, options = {}) {
  const key = erosionFieldKey(seed, options);
  let field = _erosionFields.get(key);
  if (!field) {
    field = buildHydraulicField({
      seed,
      size: SIZE,
      resolution: EROSION_RESOLUTION,
      heightAt: (x, z) => baseTerrainHeight(x, z, seed, options),
      protect: erosionProtection,
      iterations: EROSION_ITERATIONS,
      rainfall: 1,
      erosionStrength: 1.55,
      depositRate: 0.2,
      smoothing: 0.14,
    });
    _erosionFields.set(key, field);
  }
  return field;
}

/** Height after hydraulic erosion. */
export function terrainHeight(x, z, seed = DEFAULT_TERRAIN_SEED, options = {}) {
  const field = getErosionField(seed, options);
  return baseTerrainHeight(x, z, seed, options) + sampleDelta(field, x, z);
}

/** Normalized drainage/flow value (0 dry ridge .. 1 river channel). */
export function flowAt(x, z, seed = DEFAULT_TERRAIN_SEED, options = {}) {
  return sampleFlow(getErosionField(seed, options), x, z);
}

/** Erosion delta and flow for a point, used by the world-gen studio. */
export function erosionAt(x, z, seed = DEFAULT_TERRAIN_SEED, options = {}) {
  return sampleHydraulicField(getErosionField(seed, options), x, z);
}

export const WATER_LEVEL = -2.2;
export { CASTLE_PLATEAU, LAKE, SIZE as TERRAIN_SIZE, biomeAt };

// Connected road network linking the Academy, Mirefall Village,
// the Sunken Ring, the Magical Forest Sanctuary, and the Swamp Watchtower.
export const PATH_SEGMENTS = [
  // 1. Imperial Approach (South Meadow to Academy Gate)
  [
    [30, 120], [22, 80], [10, 52], [16, 34], [8, 6], [-2, -20], [2, -44], [5, -70], [2, -92],
  ],
  // 2. Village Fork (Main Road to Mirefall Village)
  [
    [22, 80], [55, 110], [90, 150], [125, 195], [146, 238],
  ],
  // 3. Swamp Causeway (Mirefall Village into Deep Swamp Watchtower)
  [
    [146, 238], [195, 205], [240, 145], [285, 75], [315, 15], [330, -30],
  ],
  // 4. Arcane Trail (Main Road west into Magical Forest & Moonstone Sanctuary)
  [
    [-2, -20], [-65, -32], [-130, -48], [-195, -58], [-235, -70], [-275, -115], [-310, -155], [-330, -190],
  ],
  // 5. Cavern Ridge Trail (Academy North Courtyard to Glimmerdeep Cavern)
  [
    [2, -92], [-15, -145], [-30, -195], [-45, -245], [-60, -300],
  ],
  // 6. Southern Hermit Overlook Trail
  [
    [30, 120], [-20, 150], [-70, 180], [-120, 210], [-170, 240],
  ],
];

// Preserved for legacy contract compatibility with test assertions
export const PATH_POINTS = PATH_SEGMENTS[0];

/**
 * Distance from (x, z) to the nearest authored river channel. Backed by the
 * spline library so merged terrain systems agree on river geometry.
 */
export function distanceToRiver(x, z) {
  return distanceToSplineRiver(x, z);
}

/**
 * Calculates distance from (x, z) to the nearest road segment in the network.
 */
export function distanceToPath(x, z) {
  let best = Infinity;
  for (const seg of PATH_SEGMENTS) {
    for (let i = 0; i < seg.length - 1; i++) {
      const [ax, az] = seg[i], [bx, bz] = seg[i + 1];
      const dx = bx - ax, dz = bz - az;
      const len2 = dx * dx + dz * dz;
      let t = ((x - ax) * dx + (z - az) * dz) / len2;
      t = Math.max(0, Math.min(1, t));
      const px = ax + dx * t, pz = az + dz * t;
      best = Math.min(best, Math.hypot(x - px, z - pz));
    }
  }
  return best;
}

function disposeTerrainGroup(group) {
  group.traverse((object) => {
    if (object.isMesh && object.geometry) object.geometry.dispose();
  });
}

export class Terrain {
  constructor(scene, seed = DEFAULT_TERRAIN_SEED, options = {}) {
    this.seed = seed;
    this.options = options ?? {};
    this.scene = scene;
    this._shader = null;
    this.hexSkinEnabled = false;
    this.hexBlend = 0;
    this.segments = options.segments ?? (isLowEndMobile() ? 160 : (prefersTouchLayout() ? 192 : SEGMENTS));

    this.material = this._createMaterial();
    this._grid = this._buildGrid(seed, this.segments, this.options);

    const chunkSize = SIZE / CHUNK_GRID;
    this.partition = new WorldPartition(scene, {
      chunkSize,
      loadRadius: 3.2,
      unloadRadius: 4.2,
      lodDistances: [220, 400, 900],
      name: 'terrain-partition',
      dispose: disposeTerrainGroup,
    });
    this.mesh = this.partition.root;

    this._registerChunks();
    // Prime the sectors around the academy; the first gameplay update moves
    // the streaming centre to the player.
    this.partition.update({ x: 0, z: 0 }, true);

    // Low-resolution fallback terrain. Its index buffer skips sectors that
    // currently have a streamed chunk, so distant ground stays visible while
    // nearby sectors can load/unload without leaving holes at the horizon.
    scene.add(this._buildFarMesh(4));

    // The 3D path ribbon is replaced by the Wesnoth road tiles when the hex
    // skin is active; it comes back with the original material.
    this.pathRibbon = this.buildPathRibbon(seed);
    scene.add(this.pathRibbon);
  }

  _createMaterial() {
    const texLoader = new THREE.TextureLoader();
    this.groundGrassTex = texLoader.load('/Grass_and_clover_ground_texture_56f2c121.jpg');
    this.groundGrassTex.wrapS = THREE.RepeatWrapping;
    this.groundGrassTex.wrapT = THREE.RepeatWrapping;
    this.groundGrassTex.repeat.set(240, 240);
    this.groundGrassTex.colorSpace = THREE.SRGBColorSpace;

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.93,
      metalness: 0.0,
      map: this.groundGrassTex,
    });

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWet = { value: 0 };
      shader.uniforms.uSnow = { value: 0 };
      // Never fully turn off the micro-detail: a soft amount still costs almost
      // nothing and keeps low-tier ground from reading as a flat blur.
      shader.uniforms.uDetail = { value: isLowEndMobile() ? 0.35 : 1 };
      shader.uniforms.uHexBlend = { value: this.hexBlend };
      this._shader = shader;
      shader.vertexShader = 'varying vec3 vTWorld;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
      shader.fragmentShader = `varying vec3 vTWorld;
uniform float uWet;
uniform float uSnow;
uniform float uDetail;
uniform float uHexBlend;
float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), u.x),
             mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
` + shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#ifdef USE_COLOR
          vec3 baseTint = vColor.rgb;
          float tintLum = dot(vColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          float hexTint = mix(0.80, 1.14, smoothstep(0.01, 0.36, tintLum));
          diffuseColor.rgb *= mix(baseTint, vec3(hexTint), uHexBlend);
        #endif`
      ).replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec2 sp = vTWorld.xz;
          float detail = clamp(uDetail, 0.0, 1.0);
          float v = detail > 0.001
            ? (tNoise(sp * 1.7) * 0.45 + tNoise(sp * 0.31) * 0.55 - 0.5) * 0.16 * detail
            : 0.0;
          diffuseColor.rgb *= (1.0 + v) * (1.0 - uWet * 0.3);
          // Snow settles on flatter, higher ground first
          if (uSnow > 0.001) {
            float cover = uSnow * smoothstep(-4.0, 14.0, vTWorld.y);
            if (detail > 0.001) cover *= 0.75 + 0.25 * tNoise(sp * 0.6);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.94, 0.98), clamp(cover, 0.0, 0.95));
          }
        }`
      );
    };

    return mat;
  }

  _buildGrid(seed, segments, options = {}) {
    const count = (segments + 1) * (segments + 1);
    const heights = new Float32Array(count);
    const colors = new Float32Array(count * 3);

    const sand = new THREE.Color(0x9a8c66);
    const snow = new THREE.Color(0xdfe4ea);
    const wet = new THREE.Color(0x44584c);

    const grassCol = new THREE.Color();
    const grassDryCol = new THREE.Color();
    const rockCol = new THREE.Color();
    const dirtCol = new THREE.Color();
    const tmp = new THREE.Color();
    const step = SIZE / segments;

    for (let j = 0; j <= segments; j++) {
      const z = -SIZE / 2 + j * step;
      for (let i = 0; i <= segments; i++) {
        const x = -SIZE / 2 + i * step;
        const index = j * (segments + 1) + i;
        const h = terrainHeight(x, z, seed, options);
        heights[index] = h;

        // Query continuous biome weights
        const bio = biomeAt(x, z, seed === DEFAULT_TERRAIN_SEED ? DEFAULT_BIOME_SEED : seed + 90);
        const w = bio.weights;

        // Blend palette across biomes
        const wt = w[BIOME_TEMPERATE], wm = w[BIOME_MAGICAL], ws = w[BIOME_SWAMP];
        const bt = BIOMES[BIOME_TEMPERATE], bm = BIOMES[BIOME_MAGICAL], bs = BIOMES[BIOME_SWAMP];

        grassCol.setRGB(
          bt.grassBase.r * wt + bm.grassBase.r * wm + bs.grassBase.r * ws,
          bt.grassBase.g * wt + bm.grassBase.g * wm + bs.grassBase.g * ws,
          bt.grassBase.b * wt + bm.grassBase.b * wm + bs.grassBase.b * ws
        );

        grassDryCol.setRGB(
          bt.grassDry.r * wt + bm.grassDry.r * wm + bs.grassDry.r * ws,
          bt.grassDry.g * wt + bm.grassDry.g * wm + bs.grassDry.g * ws,
          bt.grassDry.b * wt + bm.grassDry.b * wm + bs.grassDry.b * ws
        );

        rockCol.setRGB(
          bt.rock.r * wt + bm.rock.r * wm + bs.rock.r * ws,
          bt.rock.g * wt + bm.rock.g * wm + bs.rock.g * ws,
          bt.rock.b * wt + bm.rock.b * wm + bs.rock.b * ws
        );

        dirtCol.setRGB(
          bt.dirt.r * wt + bm.dirt.r * wm + bs.dirt.r * ws,
          bt.dirt.g * wt + bm.dirt.g * wm + bs.dirt.g * ws,
          bt.dirt.b * wt + bm.dirt.b * wm + bs.dirt.b * ws
        );

        // Color by height/slope with organic noise breakup
        const n = fbm2D(x * 0.02, z * 0.02, { octaves: 3, seed: 41 });
        tmp.copy(grassCol).lerp(grassDryCol, n);

        // Slope estimate via finite difference
        const s = Math.abs(terrainHeight(x + 2, z, seed, options) - h) + Math.abs(terrainHeight(x, z + 2, seed, options) - h);
        const slope = THREE.MathUtils.smoothstep(s, 1.2, 3.5);
        tmp.lerp(rockCol, slope);

        // Shoreline near water level
        const beach = 1 - THREE.MathUtils.smoothstep(Math.abs(h - WATER_LEVEL), 0.4, 2.4);
        tmp.lerp(sand, beach * (1 - slope));

        // Dirt pathways with soft, noisy edges
        const dPath = distanceToPath(x, z);
        const pathMask = 1 - THREE.MathUtils.smoothstep(dPath, 1.3 + n * 0.8, 3.0 + n);
        tmp.lerp(dirtCol, pathMask * 0.55);

        // Damp, dark alluvium along high-flow channels. This makes hydrated
        // valleys read as carved drainage even before water is rendered.
        const flowMask = THREE.MathUtils.smoothstep(flowAt(x, z, seed), 0.54, 0.82);
        tmp.lerp(wet, flowMask * (1 - slope * 0.6) * 0.34);

        // Snow caps on high mountain peaks
        const snowAmt = THREE.MathUtils.smoothstep(h, 95, 130) * (1 - slope * 0.5);
        tmp.lerp(snow, snowAmt);

        colors[index * 3] = tmp.r;
        colors[index * 3 + 1] = tmp.g;
        colors[index * 3 + 2] = tmp.b;
      }
    }

    // Normals are derived from the shared height grid rather than per-chunk
    // geometry. Adjacent sectors (and LOD levels) therefore agree on lighting
    // at their borders, avoiding visible seams where chunks meet.
    const row = segments + 1;
    const normals = new Float32Array(count * 3);
    for (let j = 0; j <= segments; j++) {
      const jPrev = j > 0 ? j - 1 : j;
      const jNext = j < segments ? j + 1 : j;
      const spanZ = (jNext - jPrev) * step;
      for (let i = 0; i <= segments; i++) {
        const iPrev = i > 0 ? i - 1 : i;
        const iNext = i < segments ? i + 1 : i;
        const spanX = (iNext - iPrev) * step;
        const index = j * row + i;
        const dhdx = (heights[j * row + iNext] - heights[j * row + iPrev]) / spanX;
        const dhdz = (heights[jNext * row + i] - heights[jPrev * row + i]) / spanZ;
        const inv = 1 / Math.sqrt(dhdx * dhdx + 1 + dhdz * dhdz);
        normals[index * 3] = -dhdx * inv;
        normals[index * 3 + 1] = inv;
        normals[index * 3 + 2] = -dhdz * inv;
      }
    }

    return { heights, colors, normals, segments, step };
  }

  _registerChunks() {
    const minCoord = Math.floor((-SIZE / 2) / this.partition.chunkSize);
    for (let gz = 0; gz < CHUNK_GRID; gz++) {
      for (let gx = 0; gx < CHUNK_GRID; gx++) {
        this.partition.addChunk(
          minCoord + gx,
          minCoord + gz,
          (lod) => this._buildChunkMesh(gx, gz, lod),
          { rebuildOnLod: true, minLod: 0, maxLod: 2 },
        );
      }
    }
  }

  _buildChunkMesh(gx, gz, lod) {
    const { heights, colors, normals, segments, step } = this._grid;
    const chunkSegments = segments / CHUNK_GRID;
    const stride = Math.max(1, Math.min(4, 1 << lod));
    const i0 = gx * chunkSegments;
    const j0 = gz * chunkSegments;
    const n = Math.floor(chunkSegments / stride) + 1;
    const row = segments + 1;
    const vertexCount = n * n;

    const positions = new Float32Array(vertexCount * 3);
    const colorAttr = new Float32Array(vertexCount * 3);
    const normalAttr = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);

    for (let vj = 0; vj < n; vj++) {
      const gj = j0 + Math.min(chunkSegments, vj * stride);
      for (let vi = 0; vi < n; vi++) {
        const gi = i0 + Math.min(chunkSegments, vi * stride);
        const src = gj * row + gi;
        const dst = vj * n + vi;
        const x = -SIZE / 2 + gi * step;
        const z = -SIZE / 2 + gj * step;

        positions[dst * 3] = x;
        positions[dst * 3 + 1] = heights[src];
        positions[dst * 3 + 2] = z;

        colorAttr[dst * 3] = colors[src * 3];
        colorAttr[dst * 3 + 1] = colors[src * 3 + 1];
        colorAttr[dst * 3 + 2] = colors[src * 3 + 2];

        normalAttr[dst * 3] = normals[src * 3];
        normalAttr[dst * 3 + 1] = normals[src * 3 + 1];
        normalAttr[dst * 3 + 2] = normals[src * 3 + 2];

        uvs[dst * 2] = (x + SIZE / 2) / SIZE;
        uvs[dst * 2 + 1] = (z + SIZE / 2) / SIZE;
      }
    }

    const indices = new Uint32Array((n - 1) * (n - 1) * 6);
    let cursor = 0;
    for (let vj = 0; vj < n - 1; vj++) {
      for (let vi = 0; vi < n - 1; vi++) {
        const a = vj * n + vi;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        indices[cursor++] = a;
        indices[cursor++] = c;
        indices[cursor++] = b;
        indices[cursor++] = b;
        indices[cursor++] = c;
        indices[cursor++] = d;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colorAttr, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normalAttr, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingSphere();

    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.userData.chunk = { gx, gz, lod };
    return mesh;
  }

  /**
   * Full-world low-detail mesh used as a backdrop. Quads belonging to a loaded
   * streaming chunk are omitted, so the fallback never overlaps detailed
   * terrain; unloaded sectors still show ground instead of a hole.
   */
  _buildFarMesh(stride = 4) {
    const { heights, colors, normals, segments, step } = this._grid;
    const row = segments + 1;
    const n = Math.floor(segments / stride) + 1;
    const vertexCount = n * n;
    const positions = new Float32Array(vertexCount * 3);
    const colorAttr = new Float32Array(vertexCount * 3);
    const normalAttr = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);

    for (let vj = 0; vj < n; vj++) {
      const gj = Math.min(segments, vj * stride);
      for (let vi = 0; vi < n; vi++) {
        const gi = Math.min(segments, vi * stride);
        const src = gj * row + gi;
        const dst = vj * n + vi;
        const x = -SIZE / 2 + gi * step;
        const z = -SIZE / 2 + gj * step;

        positions[dst * 3] = x;
        positions[dst * 3 + 1] = heights[src];
        positions[dst * 3 + 2] = z;

        colorAttr[dst * 3] = colors[src * 3];
        colorAttr[dst * 3 + 1] = colors[src * 3 + 1];
        colorAttr[dst * 3 + 2] = colors[src * 3 + 2];

        normalAttr[dst * 3] = normals[src * 3];
        normalAttr[dst * 3 + 1] = normals[src * 3 + 1];
        normalAttr[dst * 3 + 2] = normals[src * 3 + 2];

        uvs[dst * 2] = (x + SIZE / 2) / SIZE;
        uvs[dst * 2 + 1] = (z + SIZE / 2) / SIZE;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colorAttr, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normalAttr, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

    const quads = n - 1;
    const indexArray = new Uint32Array(quads * quads * 6);
    geometry.setIndex(new THREE.BufferAttribute(indexArray, 1));
    geometry.setDrawRange(0, 0);

    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.name = 'terrain-far';
    mesh.receiveShadow = true;
    mesh.castShadow = false;

    this._farMesh = { mesh, n, stride, indexArray };
    this._farRevision = -1;
    this._refreshFarIndices();
    return mesh;
  }

  _refreshFarIndices() {
    if (!this._farMesh || !this.partition) return;
    if (this._farRevision === this.partition.revision) return;
    this._farRevision = this.partition.revision;

    const { mesh, n, indexArray } = this._farMesh;
    const segments = this._grid.segments;
    const blocksPerChunk = (segments / CHUNK_GRID) / this._farMesh.stride;
    const minCoord = Math.floor((-SIZE / 2) / this.partition.chunkSize);
    const loaded = new Set(
      this.partition.getLoadedChunkCoords().map((c) => `${c.cx}:${c.cz}`),
    );

    const quads = n - 1;
    let cursor = 0;
    for (let qz = 0; qz < quads; qz++) {
      const gz = minCoord + Math.floor(qz / blocksPerChunk);
      for (let qx = 0; qx < quads; qx++) {
        const gx = minCoord + Math.floor(qx / blocksPerChunk);
        if (loaded.has(`${gx}:${gz}`)) continue;

        const a = qz * n + qx;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        indexArray[cursor++] = a;
        indexArray[cursor++] = c;
        indexArray[cursor++] = b;
        indexArray[cursor++] = b;
        indexArray[cursor++] = c;
        indexArray[cursor++] = d;
      }
    }

    const geometry = mesh.geometry;
    geometry.index.needsUpdate = true;
    geometry.setDrawRange(0, cursor);
    geometry.computeBoundingSphere();
  }

  update(playerPos) {
    if (playerPos) this.partition.update(playerPos);
    this._refreshFarIndices();
  }

  setLowDetail(low) {
    if (!this._shader) return;
    // Low detail still keeps a reduced micro-detail term; disabling it entirely
    // made the hex ground read as a soft blur on mobile.
    this._shader.uniforms.uDetail.value = low
      ? (isLowEndMobile() ? 0.35 : 0.55)
      : 1;
  }

  setWetness(w) {
    if (this._shader) this._shader.uniforms.uWet.value = w;
  }

  setSnow(s) {
    if (this._shader) this._shader.uniforms.uSnow.value = s;
  }

  /** Use a baked hex texture as the ground albedo. */
  setHexTexture(texture, blend = 1) {
    if (!texture) {
      this.clearHexTexture();
      return;
    }
    this.hexSkinEnabled = true;
    this.hexBlend = blend;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.repeat.set(1, 1);
    texture.offset.set(0, 0);
    texture.needsUpdate = true;
    this.material.map = texture;
    this.material.needsUpdate = true;
    if (this._shader) this._shader.uniforms.uHexBlend.value = blend;
    if (this.pathRibbon) this.pathRibbon.visible = false;
  }

  setHexBlend(blend) {
    this.hexBlend = blend;
    if (this._shader) this._shader.uniforms.uHexBlend.value = blend;
  }

  /** Restore the original photographic ground material. */
  clearHexTexture() {
    this.hexSkinEnabled = false;
    this.hexBlend = 0;
    if (this.material.map !== this.groundGrassTex) {
      this.material.map = this.groundGrassTex;
      this.material.needsUpdate = true;
    }
    if (this._shader) this._shader.uniforms.uHexBlend.value = 0;
    if (this.pathRibbon) this.pathRibbon.visible = true;
  }

  // Draped dirt ribbon following all PATH_SEGMENTS in the network
  buildPathRibbon(seed = DEFAULT_TERRAIN_SEED) {
    const group = new THREE.Group();
    const halfW = 1.7;
    const pathMat = new THREE.MeshStandardMaterial({
      color: 0x8a6f50,
      roughness: 0.95,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    for (const seg of PATH_SEGMENTS) {
      const positions = [];
      const uvs = [];
      const indices = [];
      let ring = 0;

      for (let i = 0; i < seg.length - 1; i++) {
        const [ax, az] = seg[i], [bx, bz] = seg[i + 1];
        const segLen = Math.hypot(bx - ax, bz - az);
        const steps = Math.max(2, Math.ceil(segLen / 2));
        for (let sIdx = 0; sIdx <= steps; sIdx++) {
          if (i > 0 && sIdx === 0) continue;
          const t = sIdx / steps;
          const x = ax + (bx - ax) * t, z = az + (bz - az) * t;

          let dx = bx - ax, dz = bz - az;
          const dl = Math.hypot(dx, dz);
          dx /= dl; dz /= dl;
          const nx = -dz, nz = dx; // perpendicular

          for (const side of [-1, 1]) {
            const px = x + nx * halfW * side, pz = z + nz * halfW * side;
            positions.push(px, terrainHeight(px, pz, seed) + 0.07, pz);
            uvs.push(side * 0.5 + 0.5, ring * 0.25);
          }
          if (ring > 0) {
            const b0 = (ring - 1) * 2, b1 = ring * 2;
            indices.push(b0, b1, b0 + 1, b0 + 1, b1, b1 + 1);
          }
          ring++;
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();

      const mesh = new THREE.Mesh(geo, pathMat);
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    return group;
  }
}
