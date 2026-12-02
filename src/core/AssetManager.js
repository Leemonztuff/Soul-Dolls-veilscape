import * as THREE from 'three';

// Centralized GPU resource & frustum-based lifecycle manager.
// Tracks geometries, materials, and textures via reference counting so shared
// assets stay alive while referenced, and automatically disposes resources
// of objects or template caches that remain outside the camera frustum (or get
// detached from the scene) past their grace TTL.

export const TEXTURE_SLOTS = Object.freeze([
  'map',
  'alphaMap',
  'aoMap',
  'bumpMap',
  'displacementMap',
  'emissiveMap',
  'envMap',
  'lightMap',
  'metalnessMap',
  'normalMap',
  'roughnessMap',
  'specularMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'transmissionMap',
  'thicknessMap',
  'iridescenceMap',
  'iridescenceThicknessMap',
  'anisotropyMap',
  'gradientMap',
  'matcap',
]);

function collectFromMaterial(mat, materials, textures) {
  if (!mat || materials.has(mat)) return;
  materials.add(mat);
  for (let i = 0; i < TEXTURE_SLOTS.length; i++) {
    const tex = mat[TEXTURE_SLOTS[i]];
    if (tex && tex.isTexture) textures.add(tex);
  }
  if (mat.uniforms && typeof mat.uniforms === 'object') {
    for (const u of Object.values(mat.uniforms)) {
      const val = u?.value;
      if (val && val.isTexture) textures.add(val);
    }
  }
}

export function collectResources(target, out = null) {
  const res = out ?? {
    geometries: new Set(),
    materials: new Set(),
    textures: new Set(),
    lights: new Set(),
  };
  if (!target) return res;

  if (Array.isArray(target)) {
    for (let i = 0; i < target.length; i++) collectResources(target[i], res);
    return res;
  }

  if (target.isBufferGeometry) {
    res.geometries.add(target);
    return res;
  }
  if (target.isMaterial) {
    collectFromMaterial(target, res.materials, res.textures);
    return res;
  }
  if (target.isTexture) {
    res.textures.add(target);
    return res;
  }
  if (target.isLight) {
    res.lights.add(target);
    return res;
  }

  if (typeof target.traverse === 'function') {
    target.traverse((obj) => {
      if (obj.geometry && obj.geometry.isBufferGeometry) {
        res.geometries.add(obj.geometry);
      }
      if (obj.material) {
        if (Array.isArray(obj.material)) {
          for (let i = 0; i < obj.material.length; i++) {
            collectFromMaterial(obj.material[i], res.materials, res.textures);
          }
        } else {
          collectFromMaterial(obj.material, res.materials, res.textures);
        }
      }
      if (obj.isLight && typeof obj.dispose === 'function') {
        res.lights.add(obj);
      }
    });
  }
  return res;
}

export function disposeObjectTree(target, {
  skipPersistent = null,
  disposeTextures = true,
  removeFromParent = false,
} = {}) {
  if (!target) return { geometries: 0, materials: 0, textures: 0, lights: 0 };
  const res = collectResources(target);
  let geometries = 0;
  let materials = 0;
  let textures = 0;
  let lights = 0;

  if (disposeTextures) {
    for (const tex of res.textures) {
      if (skipPersistent?.has(tex)) continue;
      tex.dispose?.();
      textures++;
    }
  }
  for (const mat of res.materials) {
    if (skipPersistent?.has(mat)) continue;
    mat.dispose?.();
    materials++;
  }
  for (const geo of res.geometries) {
    if (skipPersistent?.has(geo)) continue;
    geo.dispose?.();
    geometries++;
  }
  for (const light of res.lights) {
    if (skipPersistent?.has(light)) continue;
    light.dispose?.();
    lights++;
  }
  if (removeFromParent && target.parent) {
    target.parent.remove(target);
  }
  return { geometries, materials, textures, lights };
}

