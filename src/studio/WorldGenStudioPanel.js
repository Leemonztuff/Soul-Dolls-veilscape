import {
  terrainHeight,
  distanceToPath,
  distanceToRiver,
  WATER_LEVEL,
  DEFAULT_TERRAIN_SEED,
  biomeAt,
} from '../world/Terrain.js';
import { SAMPLED_ROAD_SPLINES, SAMPLED_RIVER_SPLINES } from '../world/Splines.js';
import { DEFAULT_BIOME_SEED, BIOME_MAGICAL, BIOME_SWAMP } from '../world/Biomes.js';
import { fbm2D } from '../util/noise.js';
import { VILLAGE, RUINS } from '../world/Settlements.js';
import { MOONSTONE_SANCTUARY, SUNKEN_WATCHTOWER, HERMIT_OVERLOOK } from '../world/BiomeLandmarks.js';
import { CAVERN } from '../world/Cavern.js';
import { BOSS_ARENA } from '../combat/Boss.js';

// Herramienta de visualización de datos y editor de reglas de generación procedimental.
// Muestra un mapa de calor interactivo en tiempo real con elevaciones talladas por splines,
// biomas, densidad de vegetación, red de caminos/ríos y puntos de interés (POIs).

export class WorldGenStudioPanel {
  constructor(container, world, onToast = null) {
    this.container = container;
    this.world = world;
    this.onToast = onToast;
    this.open = false;

    // Reglas de generación editables (alineadas con los valores reales del mundo)
    this.rules = {
      seed: DEFAULT_TERRAIN_SEED,
      elevationScale: 0.004,
      octaves: 5,
      vegDensity: 1.0,
      waterLevel: WATER_LEVEL,
      biomeThreshold: 0.5,
    };

    this.activeLayer = 'biome'; // biome | elevation | vegetation | pois
    this._offscreen = null;
    this._buildDOM();
  }

