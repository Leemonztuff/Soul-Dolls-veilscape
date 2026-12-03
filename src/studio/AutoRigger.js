import * as THREE from 'three';

// Auto-Rigger para modelos estáticos (sin rig) en Veilspire.
// Analiza la anatomía de la malla normalizada (pies en y=0, frente en +Z),
// genera marcas anatómicas ajustables, construye un esqueleto compatible con
// `model base-rigged.glb` y calcula pesos de skinning por cápsula/calor o rígido.

export const LANDMARK_DEFS = Object.freeze([
  { key: 'pelvis', label: 'Pelvis', mirror: null },
  { key: 'spine1', label: 'Cintura', mirror: null },
  { key: 'spine3', label: 'Pecho', mirror: null },
  { key: 'neck', label: 'Cuello', mirror: null },
  { key: 'head', label: 'Cabeza', mirror: null },
  { key: 'shoulderL', label: 'Hombro Izq.', mirror: 'shoulderR' },
  { key: 'elbowL', label: 'Codo Izq.', mirror: 'elbowR' },
  { key: 'wristL', label: 'Muñeca Izq.', mirror: 'wristR' },
  { key: 'shoulderR', label: 'Hombro Der.', mirror: 'shoulderL' },
  { key: 'elbowR', label: 'Codo Der.', mirror: 'elbowL' },
  { key: 'wristR', label: 'Muñeca Der.', mirror: 'wristL' },
  { key: 'hipL', label: 'Cadera Izq.', mirror: 'hipR' },
  { key: 'kneeL', label: 'Rodilla Izq.', mirror: 'kneeR' },
  { key: 'ankleL', label: 'Tobillo Izq.', mirror: 'ankleR' },
  { key: 'hipR', label: 'Cadera Der.', mirror: 'hipL' },
  { key: 'kneeR', label: 'Rodilla Der.', mirror: 'kneeL' },
  { key: 'ankleR', label: 'Tobillo Der.', mirror: 'ankleL' },
]);

// Extrae vértices en el espacio local de `rootObject`
function sampleRootVertices(rootObject, maxSamples = 6000) {
  rootObject.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(rootObject.matrixWorld).invert();
  const mat = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const points = [];

  rootObject.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    const pos = obj.geometry.attributes.position;
    mat.multiplyMatrices(rootInv, obj.matrixWorld);
    const step = Math.max(1, Math.floor(pos.count / Math.max(400, Math.floor(maxSamples / 2))));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mat);
      points.push({ x: v.x, y: v.y, z: v.z });
    }
  });
  return points;
}

