import * as THREE from 'three';

// World Partition / chunk streaming.
//
// The world is split into square sectors. Only sectors near the player stay
// in the scene graph; as the player crosses a boundary the partition loads new
// chunks, unloads distant ones, and swaps chunk detail according to a small
// LOD ladder. Terrain and vegetation both feed this manager, so a single
// position update drives streaming for the whole visible world.

function chunkKey(cx, cz) {
  return `${cx}:${cz}`;
}

export class WorldPartition {
  constructor(scene, {
    chunkSize = 150,
    loadRadius = 3,
    unloadRadius = 4,
    lodDistances = [240, 480, 900],
    name = 'world-partition',
    dispose = null,
  } = {}) {
    this.scene = scene;
    this.chunkSize = chunkSize;
    this.loadRadius = loadRadius;
    this.unloadRadius = Math.max(loadRadius, unloadRadius);
    this.lodDistances = lodDistances;
    this.dispose = dispose;

    this.root = new THREE.Group();
    this.root.name = name;
    this.root.userData.worldPartition = this;
    scene.add(this.root);

    this.chunks = new Map();
    this._lastX = Infinity;
    this._lastZ = Infinity;
    // Bumped whenever a chunk is loaded/unloaded. Consumers (e.g. the terrain
    // fallback mesh) can cheaply detect when their coverage needs rebuilding.
    this.revision = 0;
    this._stats = {
      loads: 0,
      unloads: 0,
      lodChanges: 0,
      builtObjects: 0,
    };
  }

  _getChunk(cx, cz) {
    const key = chunkKey(cx, cz);
    let chunk = this.chunks.get(key);
    if (!chunk) {
      chunk = {
        cx,
        cz,
        key,
        entries: [],
        group: null,
        loaded: false,
        lod: -1,
        rebuildOnLod: false,
        objectCount: 0,
      };
      this.chunks.set(key, chunk);
    }
    return chunk;
  }

  /**
   * Registers a lazily built object at world position (x, z).
   * `builder` is called when the owning chunk is streamed in.
   */
  add(x, z, builder, options = {}) {
    return this.addChunk(
      Math.floor(x / this.chunkSize),
      Math.floor(z / this.chunkSize),
      builder,
      options,
    );
  }

  /**
   * Registers content for an explicit chunk coordinate. Terrain uses this to
   * reserve every sector even before the player reaches it.
   */
  addChunk(cx, cz, builder, options = {}) {
    const {
      minLod = 0,
      maxLod = this.lodDistances.length,
      rebuildOnLod = false,
    } = options;

    const chunk = this._getChunk(cx, cz);
    chunk.entries.push({
      builder,
      minLod,
      maxLod,
      rebuildOnLod,
      object: null,
    });
    if (rebuildOnLod) chunk.rebuildOnLod = true;
    return chunk;
  }

  _chunkDistance(chunk, px, pz) {
    const centerX = (chunk.cx + 0.5) * this.chunkSize;
    const centerZ = (chunk.cz + 0.5) * this.chunkSize;
    return Math.hypot(centerX - px, centerZ - pz);
  }

  _lodForChunk(chunk, px, pz) {
    const distance = this._chunkDistance(chunk, px, pz);
    for (let lod = 0; lod < this.lodDistances.length; lod++) {
      if (distance <= this.lodDistances[lod]) return lod;
    }
    return this.lodDistances.length;
  }

  _loadChunk(chunk, lod) {
    if (chunk.loaded || chunk.entries.length === 0) return;
    const group = new THREE.Group();
    group.name = `chunk-${chunk.cx}-${chunk.cz}`;
    group.userData.chunkCoord = { cx: chunk.cx, cz: chunk.cz };

    let objects = 0;
    for (const entry of chunk.entries) {
      const object = entry.builder(entry.rebuildOnLod ? lod : undefined);
      if (!object) continue;
      entry.object = object;
      object.visible = !object.userData.forceHidden
        && lod >= entry.minLod && lod <= entry.maxLod;
      group.add(object);
      objects++;
    }

    chunk.group = group;
    chunk.loaded = true;
    chunk.lod = lod;
    chunk.objectCount = objects;
    this.root.add(group);
    this.revision++;
    this._stats.loads++;
    this._stats.builtObjects += objects;
  }

