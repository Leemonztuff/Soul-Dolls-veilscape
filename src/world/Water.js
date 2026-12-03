import * as THREE from 'three';
import { WATER_LEVEL, TERRAIN_SIZE, DEFAULT_TERRAIN_SEED, CASTLE_PLATEAU, baseTerrainHeight } from './Terrain.js';
import { getCarvingField } from './Splines.js';
import { isLowEndMobile, prefersTouchLayout } from '../util/deviceProfile.js';

// Animated lake surface and flowing spline river streams: normal-perturbed
// standard material with moving waves/flow in the vertex and fragment shaders.

export class Water {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.lowEnd = isLowEndMobile();
    const lowEnd = this.lowEnd;
    const segments = options.segments ?? (lowEnd ? 48 : (prefersTouchLayout() ? 64 : 128));
    const waterLevel = options.waterLevel ?? WATER_LEVEL;

    const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, segments, segments);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x1d4a5e,
      roughness: 0.15,
      metalness: 0.55,
      transparent: true,
      opacity: 0.86,
      side: THREE.DoubleSide, // visible from underwater
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = { value: 0 };
      shader.uniforms.uLowQuality = { value: lowEnd ? 1 : 0 };
      this._shader = shader;
      shader.vertexShader = 'uniform float uTime;\nvarying vec3 vWPos;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          float w1 = sin(uTime * 1.1 + position.x * 0.12 + position.z * 0.09) * 0.18;
          float w2 = sin(uTime * 1.7 - position.x * 0.07 + position.z * 0.16) * 0.12;
          transformed.y += w1 + w2;
          vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        }`
      );
      shader.fragmentShader = 'varying vec3 vWPos;\nuniform float uTime;\nuniform float uLowQuality;\n' + shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float swampMask = smoothstep(140.0, 290.0, vWPos.x) * smoothstep(210.0, 30.0, vWPos.z);
          float magicMask = smoothstep(-80.0, -240.0, vWPos.x) * smoothstep(40.0, -120.0, vWPos.z);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.19, 0.11), swampMask * 0.78);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.27, 0.42), magicMask * 0.65);
        }`
      ).replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (uLowQuality < 0.5) {
          float r1 = sin(dot(vWPos.xz, vec2(1.3, 0.9)) + uTime * 2.1);
          float r2 = sin(dot(vWPos.xz, vec2(-0.7, 1.7)) - uTime * 1.6);
          float r3 = sin(dot(vWPos.xz, vec2(0.4, -1.1)) + uTime * 1.1);
          float ripple = (r1 + r2 + r3) / 3.0;
          roughnessFactor = clamp(roughnessFactor + ripple * 0.06, 0.05, 0.45);
        }`
      );
    };
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.position.y = waterLevel;
    this.mesh.receiveShadow = !lowEnd;
    this.mesh.userData.skipSSAO = true;
    scene.add(this.mesh);

    this.streamGroup = new THREE.Group();
    this.streamGroup.userData.skipSSAO = true;
    this._streamShaders = [];
    scene.add(this.streamGroup);
    this.rebuildStreams(options.seed ?? DEFAULT_TERRAIN_SEED, options);
  }

  setWaterLevel(level) {
    if (this.mesh) this.mesh.position.y = level;
  }

  rebuildStreams(seed = DEFAULT_TERRAIN_SEED, options = {}) {
    while (this.streamGroup.children.length > 0) {
      const child = this.streamGroup.children.pop();
      child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
    this._streamShaders = [];

    const waterLevel = options.waterLevel ?? WATER_LEVEL;
    const field = getCarvingField(
      seed,
      options,
      (px, pz) => baseTerrainHeight(px, pz, seed, options),
      { waterLevel, castlePlateau: CASTLE_PLATEAU }
    );

    const lowEnd = this.lowEnd;
    for (const profile of field.riverProfiles) {
      if (!profile.river.isElevatedStream || !profile.surfaceH) continue;

      const samples = profile.samples;
      const surfaceH = profile.surfaceH;
      const halfW = profile.river.halfWidth + 0.55;
      const positions = [];
      const uvs = [];
      const indices = [];

      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        const y = surfaceH[i];
        for (const side of [-1, 1]) {
          positions.push(s.x + s.nx * halfW * side, y, s.z + s.nz * halfW * side);
          uvs.push(side * 0.5 + 0.5, s.s * 0.09);
        }
        if (i > 0) {
          const b0 = (i - 1) * 2;
          const b1 = i * 2;
          indices.push(b0, b1, b0 + 1, b0 + 1, b1, b1 + 1);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();

      const streamMat = new THREE.MeshStandardMaterial({
        color: 0x245e73,
        roughness: 0.14,
        metalness: 0.5,
        transparent: true,
        opacity: 0.84,
        side: THREE.DoubleSide,
      });

      streamMat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = { value: 0 };
        shader.uniforms.uLowQuality = { value: lowEnd ? 1 : 0 };
        this._streamShaders.push(shader);
        shader.vertexShader = 'uniform float uTime;\nvarying vec2 vStreamUv;\nvarying vec3 vWPos;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          {
            vStreamUv = uv;
            float wave = sin(uTime * 2.4 - uv.y * 5.2 + uv.x * 3.1) * 0.035;
            transformed.y += wave;
            vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          }`
        );
        shader.fragmentShader = 'uniform float uTime;\nuniform float uLowQuality;\nvarying vec2 vStreamUv;\nvarying vec3 vWPos;\n' + shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            float edge = abs(vStreamUv.x - 0.5) * 2.0;
            float flow = 0.5 + 0.5 * sin(vStreamUv.y * 12.0 - uTime * 3.4 + sin(vStreamUv.x * 6.2831) * 1.4);
            float foam = smoothstep(0.68, 0.96, edge) * 0.25 + smoothstep(0.75, 0.98, flow) * 0.16;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.85, 0.92), foam);
          }`
        ).replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          if (uLowQuality < 0.5) {
            float r1 = sin(vStreamUv.y * 18.0 - uTime * 4.1 + vStreamUv.x * 5.0);
            roughnessFactor = clamp(roughnessFactor + r1 * 0.05, 0.05, 0.42);
          }`
        );
      };

      const streamMesh = new THREE.Mesh(geo, streamMat);
      streamMesh.receiveShadow = !lowEnd;
      streamMesh.userData.skipSSAO = true;
      this.streamGroup.add(streamMesh);
    }
  }

  setLowQuality(low) {
    if (this._shader) this._shader.uniforms.uLowQuality.value = low ? 1 : 0;
    if (this.mesh) this.mesh.receiveShadow = !low;
    for (const s of this._streamShaders) {
      s.uniforms.uLowQuality.value = low ? 1 : 0;
    }
    for (const child of this.streamGroup.children) {
      child.receiveShadow = !low;
    }
  }

  update(dt, elapsed) {
    if (this._shader) this._shader.uniforms.uTime.value = elapsed;
    for (const s of this._streamShaders) {
      s.uniforms.uTime.value = elapsed;
    }
  }
}