  toggle(force) {
    this.open = force !== undefined ? force : !this.open;
    const el = document.getElementById('veilspire-worldgen-studio');
    if (el) {
      el.style.display = this.open ? 'flex' : 'none';
      if (this.open) this.redraw();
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
          </div>
          <div>
            <div class="wgs-section-title">Reglas de Generación</div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Semilla (Seed)</span><span id="wgs-val-seed">${DEFAULT_TERRAIN_SEED}</span></label>
              <input type="number" id="wgs-seed" value="${DEFAULT_TERRAIN_SEED}">
            </div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Escala de Elevación (Frequency)</span><span id="wgs-val-scale">0.0040</span></label>
              <input type="range" id="wgs-scale" min="0.001" max="0.015" step="0.0005" value="0.004">
            </div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Octavas de Ruido (Octaves)</span><span id="wgs-val-oct">5</span></label>
              <input type="range" id="wgs-oct" min="1" max="6" step="1" value="5">
            </div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Densidad de Vegetación</span><span id="wgs-val-veg">1.0x</span></label>
              <input type="range" id="wgs-veg" min="0.2" max="2.5" step="0.1" value="1.0">
            </div>
            <div class="wgs-control-group" style="margin-bottom:12px;">
              <label><span>Nivel del Agua</span><span id="wgs-val-water">${WATER_LEVEL.toFixed(1)}m</span></label>
              <input type="range" id="wgs-water" min="-6" max="4" step="0.2" value="${WATER_LEVEL}">
            </div>
          </div>
          <div class="wgs-btn-row">
            <button class="wgs-btn" id="wgs-reset-btn">Restaurar</button>
            <button class="wgs-btn primary" id="wgs-apply-btn">Aplicar Reglas</button>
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
            <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#256384;"></div>Ríos / Lagos</div>
            <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#b89864;"></div>Caminos (Splines)</div>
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

    // Inputs
    const seedIn = el.querySelector('#wgs-seed');
    const scaleIn = el.querySelector('#wgs-scale');
    const octIn = el.querySelector('#wgs-oct');
    const vegIn = el.querySelector('#wgs-veg');
    const waterIn = el.querySelector('#wgs-water');

    seedIn.oninput = (e) => {
      const parsed = parseInt(e.target.value, 10);
      this.rules.seed = Number.isFinite(parsed) ? parsed : DEFAULT_TERRAIN_SEED;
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

    el.querySelector('#wgs-apply-btn').onclick = () => {
      this.onApply?.({ ...this.rules });
      this.onToast?.('Reglas de generación procedimental aplicadas al mundo');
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
      seedIn.value = this.rules.seed;
      scaleIn.value = this.rules.elevationScale;
      octIn.value = this.rules.octaves;
      vegIn.value = this.rules.vegDensity;
      waterIn.value = this.rules.waterLevel;
      el.querySelector('#wgs-val-seed').textContent = this.rules.seed;
      el.querySelector('#wgs-val-scale').textContent = this.rules.elevationScale.toFixed(4);
      el.querySelector('#wgs-val-oct').textContent = this.rules.octaves;
      el.querySelector('#wgs-val-veg').textContent = '1.0x';
      el.querySelector('#wgs-val-water').textContent = this.rules.waterLevel.toFixed(1) + 'm';
      this.redraw();
    };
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
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#256384;"></div>Ríos / Lagos</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#b89864;"></div>Caminos (Splines)</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#8a857c;"></div>Montañas Perimetrales</div>
      `;
    } else if (this.activeLayer === 'elevation') {
      box.innerHTML = `
        <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">Mapa de Calor (Elevación Tallada)</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#123240;"></div>Lagos y Cauces</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#2d5a3f;"></div>Valles y Praderas</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#8c7853;"></div>Mesetas y Colinas</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#e0e6ed;"></div>Picos Nevados</div>
      `;
    } else if (this.activeLayer === 'vegetation') {
      box.innerHTML = `
        <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">Mapa de Calor (Vegetación)</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#111d13;"></div>Zona Despejada / Camino / Río</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#3da35d;"></div>Densidad Media</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#82ffb1;"></div>Bosque Denso y Flora</div>
      `;
    } else if (this.activeLayer === 'pois') {
      box.innerHTML = `
        <div style="font-weight:700; margin-bottom:2px; color:#f2e5c6;">Puntos de Interés y Red Spline</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#d4a84f;"></div>Aldea Mirefall</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#a855f7;"></div>Santuario Lunaria</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#06b6d4;"></div>Torres y Vigías</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#ef4444;"></div>Arena del Jefe / Cueva</div>
        <div class="wgs-legend-item"><div class="wgs-legend-color" style="background:#4fb2d9;"></div>Ríos Catmull-Rom</div>
      `;
    }
  }

  redraw() {
    const canvas = document.getElementById('wgs-heatmap-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const outSize = 512;
    const gridSize = 256;

    if (!this._offscreen) {
      this._offscreen = document.createElement('canvas');
      this._offscreen.width = gridSize;
      this._offscreen.height = gridSize;
    }
    const offCtx = this._offscreen.getContext('2d');
    const imgData = offCtx.createImageData(gridSize, gridSize);
    const data = imgData.data;

    const worldExtent = 1000; // -500 to 500
    const bioSeed = this.rules.seed === DEFAULT_TERRAIN_SEED ? DEFAULT_BIOME_SEED : this.rules.seed + 90;

    for (let py = 0; py < gridSize; py++) {
      for (let px = 0; px < gridSize; px++) {
        const idx = (py * gridSize + px) * 4;
        const x = (px / gridSize - 0.5) * worldExtent;
        const z = (py / gridSize - 0.5) * worldExtent;

        const h = terrainHeight(x, z, this.rules.seed, this.rules);
        const dPath = distanceToPath(x, z);
        const dRiver = distanceToRiver(x, z);

        let r = 20, g = 30, b = 45;

        if (this.activeLayer === 'elevation') {
          const t = Math.max(0, Math.min(1, (h + 6) / 65));
          if (h < this.rules.waterLevel || dRiver < 2.2) {
            r = 22; g = 68; b = 92;
          } else {
            r = Math.floor(40 + t * 185);
            g = Math.floor(62 + t * 170);
            b = Math.floor(76 + t * 155);
          }
        } else if (this.activeLayer === 'vegetation') {
          const forestNoise = fbm2D(x * 0.0075, z * 0.0075, { octaves: 3, seed: 77 }) * this.rules.vegDensity;
          const clearFactor = (dPath < 4.2 || dRiver < 4.8) ? 0.08 : 1.0;
          const vegVal = Math.max(0, Math.min(1, forestNoise * clearFactor));
          if (h < this.rules.waterLevel + 1.1 || h > 65) {
            r = 12; g = 18; b = 26;
          } else {
            r = Math.floor(15 + vegVal * 60);
            g = Math.floor(30 + vegVal * 190);
            b = Math.floor(20 + vegVal * 80);
          }
        } else {
          // Biome & POIs base layer
          if (h < this.rules.waterLevel || dRiver < 2.3) {
            r = 37; g = 99; b = 132; // Agua y ríos
          } else if (h > 65) {
            r = 138; g = 133; b = 124; // Montañas
          } else {
            const bio = biomeAt(x, z, bioSeed);
            if (bio.primary === BIOME_MAGICAL) {
              r = 75; g = 45; b = 107; // Mágico
            } else if (bio.primary === BIOME_SWAMP) {
              r = 49; g = 66; b = 39; // Pantano
            } else {
              r = 45; g = 74; b = 40; // Templado
            }
          }
        }

        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }

    offCtx.putImageData(imgData, 0, 0);
    ctx.clearRect(0, 0, outSize, outSize);
    ctx.drawImage(this._offscreen, 0, 0, outSize, outSize);

    const toCanvasCoords = (wx, wz) => ({
      x: ((wx + worldExtent / 2) / worldExtent) * outSize,
      y: ((wz + worldExtent / 2) / worldExtent) * outSize,
    });

    // Trazar cursos de agua Catmull-Rom
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(79, 178, 217, 0.78)';
    ctx.lineWidth = 3.4;
    for (const river of SAMPLED_RIVER_SPLINES) {
      ctx.beginPath();
      river.samples.forEach((s, i) => {
        const pt = toCanvasCoords(s.x, s.z);
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
    }

    // Trazar red de caminos Catmull-Rom
    ctx.strokeStyle = 'rgba(206, 174, 118, 0.78)';
    ctx.lineWidth = 2.4;
    for (const road of SAMPLED_ROAD_SPLINES) {
      ctx.beginPath();
      road.samples.forEach((s, i) => {
        const pt = toCanvasCoords(s.x, s.z);
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
    }
    ctx.restore();

    // Dibujar POIs y puntos de interés
    const pois = [
      { name: 'Mirefall', x: VILLAGE.x, z: VILLAGE.z, color: '#d4a84f' },
      { name: 'Santuario', x: MOONSTONE_SANCTUARY.x, z: MOONSTONE_SANCTUARY.z, color: '#a855f7' },
      { name: 'Torre Sol', x: SUNKEN_WATCHTOWER.x, z: SUNKEN_WATCHTOWER.z, color: '#06b6d4' },
      { name: 'Ermitaño', x: HERMIT_OVERLOOK.x, z: HERMIT_OVERLOOK.z, color: '#38bdf8' },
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
}
