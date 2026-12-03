import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MODEL_SLOTS, MODEL_SLOT_LIST } from './modelSlots.js';
import { CANONICAL_BONES } from './BoneMapper.js';
import { LANDMARK_DEFS } from './AutoRigger.js';
import {
  parseModelBuffer,
  inspectModelStats,
  buildDefaultConfig,
  configureParsedModel,
  exportConfiguredGLB,
} from './ModelAutoConfigurator.js';
import { RiggedModelAdapter } from './RiggedModelAdapter.js';

// Estudio 3D de Importación y Auto-Rigging integrado en Veilspire.
// Permite subir modelos propios (.glb, .gltf, .fbx, .obj) con o sin rig,
// normalizar escala/pivote/orientación, auto-riggear mallas estáticas,
// ajustar marcas/huesos, previsualizar animaciones y reemplazar modelos en vivo.

const DEMO_ASSET_URL = './assets/3d/characters/model-base-rigged.glb';

export class ModelStudioPanel {
  constructor(container, modelStore, input, onToast = null) {
    this.container = container;
    this.store = modelStore;
    this.input = input;
    this.onToast = onToast;
    this.open = false;

    this.slotId = 'player';
    this.fileName = '';
    this.rawBuffer = null;
    this.parsed = null;
    this.configured = null;
    this.previewAdapter = null;
    this.config = buildDefaultConfig('player', null);
    this.boneOverrides = {};
    this.customLandmarks = null;

    this.animMode = 'idle';
    this.animSpeed = 0.0;
    this.showSkeleton = true;
    this.showLandmarks = true;
    this.showWireframe = false;
    this.mirrorLandmarks = true;

    this._rafId = null;
    this._lastTime = 0;
    this._landmarkMeshes = [];
    this._selectedLandmark = null;

    this._buildDOM();
  }

