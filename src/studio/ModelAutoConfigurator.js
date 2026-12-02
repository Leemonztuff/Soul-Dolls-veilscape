import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { MODEL_SLOTS } from './modelSlots.js';
import { collectSkeletonBones, mapSkeletonBones, matchAnimationClips } from './BoneMapper.js';
import { analyzeMeshAnatomy, autoRigModel } from './AutoRigger.js';
import { bakeProceduralClips } from './RiggedModelAdapter.js';

// Carga, diagnostica, normaliza, auto-riggea (si hace falta) y exporta modelos
// 3D (.glb, .gltf, .fbx, .obj) para adaptarlos automáticamente a Veilspire.

function getExtension(fileName = '') {
  const m = String(fileName).toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : 'glb';
}

export async function parseModelBuffer(buffer, fileName = 'model.glb') {
  const ext = getExtension(fileName);
  if (ext === 'glb' || ext === 'gltf') {
    const loader = new GLTFLoader();
    return new Promise((resolve, reject) => {
      loader.parse(
        buffer,
        '',
        (gltf) => resolve({
          scene: gltf.scene || gltf.scenes?.[0] || new THREE.Group(),
          animations: gltf.animations || [],
          format: ext.toUpperCase(),
        }),
        reject,
      );
    });
  }

  if (ext === 'fbx') {
    const loader = new FBXLoader();
    const obj = loader.parse(buffer, '');
    return {
      scene: obj,
      animations: obj.animations || [],
      format: 'FBX',
    };
  }

  if (ext === 'obj') {
    const loader = new OBJLoader();
    const text = new TextDecoder().decode(buffer);
    const obj = loader.parse(text);
    return {
      scene: obj,
      animations: [],
      format: 'OBJ',
    };
  }

  throw new Error(`Formato no soportado (.${ext}). Usa .glb, .gltf, .fbx o .obj.`);
}

// Estima rotación Y (0, 90, 180, -90) mirando pies/puntas en el esqueleto
export function estimateForwardYawDeg(root, boneMap) {
  root.updateMatrixWorld(true);
  const { bones } = collectSkeletonBones(root);
  if (bones.length === 0) return 0;

  const byName = new Map(bones.map((b) => [b.name, b]));
  const foot = byName.get(boneMap.footL) || byName.get(boneMap.footR);
  const toe = byName.get(boneMap.toeL) || byName.get(boneMap.toeR);
  const hipL = byName.get(boneMap.thighL) || byName.get(boneMap.shoulderL) || byName.get(boneMap.upperArmL);
  const hipR = byName.get(boneMap.thighR) || byName.get(boneMap.shoulderR) || byName.get(boneMap.upperArmR);

  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();

  if (foot && toe) {
    foot.getWorldPosition(pA);
    toe.getWorldPosition(pB);
    const dx = pB.x - pA.x;
    const dz = pB.z - pA.z;
    if (Math.hypot(dx, dz) > 0.01) {
      const ang = Math.atan2(dx, dz); // queremos que el frente quede en +Z (ang = 0)
      return Math.round((-ang * 180) / Math.PI / 90) * 90;
    }
  }

  if (hipL && hipR) {
    hipL.getWorldPosition(pA);
    hipR.getWorldPosition(pB);
    // En convención +Z frente, izquierda es +X y derecha es -X -> (hipL - hipR) apunta a +X
    const lx = pA.x - pB.x;
    const lz = pA.z - pB.z;
    if (Math.hypot(lx, lz) > 0.01) {
      const leftAngle = Math.atan2(lx, lz); // +X corresponde a PI/2
      const delta = (Math.PI / 2) - leftAngle;
      return Math.round((delta * 180) / Math.PI / 90) * 90;
    }
  }

  return 0;
}

