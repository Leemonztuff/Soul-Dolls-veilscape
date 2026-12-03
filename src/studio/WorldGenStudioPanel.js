import { terrainHeight, WATER_LEVEL, DEFAULT_TERRAIN_SEED, biomeAt, flowAt, erosionAt } from '../world/Terrain.js';
import { ecosystemAt } from '../world/Ecosystem.js';
import { fbm2D } from '../util/noise.js';
import { VILLAGE, RUINS } from '../world/Settlements.js';
import { MOONSTONE_SANCTUARY, SUNKEN_WATCHTOWER, HERMIT_OVERLOOK } from '../world/BiomeLandmarks.js';
import { CAVERN } from '../world/Cavern.js';
import { BOSS_ARENA } from '../combat/Boss.js';
import { BIOME_MAGICAL, BIOME_SWAMP } from '../world/Biomes.js';
import { previewBrandPixelColor } from '../world/ProceduralTerrainSkin.js';
import { PIXEL_BIOME_RAMPS } from '../world/PixelArtPalette.js';
import { setCastlePixelTextures } from '../world/Castle.js';

// Herramienta de visualización de datos y editor de reglas de generación procedimental.
// Muestra un mapa de calor interactivo en tiempo real con elevaciones, biomas,
// densidad de vegetación y tiles Pixel Art PBR generados por semilla.

export class WorldGenStudioPanel {
  constructor(container, world, onToast = null, engine = null) {
    this.container = container;
    this.world = world;
    this.onToast = onToast;
    this.engine = engine;
    this.open = false;
    this.onApply = null;

    // Reglas de generación editables
    this.rules = {
      seed: world?.terrain?.seed ?? DEFAULT_TERRAIN_SEED,
      elevationScale: 0.004,
      octaves: 5,
      vegDensity: 1.0,
      waterLevel: WATER_LEVEL,
      biomeThreshold: 0.5,
    };

    this.activeLayer = 'biome'; // biome | elevation | vegetation | pois | flow | ecosystem | streaming | pixel
    this.pixel = {
      tileSize: 64,
      tileMeters: 6.0,
      normalStrength: 1.05,
    };
    this._buildDOM();
  }

  toggle(force) {
    this.open = force !== undefined ? force : !this.open;
    const el = document.getElementById('veilspire-worldgen-studio');
    if (el) {
      el.style.display = this.open ? 'flex' : 'none';
      if (this.open) {
        this._updateStats();
        this._refreshPixelControls();
        this.redraw();
      }
    }
  }