  _unloadChunk(chunk, countEvent = true) {
    if (!chunk.loaded) return;
    const group = chunk.group;
    this.root.remove(group);
    if (this.dispose) this.dispose(group, chunk);
    for (const entry of chunk.entries) entry.object = null;
    chunk.group = null;
    chunk.loaded = false;
    chunk.lod = -1;
    chunk.objectCount = 0;
    this.revision++;
    if (countEvent) this._stats.unloads++;
  }

  _setLod(chunk, lod) {
    if (!chunk.loaded || chunk.lod === lod) return;
    if (chunk.rebuildOnLod) {
      this._unloadChunk(chunk, false);
      this._loadChunk(chunk, lod);
    } else {
      chunk.lod = lod;
      this._applyVisibility(chunk);
    }
    this._stats.lodChanges++;
  }

  _applyVisibility(chunk) {
    for (const entry of chunk.entries) {
      if (!entry.object) continue;
      entry.object.visible = !entry.object.userData.forceHidden
        && chunk.lod >= entry.minLod && chunk.lod <= entry.maxLod;
    }
  }

  refreshVisibility() {
    for (const chunk of this.chunks.values()) {
      if (chunk.loaded) this._applyVisibility(chunk);
    }
  }

  /**
   * Streams sectors around a world-space position.
   * @param {{x:number, z:number}|THREE.Vector3} position
   * @param {boolean} force Reload even if the player has not changed chunk.
   */
  update(position, force = false) {
    if (!position) return;
    const px = position.x;
    const pz = position.z;
    if (!force && px === this._lastX && pz === this._lastZ) return;
    this._lastX = px;
    this._lastZ = pz;

    const pcx = Math.floor(px / this.chunkSize);
    const pcz = Math.floor(pz / this.chunkSize);
    const reach = Math.ceil(this.loadRadius);

    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        if (Math.hypot(dx, dz) > this.loadRadius) continue;
        // Look up without creating: sectors outside the registered world (or
        // without content) should not accumulate empty chunk records as the
        // player explores.
        const chunk = this.chunks.get(chunkKey(pcx + dx, pcz + dz));
        if (!chunk || chunk.entries.length === 0) continue;
        const lod = this._lodForChunk(chunk, px, pz);
        if (!chunk.loaded) this._loadChunk(chunk, lod);
        else this._setLod(chunk, lod);
      }
    }

    // Unload anything past the hysteresis radius. The gap between loadRadius
    // and unloadRadius prevents boundary thrash when walking along a seam.
    // Loaded chunks that leave the load disc but remain inside the unload
    // radius still get their LOD refreshed here.
    for (const chunk of this.chunks.values()) {
      if (!chunk.loaded) continue;
      const distance = this._chunkDistance(chunk, px, pz);
      if (distance > this.unloadRadius * this.chunkSize) {
        this._unloadChunk(chunk);
      } else {
        this._setLod(chunk, this._lodForChunk(chunk, px, pz));
      }
    }
  }

  setPosition(position, force = false) {
    this.update(position, force);
  }

  getStats() {
    let loadedChunks = 0;
    let loadedObjects = 0;
    const lods = new Array(this.lodDistances.length + 1).fill(0);
    for (const chunk of this.chunks.values()) {
      if (!chunk.loaded) continue;
      loadedChunks++;
      loadedObjects += chunk.objectCount;
      lods[Math.max(0, Math.min(lods.length - 1, chunk.lod))]++;
    }
    return {
      totalChunks: this.chunks.size,
      loadedChunks,
      loadedObjects,
      lods,
      chunkSize: this.chunkSize,
      loadRadius: this.loadRadius,
      unloadRadius: this.unloadRadius,
      loads: this._stats.loads,
      unloads: this._stats.unloads,
      lodChanges: this._stats.lodChanges,
      builtObjects: this._stats.builtObjects,
    };
  }

  getLoadedChunkCoords() {
    const out = [];
    for (const chunk of this.chunks.values()) {
      if (chunk.loaded) out.push({ cx: chunk.cx, cz: chunk.cz, lod: chunk.lod });
    }
    return out;
  }

  disposeAll() {
    for (const chunk of this.chunks.values()) {
      this._unloadChunk(chunk, false);
    }
  }
}
