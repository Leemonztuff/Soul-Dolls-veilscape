import * as THREE from 'three';

// Huesos canónicos alineados con `model base-rigged.glb` (convención Unreal / Mannequin)
export const CANONICAL_BONES = Object.freeze([
  { key: 'root', label: 'Raíz (Root)', required: false },
  { key: 'hips', label: 'Pelvis / Caderas', required: true },
  { key: 'spine1', label: 'Columna 1', required: false },
  { key: 'spine2', label: 'Columna 2', required: false },
  { key: 'chest', label: 'Pecho / Columna 3', required: false },
  { key: 'neck', label: 'Cuello', required: false },
  { key: 'head', label: 'Cabeza', required: true },
  { key: 'clavicleL', label: 'Clavícula Izq.', required: false },
  { key: 'upperArmL', label: 'Brazo Sup. Izq.', required: true },
  { key: 'lowerArmL', label: 'Antebrazo Izq.', required: true },
  { key: 'handL', label: 'Mano Izq.', required: false },
  { key: 'clavicleR', label: 'Clavícula Der.', required: false },
  { key: 'upperArmR', label: 'Brazo Sup. Der.', required: true },
  { key: 'lowerArmR', label: 'Antebrazo Der.', required: true },
  { key: 'handR', label: 'Mano Der.', required: false },
  { key: 'thighL', label: 'Muslo Izq.', required: true },
  { key: 'calfL', label: 'Pantorrilla Izq.', required: true },
  { key: 'footL', label: 'Pie Izq.', required: false },
  { key: 'toeL', label: 'Punta Pie Izq.', required: false },
  { key: 'thighR', label: 'Muslo Der.', required: true },
  { key: 'calfR', label: 'Pantorrilla Der.', required: true },
  { key: 'footR', label: 'Pie Der.', required: false },
  { key: 'toeR', label: 'Punta Pie Der.', required: false },
]);

function normalizeBoneName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^(mixamorig|bip01|bip001|def-|org-|mch-|jnt_|bone_|char_)/i, '')
    .replace(/[^a-z0-9]/g, '');
}

function detectSide(name) {
  const s = String(name || '').toLowerCase();
  if (/(^|[._\-\s])(l|left|izq)($|[._\-\s0-9])/.test(s) || /left/.test(s) || /_l$/.test(s) || /\.l$/.test(s)) {
    return 'L';
  }
  if (/(^|[._\-\s])(r|right|der)($|[._\-\s0-9])/.test(s) || /right/.test(s) || /_r$/.test(s) || /\.r$/.test(s)) {
    return 'R';
  }
  return null;
}

const EXACT_ALIASES = {
  root: ['root', 'armatureroot', 'master'],
  hips: ['pelvis', 'hips', 'hip', 'cog', 'mixamorighips', 'rootmotion'],
  spine1: ['spine01', 'spine1', 'spine', 'abdomen', 'waist', 'lowerback'],
  spine2: ['spine02', 'spine2', 'middleback', 'torso'],
  chest: ['spine03', 'spine3', 'chest', 'upperchest', 'ribcage', 'thorax'],
  neck: ['neck01', 'neck1', 'neck'],
  head: ['head', 'skull', 'cranium'],
  clavicleL: ['claviclel', 'leftshoulder', 'shoulderl', 'clavicleleft'],
  upperArmL: ['upperarml', 'leftarm', 'leftupperarm', 'armupperl', 'arml'],
  lowerArmL: ['lowerarml', 'leftforearm', 'leftlowerarm', 'forearml', 'elbowl'],
  handL: ['handl', 'lefthand', 'wristl'],
  clavicleR: ['clavicler', 'rightshoulder', 'shoulderr', 'clavicleright'],
  upperArmR: ['upperarmr', 'rightarm', 'rightupperarm', 'armupperr', 'armr'],
  lowerArmR: ['lowerarmr', 'rightforearm', 'rightlowerarm', 'forearmr', 'elbowr'],
  handR: ['handr', 'righthand', 'wristr'],
  thighL: ['thighl', 'leftupleg', 'leftthigh', 'upperlegl', 'uplegl', 'hipl'],
  calfL: ['calfl', 'leftleg', 'leftlowerleg', 'shinl', 'kneel', 'lowerlegl'],
  footL: ['footl', 'leftfoot', 'anklel'],
  toeL: ['balll', 'toel', 'lefttoebase', 'toebasel', 'lefttoe'],
  thighR: ['thighr', 'rightupleg', 'rightthigh', 'upperlegr', 'uplegr', 'hipr'],
  calfR: ['calfr', 'rightleg', 'rightlowerleg', 'shinr', 'kneer', 'lowerlegr'],
  footR: ['footr', 'rightfoot', 'ankler'],
  toeR: ['ballr', 'toer', 'righttoebase', 'toebaser', 'righttoe'],
};