  _buildDOM() {
    const wrap = document.createElement('div');
    wrap.id = 'veilspire-worldgen-studio';
    wrap.innerHTML = `
      <style>
        #veilspire-worldgen-studio {
          position: fixed;
          inset: 0;
          z-index: 95;
          display: none;
          flex-direction: column;
          background: #06090f;
          color: #dce6f2;
          font-family: 'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif;
          user-select: none;
        }
        #veilspire-worldgen-studio * { box-sizing: border-box; }
        .wgs-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 12px 20px;
          border-bottom: 1px solid rgba(190, 210, 235, 0.15);
          background: #0b1019;
        }
        .wgs-title {
          font-family: Georgia, serif;
          font-size: 17px;
          letter-spacing: 2px;
          font-variant: small-caps;
          color: #f2e5c6;
        }
        .wgs-subtitle { font-size: 12px; color: #8499b5; margin-left: 10px; }
        .wgs-main {
          flex: 1;
          display: grid;
          grid-template-columns: 360px 1fr;
          min-height: 0;
        }
        .wgs-sidebar {
          background: #090d14;
          border-right: 1px solid rgba(190, 210, 235, 0.12);
          padding: 20px;
          overflow-y: auto;
          display: flex;
          flex-direction: column;
          gap: 18px;
        }
        .wgs-section-title {
          font-size: 11.5px;
          text-transform: uppercase;
          letter-spacing: 1.2px;
          color: #ffd27a;
          margin-bottom: 8px;
          font-weight: 700;
        }
        .wgs-control-group {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .wgs-control-group label {
          font-size: 12px;
          color: #a3b8d1;
          display: flex;
          justify-content: space-between;
        }
        .wgs-control-group input[type="range"] {
          width: 100%;
          accent-color: #d4a84f;
        }
        .wgs-control-group input[type="number"] {
          background: #131b29;
          border: 1px solid rgba(190,210,235,0.25);
          color: #fff;
          padding: 6px 10px;
          border-radius: 6px;
          font-size: 13px;
          width: 100%;
        }
        .wgs-btn-row {
          display: flex;
          gap: 10px;
          margin-top: 10px;
          flex-wrap: wrap;
        }
        .wgs-btn {
          flex: 1;
          padding: 9px 14px;
          background: #131b29;
          border: 1px solid rgba(190, 210, 235, 0.25);
          color: #dce6f2;
          border-radius: 6px;
          font-size: 12.5px;
          font-weight: 600;
          cursor: pointer;
          transition: all 0.15s;
          text-align: center;
        }
        .wgs-btn:hover { background: #1c273b; border-color: #d4a84f; }
        .wgs-btn.primary { background: #b58632; border-color: #d4a84f; color: #090c12; }
        .wgs-btn.primary:hover { background: #cba048; }
        .wgs-btn.active { background: rgba(212, 168, 79, 0.25); border-color: #d4a84f; color: #f6e0ae; }
        .wgs-viewport {
          position: relative;
          background: radial-gradient(circle at 50% 50%, #111827 0%, #04060a 85%);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 24px;
          overflow: hidden;
        }
        .wgs-canvas-container {
          position: relative;
          box-shadow: 0 12px 40px rgba(0,0,0,0.6);
          border: 1px solid rgba(190, 210, 235, 0.2);
          border-radius: 10px;
          overflow: hidden;
          background: #04060a;
        }
        canvas { display: block; }
        .wgs-legend {
          position: absolute;
          bottom: 36px;
          right: 36px;
          background: rgba(10, 15, 25, 0.88);
          border: 1px solid rgba(190,210,235,0.2);
          padding: 12px 16px;
          border-radius: 8px;
          font-size: 11px;
          display: flex;
          flex-direction: column;
          gap: 6px;
          pointer-events: none;
        }
        .wgs-legend-item { display: flex; align-items: center; gap: 8px; }
        .wgs-legend-color { width: 12px; height: 12px; border-radius: 3px; }
      </style>
      <div class="wgs-header">
        <div style="display:flex; align-items:baseline; gap:12px;">
          <div class="wgs-title">Estudio de Generación Procedimental y Mapa de Calor</div>
          <div class="wgs-subtitle">Modo de Visualización y Análisis Topográfico de Veilspire</div>
        </div>
        <button class="wgs-btn" id="wgs-close-btn" style="flex:none; width:80px;">Cerrar [ESC]</button>
      </div>
      <div class="wgs-main">
        <div class="wgs-sidebar">
          <div>
            <div class="wgs-section-title">Capa de Visualización</div>
            <div class="wgs-btn-row">
              <button class="wgs-btn active" data-layer="biome">Biomas</button>
              <button class="wgs-btn" data-layer="elevation">Elevación</button>
              <button class="wgs-btn" data-layer="vegetation">Vegetación</button>
              <button class="wgs-btn" data-layer="pois">POIs</button>
            </div>
            <div class="wgs-btn-row" style="margin-top:8px;">
              <button class="wgs-btn" data-layer="flow">Flujo / Erosión</button>
              <button class="wgs-btn" data-layer="ecosystem">Ecosistema</button>
              <button class="wgs-btn" data-layer="streaming">Chunks</button>
              <button class="wgs-btn" data-layer="pixel">Pixel PBR</button>
            </div>
          </div>
          <div>
            <div class="wgs-section-title">Estado del Mundo</div>
            <div id="wgs-runtime-stats" style="font-size:11.5px; line-height:1.65; color:#9fb4cd; background:#0d1420; border:1px solid rgba(190,210,235,0.12); border-radius:8px; padding:10px 12px;">
              Cargando estado de partición…
            </div>
          </div>
          <div>
            <div class="wgs-section-title">Reglas de Generación</div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Semilla (Seed)</span><span id="wgs-val-seed">${this.rules.seed}</span></label>
              <input type="number" id="wgs-seed" value="${this.rules.seed}">
            </div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Escala de Elevación (Frequency)</span><span id="wgs-val-scale">${this.rules.elevationScale.toFixed(4)}</span></label>
              <input type="range" id="wgs-scale" min="0.001" max="0.015" step="0.0005" value="${this.rules.elevationScale}">
            </div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Octavas de Ruido (Octaves)</span><span id="wgs-val-oct">${this.rules.octaves}</span></label>
              <input type="range" id="wgs-oct" min="1" max="6" step="1" value="${this.rules.octaves}">
            </div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Densidad de Vegetación</span><span id="wgs-val-veg">1.0x</span></label>
              <input type="range" id="wgs-veg" min="0.2" max="2.5" step="0.1" value="1.0">
            </div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Nivel del Agua</span><span id="wgs-val-water">${this.rules.waterLevel.toFixed(1)}m</span></label>
              <input type="range" id="wgs-water" min="-6" max="8" step="0.5" value="${this.rules.waterLevel}">
            </div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Umbral Bioma Arcano</span><span id="wgs-val-biome">0.50</span></label>
              <input type="range" id="wgs-biome" min="0.2" max="0.85" step="0.05" value="0.5">
            </div>
          </div>
          <div class="wgs-btn-row">
            <button class="wgs-btn" id="wgs-reset-btn">Restaurar</button>
            <button class="wgs-btn primary" id="wgs-apply-btn">Aplicar Reglas</button>
          </div>
          <div>
            <div class="wgs-section-title">Pixel Art PBR (Brand Kit + SSAO)</div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Resolución por Tile</span></label>
              <select id="wgs-pixel-size" style="background:#131b29;border:1px solid rgba(190,210,235,0.25);color:#fff;padding:6px 10px;border-radius:6px;font-size:13px;width:100%;">
                <option value="64" selected>64×64 (Pixel Art Nítido)</option>
                <option value="128">128×128 (Micro-detalle)</option>
              </select>
            </div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Escala del Tile en Mundo</span><span id="wgs-val-pixel-meters">6.0 m</span></label>
              <input type="range" id="wgs-pixel-meters" min="3" max="12" step="0.5" value="6.0">
            </div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Relieve Normal Map</span><span id="wgs-val-pixel-normal">1.05</span></label>
              <input type="range" id="wgs-pixel-normal" min="0" max="1.8" step="0.05" value="1.05">
            </div>
            <div class="wgs-btn-row">
              <button class="wgs-btn" id="wgs-ssao-toggle">SSAO: Auto</button>
              <button class="wgs-btn" id="wgs-pixel-toggle">Desactivar PBR</button>
            </div>
            <div class="wgs-btn-row">
              <button class="wgs-btn primary" id="wgs-pixel-rebake">Regenerar Tiles PBR</button>
            </div>
          </div>
        </div>
        <div class="wgs-viewport">
          <div class="wgs-canvas-container">
            <canvas id="wgs-heatmap-canvas" width="512" height="512"></canvas>
          </div>
          <div class="wgs-legend" id="wgs-legend-box">
            <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">Leyenda de Biomas</div>
            <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#2d4a28;"></div>Bosque Templado</div>
            <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#4b2d6b;"></div>Bosque Mágico</div>
            <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#314227;"></div>Pantano / Humedal</div>
            <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#254256;"></div>Agua / Lagos</div>
            <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#8a857c;"></div>Montañas Perimetrales</div>
          </div>
        </div>
      </div>
    `;
    this.container.appendChild(wrap);
    this._bindEvents();
  }

