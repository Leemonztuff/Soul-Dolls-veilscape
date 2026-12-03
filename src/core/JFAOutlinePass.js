import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { OUTLINE_LAYER } from './ToonShaders.js';

// Post-proceso de contornos selectivos basado en Jump Flood Algorithm
// (inspirado en `bzztbomb/three_js_outline`). Renderiza únicamente objetos en
// `OUTLINE_LAYER` hacia una máscara, propaga las UVs semilla en pasos exponenciales
// (8, 4, 2, 1) y dibuja un contorno tinta `#14111c` nítido sin ensuciar vegetación ni terreno.

const SEED_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Empaqueta coordenadas UV en 16 bits por eje dentro de RGBA8 (UnsignedByteType)
// para evitar dependencias de FBO HalfFloatType en drivers WebGL2/ANGLE.
// vec4(0.0) queda reservado exclusivamente para píxeles vacíos sin semilla.
const JFA_PACK_GLSL = /* glsl */ `
  vec4 packSeedUv(vec2 uv) {
    float ux = clamp(uv.x, 0.0, 1.0) * 65534.0 + 1.0;
    float vy = clamp(uv.y, 0.0, 1.0) * 65534.0 + 1.0;
    float hiX = floor(ux / 256.0);
    float loX = ux - hiX * 256.0;
    float hiY = floor(vy / 256.0);
    float loY = vy - hiY * 256.0;
    return vec4(hiX, loX, hiY, loY) / 255.0;
  }

  bool unpackSeedUv(vec4 packed, out vec2 uv) {
    vec4 q = floor(packed * 255.0 + 0.5);
    if ((q.r + q.g + q.b + q.a) < 0.5) {
      uv = vec2(0.0);
      return false;
    }
    uv = vec2(
      (q.r * 256.0 + q.g - 1.0) / 65534.0,
      (q.b * 256.0 + q.a - 1.0) / 65534.0
    );
    return true;
  }
`;

const SEED_FRAG = /* glsl */ `
  uniform sampler2D tMask;
  varying vec2 vUv;
  ${JFA_PACK_GLSL}
  void main() {
    float mask = texture2D(tMask, vUv).r;
    if (mask > 0.5) {
      gl_FragColor = packSeedUv(vUv);
    } else {
      gl_FragColor = vec4(0.0);
    }
  }
`;

const JUMP_FRAG = /* glsl */ `
  uniform sampler2D tJump;
  uniform vec2 uResolution;
  uniform vec2 uTexelSize;
  uniform float uStepSize;
  varying vec2 vUv;
  ${JFA_PACK_GLSL}

  void main() {
    vec4 best = texture2D(tJump, vUv);
    vec2 bestUv;
    bool hasBest = unpackSeedUv(best, bestUv);
    float bestDist = hasBest ? length((bestUv - vUv) * uResolution) : 1e9;

    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        if (x == 0 && y == 0) continue;
        vec2 sampleUv = vUv + vec2(float(x), float(y)) * uTexelSize * uStepSize;
        if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) continue;
        vec4 cand = texture2D(tJump, sampleUv);
        vec2 candUv;
        if (unpackSeedUv(cand, candUv)) {
          float d = length((candUv - vUv) * uResolution);
          if (d < bestDist) {
            bestDist = d;
            best = cand;
          }
        }
      }
    }

    gl_FragColor = best;
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tMask;
  uniform sampler2D tJFA;
  uniform vec2 uResolution;
  uniform vec3 uOutlineColor;
  uniform float uThickness;
  uniform float uOutlineAlpha;
  varying vec2 vUv;
  ${JFA_PACK_GLSL}

  void main() {
    vec4 sceneColor = texture2D(tDiffuse, vUv);
    float mask = texture2D(tMask, vUv).r;
    if (mask > 0.5) {
      gl_FragColor = sceneColor;
      return;
    }

    vec4 packed = texture2D(tJFA, vUv);
    vec2 seedUv;
    if (!unpackSeedUv(packed, seedUv)) {
      gl_FragColor = sceneColor;
      return;
    }

    float distPx = length((seedUv - vUv) * uResolution);
    float edge = 1.0 - smoothstep(max(0.4, uThickness - 0.65), uThickness + 0.35, distPx);
    vec3 outRgb = mix(sceneColor.rgb, uOutlineColor, edge * uOutlineAlpha);
    gl_FragColor = vec4(outRgb, sceneColor.a);
  }
`;

export class JFAOutlinePass extends Pass {
  constructor(scene, camera, width = 1, height = 1, options = {}) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.outlineLayer = options.layer ?? OUTLINE_LAYER;
    this.steps = options.steps ?? [16, 8, 4, 2, 1];
    this.needsSwap = true;

    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    this._width = w;
    this._height = h;
    this._pixelRatio = Math.max(1, options.pixelRatio ?? 1);
    this._baseThickness = options.thickness ?? 2.2;

    this._maskCamera = new THREE.PerspectiveCamera();
    this._maskCamera.layers.set(this.outlineLayer);