function computeSafeLocalSphere(object, outCenter, fallbackRadius = 1.5) {
  if (!object) return fallbackRadius;
  try {
    object.updateMatrixWorld(true);
    const localBox = new THREE.Box3();
    const childBox = new THREE.Box3();
    const invRoot = new THREE.Matrix4().copy(object.matrixWorld).invert();
    const relMatrix = new THREE.Matrix4();
    let hasBounds = false;

    object.traverse((obj) => {
      if (!obj.isMesh && !obj.isPoints && !obj.isLine) return;
      const geo = obj.geometry;
      if (!geo) return;
      if (!geo.boundingBox) geo.computeBoundingBox();
      if (!geo.boundingBox || geo.boundingBox.isEmpty()) return;
      childBox.copy(geo.boundingBox);
      relMatrix.multiplyMatrices(invRoot, obj.matrixWorld);
      childBox.applyMatrix4(relMatrix);
      if (!hasBounds) {
        localBox.copy(childBox);
        hasBounds = true;
      } else {
        localBox.union(childBox);
      }
    });

    if (hasBounds && !localBox.isEmpty()) {
      localBox.getCenter(outCenter);
      const size = new THREE.Vector3();
      localBox.getSize(size);
      const radius = size.length() * 0.5;
      return Math.max(0.25, Number.isFinite(radius) ? radius : fallbackRadius);
    }
  } catch {
    // Fallback below if bounds calculation encounters malformed geometry
  }
  outCenter.set(0, 0, 0);
  return fallbackRadius;
}

export class AssetManager {
  constructor({
    scene = null,
    camera = null,
    lowEndMobile = false,
    sweepInterval = null,
  } = {}) {
    this.scene = scene;
    this.camera = camera;
    this.lowEndMobile = lowEndMobile;
    this.sweepInterval = sweepInterval ?? (lowEndMobile ? 0.35 : 0.5);
    this._sweepTimer = 0;
    this._elapsed = 0;

    this.persistent = new Set();
    this._geoRefs = new Map(); // Geometry -> Set<ownerKey>
    this._matRefs = new Map(); // Material -> Set<ownerKey>
    this._texRefs = new Map(); // Texture -> Set<ownerKey>
    this._ownerResources = new Map(); // ownerKey -> { geometries, materials, textures, lights }

    this._tracked = new Map(); // Object3D -> entry
    this._cacheEntries = new Map(); // cacheKey -> cacheEntry

    // Pre-allocated scratch math for zero-GC frustum sweeps
    this._frustum = new THREE.Frustum();
    this._projMatrix = new THREE.Matrix4();
    this._sphere = new THREE.Sphere();
    this._worldScale = new THREE.Vector3();
    this._hasFrustum = false;

    this.stats = {
      disposedGeometries: 0,
      disposedMaterials: 0,
      disposedTextures: 0,
      disposedLights: 0,
      frustumEvictions: 0,
      detachedEvictions: 0,
      cacheEvictions: 0,
      lastSweepAt: 0,
    };
  }