  _bindEvents() {
    const el = document.getElementById('veilspire-worldgen-studio');
    if (!el) return;

    el.querySelector('#wgs-close-btn').onclick = () => this.toggle(false);

    // Layer buttons
    el.querySelectorAll('[data-layer]').forEach((btn) => {
      btn.onclick = (e) => {
        el.querySelectorAll('[data-layer]').forEach((b) => b.classList.remove('active'));
        e.currentTarget.classList.add('active');
        this.activeLayer = e.currentTarget.getAttribute('data-layer');
        this._updateLegend();
        this.redraw();
      };
    });

    const seedIn = el.querySelector('#wgs-seed');
    const scaleIn = el.querySelector('#wgs-scale');
    const octIn = el.querySelector('#wgs-oct');
    const vegIn = el.querySelector('#wgs-veg');
    const waterIn = el.querySelector('#wgs-water');
    const biomeIn = el.querySelector('#wgs-biome');

    seedIn.oninput = (e) => {
      this.rules.seed = parseInt(e.target.value, 10) || DEFAULT_TERRAIN_SEED;
      el.querySelector('#wgs-val-seed').textContent = this.rules.seed;
      this.redraw();
    };
    scaleIn.oninput = (e) => {
      this.rules.elevationScale = parseFloat(e.target.value);
      el.querySelector('#wgs-val-scale').textContent = this.rules.elevationScale.toFixed(4);
      this.redraw();
    };
    octIn.oninput = (e) => {
      this.rules.octaves = parseInt(e.target.value, 10);
      el.querySelector('#wgs-val-oct').textContent = this.rules.octaves;
      this.redraw();
    };
    vegIn.oninput = (e) => {
      this.rules.vegDensity = parseFloat(e.target.value);
      el.querySelector('#wgs-val-veg').textContent = this.rules.vegDensity.toFixed(1) + 'x';
      this.redraw();
    };
    waterIn.oninput = (e) => {
      this.rules.waterLevel = parseFloat(e.target.value);
      el.querySelector('#wgs-val-water').textContent = this.rules.waterLevel.toFixed(1) + 'm';
      this.redraw();
    };
    biomeIn.oninput = (e) => {
      this.rules.biomeThreshold = parseFloat(e.target.value);
      el.querySelector('#wgs-val-biome').textContent = this.rules.biomeThreshold.toFixed(2);
      this.redraw();
    };

    const pixelSizeIn = el.querySelector('#wgs-pixel-size');
    const pixelMetersIn = el.querySelector('#wgs-pixel-meters');
    const pixelNormalIn = el.querySelector('#wgs-pixel-normal');

    pixelSizeIn.onchange = (e) => {
      this.pixel.tileSize = parseInt(e.target.value, 10) || 64;
    };
    pixelMetersIn.oninput = (e) => {
      this.pixel.tileMeters = parseFloat(e.target.value) || 6.0;
      el.querySelector('#wgs-val-pixel-meters').textContent = `${this.pixel.tileMeters.toFixed(1)} m`;
      this.world?.pixelSkin?.setTileScale(this.pixel.tileMeters);
      this._updateStats();
    };
    pixelNormalIn.oninput = (e) => {
      this.pixel.normalStrength = parseFloat(e.target.value);
      el.querySelector('#wgs-val-pixel-normal').textContent = this.pixel.normalStrength.toFixed(2);
      this.world?.pixelSkin?.setNormalStrength(this.pixel.normalStrength);
      this._updateStats();
    };

    el.querySelector('#wgs-ssao-toggle').onclick = () => {
      if (!this.engine?.ssaoPass) {
        this.onToast?.('SSAO no disponible en este dispositivo');
        return;
      }
      const next = !this.engine.ssaoEnabled;
      this.engine.setSSAO(next);
      this._refreshPixelControls();
      this._updateStats();
      this.onToast?.(next ? 'SSAO activado' : 'SSAO desactivado');
    };

    el.querySelector('#wgs-pixel-toggle').onclick = () => {
      const skin = this.world?.pixelSkin;
      if (!skin) {
        this.onToast?.('La skin Pixel Art PBR no está disponible');
        return;
      }
      if (skin.enabled) {
        skin.disable();
        this.onToast?.('Skin Pixel Art desactivada');
      } else {
        const res = skin.enable(this._pixelOptions());
        this.onToast?.(`Skin Pixel Art PBR activa (${res.stats.vramKB} KB VRAM)`);
      }
      this._refreshPixelControls();
      this._updateStats();
    };

    el.querySelector('#wgs-pixel-rebake').onclick = () => {
      const skin = this.world?.pixelSkin;
      if (!skin) {
        this.onToast?.('La skin Pixel Art PBR no está disponible');
        return;
      }
      const opts = this._pixelOptions();
      const res = skin.rebake(opts);
      setCastlePixelTextures({
        seed: opts.seed + 1326,
        tileSize: opts.tileSize,
        normalStrength: opts.normalStrength,
      });
      this._refreshPixelControls();
      this._updateStats();
      if (res) {
        this.onToast?.(
          `Tiles Pixel PBR (${res.stats.tileSize}² · semilla ${res.stats.seed}): ${res.stats.vramKB} KB VRAM`,
        );
      }
    };

    this._refreshPixelControls();

    el.querySelector('#wgs-apply-btn').onclick = () => {
      this.onApply?.({
        ...this.rules,
        tileSize: this.pixel.tileSize,
        tileMeters: this.pixel.tileMeters,
        normalStrength: this.pixel.normalStrength,
      });
      this.onToast?.('Reglas procedimentales y tiles Pixel PBR aplicados');
      this.toggle(false);
    };

    el.querySelector('#wgs-reset-btn').onclick = () => {
      this.rules = {
        seed: DEFAULT_TERRAIN_SEED,
        elevationScale: 0.004,
        octaves: 5,
        vegDensity: 1.0,
        waterLevel: WATER_LEVEL,
        biomeThreshold: 0.5,
      };
      this.pixel = { tileSize: 64, tileMeters: 6.0, normalStrength: 1.05 };
      seedIn.value = this.rules.seed;
      scaleIn.value = this.rules.elevationScale;
      octIn.value = this.rules.octaves;
      vegIn.value = this.rules.vegDensity;
      waterIn.value = this.rules.waterLevel;
      biomeIn.value = this.rules.biomeThreshold;
      pixelSizeIn.value = String(this.pixel.tileSize);
      pixelMetersIn.value = this.pixel.tileMeters;
      pixelNormalIn.value = this.pixel.normalStrength;
      el.querySelector('#wgs-val-seed').textContent = this.rules.seed;
      el.querySelector('#wgs-val-scale').textContent = this.rules.elevationScale.toFixed(4);
      el.querySelector('#wgs-val-oct').textContent = this.rules.octaves;
      el.querySelector('#wgs-val-veg').textContent = '1.0x';
      el.querySelector('#wgs-val-water').textContent = `${this.rules.waterLevel.toFixed(1)}m`;
      el.querySelector('#wgs-val-biome').textContent = '0.50';
      el.querySelector('#wgs-val-pixel-meters').textContent = '6.0 m';
      el.querySelector('#wgs-val-pixel-normal').textContent = '1.05';
      this.redraw();
    };
  }

