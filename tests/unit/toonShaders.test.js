import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  OUTLINE_LAYER,
  enableOutlineLayer,
  createToonRampTexture,
  chainOnBeforeCompile,
  applyAnimeCharacterShader,
  applyGhibliTerrainShader,
  applyRampToonShader,
} from '../../src/core/ToonShaders.js';
import { JFAOutlinePass } from '../../src/core/JFAOutlinePass.js';

function simulateStandardCompile(mat) {
  const std = THREE.ShaderLib.standard;
  const shader = {
    uniforms: THREE.UniformsUtils.clone(std.uniforms),
    vertexShader: std.vertexShader,
    fragmentShader: std.fragmentShader,
  };
  mat.onBeforeCompile(shader, null);
  return shader;
}

describe('Veilspire combined toon shaders & JFA outline pass', () => {
  it('builds a stepped 1D toon ramp texture safe for Node and WebGL', () => {
    const tex = createToonRampTexture();
    assert.equal(tex.image.width, 256);
    assert.equal(tex.image.height, 1);
    const data = tex.image.data;
    assert.equal(data.length, 256 * 4);
    // Primera banda más oscura que la banda iluminada final
    assert.ok(data[0] < data[255 * 4]);
    assert.equal(data[255 * 4], 255);
  });

  it('injects anime cel-shading and Fresnel rim into Three.js MeshStandardMaterial', () => {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    applyAnimeCharacterShader(mat, { rimColor: 0x8be6da, rimStrength: 0.4 });
    const shader = simulateStandardCompile(mat);

    assert.ok(shader.uniforms.uAnimeShadowTint?.value?.isColor);
    assert.ok(shader.uniforms.uAnimeRimColor?.value?.isColor);
    assert.equal(shader.uniforms.uAnimeRimStrength?.value, 0.4);
    assert.match(shader.fragmentShader, /uniform vec3 uAnimeRimColor;/);
    assert.match(shader.fragmentShader, /vsFresnel/);
    assert.match(shader.fragmentShader, /\* 2\.45/);
    assert.match(shader.fragmentShader, /#include <aomap_fragment>/);
  });

  it('chains Ghibli terrain shader without breaking prior onBeforeCompile hooks (uWet/uSnow)', () => {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
    let priorCalled = false;
    mat.onBeforeCompile = (shader) => {
      priorCalled = true;
      shader.uniforms.uWet = { value: 0.5 };
      shader.fragmentShader = 'uniform float uWet;\n' + shader.fragmentShader.replace(
        '#include <map_fragment>',
        '#include <map_fragment>\ndiffuseColor.rgb *= (1.0 - uWet * 0.3);',
      );
    };
    mat.customProgramCacheKey = () => 'terrain-base';

    applyGhibliTerrainShader(mat);
    const shader = simulateStandardCompile(mat);

    assert.equal(priorCalled, true);
    assert.equal(shader.uniforms.uWet.value, 0.5);
    assert.ok(shader.uniforms.uGhibliThresholds?.value?.isVector3);
    assert.match(shader.fragmentShader, /uniform float uWet;/);
    assert.match(shader.fragmentShader, /uniform vec3 uGhibliThresholds;/);
    assert.equal(mat.customProgramCacheKey(), 'terrain-base|veilspire-ghibli-v1');
  });

  it('applies 1D ramp toon shader idempotently and skips non-standard materials', () => {
    const stdMat = new THREE.MeshStandardMaterial({ color: 0x9a9287 });
    const basicMat = new THREE.MeshBasicMaterial({ color: 0xffc86a });
    const group = new THREE.Group();
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), stdMat));
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), basicMat));

    applyRampToonShader(group);
    const firstKey = stdMat.customProgramCacheKey();
    applyRampToonShader(group);
    assert.equal(stdMat.customProgramCacheKey(), firstKey);

    const shader = simulateStandardCompile(stdMat);
    assert.ok(shader.uniforms.uToonRamp?.value?.isDataTexture);
    assert.match(shader.fragmentShader, /texture2D\(uToonRamp/);
    assert.equal(basicMat.userData.__veilspireShader, undefined);
  });

  it('toggles OUTLINE_LAYER on character hierarchies while keeping layer 0 active', () => {
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    group.add(mesh);

    enableOutlineLayer(group, true);
    assert.equal(mesh.layers.isEnabled(0), true);
    assert.equal(mesh.layers.isEnabled(OUTLINE_LAYER), true);

    enableOutlineLayer(group, false);
    assert.equal(mesh.layers.isEnabled(0), true);
    assert.equal(mesh.layers.isEnabled(OUTLINE_LAYER), false);
  });

  it('constructs and resizes JFAOutlinePass cleanly in headless runtime', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.2, 1000);
    const pass = new JFAOutlinePass(scene, camera, 1280, 720, {
      outlineColor: 0x161121,
      thickness: 2.0,
      pixelRatio: 1.5,
    });

    assert.equal(pass.isPass, true);
    assert.equal(pass.outlineLayer, OUTLINE_LAYER);
    assert.equal(pass._maskTarget.width, 1280);
    assert.equal(pass._jfaA.height, 720);
    assert.equal(pass._jfaA.texture.type, THREE.UnsignedByteType);
    assert.equal(pass._compositeMaterial.uniforms.uThickness.value, 3.0);

    pass.setSize(1920, 1080);
    assert.equal(pass._maskTarget.width, 1920);
    assert.equal(pass._jfaB.height, 1080);

    pass.setPixelRatio(2.0);
    assert.equal(pass._compositeMaterial.uniforms.uThickness.value, 4.0);

    pass.setOutlineStyle({ thickness: 2.1, alpha: 0.95 });
    assert.equal(pass._compositeMaterial.uniforms.uThickness.value, 2.1);
    assert.equal(pass._compositeMaterial.uniforms.uOutlineAlpha.value, 0.95);

    pass.dispose();
  });

  it('prevents duplicate wrapping when chainOnBeforeCompile is called twice', () => {
    const mat = new THREE.MeshStandardMaterial();
    let count = 0;
    chainOnBeforeCompile(mat, 'custom-tag', () => { count++; });
    chainOnBeforeCompile(mat, 'other-tag', () => { count++; });
    simulateStandardCompile(mat);
    assert.equal(count, 1);
  });
});
