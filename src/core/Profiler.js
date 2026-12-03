import { OPTIMIZED, opt } from '../util/perfFlags.js';

// Frame profiler and adaptive quality governor. F3 shows the overlay.
// When the rolling frame time exceeds the budget the governor steps quality
// down (pixel ratio, bloom, grass density, shadows); when there is headroom
// to spare it steps back up, so the game keeps a stable frame rate.

export const TIERS = [
  { name: 'ULTRA', pixelRatio: 1.75, bloom: 0.35, grass: 1.0, shadow: 2048, shadows: true, postfx: true, ssao: true, envInterval: 6, particleScale: 1.0, landmarkDist: 400 },
  { name: 'HIGH', pixelRatio: 1.5, bloom: 0.32, grass: 0.8, shadow: 2048, shadows: true, postfx: true, ssao: true, envInterval: 8, particleScale: 1.0, landmarkDist: 320 },
  { name: 'MEDIUM', pixelRatio: 1.15, bloom: 0.24, grass: 0.5, shadow: 1024, shadows: true, postfx: true, ssao: false, envInterval: 14, particleScale: 0.75, landmarkDist: 240 },
  { name: 'LOW', pixelRatio: 0.85, bloom: 0.0, grass: 0.22, shadow: 512, shadows: true, postfx: false, ssao: false, envInterval: 30, particleScale: 0.45, landmarkDist: 175 },
  { name: 'ECO', pixelRatio: 0.72, bloom: 0.0, grass: 0.12, shadow: 0, shadows: false, postfx: false, ssao: false, envInterval: 0, particleScale: 0.3, landmarkDist: 135 },
];

export class Profiler {
  constructor(engine, container) {
    this.engine = engine;
    this.samples = new Float32Array(90);
    this.cursor = 0;
    this.filled = 0;
    this.visible = false;

    const dTier = engine.deviceTier ?? (engine.mobileMode ? 'mid' : 'high');
    if (dTier === 'eco') {
      this.bestTier = 3;
      this.tier = 4;
    } else if (dTier === 'low') {
      this.bestTier = 2;
      this.tier = 3;
    } else if (engine.mobileMode) {
      this.bestTier = 1;
      this.tier = 2;
    } else {
      this.bestTier = 0;
      this.tier = OPTIMIZED ? 1 : 0;
    }

    this.autoQuality = true;
    this.budgetMs = engine.lowEndMobile ? 17.5 : opt(15, 20);
    this.headroomMs = engine.lowEndMobile ? 9.5 : opt(9, 11);
    this.settleTimer = engine.lowEndMobile ? 2.0 : 3.0;
    this.onTierChange = null;

    const el = document.createElement('div');
    el.id = 'profiler';
    el.innerHTML = `
      <style>
        #profiler { position: absolute; left: 28px; top: 70px; display: none;
          font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; line-height: 1.7;
          color: #bfe6ff; background: rgba(6,10,18,0.84); padding: 10px 14px;
          border: 1px solid rgba(140,190,240,0.3); border-radius: 8px; pointer-events: none;
          white-space: pre; letter-spacing: 0.3px; }
        #profiler b { color: #ffd27a; font-weight: normal; }
      </style>
      <div class="body"></div>
    `;
    container.appendChild(el);
    this.el = el;
    this.body = el.querySelector('.body');
  }

  get avgMs() {
    if (!this.filled) return 0;
    let sum = 0;
    for (let i = 0; i < this.filled; i++) sum += this.samples[i];
    return sum / this.filled;
  }

  get p95Ms() {
    if (!this.filled) return 0;
    const a = Array.from(this.samples.slice(0, this.filled)).sort((x, y) => x - y);
    return a[Math.floor(a.length * 0.95)];
  }

  applyTier(renderer, bloomPass) {
    const t = TIERS[this.tier];
    this.engine.setPixelRatio(t.pixelRatio);
    this.engine.setPostProcessing?.(t.postfx);
    this.engine.applyTierSSAO?.(t.ssao);
    if (renderer) {
      renderer.shadowMap.enabled = t.shadows && !this.engine.isSoftwareGl;
    }
    if (bloomPass) {
      bloomPass.enabled = t.postfx && t.bloom > 0;
      bloomPass.strength = t.bloom;
    }
    this.onTierChange?.(t);
  }

  update(dtMs, renderer, bloomPass) {
    this.samples[this.cursor] = dtMs;
    this.cursor = (this.cursor + 1) % this.samples.length;
    this.filled = Math.min(this.filled + 1, this.samples.length);

    if (this.autoQuality) {
      this.settleTimer -= dtMs / 1000;
      if (this.settleTimer <= 0 && this.filled >= this.samples.length) {
        const avg = this.avgMs;
        if (avg > this.budgetMs && this.tier < TIERS.length - 1) {
          this.tier++;
          this.applyTier(renderer, bloomPass);
          this.settleTimer = 2.5;
        } else if (avg < this.headroomMs && this.tier > this.bestTier) {
          this.tier--;
          this.applyTier(renderer, bloomPass);
          this.settleTimer = 6; // slower to climb than to drop
        }
      }
    }
  }

  render(extra = {}) {
    if (!this.visible) return;
    const info = this.engine.renderer.info;
    const avg = this.avgMs;
    const lines = [
      `<b>${(1000 / Math.max(avg, 0.001)).toFixed(0)} fps</b>   ${avg.toFixed(2)} ms   p95 ${this.p95Ms.toFixed(2)} ms`,
      `quality  <b>${TIERS[this.tier].name}</b>${this.autoQuality ? '' : ' (locked)'}   dpr ${this.engine.renderer.getPixelRatio().toFixed(2)}`,
      `geometry ${info.memory.geometries}   textures ${info.memory.textures}   programs ${info.programs?.length ?? 0}`,
      `objects  ${extra.objects ?? '-'}   lights ${extra.lights ?? '-'}   instanced ${extra.instanced ?? '-'}`,
      `grass    ${extra.grass ?? '-'}   props ${extra.props ?? '-'}   enemies ${extra.enemies ?? '-'}`,
      `assets   ${extra.assets ?? '-'}`,
    ];
    this.body.innerHTML = lines.join('\n');
  }

  toggle() {
    this.visible = !this.visible;
    this.el.style.display = this.visible ? 'block' : 'none';
  }

  get tierName() { return TIERS[this.tier].name; }
  get tierSettings() { return TIERS[this.tier]; }
}