    this._maskMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });

    this._maskTarget = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });

    const jfaOpts = {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    };
    this._jfaA = new THREE.WebGLRenderTarget(w, h, jfaOpts);
    this._jfaB = new THREE.WebGLRenderTarget(w, h, jfaOpts);

    this._seedMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tMask: { value: this._maskTarget.texture },
      },
      vertexShader: SEED_VERT,
      fragmentShader: SEED_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this._jumpMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tJump: { value: null },
        uResolution: { value: new THREE.Vector2(w, h) },
        uTexelSize: { value: new THREE.Vector2(1 / w, 1 / h) },
        uStepSize: { value: 1 },
      },
      vertexShader: SEED_VERT,
      fragmentShader: JUMP_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this._compositeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tMask: { value: this._maskTarget.texture },
        tJFA: { value: this._jfaA.texture },
        uResolution: { value: new THREE.Vector2(w, h) },
        uOutlineColor: { value: new THREE.Color(options.outlineColor ?? 0x161121) },
        uThickness: { value: this._baseThickness * this._pixelRatio },
        uOutlineAlpha: { value: options.alpha ?? 0.94 },
      },
      vertexShader: SEED_VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
    });

    this._fsQuad = new FullScreenQuad(this._seedMaterial);
    this._savedClearColor = new THREE.Color();
  }

  setSize(width, height) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    if (w === this._width && h === this._height) return;
    this._width = w;
    this._height = h;
    this._maskTarget.setSize(w, h);
    this._jfaA.setSize(w, h);
    this._jfaB.setSize(w, h);
    this._jumpMaterial.uniforms.uResolution.value.set(w, h);
    this._jumpMaterial.uniforms.uTexelSize.value.set(1 / w, 1 / h);
    this._compositeMaterial.uniforms.uResolution.value.set(w, h);
  }

  setPixelRatio(pixelRatio) {
    this._pixelRatio = Math.max(0.75, pixelRatio || 1);
    this._compositeMaterial.uniforms.uThickness.value = this._baseThickness * this._pixelRatio;
  }

  setOutlineStyle({ color, thickness, alpha } = {}) {
    const u = this._compositeMaterial.uniforms;
    if (color !== undefined) u.uOutlineColor.value.set(color);
    if (thickness !== undefined) {
      this._baseThickness = thickness;
      u.uThickness.value = thickness;
    }
    if (alpha !== undefined) u.uOutlineAlpha.value = alpha;
  }

  render(renderer, writeBuffer, readBuffer) {
    if (!this.scene || !this.camera) return;

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevClearAlpha = renderer.getClearAlpha();
    const prevOverride = this.scene.overrideMaterial;
    renderer.getClearColor(this._savedClearColor);

    try {
      // 1. Siluetas de objetos en OUTLINE_LAYER
      this._maskCamera.copy(this.camera, false);
      this._maskCamera.matrixWorld.copy(this.camera.matrixWorld);
      this._maskCamera.matrixWorldInverse.copy(this.camera.matrixWorldInverse);
      this._maskCamera.projectionMatrix.copy(this.camera.projectionMatrix);
      this._maskCamera.projectionMatrixInverse.copy(this.camera.projectionMatrixInverse);
      this._maskCamera.layers.set(this.outlineLayer);

      renderer.autoClear = true;
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(this._maskTarget);
      renderer.clear(true, true, false);
      this.scene.overrideMaterial = this._maskMaterial;
      renderer.render(this.scene, this._maskCamera);
      this.scene.overrideMaterial = null;

      // 2. Inicializar semillas UV para Jump Flood
      this._fsQuad.material = this._seedMaterial;
      renderer.setRenderTarget(this._jfaA);
      this._fsQuad.render(renderer);

      // 3. Iteraciones JFA ping-pong
      let readTex = this._jfaA;
      let writeTex = this._jfaB;
      this._fsQuad.material = this._jumpMaterial;
      for (let i = 0; i < this.steps.length; i++) {
        this._jumpMaterial.uniforms.tJump.value = readTex.texture;
        this._jumpMaterial.uniforms.uStepSize.value = this.steps[i];
        renderer.setRenderTarget(writeTex);
        this._fsQuad.render(renderer);
        const tmp = readTex;
        readTex = writeTex;
        writeTex = tmp;
      }

      // 4. Componer el contorno tinta sobre el framebuffer del compositor
      this._compositeMaterial.uniforms.tDiffuse.value = readBuffer.texture;
      this._compositeMaterial.uniforms.tJFA.value = readTex.texture;
      this._fsQuad.material = this._compositeMaterial;
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      this._fsQuad.render(renderer);
    } finally {
      this.scene.overrideMaterial = prevOverride;
      renderer.setClearColor(this._savedClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevTarget);
    }
  }

  dispose() {
    this._maskTarget.dispose();
    this._jfaA.dispose();
    this._jfaB.dispose();
    this._maskMaterial.dispose();
    this._seedMaterial.dispose();
    this._jumpMaterial.dispose();
    this._compositeMaterial.dispose();
    this._fsQuad.dispose();
  }
}