  _pixelOptions() {
    return {
      seed: this.rules.seed,
      tileSize: this.pixel.tileSize,
      tileMeters: this.pixel.tileMeters,
      normalStrength: this.pixel.normalStrength,
      worldOptions: {
        elevationScale: this.rules.elevationScale,
        octaves: this.rules.octaves,
        waterLevel: this.rules.waterLevel,
        biomeThreshold: this.rules.biomeThreshold,
      },
    };
  }

  _refreshPixelControls() {
    const toggleBtn = document.getElementById('wgs-pixel-toggle');
    if (toggleBtn) {
      const skin = this.world?.pixelSkin;
      toggleBtn.textContent = skin && skin.enabled ? 'Desactivar PBR' : 'Activar PBR';
    }
    const ssaoBtn = document.getElementById('wgs-ssao-toggle');
    if (ssaoBtn) {
      const active = this.engine?.ssaoEnabled;
      ssaoBtn.textContent = active ? 'SSAO: Activo' : 'SSAO: Inactivo';
      ssaoBtn.classList.toggle('active', Boolean(active));
    }
  }

  _drawPois(ctx, size, worldExtent) {
    const toCanvasCoords = (wx, wz) => ({
      x: ((wx + worldExtent / 2) / worldExtent) * size,
      y: ((wz + worldExtent / 2) / worldExtent) * size,
    });

    const pois = [
      { name: 'Mirefall', x: VILLAGE.x, z: VILLAGE.z, color: '#d4a84f' },
      { name: 'Santuario', x: MOONSTONE_SANCTUARY.x, z: MOONSTONE_SANCTUARY.z, color: '#a855f7' },
      { name: 'Torre Sol', x: SUNKEN_WATCHTOWER.x, z: SUNKEN_WATCHTOWER.z, color: '#06b6d4' },
      { name: 'Cueva', x: CAVERN.x, z: CAVERN.z, color: '#ef4444' },
      { name: 'Jefe', x: BOSS_ARENA.x, z: BOSS_ARENA.z, color: '#dc2626' },
      { name: 'Ruinas', x: RUINS.x, z: RUINS.z, color: '#94a3b8' },
    ];

    for (const p of pois) {
      const pt = toCanvasCoords(p.x, p.z);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, this.activeLayer === 'pois' ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      if (this.activeLayer === 'pois') {
        ctx.fillStyle = '#f2e5c6';
        ctx.font = '11px sans-serif';
        ctx.fillText(p.name, pt.x + 10, pt.y + 4);
      }
    }
  }