// Recolecta todos los huesos reales (SkinnedMesh skeletons o jerarquía Bone)
export function collectSkeletonBones(root) {
  const seen = new Set();
  const bones = [];
  const skinnedMeshes = [];

  root.traverse((obj) => {
    if (obj.isSkinnedMesh) {
      skinnedMeshes.push(obj);
      if (obj.skeleton?.bones) {
        for (const b of obj.skeleton.bones) {
          if (b && !seen.has(b)) {
            seen.add(b);
            bones.push(b);
          }
        }
      }
    }
  });

  if (bones.length === 0) {
    root.traverse((obj) => {
      if (obj.isBone && !seen.has(obj)) {
        seen.add(obj);
        bones.push(obj);
      }
    });
  }

  return { bones, skinnedMeshes };
}

export function detectRigStandard(bones) {
  const names = bones.map((b) => b.name.toLowerCase());
  if (names.some((n) => n.startsWith('mixamorig'))) return 'Mixamo Humanoid';
  if (names.includes('pelvis') && names.includes('upperarm_l') && names.includes('calf_l')) {
    return 'Veilspire / UE Mannequin';
  }
  if (names.some((n) => n.includes('.l') || n.includes('.r')) && names.some((n) => n.includes('thigh'))) {
    return 'Blender Rigify / Humanoid';
  }
  if (names.some((n) => n.includes('j_bip_'))) return 'VRM Humanoid';
  return bones.length > 0 ? 'Esqueleto personalizado' : 'Sin rig';
}

