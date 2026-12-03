import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { isLowEndMobile, prefersTouchLayout } from '../util/deviceProfile.js';
import { disposeObjectTree } from '../core/AssetManager.js';
import { applyRampToonShader } from '../core/ToonShaders.js';

// Carga, normaliza y comparte plantillas GLB de edificaciones arquitectónicas
// (casa y torre de vigilancia) para reutilizarlas en aldeas y puntos de interés
// sin duplicar geometría ni texturas PBR en GPU, integrando limpieza automática
// fuera del frustum vía AssetManager.

export const BUILDING_URLS = Object.freeze({
  house: './assets/3d/buildings/casa.glb',
  watchtower: './assets/3d/buildings/casa2.glb',
  build01: './assets/3d/buildings/build01.glb',
  hause: './assets/3d/buildings/hause.glb',
  farol: './assets/3d/props/farol.glb',
});

const templateCache = new Map(); // kind -> Promise<NormalizedBuildingTemplate | null>
let activeAssetManager = null;

export function setBuildingAssetManager(assetManager) {
  activeAssetManager = assetManager || null;
}

export function getBuildingAssetManager() {
  return activeAssetManager;
}

function normalizeBuildingScene(scene) {
  const root = new THREE.Group();
  const inner = scene.clone(true);
  root.add(inner);

  const lowEnd = isLowEndMobile();
  const mobile = prefersTouchLayout();
  const maxAniso = lowEnd ? 1 : (mobile ? 2 : 4);

  inner.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = !lowEnd;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      if ('envMapIntensity' in m) m.envMapIntensity = 0.85;
      for (const texKey of ['map', 'roughnessMap', 'metalnessMap', 'normalMap']) {
        const tex = m[texKey];
        if (tex && 'anisotropy' in tex) {
          tex.anisotropy = Math.min(tex.anisotropy || maxAniso, maxAniso);
        }
      }
      if (m.map && m.map.colorSpace !== THREE.SRGBColorSpace) {
        m.map.colorSpace = THREE.SRGBColorSpace;
        m.map.needsUpdate = true;
      }
    }
  });

  applyRampToonShader(root, { strength: 0.78 });
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  if (!box.isEmpty()) {
    box.getSize(size);
    box.getCenter(center);
    const height = Math.max(size.y, 0.001);
    const invH = 1 / height;
    inner.scale.multiplyScalar(invH);
    root.updateMatrixWorld(true);

    const scaledBox = new THREE.Box3().setFromObject(root);
    const scaledCenter = new THREE.Vector3();
    scaledBox.getCenter(scaledCenter);
    inner.position.x -= scaledCenter.x;
    inner.position.z -= scaledCenter.z;
    inner.position.y -= scaledBox.min.y; // Pivote exacto en la base Y=0
    root.updateMatrixWorld(true);
  }

  const finalBox = new THREE.Box3().setFromObject(root);
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);

  return {
    root,
    unitSize: {
      x: finalSize.x || 1,
      y: finalSize.y || 1,
      z: finalSize.z || 1,
    },
  };
}

export async function loadBuildingTemplate(kind, assetManager = activeAssetManager) {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return null;
  }
  const url = BUILDING_URLS[kind];
  if (!url) return null;

  if (!templateCache.has(kind)) {
    const promise = (async () => {
      try {
        const resp = await fetch(url);
        if (!resp.ok) {
          templateCache.delete(kind);
          return null;
        }
        const buffer = await resp.arrayBuffer();
        const loader = new GLTFLoader();
        const gltf = await new Promise((resolve, reject) => {
          loader.parse(buffer, '', resolve, reject);
        });
        const scene = gltf.scene || gltf.scenes?.[0];
        if (!scene) {
          templateCache.delete(kind);
          return null;
        }
        const normalized = normalizeBuildingScene(scene);
        assetManager?.registerCacheEntry(`building:${kind}`, normalized.root, {
          ttl: assetManager.lowEndMobile ? 4 : 8,
          onEvict: () => {
            templateCache.delete(kind);
          },
        });
        return normalized;
      } catch {
        templateCache.delete(kind);
        return null;
      }
    })();
    templateCache.set(kind, promise);
  }

  return templateCache.get(kind);
}

