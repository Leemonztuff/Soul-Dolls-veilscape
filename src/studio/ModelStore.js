import { parseModelBuffer, configureParsedModel } from './ModelAutoConfigurator.js';
import { RiggedModelAdapter } from './RiggedModelAdapter.js';
import { disposeObjectTree } from '../core/AssetManager.js';

// Almacén persistente en IndexedDB (seguro en Node.js sin window/indexedDB) para
// guardar los modelos configurados por el usuario y aplicarlos en vivo en Veilspire.

const DB_NAME = 'veilspire.customModels.v1';
const STORE_NAME = 'slots';

export class ModelStore {
  constructor() {
    this.records = new Map(); // slotId -> { slotId, fileName, glbBuffer, config, boneMap, landmarks, enabled, updatedAt }
    this.parsedCache = new Map(); // slotId -> configured object
    this._listeners = new Set();
    this._dbPromise = null;
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _notify(slotId, record) {
    for (const fn of this._listeners) {
      try {
        fn(slotId, record);
      } catch {
        // Evitar que un listener defectuoso bloquee a otros sistemas
      }
    }
  }

  _openDb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'slotId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this._dbPromise;
  }

  async hydrate() {
    const db = await this._openDb();
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = async () => {
          const rows = Array.isArray(req.result) ? req.result : [];
          for (const row of rows) {
            if (!row?.slotId || !row?.glbBuffer) continue;
            this.records.set(row.slotId, row);
            if (row.enabled !== false) {
              await this._warmCache(row);
              this._notify(row.slotId, row);
            }
          }
          resolve(rows);
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  async _warmCache(record) {
    try {
      const parsed = await parseModelBuffer(record.glbBuffer, record.fileName || `${record.slotId}.glb`);
      // Si el buffer ya fue exportado auto-riggeado o normalizado, respetamos su configuración
      const configured = configureParsedModel(parsed, {
        ...record.config,
        slotId: record.slotId,
        autoScale: record.alreadyExported ? false : record.config?.autoScale,
        autoGround: record.alreadyExported ? false : record.config?.autoGround,
        yawOffsetDeg: record.alreadyExported ? 0 : record.config?.yawOffsetDeg,
        scaleMult: record.alreadyExported ? 1 : record.config?.scaleMult,
        yOffset: record.alreadyExported ? 0 : record.config?.yOffset,
        autoRigIfUnrigged: record.alreadyExported ? false : record.config?.autoRigIfUnrigged,
      }, {
        boneMap: record.boneMap,
        landmarks: record.landmarks,
      });
      const prev = this.parsedCache.get(record.slotId);
      this.parsedCache.set(record.slotId, configured);
      return { configured, prev };
    } catch {
      return null;
    }
  }

  async saveSlot(slotId, payload) {
    const record = {
      slotId,
      fileName: payload.fileName || `${slotId}.glb`,
      glbBuffer: payload.glbBuffer,
      config: payload.config || {},
      boneMap: payload.boneMap || {},
      landmarks: payload.landmarks || null,
      alreadyExported: Boolean(payload.alreadyExported),
      enabled: payload.enabled !== false,
      stats: payload.stats || null,
      updatedAt: Date.now(),
    };
    this.records.set(slotId, record);
    const warmed = await this._warmCache(record);

    const db = await this._openDb();
    if (db) {
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }

    this._notify(slotId, record);
    if (warmed?.prev?.root && warmed.prev.root !== warmed.configured?.root) {
      disposeObjectTree(warmed.prev.root);
    }
    return record;
  }

  async removeSlot(slotId) {
    const prev = this.parsedCache.get(slotId);
    this.records.delete(slotId);
    this.parsedCache.delete(slotId);
    const db = await this._openDb();
    if (db) {
      await new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(slotId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }
    this._notify(slotId, null);
    if (prev?.root) {
      disposeObjectTree(prev.root);
    }
  }

  hasSlot(slotId) {
    const rec = this.records.get(slotId);
    return Boolean(rec && rec.enabled !== false && this.parsedCache.has(slotId));
  }

  getRecord(slotId) {
    return this.records.get(slotId) || null;
  }

  createAdapter(slotId, options = {}) {
    const configured = this.parsedCache.get(slotId);
    const rec = this.records.get(slotId);
    if (!configured || rec?.enabled === false) return null;
    return new RiggedModelAdapter(configured.root, {
      clips: configured.clips,
      boneMap: rec?.boneMap || configured.boneMap,
      slotId,
      broom: options.broom,
    });
  }
}

export const modelStore = new ModelStore();