export function mapSkeletonBones(root, explicitOverrides = null) {
  const { bones, skinnedMeshes } = collectSkeletonBones(root);
  const mapping = {};
  const used = new Set();

  if (explicitOverrides) {
    for (const [canonKey, boneName] of Object.entries(explicitOverrides)) {
      if (!boneName) continue;
      const match = bones.find((b) => b.name === boneName);
      if (match) {
        mapping[canonKey] = match.name;
        used.add(match);
      }
    }
  }

  // 1) Coincidencia exacta/alias por nombre
  for (const { key } of CANONICAL_BONES) {
    if (mapping[key]) continue;
    const aliases = EXACT_ALIASES[key] || [];
    for (const alias of aliases) {
      const found = bones.find((b) => !used.has(b) && normalizeBoneName(b.name) === alias);
      if (found) {
        mapping[key] = found.name;
        used.add(found);
        break;
      }
    }
  }

  // 2) Coincidencia difusa por palabras clave + lateralidad
  const fuzzyRules = [
    { key: 'hips', side: null, re: /pelvis|hips|hip_center|cog/i },
    { key: 'chest', side: null, re: /chest|rib|spine_?0?3|upper_?torso/i },
    { key: 'spine2', side: null, re: /spine_?0?2|mid_?spine/i },
    { key: 'spine1', side: null, re: /spine/i },
    { key: 'neck', side: null, re: /neck/i },
    { key: 'head', side: null, re: /head(?!_?leaf)|skull/i },
    { key: 'clavicleL', side: 'L', re: /clav|collar|shoulder/i },
    { key: 'clavicleR', side: 'R', re: /clav|collar|shoulder/i },
    { key: 'upperArmL', side: 'L', re: /upper_?arm|arm(?!ature)|bicep/i },
    { key: 'upperArmR', side: 'R', re: /upper_?arm|arm(?!ature)|bicep/i },
    { key: 'lowerArmL', side: 'L', re: /lower_?arm|forearm|elbow/i },
    { key: 'lowerArmR', side: 'R', re: /lower_?arm|forearm|elbow/i },
    { key: 'handL', side: 'L', re: /hand|wrist|palm/i },
    { key: 'handR', side: 'R', re: /hand|wrist|palm/i },
    { key: 'thighL', side: 'L', re: /thigh|upleg|upper_?leg|femur/i },
    { key: 'thighR', side: 'R', re: /thigh|upleg|upper_?leg|femur/i },
    { key: 'calfL', side: 'L', re: /calf|shin|lower_?leg|knee/i },
    { key: 'calfR', side: 'R', re: /calf|shin|lower_?leg|knee/i },
    { key: 'footL', side: 'L', re: /foot|ankle/i },
    { key: 'footR', side: 'R', re: /foot|ankle/i },
    { key: 'toeL', side: 'L', re: /ball(?!_leaf)|toe(?!_leaf)/i },
    { key: 'toeR', side: 'R', re: /ball(?!_leaf)|toe(?!_leaf)/i },
  ];

  for (const rule of fuzzyRules) {
    if (mapping[rule.key]) continue;
    const found = bones.find((b) => {
      if (used.has(b)) return false;
      if (/leaf|end|nub|finger|index|middle|pinky|ring|thumb/i.test(b.name)) return false;
      if (rule.side && detectSide(b.name) !== rule.side) return false;
      return rule.re.test(b.name);
    });
    if (found) {
      mapping[rule.key] = found.name;
      used.add(found);
    }
  }

  // 3) Respaldo espacial si faltan huesos críticos y el esqueleto tiene suficientes nodos
  if (bones.length >= 10 && (!mapping.hips || !mapping.head)) {
    root.updateMatrixWorld(true);
    const wp = new THREE.Vector3();
    const box = new THREE.Box3().setFromObject(root);
    const minY = box.min.y;
    const height = Math.max(box.max.y - box.min.y, 0.01);
    const candidates = bones
      .filter((b) => !used.has(b) && !/leaf|finger|thumb|index|middle|ring|pinky/i.test(b.name))
      .map((b) => {
        b.getWorldPosition(wp);
        return {
          bone: b,
          x: wp.x,
          yNorm: (wp.y - minY) / height,
          z: wp.z,
        };
      });

    const pickNearest = (yTarget, xMin, xMax) => {
      let best = null;
      let bestScore = Infinity;
      for (const c of candidates) {
        if (used.has(c.bone)) continue;
        if (c.x < xMin || c.x > xMax) continue;
        const score = Math.abs(c.yNorm - yTarget) * 3 + Math.abs(c.x) * 0.4;
        if (score < bestScore) {
          bestScore = score;
          best = c.bone;
        }
      }
      return best;
    };

    if (!mapping.hips) {
      const b = pickNearest(0.5, -0.15 * height, 0.15 * height);
      if (b) { mapping.hips = b.name; used.add(b); }
    }
    if (!mapping.head) {
      const b = pickNearest(0.86, -0.15 * height, 0.15 * height);
      if (b) { mapping.head = b.name; used.add(b); }
    }
  }

  const requiredKeys = CANONICAL_BONES.filter((c) => c.required).map((c) => c.key);
  const matchedRequired = requiredKeys.filter((k) => Boolean(mapping[k])).length;

  return {
    hasRig: bones.length > 0 && skinnedMeshes.length > 0,
    boneCount: bones.length,
    skinnedMeshCount: skinnedMeshes.length,
    rigStandard: detectRigStandard(bones),
    boneNames: bones.map((b) => b.name),
    mapping,
    coverage: requiredKeys.length ? matchedRequired / requiredKeys.length : 0,
  };
}

export function matchAnimationClips(clips = []) {
  const byState = {};
  const patterns = {
    idle: /\b(idle|stand|breath|wait|rest)\b/i,
    move: /\b(walk|run|jog|sprint|locomotion|move)\b/i,
    run: /\b(run|sprint|dash|jog)\b/i,
    cast: /\b(cast|attack|spell|magic|slash|punch|throw|shoot)\b/i,
    air: /\b(jump|fall|air|leap)\b/i,
    sit: /\b(sit|seat|chair)\b/i,
    fly: /\b(fly|glide|hover|broom)\b/i,
    swim: /\b(swim|paddle)\b/i,
    dodge: /\b(dodge|roll|evade)\b/i,
  };
  for (const [state, re] of Object.entries(patterns)) {
    const found = clips.find((c) => re.test(c.name));
    if (found) byState[state] = found.name;
  }
  return byState;
}