export function analyzeMeshAnatomy(rootObject) {
  const pts = sampleRootVertices(rootObject);
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const p of pts) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  if (!Number.isFinite(minY) || maxY <= minY) {
    minY = 0;
    maxY = 1.75;
  }
  const h = Math.max(maxY - minY, 0.2);

  const bandStats = (y0, y1, filterFn = null) => {
    const lo = minY + y0 * h;
    const hi = minY + y1 * h;
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    let maxAbsX = 0;
    let minBandX = Infinity;
    let maxBandX = -Infinity;
    let count = 0;
    for (const p of pts) {
      if (p.y < lo || p.y > hi) continue;
      if (filterFn && !filterFn(p)) continue;
      sumX += p.x;
      sumY += p.y;
      sumZ += p.z;
      maxAbsX = Math.max(maxAbsX, Math.abs(p.x));
      if (p.x < minBandX) minBandX = p.x;
      if (p.x > maxBandX) maxBandX = p.x;
      count++;
    }
    return {
      count,
      cx: count ? sumX / count : 0,
      cy: count ? sumY / count : (lo + hi) * 0.5,
      cz: count ? sumZ / count : 0,
      maxAbsX,
      minBandX: Number.isFinite(minBandX) ? minBandX : 0,
      maxBandX: Number.isFinite(maxBandX) ? maxBandX : 0,
    };
  };

  // Medimos perfil por franjas para soportar proporciones estándar y estilizadas (chibi / SD)
  let armBandMaxX = 0;
  let armBandYNorm = 0.78;
  for (let i = 6; i <= 18; i++) {
    const y0 = i * 0.045;
    const y1 = y0 + 0.05;
    const s = bandStats(y0, y1);
    if (s.count >= 12 && s.maxAbsX > armBandMaxX) {
      armBandMaxX = s.maxAbsX;
      armBandYNorm = (y0 + y1) * 0.5;
    }
  }

  const isChibiSD = armBandYNorm < 0.62 && armBandMaxX > h * 0.28;

  const upperBand = bandStats(0.72, 0.84);
  const midArmBand = bandStats(0.55, 0.72);
  const waistBand = isChibiSD
    ? bandStats(0.32, 0.42, (p) => Math.abs(p.x) < h * 0.22)
    : bandStats(0.50, 0.58, (p) => Math.abs(p.x) < h * 0.22);
  const hipBand = isChibiSD
    ? bandStats(0.24, 0.34, (p) => Math.abs(p.x) < h * 0.2)
    : bandStats(0.45, 0.54, (p) => Math.abs(p.x) < h * 0.2);
  const footLBand = bandStats(0.01, 0.08, (p) => p.x > 0.01 * h);
  const footRBand = bandStats(0.01, 0.08, (p) => p.x < -0.01 * h);
  const headBand = isChibiSD
    ? bandStats(0.62, 0.90, (p) => Math.abs(p.x) < h * 0.30)
    : bandStats(0.84, 0.96, (p) => Math.abs(p.x) < h * 0.16);

  const armSpan = isChibiSD ? armBandMaxX : Math.max(upperBand.maxAbsX, midArmBand.maxAbsX);
  const torsoHalfW = Math.max(waistBand.maxAbsX * 0.65, h * 0.085);
  const shoulderX = Math.max(torsoHalfW * 0.92, Math.min(h * 0.16, armSpan * 0.34));
  const isTPose = isChibiSD ? armBandMaxX > h * 0.28 : upperBand.maxAbsX > h * 0.34;
  const isAPose = !isTPose && midArmBand.maxAbsX > torsoHalfW * 1.45;
  const poseType = isTPose ? 'T-Pose' : isAPose ? 'A-Pose' : 'Compacto';

  const wristX = Math.max(shoulderX + h * 0.14, armSpan * 0.86);
  const shoulderY = isChibiSD ? minY + (armBandYNorm + 0.01) * h : minY + 0.785 * h;
  const wristY = isChibiSD
    ? minY + Math.max(0.32, armBandYNorm - 0.01) * h
    : isTPose
      ? minY + 0.77 * h
      : isAPose
        ? minY + 0.56 * h
        : minY + 0.50 * h;
  const elbowX = (shoulderX + wristX) * 0.5;
  const elbowY = (shoulderY + wristY) * 0.5;

  const legX = Math.max(
    h * 0.055,
    Math.min(h * 0.14, ((Math.abs(footLBand.cx) + Math.abs(footRBand.cx)) * 0.5) || h * 0.075),
  );

  const torsoZ = hipBand.count ? hipBand.cz : 0;
  const headZ = headBand.count ? headBand.cz : torsoZ;

  const round3 = (n) => Math.round(n * 1000) / 1000;
  const pt = (x, y, z) => [round3(x), round3(y), round3(z)];

  const landmarks = isChibiSD
    ? {
        pelvis: pt(0, minY + 0.265 * h, torsoZ),
        spine1: pt(0, minY + 0.355 * h, torsoZ),
        spine3: pt(0, minY + 0.455 * h, torsoZ),
        neck: pt(0, minY + 0.560 * h, torsoZ * 0.9),
        head: pt(0, minY + 0.710 * h, headZ),

        shoulderL: pt(shoulderX, shoulderY, torsoZ * 0.8),
        elbowL: pt(elbowX, elbowY, torsoZ * 0.8),
        wristL: pt(wristX, wristY, torsoZ * 0.8),

        shoulderR: pt(-shoulderX, shoulderY, torsoZ * 0.8),
        elbowR: pt(-elbowX, elbowY, torsoZ * 0.8),
        wristR: pt(-wristX, wristY, torsoZ * 0.8),

        hipL: pt(legX * 0.88, minY + 0.240 * h, torsoZ),
        kneeL: pt(legX, minY + 0.138 * h, torsoZ),
        ankleL: pt(legX, minY + 0.052 * h, footLBand.count ? footLBand.cz - 0.015 * h : torsoZ),

        hipR: pt(-legX * 0.88, minY + 0.240 * h, torsoZ),
        kneeR: pt(-legX, minY + 0.138 * h, torsoZ),
        ankleR: pt(-legX, minY + 0.052 * h, footRBand.count ? footRBand.cz - 0.015 * h : torsoZ),
      }
    : {
        pelvis: pt(0, minY + 0.525 * h, torsoZ),
        spine1: pt(0, minY + 0.59 * h, torsoZ),
        spine3: pt(0, minY + 0.72 * h, torsoZ),
        neck: pt(0, minY + 0.825 * h, headZ),
        head: pt(0, minY + 0.895 * h, headZ),

        shoulderL: pt(shoulderX, shoulderY, torsoZ),
        elbowL: pt(elbowX, elbowY, torsoZ - 0.015 * h),
        wristL: pt(wristX, wristY, torsoZ + 0.01 * h),

        shoulderR: pt(-shoulderX, shoulderY, torsoZ),
        elbowR: pt(-elbowX, elbowY, torsoZ - 0.015 * h),
        wristR: pt(-wristX, wristY, torsoZ + 0.01 * h),

        hipL: pt(legX * 0.85, minY + 0.50 * h, torsoZ),
        kneeL: pt(legX, minY + 0.275 * h, torsoZ + 0.01 * h),
        ankleL: pt(legX, minY + 0.065 * h, footLBand.count ? footLBand.cz - 0.02 * h : torsoZ - 0.02 * h),

        hipR: pt(-legX * 0.85, minY + 0.50 * h, torsoZ),
        kneeR: pt(-legX, minY + 0.275 * h, torsoZ + 0.01 * h),
        ankleR: pt(-legX, minY + 0.065 * h, footRBand.count ? footRBand.cz - 0.02 * h : torsoZ - 0.02 * h),
      };

  return {
    height: h,
    minY,
    maxY,
    bounds: {
      width: maxX - minX,
      height: h,
      depth: maxZ - minZ,
    },
    poseType,
    isChibiSD,
    landmarks,
  };
}