  _updateStats() {
    const el = document.getElementById('wgs-runtime-stats');
    if (!el) return;
    const terrain = this.world?.partition?.terrain?.getStats?.();
    const vegetation = this.world?.partition?.vegetation?.getStats?.();
    const vein = (stats) => {
      if (!stats) return 'sin datos';
      const lods = (stats.lods ?? []).map((n, i) => `L${i}:${n}`).join(' ');
      return `${stats.loadedChunks}/${stats.totalChunks} chunks · ${lods}`;
    };
    const pbrStats = this.world?.pixelSkin?.stats;
    const pbrLine = pbrStats
      ? `${pbrStats.tileSize}² atlas · ${pbrStats.tileMeters}m/tile · ${pbrStats.vramKB} KB VRAM`
      : `desactivado · ${this.pixel.tileSize}²`;
    const ssaoLine = this.engine?.ssaoEnabled ? 'Activo (1/2 res)' : 'Inactivo';
    el.innerHTML = `
      <div><strong style="color:#ffd27a;">Terreno</strong> ${vein(terrain)}</div>
      <div><strong style="color:#ffd27a;">Vegetación</strong> ${vein(vegetation)}</div>
      <div><strong style="color:#ffd27a;">Erosión</strong> flujo D8 · 4 iteraciones · delta máx. -18 m</div>
      <div><strong style="color:#ffd27a;">Pixel PBR</strong> ${pbrLine}</div>
      <div><strong style="color:#ffd27a;">SSAO</strong> ${ssaoLine} · Normal ${this.pixel.normalStrength.toFixed(2)}</div>
      <div><strong style="color:#ffd27a;">Enemigos</strong> ${this.world?.enemySpawns?.length ?? 0} campamentos ecológicos</div>
    `;
  }