export function inspectModelStats(root, animations = []) {
  let meshCount = 0;
  let vertexCount = 0;
  let triangleCount = 0;
  const materialSet = new Set();
  const textureSet = new Set();

  root.traverse((obj) => {
    if (!obj.isMesh) return;
    meshCount++;
    const geom = obj.geometry;
    if (geom?.attributes?.position) {
      vertexCount += geom.attributes.position.count;
      triangleCount += geom.index ? geom.index.count / 3 : geom.attributes.position.count / 3;
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      materialSet.add(m);
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
        if (m[k]) textureSet.add(m[k]);
      }
    }
  });

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  if (!box.isEmpty()) box.getSize(size);

  const rigInfo = mapSkeletonBones(root);
  const clipMatch = matchAnimationClips(animations);

  return {
    meshCount,
    vertexCount,
    triangleCount: Math.round(triangleCount),
    materialCount: materialSet.size,
    textureCount: textureSet.size,
    rawSize: {
      x: Number(size.x.toFixed(3)),
      y: Number(size.y.toFixed(3)),
      z: Number(size.z.toFixed(3)),
    },
    rawMinY: box.isEmpty() ? 0 : Number(box.min.y.toFixed(3)),
    hasRig: rigInfo.hasRig,
    boneCount: rigInfo.boneCount,
    rigStandard: rigInfo.rigStandard,
    rigCoverage: rigInfo.coverage,
    boneNames: rigInfo.boneNames,
    boneMap: rigInfo.mapping,
    animationNames: animations.map((a) => a.name),
    clipMatch,
  };
}

export function buildDefaultConfig(slotId, stats) {
  const slot = MODEL_SLOTS[slotId] || MODEL_SLOTS.player;
  return {
    slotId: slot.id,
    autoScale: true,
    scaleMult: 1.0,
    autoGround: true,
    yOffset: 0,
    yawOffsetDeg: 0,
    enableShadows: true,
    roughnessBoost: 0,
    envIntensity: 1.0,
    autoRigIfUnrigged: slot.defaultAutoRig,
    skinningMode: 'smooth', // 'smooth' | 'rigid'
    bakeClipsOnExport: true,
    detectedRig: stats?.hasRig ?? false,
  };
}

function ensureValidSkeletons(root) {
  const bonesInRoot = [];
  const bonesByName = new Map();
  root.traverse((obj) => {
    if (obj.isBone) {
      bonesInRoot.push(obj);
      if (obj.name && !bonesByName.has(obj.name)) bonesByName.set(obj.name, obj);
    }
  });
  const fallbackBone = bonesInRoot[0] || null;

  root.traverse((obj) => {
    if (!obj.isSkinnedMesh || !obj.skeleton) return;
    const bones = obj.skeleton.bones || [];
    let fixed = false;
    for (let i = 0; i < bones.length; i++) {
      if (!bones[i]) {
        bones[i] = fallbackBone;
        fixed = true;
      } else if (!bonesInRoot.includes(bones[i]) && bonesByName.has(bones[i].name)) {
        bones[i] = bonesByName.get(bones[i].name);
        fixed = true;
      }
    }
    if (fixed && bones.length > 0 && bones[0]) {
      obj.skeleton.bones = bones;
      obj.bind(obj.skeleton, obj.bindMatrix);
    }

    const skinIndex = obj.geometry?.attributes?.skinIndex;
    const boneCount = obj.skeleton.bones.length;
    if (skinIndex && boneCount > 0) {
      let clamped = false;
      for (let i = 0; i < skinIndex.count; i++) {
        for (let k = 0; k < 4; k++) {
          const idx = skinIndex.array[i * 4 + k];
          if (idx >= boneCount || idx < 0) {
            skinIndex.array[i * 4 + k] = 0;
            clamped = true;
          }
        }
      }
      if (clamped) skinIndex.needsUpdate = true;
    }
  });
}

