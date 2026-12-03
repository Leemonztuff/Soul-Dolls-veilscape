import * as THREE from 'three';
import { fbm2D, ridgedFbm2D } from '../util/noise.js';
import { biomeAt, biomeElevationModifier, BIOMES, BIOME_TEMPERATE, BIOME_MAGICAL, BIOME_SWAMP, DEFAULT_BIOME_SEED } from './Biomes.js';
import { isLowEndMobile, prefersTouchLayout } from '../util/deviceProfile.js';
import { applyGhibliTerrainShader, applyRampToonShader } from '../core/ToonShaders.js';

// Heightfield terrain around the academy and the expanded regions.
// Height sampling is a pure deterministic function so gameplay code
// (player collision, prop scattering) can query it anywhere.

const SIZE = 1200;          // world units, square
const SEGMENTS = 256;
const CASTLE_PLATEAU = { x: 0, z: -120, radius: 95, height: 26 };
const LAKE = { x: 210, z: 150, radius: 130, depth: 10 };
export const DEFAULT_TERRAIN_SEED = 11;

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

export function terrainHeight(x, z, seed = DEFAULT_TERRAIN_SEED, options = {}) {
  const bioSeed = seed === DEFAULT_TERRAIN_SEED ? DEFAULT_BIOME_SEED : seed + 90;
  const scale = options.elevationScale ?? 0.004;
  const oct = options.octaves ?? 5;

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

export class Terrain {
  constructor(scene, seed = DEFAULT_TERRAIN_SEED, options = {}) {
    const bioSeed = seed === DEFAULT_TERRAIN_SEED ? DEFAULT_BIOME_SEED : seed + 90;
    const segments = options.segments ?? (isLowEndMobile() ? 160 : (prefersTouchLayout() ? 192 : SEGMENTS));
    const geo = new THREE.PlaneGeometry(SIZE, SIZE, segments, segments);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);

    const sand = new THREE.Color(0x9a8c66);
    const snow = new THREE.Color(0xdfe4ea);

    const grassCol = new THREE.Color();
    const grassDryCol = new THREE.Color();
    const rockCol = new THREE.Color();
    const dirtCol = new THREE.Color();
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = terrainHeight(x, z, seed, options);
      pos.setY(i, h);

      // Query continuous biome weights
      const bio = biomeAt(x, z, bioSeed);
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

      // Snow caps on high mountain peaks
      const snowAmt = THREE.MathUtils.smoothstep(h, 95, 130) * (1 - slope * 0.5);
      tmp.lerp(snow, snowAmt);

      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const texLoader = new THREE.TextureLoader();
    const groundGrassTex = texLoader.load('/Grass_and_clover_ground_texture_56f2c121.jpg');
    groundGrassTex.wrapS = THREE.RepeatWrapping;
    groundGrassTex.wrapT = THREE.RepeatWrapping;
    groundGrassTex.repeat.set(240, 240);
    groundGrassTex.colorSpace = THREE.SRGBColorSpace;

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.93,
      metalness: 0.0,
      map: groundGrassTex,
    });

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWet = { value: 0 };
      shader.uniforms.uSnow = { value: 0 };
      shader.uniforms.uDetail = { value: isLowEndMobile() ? 0 : 1 };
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
float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), u.x),
             mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
` + shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          // Suavizar la foto de césped oscura hacia un lienzo gouache luminoso
          // manteniendo variación orgánica para que luzcan los tintes de cada bioma.
          float gLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          vec3 normalizedTex = diffuseColor.rgb * (0.96 / max(gLum, 0.16));
          diffuseColor.rgb = mix(vec3(0.92, 0.96, 0.88), clamp(normalizedTex, 0.55, 1.18), 0.34);

          vec2 sp = vTWorld.xz;
          float v = uDetail > 0.5
            ? (tNoise(sp * 1.7) * 0.45 + tNoise(sp * 0.31) * 0.55 - 0.5) * 0.14
            : 0.0;
          diffuseColor.rgb *= (1.0 + v) * (1.0 - uWet * 0.26);
          // Snow settles on flatter, higher ground first
          if (uSnow > 0.001) {
            float cover = uSnow * smoothstep(-4.0, 14.0, vTWorld.y);
            if (uDetail > 0.5) cover *= 0.75 + 0.25 * tNoise(sp * 0.6);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.94, 0.96, 1.0), clamp(cover, 0.0, 0.95));
          }
        }`
      );
    };

    applyGhibliTerrainShader(mat);

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    scene.add(this.mesh);

    scene.add(this.buildPathRibbon(seed));
  }

  setLowDetail(low) {
    if (this._shader) this._shader.uniforms.uDetail.value = low ? 0 : 1;
  }

  setWetness(w) {
    if (this._shader) this._shader.uniforms.uWet.value = w;
  }

  setSnow(s) {
    if (this._shader) this._shader.uniforms.uSnow.value = s;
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
    applyRampToonShader(pathMat, { strength: 0.72 });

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