  _updateLegend() {
    const box = document.getElementById('wgs-legend-box');
    if (!box) return;
    if (this.activeLayer === 'biome') {
      box.innerHTML = `
        <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">Leyenda de Biomas</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#2d4a28;"></div>Bosque Templado</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#4b2d6b;"></div>Bosque Mágico</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#314227;"></div>Pantano / Humedal</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#254256;"></div>Agua / Lagos</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#8a857c;"></div>Montañas Perimetrales</div>
      `;
    } else if (this.activeLayer === 'elevation') {
      box.innerHTML = `
        <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">Mapa de Calor (Elevación)</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#123240;"></div>Bajos / Agua</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#2d5a3f;"></div>Valles y Praderas</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#8c7853;"></div>Colinas y Cordilleras</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#e0e6ed;"></div>Picos Nevados</div>
      `;
    } else if (this.activeLayer === 'vegetation') {
      box.innerHTML = `
        <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">Mapa de Calor (Vegetación)</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#111d13;"></div>Zona Despejada / Camino</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#3da35d;"></div>Densidad Media</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#82ffb1;"></div>Bosque Denso y Flora</div>
      `;
    } else if (this.activeLayer === 'pois') {
      box.innerHTML = `
        <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">Puntos de Interés (POIs)</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#d4a84f;"></div>Aldea Mirefall</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#a855f7;"></div>Santuario Lunaria</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#06b6d4;"></div>Torres y Vigías</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#ef4444;"></div>Arena del Jefe / Cueva</div>
      `;
    } else if (this.activeLayer === 'flow') {
      box.innerHTML = `
        <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">Flujo Hidráulico y Erosión</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#6b5a3e;"></div>Tierra seca / crestas</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#27606f;"></div>Valle drenado / humedad</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#5fc9ef;"></div>Río / caudal alto</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#1b2d3a;"></div>Zona protegida (sin erosión)</div>
      `;
    } else if (this.activeLayer === 'ecosystem') {
      box.innerHTML = `
        <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">Splatting de Ecosistema</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#24552f;"></div>Bosque húmedo</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#2f7d78;"></div>Humedal / ribera</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#9a7a3e;"></div>Árido / ladera rocosa</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#c9d2d8;"></div>Alpino / cumbres</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#79a842;"></div>Pradera abierta</div>
      `;
    } else if (this.activeLayer === 'streaming') {
      box.innerHTML = `
        <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">World Partition (Chunks)</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#2e7d5b;"></div>Chunk cargado (L0)</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#1f4f74;"></div>Chunk cargado (L1/L2)</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#1a2230;"></div>Chunk descargado</div>
      `;
    } else if (this.activeLayer === 'pixel') {
      const items = [
        ['grass', 'Pradera'],
        ['magical', 'Musgo Arcano'],
        ['leafLitter', 'Bosque / Hojarasca'],
        ['swamp', 'Pantano Turquesa'],
        ['road', 'Calzada Dorada'],
        ['castleCourtyard', 'Patio Real'],
        ['sand', 'Arena Ribera'],
        ['rock', 'Roca Púrpura'],
        ['snow', 'Nieve Marfil'],
      ];
      box.innerHTML = `
        <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">Paleta Brand Kit (Pixel PBR)</div>
        ${items.map(([k, label]) => `<div class="wgs-legend-item"><div class="wgs-legend-color" style="background:${PIXEL_BIOME_RAMPS[k].preview};"></div>${label}</div>`).join('')}
      `;
    }
  }

