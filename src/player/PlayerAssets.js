import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { isLowEndMobile, prefersTouchLayout } from '../util/deviceProfile.js';
import { mapSkeletonBones } from '../studio/BoneMapper.js';
import { RiggedModelAdapter } from '../studio/RiggedModelAdapter.js';
import { applyAnimeCharacterShader, enableOutlineLayer } from '../core/ToonShaders.js';

// Carga, prepara y cachea la plantilla del personaje jugador predeterminado
// (`soultrainerSD-rigged.glb`) para reemplazar al modelo procedural sin bloquear
// el arranque del engine ni duplicar texturas PBR en GPU.

export const DEFAULT_PLAYER_MODEL_URL = './assets/3d/characters/soultrainer/soultrainerSD-rigged.glb';

let templatePromise = null;

function preparePlayerScene(scene) {
  const lowEnd = isLowEndMobile();
  const mobile = prefersTouchLayout();
  const maxAniso = lowEnd ? 1 : (mobile ? 2 : 4);

  scene.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = !lowEnd;
    obj.receiveShadow = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      if ('envMapIntensity' in m) m.envMapIntensity = 1.0;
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

  applyAnimeCharacterShader(scene, {
    rimColor: 0xe6f2ff,
    rimStrength: 0.22,
  });
  enableOutlineLayer(scene, true);

  scene.updateMatrixWorld(true);
  const rigInfo = mapSkeletonBones(scene);
  return {
    root: scene,
    boneMap: rigInfo.mapping,
    clips: [],
  };
}

export async function loadDefaultPlayerTemplate(assetManager = null, url = DEFAULT_PLAYER_MODEL_URL) {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return null;
  }

  if (!templatePromise) {
    templatePromise = (async () => {
      try {
        const resp = await fetch(url);
        if (!resp.ok) {
          templatePromise = null;
          return null;
        }
        const buffer = await resp.arrayBuffer();
        const loader = new GLTFLoader();
        const gltf = await new Promise((resolve, reject) => {
          loader.parse(buffer, '', resolve, reject);
        });
        const scene = gltf.scene || gltf.scenes?.[0];
        if (!scene) {
          templatePromise = null;
          return null;
        }
        const prepared = preparePlayerScene(scene);
        assetManager?.markPersistent?.(prepared.root);
        return prepared;
      } catch {
        templatePromise = null;
        return null;
      }
    })();
  }

  return templatePromise;
}

export async function createDefaultPlayerAdapter(assetManager = null, options = {}) {
  const tpl = await loadDefaultPlayerTemplate(assetManager);
  if (!tpl?.root) return null;
  const adapter = new RiggedModelAdapter(tpl.root, {
    clips: tpl.clips,
    boneMap: tpl.boneMap,
    slotId: 'player',
    broom: options.broom ?? true,
    useEmbeddedClips: false,
  });
  adapter.animate(0.016, { mode: 'idle', speed01: 0 });
  return adapter;
}

export function resetPlayerTemplateCache() {
  templatePromise = null;
}