  _buildDOM() {
    const wrap = document.createElement('div');
    wrap.id = 'veilspire-studio-host';
    wrap.innerHTML = `
      <style>
        #vs-studio {
          position: fixed;
          inset: 0;
          z-index: 90;
          display: none;
          flex-direction: column;
          background: #080b11;
          color: #dce6f2;
          font-family: 'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif;
          pointer-events: auto;
          user-select: none;
        }
        #vs-studio * { box-sizing: border-box; }
        .vss-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 10px 18px;
          border-bottom: 1px solid rgba(190, 210, 235, 0.14);
          background: #0b1019;
          flex-shrink: 0;
        }
        .vss-brand {
          display: flex;
          align-items: baseline;
          gap: 10px;
          min-width: 0;
        }
        .vss-title {
          font-family: Georgia, serif;
          font-size: 16px;
          letter-spacing: 3px;
          font-variant: small-caps;
          color: #f2e5c6;
          white-space: nowrap;
        }
        .vss-sub {
          font-size: 12px;
          color: #8499b5;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .vss-head-actions {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-shrink: 0;
        }
        .vss-btn {
          appearance: none;
          border: 1px solid rgba(190, 210, 235, 0.24);
          background: #131b29;
          color: #dce6f2;
          border-radius: 6px;
          padding: 6px 12px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
          flex-shrink: 0;
          transition: background 0.15s, border-color 0.15s;
        }
        .vss-btn:hover { background: #1c273b; border-color: rgba(212, 168, 79, 0.55); }
        .vss-btn:disabled { opacity: 0.4; cursor: default; }
        .vss-btn.primary {
          background: #b58632;
          border-color: #d4a84f;
          color: #090c12;
        }
        .vss-btn.primary:hover { background: #cba048; }
        .vss-btn.danger { border-color: rgba(214, 92, 92, 0.45); color: #f0a8a8; }
        .vss-btn.active {
          background: rgba(212, 168, 79, 0.2);
          border-color: #d4a84f;
          color: #f6e0ae;
        }
        .vss-main {
          flex: 1;
          min-height: 0;
          display: grid;
          grid-template-columns: 1fr 390px;
        }
        .vss-viewport-wrap {
          position: relative;
          min-width: 0;
          min-height: 0;
          background: radial-gradient(circle at 50% 42%, #182132 0%, #090d14 78%);
          overflow: hidden;
        }
        #vss-canvas-host {
          width: 100%;
          height: 100%;
          position: relative;
        }
        #vss-canvas-host canvas {
          display: block;
          width: 100%;
          height: 100%;
        }
        .vss-drop-overlay {
          position: absolute;
          inset: 16px;
          border: 2px dashed rgba(212, 168, 79, 0.75);
          border-radius: 12px;
          background: rgba(8, 12, 20, 0.86);
          display: none;
          align-items: center;
          justify-content: center;
          flex-direction: column;
          gap: 8px;
          z-index: 10;
          pointer-events: none;
        }
        .vss-drop-overlay.visible { display: flex; }
        .vss-empty-prompt {
          position: absolute;
          inset: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          pointer-events: none;
          padding: 20px;
        }
        .vss-empty-card {
          pointer-events: auto;
          max-width: 440px;
          background: rgba(12, 17, 27, 0.94);
          border: 1px solid rgba(190, 210, 235, 0.2);
          border-radius: 10px;
          padding: 22px 24px;
          text-align: center;
        }
        .vss-empty-card h3 {
          font-family: Georgia, serif;
          font-size: 16px;
          color: #f2e5c6;
          margin-bottom: 8px;
          font-weight: normal;
          letter-spacing: 1px;
        }
        .vss-empty-card p {
          font-size: 12.5px;
          color: #9bb0ca;
          line-height: 1.55;
          margin-bottom: 16px;
        }
        .vss-empty-actions {
          display: flex;
          flex-wrap: wrap;
          justify-content: center;
          gap: 8px;
        }
        .vss-hud-top {
          position: absolute;
          top: 12px;
          left: 14px;
          right: 14px;
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          pointer-events: none;
          gap: 10px;
        }
        .vss-info-strip {
          background: rgba(9, 13, 20, 0.88);
          border: 1px solid rgba(190, 210, 235, 0.16);
          border-radius: 6px;
          padding: 7px 11px;
          font-size: 11.5px;
          color: #b7c8de;
          pointer-events: auto;
          line-height: 1.45;
        }
        .vss-info-strip strong { color: #f2d590; font-weight: 600; }
        .vss-view-toggles {
          display: flex;
          gap: 6px;
          pointer-events: auto;
          flex-wrap: wrap;
        }
        .vss-anim-bar {
          position: absolute;
          left: 50%;
          bottom: 14px;
          transform: translateX(-50%);
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 6px 8px;
          border-radius: 8px;
          background: rgba(9, 13, 20, 0.9);
          border: 1px solid rgba(190, 210, 235, 0.18);
          max-width: calc(100% - 24px);
          overflow-x: auto;
        }
        .vss-sidebar {
          border-left: 1px solid rgba(190, 210, 235, 0.14);
          background: #0c111b;
          display: flex;
          flex-direction: column;
          min-height: 0;
        }
        .vss-tabs {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          border-bottom: 1px solid rgba(190, 210, 235, 0.14);
          flex-shrink: 0;
        }
        .vss-tab {
          appearance: none;
          border: none;
          background: transparent;
          color: #8499b5;
          padding: 10px 8px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          border-bottom: 2px solid transparent;
          white-space: nowrap;
        }
        .vss-tab.active {
          color: #f2e5c6;
          border-bottom-color: #d4a84f;
          background: rgba(212, 168, 79, 0.06);
        }
        .vss-panel-body {
          flex: 1;
          overflow-y: auto;
          padding: 14px 16px;
          display: flex;
          flex-direction: column;
          gap: 14px;
        }
        .vss-section {
          border: 1px solid rgba(190, 210, 235, 0.12);
          border-radius: 8px;
          padding: 11px 12px;
          background: #101724;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }
        .vss-sec-title {
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 1.4px;
          color: #d4a84f;
          font-weight: 700;
        }
        .vss-field {
          display: flex;
          flex-direction: column;
          gap: 4px;
          font-size: 12px;
        }
        .vss-row-between {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .vss-select, .vss-input {
          width: 100%;
          background: #090d14;
          color: #dce6f2;
          border: 1px solid rgba(190, 210, 235, 0.22);
          border-radius: 6px;
          padding: 6px 8px;
          font-size: 12px;
        }
        .vss-range {
          width: 100%;
          accent-color: #d4a84f;
        }
        .vss-check {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 12px;
          cursor: pointer;
        }
        .vss-check input { accent-color: #d4a84f; }
        .vss-bone-row {
          display: grid;
          grid-template-columns: 118px 1fr;
          align-items: center;
          gap: 8px;
          font-size: 11.5px;
        }
        .vss-bone-row span.req::after {
          content: ' *';
          color: #d4a84f;
        }
        .vss-slot-list {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .vss-slot-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 8px 10px;
          border-radius: 6px;
          border: 1px solid rgba(190, 210, 235, 0.14);
          background: #0b1019;
          cursor: pointer;
          font-size: 12px;
        }
        .vss-slot-item.selected {
          border-color: #d4a84f;
          background: rgba(212, 168, 79, 0.1);
        }
        .vss-slot-status {
          font-size: 11px;
          color: #7ea0c4;
          white-space: nowrap;
        }
        .vss-slot-status.custom { color: #7cd89c; }
        .vss-footer {
          border-top: 1px solid rgba(190, 210, 235, 0.14);
          padding: 12px 16px;
          background: #0b1019;
          display: flex;
          flex-direction: column;
          gap: 8px;
          flex-shrink: 0;
        }
        .vss-footer-row {
          display: flex;
          gap: 8px;
        }
        .vss-footer-row .vss-btn { flex: 1; text-align: center; }
        .vss-note {
          font-size: 11.5px;
          color: #8499b5;
          line-height: 1.45;
        }
        @media (max-width: 920px) {
          .vss-main {
            grid-template-columns: 1fr;
            grid-template-rows: 46% 54%;
          }
          .vss-sidebar {
            border-left: none;
            border-top: 1px solid rgba(190, 210, 235, 0.14);
          }
        }
      </style>

      <div id="vs-studio">
        <div class="vss-header">
          <div class="vss-brand">
            <span class="vss-title">Estudio de Modelos 3D</span>
            <span class="vss-sub">Importación, normalización y auto-rigging para Veilspire</span>
          </div>
          <div class="vss-head-actions">
            <input type="file" id="vss-file-input" accept=".glb,.gltf,.fbx,.obj" style="display:none" />
            <button type="button" class="vss-btn" id="vss-btn-upload">Subir modelo</button>
            <button type="button" class="vss-btn" id="vss-btn-demo">Cargar ejemplo base</button>
            <button type="button" class="vss-btn" id="vss-btn-close">Cerrar (M / Esc)</button>
          </div>
        </div>

        <div class="vss-main">
          <div class="vss-viewport-wrap" id="vss-drop-zone">
            <div id="vss-canvas-host"></div>
            <div class="vss-drop-overlay" id="vss-drop-overlay">
              <div style="font-size:15px;color:#f2e5c6;font-weight:600">Suelta tu archivo .GLB, .GLTF, .FBX u .OBJ</div>
              <div style="font-size:12px;color:#8fa6c4">Se analizará, escalará y configurará automáticamente</div>
            </div>

            <div class="vss-hud-top">
              <div class="vss-info-strip" id="vss-diag">
                Sin modelo cargado &nbsp;·&nbsp; Sube un archivo o carga <strong>model base-rigged.glb</strong>
              </div>
              <div class="vss-view-toggles">
                <button type="button" class="vss-btn active" id="vss-tog-skel">Huesos</button>
                <button type="button" class="vss-btn active" id="vss-tog-pins">Marcas Rig</button>
                <button type="button" class="vss-btn" id="vss-tog-wire">Wireframe</button>
                <button type="button" class="vss-btn" id="vss-btn-rot90">Girar 90°</button>
              </div>
            </div>

            <div class="vss-empty-prompt" id="vss-empty">
              <div class="vss-empty-card">
                <h3>Reemplaza modelos procedurales con arte propio</h3>
                <p>
                  Sube cualquier personaje, criatura o prop (.glb, .gltf, .fbx, .obj), con o sin esqueleto.
                  El estudio normaliza su tamaño, centra los pies en Y=0, detecta o genera su rig automáticamente
                  y lo conecta en vivo a Veilspire.
                </p>
                <div class="vss-empty-actions">
                  <button type="button" class="vss-btn primary" id="vss-empty-upload">Elegir archivo 3D</button>
                  <button type="button" class="vss-btn" id="vss-empty-demo">Probar con model base-rigged.glb</button>
                </div>
              </div>
            </div>

            <div class="vss-anim-bar" id="vss-anim-bar">
              <button type="button" class="vss-btn active" data-anim="idle" data-spd="0">Idle</button>
              <button type="button" class="vss-btn" data-anim="move" data-spd="0.45">Caminar</button>
              <button type="button" class="vss-btn" data-anim="move" data-spd="1">Correr</button>
              <button type="button" class="vss-btn" data-anim="cast" data-spd="0">Lanzar</button>
              <button type="button" class="vss-btn" data-anim="air" data-spd="0">Saltar</button>
              <button type="button" class="vss-btn" data-anim="sit" data-spd="0">Sentar</button>
              <button type="button" class="vss-btn" data-anim="fly" data-spd="0.8">Volar</button>
            </div>
          </div>

          <aside class="vss-sidebar">
            <div class="vss-tabs">
              <button type="button" class="vss-tab active" data-tab="adjust">Ajuste Auto</button>
              <button type="button" class="vss-tab" data-tab="rig">Rig y Huesos</button>
              <button type="button" class="vss-tab" data-tab="slots">Slots Juego</button>
            </div>

            <div class="vss-panel-body" id="vss-tab-adjust">
              <div class="vss-section">
                <div class="vss-sec-title">Destino en Veilspire</div>
                <div class="vss-field">
                  <label for="vss-slot-select">Entidad a reemplazar</label>
                  <select class="vss-select" id="vss-slot-select"></select>
                </div>
                <div class="vss-note" id="vss-slot-desc"></div>
              </div>

              <div class="vss-section">
                <div class="vss-sec-title">Escala, Pivote y Orientación</div>
                <label class="vss-check">
                  <input type="checkbox" id="vss-auto-scale" checked />
                  Auto-escalar a altura del juego
                </label>
                <div class="vss-field">
                  <div class="vss-row-between">
                    <span>Multiplicador de escala</span>
                    <span id="vss-scale-val">1.00x</span>
                  </div>
                  <input class="vss-range" type="range" id="vss-scale-mult" min="0.25" max="2.5" step="0.02" value="1" />
                </div>
                <label class="vss-check">
                  <input type="checkbox" id="vss-auto-ground" checked />
                  Auto-apoyar pies en Y = 0 y centrar X/Z
                </label>
                <div class="vss-field">
                  <div class="vss-row-between">
                    <span>Ajuste vertical (Y)</span>
                    <span id="vss-y-val">0.00 m</span>
                  </div>
                  <input class="vss-range" type="range" id="vss-y-off" min="-1" max="1" step="0.01" value="0" />
                </div>
                <div class="vss-field">
                  <div class="vss-row-between">
                    <span>Rotación frontal (+Z)</span>
                    <span id="vss-yaw-val">0°</span>
                  </div>
                  <input class="vss-range" type="range" id="vss-yaw" min="-180" max="180" step="15" value="0" />
                </div>
              </div>

              <div class="vss-section">
                <div class="vss-sec-title">Materiales e Iluminación</div>
                <label class="vss-check">
                  <input type="checkbox" id="vss-shadows" checked />
                  Proyectar y recibir sombras
                </label>
                <div class="vss-field">
                  <div class="vss-row-between">
                    <span>Intensidad reflejo entorno</span>
                    <span id="vss-env-val">1.0</span>
                  </div>
                  <input class="vss-range" type="range" id="vss-env" min="0" max="2" step="0.1" value="1" />
                </div>
                <div class="vss-field">
                  <div class="vss-row-between">
                    <span>Ajuste rugosidad</span>
                    <span id="vss-rough-val">0.00</span>
                  </div>
                  <input class="vss-range" type="range" id="vss-rough" min="-0.5" max="0.5" step="0.05" value="0" />
                </div>
              </div>
            </div>

            <div class="vss-panel-body" id="vss-tab-rig" style="display:none">
              <div class="vss-section" id="vss-autorig-box">
                <div class="vss-sec-title">Auto-Rigging (Mallas sin esqueleto)</div>
                <label class="vss-check">
                  <input type="checkbox" id="vss-autorig-en" checked />
                  Generar esqueleto y skinning automático si no tiene rig
                </label>
                <div class="vss-field">
                  <label for="vss-skin-mode">Modo de deformación (Skinning)</label>
                  <select class="vss-select" id="vss-skin-mode">
                    <option value="smooth">Suave orgánico (cápsulas por calor)</option>
                    <option value="rigid">Rígido por sub-malla (armaduras / bloques)</option>
                  </select>
                </div>
                <label class="vss-check">
                  <input type="checkbox" id="vss-mirror-pins" checked />
                  Simetría automática Izquierda / Derecha al mover marcas
                </label>
                <div class="vss-row-between">
                  <button type="button" class="vss-btn" id="vss-btn-reset-pins">Restablecer marcas</button>
                  <button type="button" class="vss-btn primary" id="vss-btn-rebind">Re-vincular Skinning</button>
                </div>
                <div class="vss-note">
                  Haz clic en cualquier esfera verde/dorada en el visor 3D para arrastrar articulaciones (hombros, codos, rodillas, pelvis) antes de re-vincular.
                </div>
              </div>

              <div class="vss-section">
                <div class="vss-sec-title">Mapeo de Huesos Canónico</div>
                <div class="vss-note" id="vss-rig-summary">Carga un modelo para inspeccionar sus huesos.</div>
                <div id="vss-bone-map-list" style="display:flex;flex-direction:column;gap:6px;"></div>
              </div>
            </div>

            <div class="vss-panel-body" id="vss-tab-slots" style="display:none">
              <div class="vss-section">
                <div class="vss-sec-title">Modelos activos en el juego</div>
                <div class="vss-note">
                  Los modelos aplicados se guardan localmente (IndexedDB) y reemplazan al instante las figuras procedurales en Veilspire.
                </div>
                <div class="vss-slot-list" id="vss-slot-list"></div>
              </div>
            </div>

            <div class="vss-footer">
              <div class="vss-footer-row">
                <button type="button" class="vss-btn primary" id="vss-btn-apply" disabled>Aplicar en el juego</button>
                <button type="button" class="vss-btn" id="vss-btn-export" disabled>Exportar .GLB</button>
              </div>
              <div class="vss-footer-row">
                <button type="button" class="vss-btn danger" id="vss-btn-restore">Restaurar procedural del slot</button>
              </div>
            </div>
          </aside>
        </div>
      </div>
    `;
    this.container.appendChild(wrap);
    this.el = wrap.querySelector('#vs-studio');
    this._bindUI();
  }