  // Shared module constants (terrain, castle masonry, shared bolt materials)
  // are marked persistent so instance disposal never destroys shared GPU buffers.
  markPersistent(...items) {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      if (item.isBufferGeometry || item.isMaterial || item.isTexture || item.isLight) {
        this.persistent.add(item);
      } else {
        const res = collectResources(item);
        for (const g of res.geometries) this.persistent.add(g);
        for (const m of res.materials) this.persistent.add(m);
        for (const t of res.textures) this.persistent.add(t);
        for (const l of res.lights) this.persistent.add(l);
      }
    }
  }

  _addRef(refMap, resource, ownerKey) {
    if (!resource || this.persistent.has(resource)) return;
    let owners = refMap.get(resource);
    if (!owners) {
      owners = new Set();
      refMap.set(resource, owners);
    }
    owners.add(ownerKey);
  }

  _removeRef(refMap, resource, ownerKey) {
    const owners = refMap.get(resource);
    if (!owners) return false;
    owners.delete(ownerKey);
    if (owners.size === 0) {
      refMap.delete(resource);
      return !this.persistent.has(resource);
    }
    return false;
  }

  retain(ownerKey, target) {
    if (!ownerKey || !target) return null;
    // Re-retaining replaces any stale snapshot for the same ownerKey safely
    const prev = this._ownerResources.get(ownerKey);
    const next = collectResources(target);

    for (const g of next.geometries) this._addRef(this._geoRefs, g, ownerKey);
    for (const m of next.materials) this._addRef(this._matRefs, m, ownerKey);
    for (const t of next.textures) this._addRef(this._texRefs, t, ownerKey);

    if (prev) {
      // Release only resources no longer present in the new snapshot
      for (const t of prev.textures) {
        if (!next.textures.has(t) && this._removeRef(this._texRefs, t, ownerKey)) {
          t.dispose?.();
          this.stats.disposedTextures++;
        }
      }
      for (const m of prev.materials) {
        if (!next.materials.has(m) && this._removeRef(this._matRefs, m, ownerKey)) {
          m.dispose?.();
          this.stats.disposedMaterials++;
        }
      }
      for (const g of prev.geometries) {
        if (!next.geometries.has(g) && this._removeRef(this._geoRefs, g, ownerKey)) {
          g.dispose?.();
          this.stats.disposedGeometries++;
        }
      }
    }

    this._ownerResources.set(ownerKey, next);
    return next;
  }

  releaseOwner(ownerKey, { disposeLights = true } = {}) {
    const owned = this._ownerResources.get(ownerKey);
    if (!owned) return { geometries: 0, materials: 0, textures: 0, lights: 0 };
    this._ownerResources.delete(ownerKey);

    let geometries = 0;
    let materials = 0;
    let textures = 0;
    let lights = 0;

    for (const t of owned.textures) {
      if (this._removeRef(this._texRefs, t, ownerKey)) {
        t.dispose?.();
        textures++;
        this.stats.disposedTextures++;
      }
    }
    for (const m of owned.materials) {
      if (this._removeRef(this._matRefs, m, ownerKey)) {
        m.dispose?.();
        materials++;
        this.stats.disposedMaterials++;
      }
    }
    for (const g of owned.geometries) {
      if (this._removeRef(this._geoRefs, g, ownerKey)) {
        g.dispose?.();
        geometries++;
        this.stats.disposedGeometries++;
      }
    }
    if (disposeLights) {
      for (const l of owned.lights) {
        if (!this.persistent.has(l)) {
          l.dispose?.();
          lights++;
          this.stats.disposedLights++;
        }
      }
    }

    return { geometries, materials, textures, lights };
  }

  trackObject(object, options = {}) {
    if (!object) return null;
    const ownerKey = options.ownerKey ?? object;
    if (options.retain !== false) {
      this.retain(ownerKey, object);
    }

    const existing = this._tracked.get(object);
    const localCenter = existing?.localCenter ?? new THREE.Vector3();
    const localRadius = options.radius ?? computeSafeLocalSphere(object, localCenter, 1.5);

    const entry = {
      object,
      ownerKey,
      frustumEvict: options.frustumEvict ?? false,
      evictDelay: options.evictDelay ?? (this.lowEndMobile ? 6 : 12),
      maxDistance: options.maxDistance ?? 0,
      padding: options.padding ?? 1.5,
      removeFromParent: options.removeFromParent !== false,
      disposeWhenDetached: options.disposeWhenDetached !== false,
      onEvict: options.onEvict ?? null,
      cacheKey: options.cacheKey ?? null,
      localCenter,
      localRadius,
      inFrustum: true,
      outOfFrustumSince: null,
      lastSeenAt: this._elapsed,
      retired: options.retired ?? false,
      retiredAt: options.retired ? this._elapsed : null,
      maxRetiredWait: options.maxRetiredWait ?? Infinity,
    };

    if (entry.cacheKey) {
      this.acquireCacheUser(entry.cacheKey, ownerKey);
    }
    this._tracked.set(object, entry);
    return entry;
  }

  // Recomputes cached bounding sphere after replacing children (e.g. model hot-swap).
  refreshObject(object) {
    const entry = this._tracked.get(object);
    if (!entry) return;
    this.retain(entry.ownerKey, object);
    entry.localRadius = computeSafeLocalSphere(object, entry.localCenter, entry.localRadius);
  }

  // Marks an existing or new object as retired: it will be disposed quickly once
  // it leaves the camera frustum (or after maxRetiredWait even if stared at).
  retireObject(object, options = {}) {
    if (!object) return;
    const existing = this._tracked.get(object);
    if (!existing) {
      this.trackObject(object, {
        frustumEvict: true,
        evictDelay: options.evictDelay ?? 2.0,
        maxRetiredWait: options.maxRetiredWait ?? Infinity,
        removeFromParent: options.removeFromParent ?? true,
        onEvict: options.onEvict ?? null,
        retired: true,
      });
      return;
    }
    existing.frustumEvict = true;
    existing.retired = true;
    existing.retiredAt = this._elapsed;
    if (options.evictDelay !== undefined) existing.evictDelay = options.evictDelay;
    if (options.maxRetiredWait !== undefined) existing.maxRetiredWait = options.maxRetiredWait;
    if (options.onEvict !== undefined) existing.onEvict = options.onEvict;
  }

  releaseObject(object, { removeFromParent = false } = {}) {
    if (!object) return { geometries: 0, materials: 0, textures: 0, lights: 0 };
    const entry = this._tracked.get(object);
    this._tracked.delete(object);

    if (entry?.cacheKey) {
      this.releaseCacheUser(entry.cacheKey, entry.ownerKey);
    }
    if (removeFromParent && object.parent) {
      object.parent.remove(object);
    }

    const ownerKey = entry?.ownerKey ?? object;
    if (this._ownerResources.has(ownerKey)) {
      return this.releaseOwner(ownerKey);
    }
    // Untracked object: still safely clean up any unshared resources
    const counts = disposeObjectTree(object, {
      skipPersistent: this.persistent,
      removeFromParent: false,
    });
    this.stats.disposedGeometries += counts.geometries;
    this.stats.disposedMaterials += counts.materials;
    this.stats.disposedTextures += counts.textures;
    this.stats.disposedLights += counts.lights;
    return counts;
  }

  disposeObjectTree(target, options = {}) {
    if (!target) return { geometries: 0, materials: 0, textures: 0, lights: 0 };
    if (this._tracked.has(target) || this._ownerResources.has(target)) {
      return this.releaseObject(target, options);
    }
    const counts = disposeObjectTree(target, {
      ...options,
      skipPersistent: this.persistent,
    });
    this.stats.disposedGeometries += counts.geometries;
    this.stats.disposedMaterials += counts.materials;
    this.stats.disposedTextures += counts.textures;
    this.stats.disposedLights += counts.lights;
    return counts;
  }

  registerCacheEntry(cacheKey, target, { ttl = null, onEvict = null } = {}) {
    if (!cacheKey || !target) return null;
    const ownerKey = `cache:${cacheKey}`;
    this.retain(ownerKey, target);
    const prev = this._cacheEntries.get(cacheKey);
    const users = prev?.users ?? new Set();
    const entry = {
      cacheKey,
      ownerKey,
      users,
      ttl: ttl ?? (this.lowEndMobile ? 3.5 : 8.0),
      unusedSince: users.size === 0 ? this._elapsed : null,
      onEvict,
    };
    this._cacheEntries.set(cacheKey, entry);
    return entry;
  }

  acquireCacheUser(cacheKey, userKey) {
    if (!cacheKey || !userKey) return;
    let entry = this._cacheEntries.get(cacheKey);
    if (!entry) {
      entry = {
        cacheKey,
        ownerKey: `cache:${cacheKey}`,
        users: new Set(),
        ttl: this.lowEndMobile ? 3.5 : 8.0,
        unusedSince: null,
        onEvict: null,
      };
      this._cacheEntries.set(cacheKey, entry);
    }
    entry.users.add(userKey);
    entry.unusedSince = null;
  }

  releaseCacheUser(cacheKey, userKey) {
    const entry = this._cacheEntries.get(cacheKey);
    if (!entry) return;
    entry.users.delete(userKey);
    if (entry.users.size === 0 && entry.unusedSince === null) {
      entry.unusedSince = this._elapsed;
    }
  }

  _updateFrustumFromCamera(camera) {
    if (!camera || !camera.projectionMatrix) return false;
    camera.updateMatrixWorld();
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    this._projMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this._frustum.setFromProjectionMatrix(this._projMatrix);
    this._hasFrustum = true;
    return true;
  }

  _isAttachedToScene(object) {
    if (!object) return false;
    let cur = object;
    while (cur.parent) cur = cur.parent;
    return cur === this.scene;
  }

  _checkEntryVisibility(entry, camera) {
    const obj = entry.object;
    obj.updateWorldMatrix(true, false);
    this._sphere.center.copy(entry.localCenter).applyMatrix4(obj.matrixWorld);
    this._worldScale.setFromMatrixScale(obj.matrixWorld);
    const maxScale = Math.max(
      Math.abs(this._worldScale.x),
      Math.abs(this._worldScale.y),
      Math.abs(this._worldScale.z),
      1e-4,
    );
    this._sphere.radius = entry.localRadius * maxScale + entry.padding;

    if (entry.maxDistance > 0 && camera) {
      const distSq = this._sphere.center.distanceToSquared(camera.position);
      const limit = entry.maxDistance + this._sphere.radius;
      if (distSq > limit * limit) return false;
    }

    if (!this._hasFrustum) return true;
    return this._frustum.intersectsSphere(this._sphere);
  }

  isInFrustum(object, camera = this.camera, padding = 1.5) {
    const entry = this._tracked.get(object);
    if (entry && this._hasFrustum && camera === this.camera) {
      return entry.inFrustum;
    }
    if (!object) return false;
    if (camera && !this._updateFrustumFromCamera(camera)) return true;
    if (!this._hasFrustum) return true;

    const center = new THREE.Vector3();
    const radius = entry ? entry.localRadius : computeSafeLocalSphere(object, center, 1.5);
    if (entry) center.copy(entry.localCenter);
    object.updateWorldMatrix(true, false);
    this._sphere.center.copy(center).applyMatrix4(object.matrixWorld);
    this._worldScale.setFromMatrixScale(object.matrixWorld);
    const maxScale = Math.max(
      Math.abs(this._worldScale.x),
      Math.abs(this._worldScale.y),
      Math.abs(this._worldScale.z),
      1e-4,
    );
    this._sphere.radius = radius * maxScale + padding;
    return this._frustum.intersectsSphere(this._sphere);
  }

  _evictTracked(entry, reason) {
    const obj = entry.object;
    this._tracked.delete(obj);

    let shouldRelease = true;
    if (entry.onEvict) {
      const result = entry.onEvict(entry, reason);
      if (result === false) shouldRelease = false;
    }

    if (entry.cacheKey) {
      this.releaseCacheUser(entry.cacheKey, entry.ownerKey);
    }

    if (shouldRelease) {
      if (entry.removeFromParent && obj.parent) {
        obj.parent.remove(obj);
      }
      this.releaseOwner(entry.ownerKey);
    }

    if (reason === 'detached') this.stats.detachedEvictions++;
    else this.stats.frustumEvictions++;
  }

  update(dt, elapsed = null, camera = this.camera, { force = false } = {}) {
    if (typeof elapsed === 'number') this._elapsed = elapsed;
    else this._elapsed += Math.max(0, dt || 0);

    if (camera) this.camera = camera;
    this._sweepTimer += Math.max(0, dt || 0);
    if (!force && this._sweepTimer < this.sweepInterval) return;
    this._sweepTimer = 0;

    this.sweep(this._elapsed, this.camera, { force });
  }

  sweep(now = this._elapsed, camera = this.camera, { force = false } = {}) {
    this._elapsed = now;
    if (camera) this._updateFrustumFromCamera(camera);

    for (const entry of Array.from(this._tracked.values())) {
      if (entry.disposeWhenDetached && this.scene && !this._isAttachedToScene(entry.object)) {
        this._evictTracked(entry, 'detached');
        continue;
      }

      const visible = this._checkEntryVisibility(entry, camera);
      entry.inFrustum = visible;

      if (visible) {
        entry.outOfFrustumSince = null;
        entry.lastSeenAt = now;
        if (entry.retired && entry.retiredAt !== null && (now - entry.retiredAt) >= entry.maxRetiredWait) {
          this._evictTracked(entry, 'retired-timeout');
        }
        continue;
      }

      if (entry.outOfFrustumSince === null) {
        entry.outOfFrustumSince = now;
      }
      if (!entry.frustumEvict) continue;

      const outTime = now - entry.outOfFrustumSince;
      if (outTime >= entry.evictDelay || (force && entry.evictDelay <= 0)) {
        this._evictTracked(entry, 'frustum');
      }
    }

    for (const cacheEntry of Array.from(this._cacheEntries.values())) {
      if (cacheEntry.users.size > 0) {
        cacheEntry.unusedSince = null;
        continue;
      }
      if (cacheEntry.unusedSince === null) {
        cacheEntry.unusedSince = now;
      }
      const idleTime = now - cacheEntry.unusedSince;
      if (idleTime >= cacheEntry.ttl || (force && cacheEntry.ttl <= 0)) {
        this._cacheEntries.delete(cacheEntry.cacheKey);
        cacheEntry.onEvict?.(cacheEntry);
        this.releaseOwner(cacheEntry.ownerKey);
        this.stats.cacheEvictions++;
      }
    }

    this.stats.lastSweepAt = now;
  }

  getStats() {
    return {
      trackedObjects: this._tracked.size,
      trackedGeometries: this._geoRefs.size,
      trackedMaterials: this._matRefs.size,
      trackedTextures: this._texRefs.size,
      cachedTemplates: this._cacheEntries.size,
      persistentResources: this.persistent.size,
      ...this.stats,
    };
  }

  disposeAll() {
    for (const entry of Array.from(this._tracked.values())) {
      this._evictTracked(entry, 'teardown');
    }
    for (const cacheEntry of Array.from(this._cacheEntries.values())) {
      this._cacheEntries.delete(cacheEntry.cacheKey);
      cacheEntry.onEvict?.(cacheEntry);
      this.releaseOwner(cacheEntry.ownerKey);
    }
    for (const ownerKey of Array.from(this._ownerResources.keys())) {
      this.releaseOwner(ownerKey);
    }
    this._tracked.clear();
    this._cacheEntries.clear();
  }
}