  _drawChunkOverlay(ctx, size, worldExtent) {
    const partition = this.world?.partition?.terrain;
    const loaded = new Map(
      (partition?.getLoadedChunkCoords?.() ?? []).map((c) => [`${c.cx}:${c.cz}`, c.lod]),
    );
    const chunkSize = partition?.chunkSize ?? 150;
    const count = Math.max(1, Math.round(worldExtent / chunkSize));
    const minCoord = Math.floor((-worldExtent / 2) / chunkSize);
    const toCanvas = (world) => ((world + worldExtent / 2) / worldExtent) * size;

    for (let gz = 0; gz < count; gz++) {
      for (let gx = 0; gx < count; gx++) {
        const cx = minCoord + gx;
        const cz = minCoord + gz;
        const px = toCanvas(cx * chunkSize);
        const py = toCanvas(cz * chunkSize);
        const pw = (chunkSize / worldExtent) * size;
        const key = `${cx}:${cz}`;
        if (loaded.has(key)) {
          const lod = loaded.get(key);
          ctx.fillStyle = lod === 0 ? 'rgba(46, 125, 91, 0.38)' : 'rgba(31, 79, 116, 0.42)';
          ctx.fillRect(px, py, pw, pw);
          ctx.strokeStyle = lod === 0 ? 'rgba(120, 230, 180, 0.85)' : 'rgba(105, 170, 230, 0.7)';
        } else {
          ctx.fillStyle = 'rgba(26, 34, 48, 0.34)';
          ctx.fillRect(px, py, pw, pw);
          ctx.strokeStyle = 'rgba(190, 210, 235, 0.16)';
        }
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, pw - 1);
      }
    }
  }

  redraw() {
    const canvas = document.getElementById('wgs-heatmap-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const size = 512;
    const imgData = ctx.createImageData(size, size);
    const data = imgData.data;

    const worldExtent = 1200; // actual world size
    if (this.activeLayer === 'pixel') {
      const step = 4;
      for (let py = 0; py < size; py += step) {
        const z = ((py + step * 0.5) / size - 0.5) * worldExtent;
        for (let px = 0; px < size; px += step) {
          const x = ((px + step * 0.5) / size - 0.5) * worldExtent;
          const hexColor = previewBrandPixelColor(x, z, this.rules.seed, {
            elevationScale: this.rules.elevationScale,
            octaves: this.rules.octaves,
            waterLevel: this.rules.waterLevel,
          });
          ctx.fillStyle = hexColor;
          ctx.fillRect(px, py, step, step);
        }
      }
      this._drawPois(ctx, size, worldExtent);
      this._updateStats();
      return;
    }
    const heavy = this.activeLayer === 'ecosystem' || this.activeLayer === 'streaming';
    const sampleStep = heavy ? 4 : 1;

    for (let py = 0; py < size; py += sampleStep) {
      for (let px = 0; px < size; px += sampleStep) {
        const x = (px / size - 0.5) * worldExtent;
        const z = (py / size - 0.5) * worldExtent;

        // Simular cálculo de elevación con las reglas del usuario
        const baseH = fbm2D(x * this.rules.elevationScale, z * this.rules.elevationScale, {
          octaves: this.rules.octaves,
          seed: this.rules.seed,
        }) * 45;
        const mount = Math.max(0, (Math.hypot(x, z) - 320) * 0.12);
        const h = baseH + mount;

        let r = 20, g = 30, b = 45;

        if (this.activeLayer === 'elevation') {
          const t = Math.max(0, Math.min(1, (h + 5) / 55));
          if (h < this.rules.waterLevel) {
            r = 18; g = 50; b = 64;
          } else {
            r = Math.floor(45 + t * 180);
            g = Math.floor(60 + t * 170);
            b = Math.floor(80 + t * 150);
          }
        } else if (this.activeLayer === 'vegetation') {
          const forestNoise = fbm2D(x * 0.008, z * 0.008, { octaves: 3, seed: this.rules.seed + 11 }) * this.rules.vegDensity;
          const distToPath = Math.abs(x * 0.4 + z * 0.1) < 15 ? 0.1 : 1.0;
          const vegVal = Math.max(0, Math.min(1, forestNoise * distToPath));
          if (h < this.rules.waterLevel || h > 50) {
            r = 10; g = 15; b = 20;
          } else {
            r = Math.floor(15 + vegVal * 60);
            g = Math.floor(30 + vegVal * 190);
            b = Math.floor(20 + vegVal * 80);
          }
        } else if (this.activeLayer === 'flow') {
          const flow = flowAt(x, z);
          const delta = erosionAt(x, z).delta;
          if (flow > 0.68) {
            r = 95; g = 201; b = 239;
          } else {
            const t = Math.max(0, Math.min(1, (flow - 0.12) / 0.56));
            r = Math.floor(112 - t * 42);
            g = Math.floor(93 + t * 12);
            b = Math.floor(61 + t * 34);
          }
          const carve = Math.max(0, Math.min(1, -delta / 6));
          r = Math.floor(r * (1 - carve * 0.34));
          g = Math.floor(g * (1 - carve * 0.22));
          b = Math.floor(b * (1 - carve * 0.1));
        } else if (this.activeLayer === 'ecosystem') {
          const eco = ecosystemAt(x, z);
          const palette = [
            [36, 85, 47],    // forest
            [47, 125, 120],  // wetland
            [154, 122, 62],  // arid
            [201, 210, 216], // alpine
            [121, 168, 66],  // meadow
          ];
          const weights = [eco.splat.forest, eco.splat.wetland, eco.splat.arid, eco.splat.alpine, eco.splat.meadow];
          r = 0; g = 0; b = 0;
          for (let k = 0; k < palette.length; k++) {
            r += palette[k][0] * weights[k];
            g += palette[k][1] * weights[k];
            b += palette[k][2] * weights[k];
          }
          if (eco.flow > 0.72) {
            r = Math.floor(r * 0.55 + 40);
            g = Math.floor(g * 0.8 + 28);
            b = Math.floor(b * 0.85 + 56);
          }
        } else if (this.activeLayer === 'streaming') {
          const actualH = terrainHeight(x, z);
          if (actualH < WATER_LEVEL) {
            r = 37; g = 66; b = 86;
          } else {
            const bio = biomeAt(x, z);
            if (bio.primary === BIOME_MAGICAL) {
              r = 75; g = 45; b = 107;
            } else if (bio.primary === BIOME_SWAMP) {
              r = 49; g = 66; b = 39;
            } else {
              r = 45; g = 74; b = 40;
            }
          }
        } else {
          // Biome layer
          if (h < this.rules.waterLevel) {
            r = 37; g = 66; b = 86; // Agua
          } else if (mount > 5) {
            r = 138; g = 133; b = 124; // Montañas
          } else {
            const bio = biomeAt(x, z);
            if (bio.primary === BIOME_MAGICAL) {
              r = 75; g = 45; b = 107; // Mágico
            } else if (bio.primary === BIOME_SWAMP) {
              r = 49; g = 66; b = 39; // Pantano
            } else {
              r = 45; g = 74; b = 40; // Templado
            }
          }
        }

        for (let dy = 0; dy < sampleStep && py + dy < size; dy++) {
          for (let dx = 0; dx < sampleStep && px + dx < size; dx++) {
            const idx = ((py + dy) * size + (px + dx)) * 4;
            data[idx] = r;
            data[idx + 1] = g;
            data[idx + 2] = b;
            data[idx + 3] = 255;
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);

    if (this.activeLayer === 'streaming') {
      this._drawChunkOverlay(ctx, size, worldExtent);
    }

    this._drawPois(ctx, size, worldExtent);
    this._updateStats();
  }
}