// Aplica normalización espacial, materiales/sombras y auto-rigging si corresponde.
export function configureParsedModel(parsed, configInput = {}, overrides = {}) {
  const slot = MODEL_SLOTS[configInput.slotId] || MODEL_SLOTS.player;
  const stats = inspectModelStats(parsed.scene, parsed.animations);
  const cfg = { ...buildDefaultConfig(slot.id, stats), ...configInput };

  // Clonar escena base usando SkeletonUtils.clone para re-enlazar SkinnedMesh + Skeleton
  const baseClone = stats.hasRig ? cloneSkinned(parsed.scene) : parsed.scene.clone(true);
  ensureValidSkeletons(baseClone);
  const wrapper = new THREE.Group();
  wrapper.name = `Veilspire_${slot.id}`;
  wrapper.add(baseClone);

  // Configurar materiales y sombras primero
  baseClone.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = cfg.enableShadows;
    obj.receiveShadow = cfg.enableShadows;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const clonedMats = mats.map((m) => {
      if (!m) return new THREE.MeshStandardMaterial({ color: 0x9aa4b4, roughness: 0.7 });
      const cm = m.clone();
      if ('envMapIntensity' in cm) cm.envMapIntensity = cfg.envIntensity;
      if ('roughness' in cm && cfg.roughnessBoost !== 0) {
        cm.roughness = THREE.MathUtils.clamp(cm.roughness + cfg.roughnessBoost, 0.08, 1);
      }
      if (cm.map && cm.map.colorSpace !== THREE.SRGBColorSpace) {
        cm.map.colorSpace = THREE.SRGBColorSpace;
        cm.map.needsUpdate = true;
      }
      return cm;
    });
    obj.material = Array.isArray(obj.material) ? clonedMats : clonedMats[0];
  });

  // 1) Rotación horizontal
  const autoYaw = stats.hasRig && cfg.yawOffsetDeg === 0
    ? estimateForwardYawDeg(baseClone, stats.boneMap)
    : 0;
  const finalYawDeg = cfg.yawOffsetDeg || autoYaw;
  baseClone.rotation.y = THREE.MathUtils.degToRad(finalYawDeg);

  // 2) Escala normalizada a la altura del slot
  wrapper.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(wrapper);
  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);
  const currentHeight = Math.max(rawSize.y, 0.001);
  const baseScale = cfg.autoScale ? (slot.targetHeight / currentHeight) : 1.0;
  const finalScale = baseScale * (cfg.scaleMult ?? 1.0);
  baseClone.scale.multiplyScalar(finalScale);

  // 3) Centrado X/Z y pivote Y=0 en plantas (o centro)
  wrapper.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(wrapper);
  if (!scaledBox.isEmpty()) {
    const center = new THREE.Vector3();
    scaledBox.getCenter(center);
    baseClone.position.x -= center.x;
    baseClone.position.z -= center.z;
    if (cfg.autoGround) {
      if (slot.pivot === 'ground') {
        baseClone.position.y -= scaledBox.min.y;
      } else {
        baseClone.position.y -= center.y;
      }
    }
    baseClone.position.y += cfg.yOffset ?? 0;
  }

  wrapper.updateMatrixWorld(true);
  const normalizedBox = new THREE.Box3().setFromObject(wrapper);
  const normalizedSize = new THREE.Vector3();
  normalizedBox.getSize(normalizedSize);

  // 4) Auto-Rigging si no tiene rig y el usuario/slot lo requiere
  let finalRoot = wrapper;
  let finalRigInfo = mapSkeletonBones(finalRoot, overrides.boneMap);
  let autoRigged = false;
  let landmarks = overrides.landmarks || null;

  if (!stats.hasRig && cfg.autoRigIfUnrigged) {
    const rigged = autoRigModel(wrapper, landmarks, {
      skinningMode: cfg.skinningMode,
    });
    finalRoot = rigged.root;
    landmarks = rigged.analysis.landmarks;
    finalRigInfo = mapSkeletonBones(finalRoot, overrides.boneMap);
    autoRigged = true;
  } else if (!stats.hasRig) {
    // Calcular landmarks informativos aunque no se aplique rig todavía
    landmarks = analyzeMeshAnatomy(wrapper).landmarks;
  }

  return {
    root: finalRoot,
    clips: parsed.animations || [],
    slot,
    config: { ...cfg, effectiveYawDeg: finalYawDeg, effectiveScale: Number(finalScale.toFixed(4)) },
    stats: {
      ...stats,
      normalizedSize: {
        x: Number(normalizedSize.x.toFixed(3)),
        y: Number(normalizedSize.y.toFixed(3)),
        z: Number(normalizedSize.z.toFixed(3)),
      },
      normalizedMinY: Number(normalizedBox.min.y.toFixed(3)),
    },
    rigInfo: finalRigInfo,
    boneMap: finalRigInfo.mapping,
    landmarks,
    autoRigged,
  };
}

export async function exportConfiguredGLB(configured, { includeBakedClips = true } = {}) {
  const exporter = new GLTFExporter();
  let animations = configured.clips || [];
  if (animations.length === 0 && includeBakedClips && configured.rigInfo?.hasRig) {
    animations = bakeProceduralClips(configured.root, configured.boneMap);
  }
  return new Promise((resolve, reject) => {
    exporter.parse(
      configured.root,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          const json = JSON.stringify(result);
          resolve(new TextEncoder().encode(json).buffer);
        }
      },
      reject,
      { binary: true, animations },
    );
  });
}