  _bindUI() {
    const q = (s) => this.el.querySelector(s);
    this._diagEl = q('#vss-diag');
    this._emptyEl = q('#vss-empty');
    this._canvasHost = q('#vss-canvas-host');
    this._fileInput = q('#vss-file-input');
    this._slotSelect = q('#vss-slot-select');
    this._slotDesc = q('#vss-slot-desc');
    this._boneMapList = q('#vss-bone-map-list');
    this._rigSummary = q('#vss-rig-summary');
    this._slotList = q('#vss-slot-list');

    // Poblar selector de slots
    this._slotSelect.innerHTML = MODEL_SLOT_LIST
      .map((s) => `<option value="${s.id}">${s.label} (${s.targetHeight}m)</option>`)
      .join('');
    this._slotSelect.value = this.slotId;
    this._updateSlotDescription();

    this._slotSelect.addEventListener('change', () => {
      this.slotId = this._slotSelect.value;
      const slot = MODEL_SLOTS[this.slotId];
      this.config.slotId = this.slotId;
      this.config.autoRigIfUnrigged = slot.defaultAutoRig;
      q('#vss-autorig-en').checked = this.config.autoRigIfUnrigged;
      this._updateSlotDescription();
      this._reconfigure();
      this._renderSlotList();
    });

    q('#vss-btn-close').addEventListener('click', () => this.toggle(false));
    q('#vss-btn-upload').addEventListener('click', () => this._fileInput.click());
    q('#vss-empty-upload').addEventListener('click', () => this._fileInput.click());
    q('#vss-btn-demo').addEventListener('click', () => this.loadDemoModel());
    q('#vss-empty-demo').addEventListener('click', () => this.loadDemoModel());

    this._fileInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this.loadFile(file);
      this._fileInput.value = '';
    });

    // Drag & Drop sobre el visor
    const dropZone = q('#vss-drop-zone');
    const dropOverlay = q('#vss-drop-overlay');
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropOverlay.classList.add('visible');
    });
    dropZone.addEventListener('dragleave', () => dropOverlay.classList.remove('visible'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropOverlay.classList.remove('visible');
      const file = e.dataTransfer?.files?.[0];
      if (file) this.loadFile(file);
    });

    // Tabs del panel derecho
    for (const tab of this.el.querySelectorAll('.vss-tab')) {
      tab.addEventListener('click', () => {
        for (const t of this.el.querySelectorAll('.vss-tab')) t.classList.remove('active');
        tab.classList.add('active');
        const id = tab.dataset.tab;
        q('#vss-tab-adjust').style.display = id === 'adjust' ? 'flex' : 'none';
        q('#vss-tab-rig').style.display = id === 'rig' ? 'flex' : 'none';
        q('#vss-tab-slots').style.display = id === 'slots' ? 'flex' : 'none';
        if (id === 'slots') this._renderSlotList();
      });
    }

    // Controles de animación
    for (const btn of this.el.querySelectorAll('[data-anim]')) {
      btn.addEventListener('click', () => {
        for (const b of this.el.querySelectorAll('[data-anim]')) b.classList.remove('active');
        btn.classList.add('active');
        const mode = btn.dataset.anim;
        const spd = parseFloat(btn.dataset.spd || '0');
        if (mode === 'cast') {
          this.animMode = 'idle';
          this.animSpeed = 0;
          this.previewAdapter?.triggerCast();
        } else {
          this.animMode = mode;
          this.animSpeed = spd;
        }
      });
    }

    // Toggles de visualización
    const togSkel = q('#vss-tog-skel');
    togSkel.addEventListener('click', () => {
      this.showSkeleton = !this.showSkeleton;
      togSkel.classList.toggle('active', this.showSkeleton);
      if (this._skeletonHelper) this._skeletonHelper.visible = this.showSkeleton;
    });
    const togPins = q('#vss-tog-pins');
    togPins.addEventListener('click', () => {
      this.showLandmarks = !this.showLandmarks;
      togPins.classList.toggle('active', this.showLandmarks);
      this._syncLandmarkVisibility();
    });
    const togWire = q('#vss-tog-wire');
    togWire.addEventListener('click', () => {
      this.showWireframe = !this.showWireframe;
      togWire.classList.toggle('active', this.showWireframe);
      this._applyWireframe();
    });
    q('#vss-btn-rot90').addEventListener('click', () => {
      const next = (((this.config.yawOffsetDeg || 0) + 90 + 180) % 360) - 180;
      this.config.yawOffsetDeg = next;
      q('#vss-yaw').value = String(next);
      q('#vss-yaw-val').textContent = `${next}°`;
      this._reconfigure();
    });

    // Controles de ajuste
    const bindRange = (id, labelId, suffix, key, rebuild = true) => {
      const inp = q(id);
      const lbl = q(labelId);
      inp.addEventListener('input', () => {
        const v = parseFloat(inp.value);
        this.config[key] = v;
        lbl.textContent = `${v.toFixed(key === 'yawOffsetDeg' ? 0 : 2)}${suffix}`;
        if (rebuild) this._reconfigure();
      });
    };
    bindRange('#vss-scale-mult', '#vss-scale-val', 'x', 'scaleMult');
    bindRange('#vss-y-off', '#vss-y-val', ' m', 'yOffset');
    bindRange('#vss-yaw', '#vss-yaw-val', '°', 'yawOffsetDeg');
    bindRange('#vss-env', '#vss-env-val', '', 'envIntensity');
    bindRange('#vss-rough', '#vss-rough-val', '', 'roughnessBoost');

    q('#vss-auto-scale').addEventListener('change', (e) => {
      this.config.autoScale = e.target.checked;
      this._reconfigure();
    });
    q('#vss-auto-ground').addEventListener('change', (e) => {
      this.config.autoGround = e.target.checked;
      this._reconfigure();
    });
    q('#vss-shadows').addEventListener('change', (e) => {
      this.config.enableShadows = e.target.checked;
      this._reconfigure();
    });
    q('#vss-autorig-en').addEventListener('change', (e) => {
      this.config.autoRigIfUnrigged = e.target.checked;
      this._reconfigure();
    });
    q('#vss-skin-mode').addEventListener('change', (e) => {
      this.config.skinningMode = e.target.value;
      this._reconfigure();
    });
    q('#vss-mirror-pins').addEventListener('change', (e) => {
      this.mirrorLandmarks = e.target.checked;
    });
    q('#vss-btn-reset-pins').addEventListener('click', () => {
      this.customLandmarks = null;
      this._reconfigure();
    });
    q('#vss-btn-rebind').addEventListener('click', () => {
      this._reconfigure();
      this.onToast?.('Skinning recalculado con las marcas actuales');
    });

    q('#vss-btn-apply').addEventListener('click', () => this.applyToGame());
    q('#vss-btn-export').addEventListener('click', () => this.downloadExportGLB());
    q('#vss-btn-restore').addEventListener('click', () => this.restoreCurrentSlot());
  }

  _updateSlotDescription() {
    const slot = MODEL_SLOTS[this.slotId];
    this._slotDesc.textContent = `${slot.description} Altura objetivo: ${slot.targetHeight}m · Pivote: ${slot.pivot === 'ground' ? 'suelo (Y=0)' : 'centro'}.`;
    if (this._heightGauge) {
      this._heightGauge.scale.y = slot.targetHeight / 1.75;
    }
  }

  async loadDemoModel() {
    try {
      this._diagEl.textContent = 'Cargando model base-rigged.glb...';
      const resp = await fetch(DEMO_ASSET_URL);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = await resp.arrayBuffer();
      await this.loadArrayBuffer(buf, 'model base-rigged.glb');
      this.onToast?.('Modelo base de ejemplo cargado');
    } catch (err) {
      this._diagEl.textContent = `No se pudo cargar el ejemplo: ${err.message}`;
    }
  }

  async loadFile(file) {
    const buf = await file.arrayBuffer();
    await this.loadArrayBuffer(buf, file.name);
  }

  async loadArrayBuffer(buffer, fileName) {
    try {
      this._diagEl.textContent = `Analizando ${fileName}...`;
      this.rawBuffer = buffer;
      this.fileName = fileName;
      this.parsed = await parseModelBuffer(buffer, fileName);
      const stats = inspectModelStats(this.parsed.scene, this.parsed.animations);
      this.config = buildDefaultConfig(this.slotId, stats);
      this.boneOverrides = {};
      this.customLandmarks = null;
      this._syncControlsFromConfig();
      this._emptyEl.style.display = 'none';
      this._reconfigure();
    } catch (err) {
      this._diagEl.textContent = `Error al leer ${fileName}: ${err.message}`;
    }
  }

  _syncControlsFromConfig() {
    const q = (s) => this.el.querySelector(s);
    q('#vss-auto-scale').checked = this.config.autoScale;
    q('#vss-auto-ground').checked = this.config.autoGround;
    q('#vss-shadows').checked = this.config.enableShadows;
    q('#vss-autorig-en').checked = this.config.autoRigIfUnrigged;
    q('#vss-skin-mode').value = this.config.skinningMode;
    q('#vss-scale-mult').value = String(this.config.scaleMult);
    q('#vss-scale-val').textContent = `${this.config.scaleMult.toFixed(2)}x`;
    q('#vss-y-off').value = String(this.config.yOffset);
    q('#vss-y-val').textContent = `${this.config.yOffset.toFixed(2)} m`;
    q('#vss-yaw').value = String(this.config.yawOffsetDeg);
    q('#vss-yaw-val').textContent = `${this.config.yawOffsetDeg}°`;
    q('#vss-env').value = String(this.config.envIntensity);
    q('#vss-env-val').textContent = this.config.envIntensity.toFixed(1);
    q('#vss-rough').value = String(this.config.roughnessBoost);
    q('#vss-rough-val').textContent = this.config.roughnessBoost.toFixed(2);
  }

  _reconfigure() {
    if (!this.parsed || !this.scene) return;
    this._clearPreview();

    this.configured = configureParsedModel(this.parsed, this.config, {
      boneMap: this.boneOverrides,
      landmarks: this.customLandmarks,
    });
    this.customLandmarks = this.configured.landmarks
      ? JSON.parse(JSON.stringify(this.configured.landmarks))
      : null;

    this.previewAdapter = new RiggedModelAdapter(this.configured.root, {
      clips: this.configured.clips,
      boneMap: this.configured.boneMap,
      slotId: this.slotId,
      broom: this.slotId === 'player',
    });

    this.scene.add(this.previewAdapter.root);

    if (this.previewAdapter.hasSkeleton) {
      this._skeletonHelper = new THREE.SkeletonHelper(this.previewAdapter.root);
      this._skeletonHelper.visible = this.showSkeleton;
      this.scene.add(this._skeletonHelper);
    }

    this._buildLandmarkHandles();
    this._applyWireframe();
    this._updateDiagnostics();
    this._renderBoneMapper();

    this.el.querySelector('#vss-btn-apply').disabled = false;
    this.el.querySelector('#vss-btn-export').disabled = false;
    this._frameCamera();
  }

  _clearPreview() {
    this._transformControls?.detach();
    this._selectedLandmark = null;
    for (const m of this._landmarkMeshes) {
      this.scene?.remove(m);
      m.geometry?.dispose();
      m.material?.dispose();
    }
    this._landmarkMeshes = [];
    if (this._skeletonHelper) {
      this.scene?.remove(this._skeletonHelper);
      this._skeletonHelper.dispose?.();
      this._skeletonHelper = null;
    }
    if (this.previewAdapter) {
      this.scene?.remove(this.previewAdapter.root);
      this.previewAdapter.dispose();
      this.previewAdapter = null;
    }
  }

  _buildLandmarkHandles() {
    if (!this.customLandmarks || !this.configured) return;
    const show = this.showLandmarks && (!this.configured.stats.hasRig || this.configured.autoRigged);
    const geo = new THREE.SphereGeometry(0.032, 12, 8);
    for (const def of LANDMARK_DEFS) {
      const pos = this.customLandmarks[def.key];
      if (!pos) continue;
      const isCenter = !def.mirror;
      const mat = new THREE.MeshBasicMaterial({
        color: isCenter ? 0xd4a84f : 0x58d49c,
        depthTest: false,
        transparent: true,
        opacity: 0.9,
      });
      const pin = new THREE.Mesh(geo.clone(), mat);
      pin.position.set(pos[0], pos[1], pos[2]);
      pin.renderOrder = 20;
      pin.visible = show;
      pin.userData.landmarkKey = def.key;
      pin.userData.mirrorKey = def.mirror;
      this.scene.add(pin);
      this._landmarkMeshes.push(pin);
    }
    geo.dispose();
  }

  _syncLandmarkVisibility() {
    const canShow = this.showLandmarks && this.configured && (!this.configured.stats.hasRig || this.configured.autoRigged);
    for (const m of this._landmarkMeshes) m.visible = Boolean(canShow);
    if (!canShow) this._transformControls?.detach();
  }

  _applyWireframe() {
    if (!this.previewAdapter) return;
    this.previewAdapter.modelNode.traverse((obj) => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && 'wireframe' in m) m.wireframe = this.showWireframe;
      }
    });
  }

  _updateDiagnostics() {
    if (!this.configured) return;
    const s = this.configured.stats;
    const r = this.configured.rigInfo;
    const rigLabel = this.configured.autoRigged
      ? `Auto-Rig generado (${r.boneCount} huesos)`
      : s.hasRig
        ? `${r.rigStandard} (${r.boneCount} huesos · ${Math.round(r.coverage * 100)}% mapeado)`
        : 'Malla estática sin rig';
    const clipsLabel = s.animationNames.length
      ? `${s.animationNames.length} clips (${s.animationNames.slice(0, 3).join(', ')})`
      : 'Animación procedural Veilspire';
    this._diagEl.innerHTML =
      `<strong>${this.fileName}</strong> &nbsp;·&nbsp; ${s.triangleCount.toLocaleString()} tris &nbsp;·&nbsp; ` +
      `Altura ${s.normalizedSize.y}m (orig ${s.rawSize.y}m)<br/>` +
      `${rigLabel} &nbsp;·&nbsp; ${clipsLabel}`;
  }

  _renderBoneMapper() {
    if (!this.configured) return;
    const r = this.configured.rigInfo;
    if (!r.hasRig) {
      this._rigSummary.textContent = 'Este modelo no tiene esqueleto activo. Activa el Auto-Rig arriba para generar huesos.';
      this._boneMapList.innerHTML = '';
      return;
    }

    this._rigSummary.textContent =
      `${r.rigStandard} · ${r.boneCount} huesos detectados · Cobertura ${Math.round(r.coverage * 100)}%.`;

    const optionsHtml = ['<option value="">(Sin asignar)</option>']
      .concat(r.boneNames.map((n) => `<option value="${n}">${n}</option>`))
      .join('');

    this._boneMapList.innerHTML = '';
    for (const def of CANONICAL_BONES) {
      const row = document.createElement('div');
      row.className = 'vss-bone-row';
      const lbl = document.createElement('span');
      lbl.textContent = def.label;
      if (def.required) lbl.className = 'req';
      const sel = document.createElement('select');
      sel.className = 'vss-select';
      sel.innerHTML = optionsHtml;
      sel.value = this.configured.boneMap[def.key] || '';
      sel.addEventListener('change', () => {
        this.boneOverrides[def.key] = sel.value || null;
        this._reconfigure();
      });
      row.appendChild(lbl);
      row.appendChild(sel);
      this._boneMapList.appendChild(row);
    }
  }

  _renderSlotList() {
    this._slotList.innerHTML = '';
    for (const slot of MODEL_SLOT_LIST) {
      const rec = this.store.getRecord(slot.id);
      const isActive = rec && rec.enabled !== false;
      const item = document.createElement('div');
      item.className = `vss-slot-item${slot.id === this.slotId ? ' selected' : ''}`;
      const defaultLabel = slot.id === 'player'
        ? 'SoulTrainer SD (predeterminado)'
        : 'Procedural original de Veilspire';
      item.innerHTML = `
        <div>
          <div style="font-weight:600;color:#e6eef8">${slot.label}</div>
          <div style="font-size:11px;color:#8499b5">${isActive ? rec.fileName : defaultLabel}</div>
        </div>
        <span class="vss-slot-status${isActive ? ' custom' : ''}">${isActive ? 'Personalizado' : 'Base'}</span>
      `;
      item.addEventListener('click', () => {
        this.slotId = slot.id;
        this._slotSelect.value = slot.id;
        this._updateSlotDescription();
        this._renderSlotList();
      });
      this._slotList.appendChild(item);
    }
  }

  async applyToGame() {
    if (!this.configured) return;
    const btn = this.el.querySelector('#vss-btn-apply');
    btn.disabled = true;
    btn.textContent = 'Aplicando...';
    try {
      const glbBuffer = await exportConfiguredGLB(this.configured, { includeBakedClips: false });
      await this.store.saveSlot(this.slotId, {
        fileName: this.fileName || `${this.slotId}.glb`,
        glbBuffer,
        config: this.configured.config,
        boneMap: this.configured.boneMap,
        landmarks: this.configured.landmarks,
        alreadyExported: true,
        enabled: true,
        stats: this.configured.stats,
      });
      this._renderSlotList();
      this.onToast?.(`Modelo aplicado a "${MODEL_SLOTS[this.slotId].label}"`);
    } catch (err) {
      this.onToast?.(`Error al aplicar modelo: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Aplicar en el juego';
    }
  }

  async downloadExportGLB() {
    if (!this.configured) return;
    const btn = this.el.querySelector('#vss-btn-export');
    btn.disabled = true;
    btn.textContent = 'Exportando...';
    try {
      const buffer = await exportConfiguredGLB(this.configured, { includeBakedClips: true });
      const blob = new Blob([buffer], { type: 'model/gltf-binary' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const baseName = (this.fileName || this.slotId).replace(/\.[^.]+$/, '');
      a.href = url;
      a.download = `${baseName}-veilspire-${this.slotId}.glb`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      this.onToast?.('Archivo .GLB configurado exportado');
    } catch (err) {
      this.onToast?.(`Error al exportar .GLB: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Exportar .GLB';
    }
  }

  async restoreCurrentSlot() {
    await this.store.removeSlot(this.slotId);
    this._renderSlotList();
    this.onToast?.(`Slot "${MODEL_SLOTS[this.slotId].label}" restaurado al modelo procedural`);
  }

  _initThree() {
    const w = Math.max(this._canvasHost.clientWidth, 320);
    const h = Math.max(this._canvasHost.clientHeight, 240);

    const probeCanvas = document.createElement('canvas');
    const probeGl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    const glName = probeGl ? String(probeGl.getParameter(probeGl.RENDERER) || '') : '';
    const isSoftwareGl = /SwiftShader|Software|llvmpipe/i.test(glName);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: isSoftwareGl ? 'default' : 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = !isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = this.renderer.domElement;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      cancelAnimationFrame(this._rafId);
    });
    this._canvasHost.innerHTML = '';
    this._canvasHost.appendChild(canvas);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c111b);
    this.scene.fog = new THREE.FogExp2(0x0c111b, 0.035);

    this._pmrem = new THREE.PMREMGenerator(this.renderer);
    this._envScene = new RoomEnvironment();
    this._envRT = this._pmrem.fromScene(this._envScene, 0.04);
    this.scene.environment = this._envRT.texture;

    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 100);
    this.camera.position.set(1.9, 1.5, 3.1);

    // Iluminación de estudio de 3 puntos
    const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x242834, 0.65);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1dc, 2.2);
    key.position.set(3.2, 5.5, 4.0);
    key.castShadow = !isSoftwareGl;
    key.shadow.mapSize.setScalar(1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 18;
    key.shadow.camera.left = -3.5;
    key.shadow.camera.right = 3.5;
    key.shadow.camera.top = 4.5;
    key.shadow.camera.bottom = -1;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x7fb8ff, 0.95);
    rim.position.set(-3.5, 3.2, -3.5);
    this.scene.add(rim);

    // Suelo de referencia, grilla métrica y flecha +Z frontal
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(4.2, 48),
      new THREE.MeshStandardMaterial({ color: 0x101622, roughness: 0.9, metalness: 0.05 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(8, 16, 0x35465e, 0x1a2333);
    grid.position.y = 0.002;
    this.scene.add(grid);

    const fwdArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0.015, 0.55),
      0.55,
      0xd4a84f,
      0.16,
      0.11,
    );
    this.scene.add(fwdArrow);

    // Calibre visual de altura objetivo del slot
    const gaugeGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.45, 0, 0),
      new THREE.Vector3(-0.45, 1.75, 0),
      new THREE.Vector3(-0.32, 1.75, 0),
    ]);
    this._heightGauge = new THREE.Line(
      gaugeGeo,
      new THREE.LineBasicMaterial({ color: 0x5c7596, transparent: true, opacity: 0.65 }),
    );
    this.scene.add(this._heightGauge);
    this._updateSlotDescription();

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.target.set(0, 0.9, 0);
    this.controls.minDistance = 0.6;
    this.controls.maxDistance = 18;

    this._transformControls = new TransformControls(this.camera, canvas);
    this._transformControls.setSize(0.55);
    this._transformControls.addEventListener('dragging-changed', (e) => {
      this.controls.enabled = !e.value;
    });
    this._transformControls.addEventListener('objectChange', () => {
      const obj = this._transformControls.object;
      if (!obj || !this.customLandmarks) return;
      const key = obj.userData.landmarkKey;
      const p = obj.position;
      this.customLandmarks[key] = [p.x, p.y, p.z];
      const mirrorKey = obj.userData.mirrorKey;
      if (this.mirrorLandmarks && mirrorKey) {
        this.customLandmarks[mirrorKey] = [-p.x, p.y, p.z];
        const mirrorMesh = this._landmarkMeshes.find((m) => m.userData.landmarkKey === mirrorKey);
        if (mirrorMesh) mirrorMesh.position.set(-p.x, p.y, p.z);
      }
    });
    this.scene.add(this._transformControls.getHelper());

    // Raycast para seleccionar marcas anatómicas 3D
    const ray = new THREE.Raycaster();
    const ptr = new THREE.Vector2();
    canvas.addEventListener('pointerdown', (e) => {
      if (!this._landmarkMeshes.length) return;
      const rect = canvas.getBoundingClientRect();
      ptr.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ptr.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      ray.setFromCamera(ptr, this.camera);
      const visiblePins = this._landmarkMeshes.filter((m) => m.visible);
      const hits = ray.intersectObjects(visiblePins, false);
      if (hits.length > 0) {
        const picked = hits[0].object;
        this._selectedLandmark = picked;
        this._transformControls.attach(picked);
      }
    });

    this._onResizeBound = () => this._handleResize();
    window.addEventListener('resize', this._onResizeBound);

    if (this.parsed) this._reconfigure();

    this._lastTime = performance.now();
    const loop = (now) => {
      if (!this.open) return;
      this._rafId = requestAnimationFrame(loop);
      const dt = Math.min((now - this._lastTime) / 1000, 0.05);
      this._lastTime = now;

      this.previewAdapter?.animate(dt, {
        mode: this.animMode,
        speed01: this.animSpeed,
      });
      this.controls?.update();
      this.renderer?.render(this.scene, this.camera);
    };
    this._rafId = requestAnimationFrame(loop);
  }

  _frameCamera() {
    if (!this.camera || !this.controls || !this.configured) return;
    const h = Math.max(this.configured.stats.normalizedSize.y, 0.6);
    const centerY = this.configured.slot.pivot === 'ground' ? h * 0.5 : 0;
    this.controls.maxDistance = Math.max(18, h * 3.5);
    this.controls.target.set(0, centerY, 0);
    this.camera.position.set(h * 1.05, centerY + h * 0.35, h * 1.85);
    this.controls.update();
  }

  _handleResize() {
    if (!this.open || !this.renderer || !this.camera) return;
    const w = Math.max(this._canvasHost.clientWidth, 320);
    const h = Math.max(this._canvasHost.clientHeight, 240);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _disposeThree() {
    cancelAnimationFrame(this._rafId);
    this._rafId = null;
    if (this._onResizeBound) {
      window.removeEventListener('resize', this._onResizeBound);
      this._onResizeBound = null;
    }
    this._clearPreview();
    this._transformControls?.dispose();
    this._transformControls = null;
    this.controls?.dispose();
    this.controls = null;
    this._envRT?.dispose();
    this._envScene?.dispose?.();
    this._pmrem?.dispose();
    if (this.scene) {
      this.scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) m.dispose?.();
        }
      });
    }
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this._canvasHost.innerHTML = '';
  }

  toggle(force) {
    const next = force ?? !this.open;
    if (next === this.open) return this.open;
    this.open = next;
    this.el.style.display = this.open ? 'flex' : 'none';
    if (this.open) {
      if (document.pointerLockElement) document.exitPointerLock();
      this._renderSlotList();
      requestAnimationFrame(() => {
        if (this.open) this._initThree();
      });
    } else {
      this._disposeThree();
    }
    return this.open;
  }
}