// Distancia de un punto P al segmento AB
function pointSegmentDistance(px, py, pz, ax, ay, az, bx, by, bz) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const lenSq = abx * abx + aby * aby + abz * abz;
  if (lenSq < 1e-8) {
    const dx = px - ax;
    const dy = py - ay;
    const dz = pz - az;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / lenSq));
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// Construye un esqueleto estándar (mismos nombres que `model base-rigged.glb`)
// y convierte las mallas estáticas en SkinnedMesh con pesos anatómicos reales.
export function autoRigModel(sourceRoot, landmarksInput = null, options = {}) {
  const analysis = analyzeMeshAnatomy(sourceRoot);
  const L = landmarksInput || analysis.landmarks;
  const h = Math.max(analysis.height, 0.3);
  const rigidMode = options.skinningMode === 'rigid';
  const falloffSharpness = options.falloffSharpness ?? 12.0;

  const v3 = (arr, dx = 0, dy = 0, dz = 0) =>
    new THREE.Vector3((arr?.[0] ?? 0) + dx, (arr?.[1] ?? 0) + dy, (arr?.[2] ?? 0) + dz);

  const pelvisW = v3(L.pelvis);
  const spine1W = v3(L.spine1);
  const spine2W = pelvisW.clone().lerp(v3(L.spine3), 0.62);
  const spine3W = v3(L.spine3);
  const neckW = v3(L.neck);
  const headW = v3(L.head);
  const headLeafW = headW.clone().add(new THREE.Vector3(0, h * 0.08, 0));

  const shoulderLW = v3(L.shoulderL);
  const clavicleLW = spine3W.clone().lerp(shoulderLW, 0.35).setY(shoulderLW.y + h * 0.015);
  const elbowLW = v3(L.elbowL);
  const wristLW = v3(L.wristL);
  const handTipLW = wristLW.clone().add(
    wristLW.clone().sub(elbowLW).normalize().multiplyScalar(h * 0.075),
  );

  const shoulderRW = v3(L.shoulderR);
  const clavicleRW = spine3W.clone().lerp(shoulderRW, 0.35).setY(shoulderRW.y + h * 0.015);
  const elbowRW = v3(L.elbowR);
  const wristRW = v3(L.wristR);
  const handTipRW = wristRW.clone().add(
    wristRW.clone().sub(elbowRW).normalize().multiplyScalar(h * 0.075),
  );

  const hipLW = v3(L.hipL);
  const kneeLW = v3(L.kneeL);
  const ankleLW = v3(L.ankleL);
  const ballLW = ankleLW.clone().add(new THREE.Vector3(0, -Math.min(h * 0.04, Math.max(0.02, ankleLW.y - analysis.minY - 0.01)), h * 0.07));
  const ballLeafLW = ballLW.clone().add(new THREE.Vector3(0, 0, h * 0.05));

  const hipRW = v3(L.hipR);
  const kneeRW = v3(L.kneeR);
  const ankleRW = v3(L.ankleR);
  const ballRW = ankleRW.clone().add(new THREE.Vector3(0, -Math.min(h * 0.04, Math.max(0.02, ankleRW.y - analysis.minY - 0.01)), h * 0.07));
  const ballLeafRW = ballRW.clone().add(new THREE.Vector3(0, 0, h * 0.05));

  const rootW = new THREE.Vector3(0, analysis.minY, 0);

  // Construimos huesos con posición relativa a su padre
  const bones = [];
  const boneByName = new Map();
  const boneWorldMap = new Map();

  const addBone = (name, parentBone, worldPos) => {
    const bone = new THREE.Bone();
    bone.name = name;
    if (parentBone) {
      const pWorld = boneWorldMap.get(parentBone.name);
      bone.position.copy(worldPos).sub(pWorld);
      parentBone.add(bone);
    } else {
      bone.position.copy(worldPos);
    }
    boneWorldMap.set(name, worldPos.clone());
    boneByName.set(name, bone);
    bones.push(bone);
    return bone;
  };

  const bRoot = addBone('root', null, rootW);
  const bPelvis = addBone('pelvis', bRoot, pelvisW);
  const bSpine1 = addBone('spine_01', bPelvis, spine1W);
  const bSpine2 = addBone('spine_02', bSpine1, spine2W);
  const bSpine3 = addBone('spine_03', bSpine2, spine3W);
  const bNeck = addBone('neck_01', bSpine3, neckW);
  const bHead = addBone('head', bNeck, headW);
  addBone('head_leaf', bHead, headLeafW);

  const bClavL = addBone('clavicle_l', bSpine3, clavicleLW);
  const bUpperArmL = addBone('upperarm_l', bClavL, shoulderLW);
  const bLowerArmL = addBone('lowerarm_l', bUpperArmL, elbowLW);
  const bHandL = addBone('hand_l', bLowerArmL, wristLW);

  const bClavR = addBone('clavicle_r', bSpine3, clavicleRW);
  const bUpperArmR = addBone('upperarm_r', bClavR, shoulderRW);
  const bLowerArmR = addBone('lowerarm_r', bUpperArmR, elbowRW);
  const bHandR = addBone('hand_r', bLowerArmR, wristRW);

  const bThighL = addBone('thigh_l', bPelvis, hipLW);
  const bCalfL = addBone('calf_l', bThighL, kneeLW);
  const bFootL = addBone('foot_l', bCalfL, ankleLW);
  const bBallL = addBone('ball_l', bFootL, ballLW);
  addBone('ball_leaf_l', bBallL, ballLeafLW);

  const bThighR = addBone('thigh_r', bPelvis, hipRW);
  const bCalfR = addBone('calf_r', bThighR, kneeRW);
  const bFootR = addBone('foot_r', bCalfR, ankleRW);
  const bBallR = addBone('ball_r', bFootR, ballRW);
  addBone('ball_leaf_r', bBallR, ballLeafRW);

  // Cápsulas deformadoras para calcular pesos de vértice
  const boneIndexOf = new Map(bones.map((b, idx) => [b.name, idx]));
  const deformers = [
    { name: 'pelvis', a: hipLW.clone().lerp(hipRW, 0.5), b: spine1W, radius: h * 0.14, group: 'torso', side: 0 },
    { name: 'spine_01', a: spine1W, b: spine2W, radius: h * 0.13, group: 'torso', side: 0 },
    { name: 'spine_02', a: spine2W, b: spine3W, radius: h * 0.14, group: 'torso', side: 0 },
    { name: 'spine_03', a: spine3W, b: neckW, radius: h * 0.15, group: 'torso', side: 0 },
    { name: 'neck_01', a: neckW, b: headW, radius: h * 0.08, group: 'head', side: 0 },
    { name: 'head', a: headW, b: headLeafW, radius: h * 0.16, group: 'head', side: 0 },

    { name: 'clavicle_l', a: spine3W, b: shoulderLW, radius: h * 0.08, group: 'arm', side: 1 },
    { name: 'upperarm_l', a: shoulderLW, b: elbowLW, radius: h * 0.08, group: 'arm', side: 1 },
    { name: 'lowerarm_l', a: elbowLW, b: wristLW, radius: h * 0.065, group: 'arm', side: 1 },
    { name: 'hand_l', a: wristLW, b: handTipLW, radius: h * 0.065, group: 'arm', side: 1 },

    { name: 'clavicle_r', a: spine3W, b: shoulderRW, radius: h * 0.08, group: 'arm', side: -1 },
    { name: 'upperarm_r', a: shoulderRW, b: elbowRW, radius: h * 0.08, group: 'arm', side: -1 },
    { name: 'lowerarm_r', a: elbowRW, b: wristRW, radius: h * 0.065, group: 'arm', side: -1 },
    { name: 'hand_r', a: wristRW, b: handTipRW, radius: h * 0.065, group: 'arm', side: -1 },

    { name: 'thigh_l', a: hipLW, b: kneeLW, radius: h * 0.10, group: 'leg', side: 1 },
    { name: 'calf_l', a: kneeLW, b: ankleLW, radius: h * 0.08, group: 'leg', side: 1 },
    { name: 'foot_l', a: ankleLW, b: ballLW, radius: h * 0.075, group: 'leg', side: 1 },
    { name: 'ball_l', a: ballLW, b: ballLeafLW, radius: h * 0.065, group: 'leg', side: 1 },

    { name: 'thigh_r', a: hipRW, b: kneeRW, radius: h * 0.10, group: 'leg', side: -1 },
    { name: 'calf_r', a: kneeRW, b: ankleRW, radius: h * 0.08, group: 'leg', side: -1 },
    { name: 'foot_r', a: ankleRW, b: ballRW, radius: h * 0.075, group: 'leg', side: -1 },
    { name: 'ball_r', a: ballRW, b: ballLeafRW, radius: h * 0.065, group: 'leg', side: -1 },
  ].map((d) => ({ ...d, boneIndex: boneIndexOf.get(d.name) }));

  const shoulderWidthAvg = (Math.abs(shoulderLW.x) + Math.abs(shoulderRW.x)) * 0.5;
  const pelvisY = pelvisW.y;
  const neckY = neckW.y;
  const armMaxY = Math.max(shoulderLW.y, elbowLW.y, wristLW.y, shoulderRW.y, elbowRW.y, wristRW.y);
  const armMinY = Math.min(shoulderLW.y, elbowLW.y, wristLW.y, shoulderRW.y, elbowRW.y, wristRW.y);

  const computeVertexWeights = (vx, vy, vz) => {
    const scored = [];
    for (const d of deformers) {
      let dist = pointSegmentDistance(vx, vy, vz, d.a.x, d.a.y, d.a.z, d.b.x, d.b.y, d.b.z);

      // Aislamiento anatómico para evitar sangrado entre extremidades, cabeza y torso
      if (d.side !== 0) {
        if ((d.side > 0 && vx < -0.015 * h) || (d.side < 0 && vx > 0.015 * h)) {
          dist *= 6.0;
        }
      }
      if (d.group === 'leg' && vy > pelvisY + 0.03 * h) {
        dist += (vy - pelvisY) * 2.8;
      }
      if (d.group === 'arm') {
        if (vy < Math.min(pelvisY - 0.12 * h, armMinY - 0.11 * h)) {
          dist += (armMinY - vy) * 2.6;
        }
        // Todo lo que está por encima del cuello pertenece a la cabeza (incluso en cabezas SD anchas)
        if (vy > Math.max(neckY, armMaxY) + 0.025 * h) {
          dist += (vy - neckY) * 4.5;
        }
        // Dentro del tronco en altura de cintura/pecho, priorizar columna sobre brazos
        if (Math.abs(vx) < shoulderWidthAvg * 0.72 && vy < neckY && vy > pelvisY - 0.05 * h) {
          dist *= 2.4;
        }
      }
      if (d.group === 'torso') {
        if (Math.abs(vx) > shoulderWidthAvg * 1.1 && vy < neckY) {
          dist += (Math.abs(vx) - shoulderWidthAvg) * 1.8;
        }
        if (vy > neckY + 0.03 * h) {
          dist += (vy - neckY) * 4.0;
        }
      }
      if (d.group === 'head' && vy < neckY - 0.025 * h) {
        dist += (neckY - vy) * 3.2;
      }

      const normDist = dist / Math.max(d.radius, 0.01);
      const weight = Math.exp(-falloffSharpness * normDist * normDist) + 1e-6 / (1 + normDist * normDist * 10);
      scored.push({ boneIndex: d.boneIndex, weight, dist });
    }

    scored.sort((a, b) => b.weight - a.weight);
    const top = scored.slice(0, 4);
    let sum = 0;
    for (const t of top) sum += t.weight;
    const indices = [0, 0, 0, 0];
    const weights = [0, 0, 0, 0];
    for (let i = 0; i < top.length; i++) {
      indices[i] = top[i].boneIndex;
      weights[i] = sum > 0 ? top[i].weight / sum : (i === 0 ? 1 : 0);
    }
    return { indices, weights };
  };

  // Construimos nuevo grupo raíz limpio con Armature y SkinnedMeshes hermanos
  const riggedRoot = new THREE.Group();
  riggedRoot.name = sourceRoot.name ? `${sourceRoot.name}_rigged` : 'AutoRiggedCharacter';

  const armature = new THREE.Group();
  armature.name = 'Armature';
  armature.add(bRoot);
  riggedRoot.add(armature);

  sourceRoot.updateMatrixWorld(true);
  const srcRootInv = new THREE.Matrix4().copy(sourceRoot.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  const normalMat = new THREE.Matrix3();
  const tmpV = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  const skinnedMeshes = [];
  let meshCounter = 0;

  sourceRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;

    // Clonar geometría y hornear la transformación relativa al origen del personaje
    // usando nuevos Float32BufferAttribute para soportar mallas cuantizadas/intercaladas.
    const geom = obj.geometry.clone();
    relMat.multiplyMatrices(srcRootInv, obj.matrixWorld);
    normalMat.getNormalMatrix(relMat);

    const srcPos = geom.attributes.position;
    const srcNorm = geom.attributes.normal;
    const count = srcPos.count;

    const bakedPos = new Float32Array(count * 3);
    const bakedNorm = srcNorm ? new Float32Array(count * 3) : null;
    const skinIndices = new Uint16Array(count * 4);
    const skinWeights = new Float32Array(count * 4);

    let centroidX = 0;
    let centroidY = 0;
    let centroidZ = 0;

    for (let i = 0; i < count; i++) {
      tmpV.fromBufferAttribute(srcPos, i).applyMatrix4(relMat);
      bakedPos[i * 3] = tmpV.x;
      bakedPos[i * 3 + 1] = tmpV.y;
      bakedPos[i * 3 + 2] = tmpV.z;
      centroidX += tmpV.x;
      centroidY += tmpV.y;
      centroidZ += tmpV.z;
      if (srcNorm && bakedNorm) {
        tmpN.fromBufferAttribute(srcNorm, i).applyMatrix3(normalMat).normalize();
        bakedNorm[i * 3] = tmpN.x;
        bakedNorm[i * 3 + 1] = tmpN.y;
        bakedNorm[i * 3 + 2] = tmpN.z;
      }
    }
    const pos = new THREE.Float32BufferAttribute(bakedPos, 3);
    geom.setAttribute('position', pos);
    if (bakedNorm) {
      geom.setAttribute('normal', new THREE.Float32BufferAttribute(bakedNorm, 3));
    }
    geom.computeBoundingBox();
    geom.computeBoundingSphere();

    if (rigidMode && count > 0) {
      const cx = centroidX / count;
      const cy = centroidY / count;
      const cz = centroidZ / count;
      const { indices } = computeVertexWeights(cx, cy, cz);
      const bestIdx = indices[0];
      for (let i = 0; i < count; i++) {
        skinIndices[i * 4] = bestIdx;
        skinWeights[i * 4] = 1;
      }
    } else {
      for (let i = 0; i < count; i++) {
        const vx = bakedPos[i * 3];
        const vy = bakedPos[i * 3 + 1];
        const vz = bakedPos[i * 3 + 2];
        const { indices, weights } = computeVertexWeights(vx, vy, vz);
        for (let k = 0; k < 4; k++) {
          skinIndices[i * 4 + k] = indices[k];
          skinWeights[i * 4 + k] = weights[k];
        }
      }
    }

    geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

    const mat = Array.isArray(obj.material)
      ? obj.material.map((m) => m.clone())
      : obj.material?.clone() ?? new THREE.MeshStandardMaterial({ color: 0x9aa4b4, roughness: 0.7 });

    const skinned = new THREE.SkinnedMesh(geom, mat);
    skinned.name = obj.name || `mesh_${meshCounter}`;
    skinned.castShadow = true;
    skinned.receiveShadow = true;
    riggedRoot.add(skinned);
    skinnedMeshes.push(skinned);
    meshCounter++;
  });

  riggedRoot.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();

  const identity = new THREE.Matrix4();
  for (const sm of skinnedMeshes) {
    sm.bind(skeleton, identity);
  }

  return {
    root: riggedRoot,
    skeleton,
    bones,
    skinnedMeshes,
    analysis: { ...analysis, landmarks: L },
  };
}
