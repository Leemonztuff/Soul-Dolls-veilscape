import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { JFAOutlinePass } from './JFAOutlinePass.js';
import { GradingPass } from './GradingPass.js';
import { Input } from './Input.js';
import { AssetManager } from './AssetManager.js';
import { OPTIMIZED, opt } from '../util/perfFlags.js';
import { prefersTouchLayout, getDeviceTier, detectGpuProfile } from '../util/deviceProfile.js';

// Owns renderer, composer, camera, and the fixed-update main loop. Game
// systems register with addSystem({update(dt), lateUpdate?(dt)}).

export class Engine {
  constructor(container) {
    this.container = container;
    this.mobileMode = prefersTouchLayout();
    this.deviceTier = getDeviceTier();
    this.lowEndMobile = this.deviceTier === 'low' || this.deviceTier === 'eco';
    this.isSoftwareGl = detectGpuProfile().isSoftwareGl;
    // Low-end mobile GPUs skip multi-pass EffectComposer FBOs and render
    // directly to the canvas with native ACESFilmic tone mapping.
    this.usePostProcessing = !this.lowEndMobile && !this.isSoftwareGl;

    // No MSAA: composer uses offscreen FBOs and low-end mobile prioritizes fill-rate.
    this.renderer = new THREE.WebGLRenderer({
      antialias: !OPTIMIZED && !this.mobileMode && !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    // Mobile GPUs pay a steep fill-rate cost at full device pixel ratio.
    this.maxPixelRatio = this.deviceTier === 'eco'
      ? 0.85
      : (this.lowEndMobile ? 1.0 : (this.mobileMode ? opt(1.15, 1.4) : opt(1.5, 2)));
    const initialDpr = this.deviceTier === 'eco' ? 0.72 : (this.lowEndMobile ? 0.85 : this.maxPixelRatio);
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, initialDpr, this.maxPixelRatio),
    );
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = this.deviceTier !== 'eco' && !this.isSoftwareGl;
    this.renderer.shadowMap.type = this.mobileMode ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    const camFar = this.lowEndMobile ? 1500 : 3000;
    this.camera = new THREE.PerspectiveCamera(55, container.clientWidth / container.clientHeight, 0.2, camFar);
    this.camera.position.set(0, 3, 8);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const initBuf = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.outlinePass = new JFAOutlinePass(this.scene, this.camera, initBuf.width, initBuf.height, {
      outlineColor: 0x161121,
      thickness: 2.15,
      alpha: 0.94,
      pixelRatio: this.renderer.getPixelRatio(),
    });
    this.composer.addPass(this.outlinePass);
    // Bloom is a blur: running its mip chain at reduced resolution saves bandwidth.
    this._bloomScale = this.mobileMode ? 0.35 : opt(0.5, 1);
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(1, Math.floor(container.clientWidth * this._bloomScale)),
        Math.max(1, Math.floor(container.clientHeight * this._bloomScale)),
      ),
      0.35, 0.6, 0.85);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    // Grade after OutputPass so we work in display space
    this.grading = new GradingPass();
    this.composer.addPass(this.grading);

    this.input = new Input(this.renderer.domElement);
    this.clock = new THREE.Clock();
    this.systems = [];
    this.elapsed = 0;
    this.assetManager = new AssetManager({
      scene: this.scene,
      camera: this.camera,
      lowEndMobile: this.lowEndMobile,
    });

    window.addEventListener('resize', () => this.onResize());
    window.visualViewport?.addEventListener('resize', () => this.onResize());
  }

  // The composer's targets are sized in drawing-buffer pixels, so they have to
  // be resized whenever the pixel ratio moves.
  _resizeTargets() {
    if (!this.usePostProcessing) return;
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.composer.setSize(s.width, s.height);
    this.outlinePass?.setPixelRatio?.(this.renderer.getPixelRatio());
    this.outlinePass?.setSize(s.width, s.height);
    this.bloom.setSize(
      Math.max(1, Math.floor(s.width * this._bloomScale)),
      Math.max(1, Math.floor(s.height * this._bloomScale)),
    );
  }

  setPostProcessing(enabled) {
    const want = Boolean(enabled && !this.isSoftwareGl);
    if (this.usePostProcessing === want) return;
    this.usePostProcessing = want;
    if (want) this._resizeTargets();
  }

  setPixelRatio(ratio) {
    const want = Math.min(
      window.devicePixelRatio || 1,
      ratio,
      this.maxPixelRatio,
    );
    if (Math.abs(this.renderer.getPixelRatio() - want) < 0.001) return;
    this.renderer.setPixelRatio(want);
    this._resizeTargets();
  }

  onResize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this._resizeTargets();
  }

  addSystem(system) {
    this.systems.push(system);
    return system;
  }

  renderFrame() {
    if (this.usePostProcessing) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  start() {
    this.renderer.setAnimationLoop(() => this.tick());
  }

  tick(fixedDt) {
    const dt = fixedDt ?? Math.min(this.clock.getDelta(), 1 / 20);
    this.elapsed += dt;
    const t0 = performance.now();
    for (const s of this.systems) s.update(dt, this.elapsed);
    for (const s of this.systems) s.lateUpdate?.(dt, this.elapsed);
    this.renderFrame();
    this.assetManager?.update(dt, this.elapsed, this.camera);
    this.input.lateUpdate();
    // Measured CPU+submit time drives the adaptive quality governor
    this.profiler?.update(performance.now() - t0, this.renderer, this.bloom);
  }
}