export function dehydrateBuildingAnchor(anchor, assetManager = activeAssetManager) {
  if (!anchor) return false;
  const prevCustom = anchor.getObjectByName('__glbBuilding');
  if (!prevCustom) {
    anchor.userData.buildingHydrated = false;
    return false;
  }

  if (prevCustom.userData.adapter) {
    assetManager?.releaseObject(prevCustom);
    prevCustom.userData.adapter.dispose?.();
  } else if (assetManager) {
    assetManager.releaseObject(prevCustom);
  } else {
    disposeObjectTree(prevCustom);
  }

  anchor.remove(prevCustom);
  anchor.userData.buildingMeshes = null;
  anchor.userData.buildingHydrated = false;
  anchor.userData.needsFrustumToHydrate = true;

  const fallback = anchor.getObjectByName('__fallbackBuilding');
  if (fallback) fallback.visible = true;
  return true;
}

// Reemplaza el grupo de respaldo procedural dentro de un ancla `anchor`
// por la instancia escalada del GLB correspondiente (o desde ModelStore),
// y la registra en AssetManager para liberar recursos fuera del frustum.
export async function hydrateBuildingAnchor(
  anchor,
  kind,
  targetHeight,
  modelStore = null,
  assetManager = activeAssetManager,
) {
  if (!anchor) return false;
  anchor.userData.buildingLoading = true;
  const customSlotId = kind === 'house' ? 'building_house' : 'building_watchtower';

  try {
    let instance = null;
    let usesTemplateCache = false;
    if (modelStore?.hasSlot?.(customSlotId)) {
      const adapter = modelStore.createAdapter(customSlotId);
      if (adapter?.root) {
        const slotDefaultH = kind === 'house' ? 5.6 : 9.2;
        adapter.root.scale.setScalar(targetHeight / slotDefaultH);
        instance = adapter.root;
        instance.userData.adapter = adapter;
      }
    } else {
      const tpl = await loadBuildingTemplate(kind, assetManager);
      if (tpl?.root) {
        instance = tpl.root.clone(true);
        instance.scale.setScalar(targetHeight);
        usesTemplateCache = true;
      }
    }

    if (!instance) {
      dehydrateBuildingAnchor(anchor, assetManager);
      anchor.userData.needsFrustumToHydrate = false;
      return false;
    }

    const prevCustom = anchor.getObjectByName('__glbBuilding');
    if (prevCustom) {
      if (prevCustom.userData.adapter) {
        assetManager?.releaseObject(prevCustom);
        prevCustom.userData.adapter.dispose?.();
      } else {
        assetManager?.releaseObject(prevCustom);
      }
      anchor.remove(prevCustom);
    }

    const fallback = anchor.getObjectByName('__fallbackBuilding');
    if (fallback) fallback.visible = false;

    instance.name = '__glbBuilding';
    const meshes = [];
    instance.traverse((obj) => { if (obj.isMesh) meshes.push(obj); });
    anchor.userData.buildingMeshes = meshes;
    anchor.userData.buildingHydrated = true;
    anchor.userData.needsFrustumToHydrate = false;
    anchor.add(instance);

    if (assetManager) {
      assetManager.trackObject(instance, {
        cacheKey: usesTemplateCache ? `building:${kind}` : null,
        frustumEvict: true,
        evictDelay: assetManager.lowEndMobile ? 8 : 16,
        padding: Math.max(3, targetHeight * 0.65),
        removeFromParent: false,
        onEvict: () => {
          dehydrateBuildingAnchor(anchor, assetManager);
          return false; // dehydrateBuildingAnchor already releases the instance
        },
      });
    }

    return true;
  } finally {
    anchor.userData.buildingLoading = false;
  }
}

export function setAnchorShadow(anchor, castShadow) {
  const meshes = anchor?.userData?.buildingMeshes;
  if (!meshes) return;
  for (let i = 0; i < meshes.length; i++) {
    meshes[i].castShadow = castShadow;
  }
}

export { normalizeBuildingScene };
