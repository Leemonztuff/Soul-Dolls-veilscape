import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { collectSkeletonBones, mapSkeletonBones, matchAnimationClips } from './BoneMapper.js';
import { applyAnimeCharacterShader, applyRampToonShader, enableOutlineLayer } from '../core/ToonShaders.js';
import {
  CAST_DURATION,
  broomFlight,
  castCurve,
  walkGait,
} from '../player/characterAnimation.js';

// Adaptador en tiempo de ejecución para que cualquier modelo GLB/GLTF/auto-rigged
// implemente el mismo contrato que `WizardModel` en Veilspire:
// - root, wandTip, broom
// - animate(dt, { mode, speed01, dodgeT, airV })
// - triggerCast(), setDetail(level), setPalette(palette), dispose()

const CHAR_X = new THREE.Vector3(1, 0, 0);
const CHAR_Y = new THREE.Vector3(0, 1, 0);
const CHAR_Z = new THREE.Vector3(0, 0, 1);

function makeBroomGroup() {
  const WOOD = new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 0.65 });
  const BIND = new THREE.MeshStandardMaterial({ color: 0x8a6a2e, roughness: 0.45, metalness: 0.5 });
  const STRAW = new THREE.MeshStandardMaterial({ color: 0xb98a44, roughness: 0.9 });
  const broom = new THREE.Group();
  broom.position.set(0, 0.72, 0.1);
  broom.visible = false;

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.052, 2.5, 8), WOOD);
  shaft.rotation.x = Math.PI / 2;
  shaft.position.z = 0.32;
  shaft.castShadow = true;
  broom.add(shaft);

  const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 0.42, 8), WOOD);
  nose.rotation.x = Math.PI / 2.55;
  nose.position.set(0, 0.09, 1.72);
  broom.add(nose);

  const bristles = new THREE.Mesh(new THREE.ConeGeometry(0.19, 0.72, 9), STRAW);
  bristles.rotation.x = Math.PI / 2;
  bristles.position.z = -1.22;
  bristles.castShadow = true;
  broom.add(bristles);

  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.11, 8), BIND);
  band.rotation.x = Math.PI / 2;
  band.position.z = -0.84;
  broom.add(band);

  return broom;
}

export class RiggedModelAdapter {
  constructor(sourceScene, options = {}) {
    const { bones: sourceBones } = collectSkeletonBones(sourceScene);
    this.hasSkeleton = sourceBones.length > 0;
    this.root = new THREE.Group();

    // SkeletonUtils.clone clona correctamente SkinnedMesh + Skeleton + huesos enlazados
    this.modelNode = this.hasSkeleton ? cloneSkinned(sourceScene) : sourceScene.clone(true);
    this.root.add(this.modelNode);

    this.clips = options.clips || [];
    this.clipMatch = matchAnimationClips(this.clips);
    this.explicitMapping = options.boneMap || null;
    this.slotId = options.slotId || 'player';
    this.useEmbeddedClips = options.useEmbeddedClips !== false && this.clips.length > 0;

    this._phase = 0;
    this._castTimer = 0;
    this._broomT = 0;
    this._detail = 2;
    this._casters = [];
    this._materials = [];
    this._baseColors = new Map();

    // Recolectar mallas y clonar materiales por instancia (sin duplicar texturas/geometrías)
    // para que el tinte de estado (fuego/hielo/túnica) y dispose() sean seguros por entidad.
    this.modelNode.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.isSkinnedMesh && this.slotId === 'player') {
        obj.frustumCulled = false;
      }
      if (obj.castShadow) this._casters.push(obj);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const instMats = mats.map((m) => (m ? m.clone() : m));
      obj.material = Array.isArray(obj.material) ? instMats : instMats[0];
      for (const m of instMats) {
        if (!m) continue;
        this._materials.push(m);
        if (m.color && !this._baseColors.has(m)) {
          this._baseColors.set(m, m.color.clone());
        }
      }
    });

    const isCharacterSlot =
      this.slotId === 'player'
      || this.slotId.startsWith('npc_')
      || this.slotId.startsWith('enemy_')
      || this.slotId.startsWith('boss_');
    if (isCharacterSlot) {
      applyAnimeCharacterShader(this.modelNode, {
        rimColor: this.slotId === 'boss_warden' ? 0x9cf7db : 0xe4f1ff,
        rimStrength: this.slotId === 'boss_warden' ? 0.28 : 0.22,
      });
      enableOutlineLayer(this.modelNode, true);
    } else {
      applyRampToonShader(this.modelNode);
    }

    // Preparar huesos y ejes locales invariantes a la pose de reposo
    this._rig = {};
    this._initRigSpace();

    // Punto de lanzamiento de hechizos (varita / mano derecha)
    this.wandTip = new THREE.Object3D();
    if (this._rig.handR?.bone) {
      this._rig.handR.bone.add(this.wandTip);
      this.wandTip.position.set(0, 0.08, 0.14);
    } else {
      this.root.add(this.wandTip);
      this.wandTip.position.set(-0.28, 1.15, 0.45);
    }

    if (options.broom) {
      this.broom = makeBroomGroup();
      if (this._rig.hips?.bone) {
        this.root.updateMatrixWorld(true);
        const hipsPos = new THREE.Vector3();
        this._rig.hips.bone.getWorldPosition(hipsPos);
        this.root.worldToLocal(hipsPos);
        this.broom.position.y = Math.max(0.28, hipsPos.y - 0.11);
        this.broom.position.z = hipsPos.z + 0.06;
      }
      this._broomRestY = this.broom.position.y;
      this.root.add(this.broom);
    }

    // Mezclador si el GLB ya trae AnimationClips válidos
    if (this.useEmbeddedClips) {
      this.mixer = new THREE.AnimationMixer(this.modelNode);
      this._actions = {};
      for (const clip of this.clips) {
        this._actions[clip.name] = this.mixer.clipAction(clip);
      }
      this._activeAction = null;
    }
  }

  _initRigSpace() {
    if (!this.hasSkeleton) return;
    const { bones } = collectSkeletonBones(this.modelNode);
    const detected = mapSkeletonBones(this.modelNode, this.explicitMapping);
    this.boneMapping = detected.mapping;

    this.root.updateMatrixWorld(true);
    const rootWorldQuat = new THREE.Quaternion();
    this.root.getWorldQuaternion(rootWorldQuat);
    const rootWorldInv = rootWorldQuat.clone().invert();

    const boneByName = new Map(bones.map((b) => [b.name, b]));
    const tmpQ = new THREE.Quaternion();
    const tmpP = new THREE.Quaternion();

    for (const [canonKey, boneName] of Object.entries(this.boneMapping)) {
      const bone = boneByName.get(boneName);
      if (!bone) continue;

      bone.getWorldQuaternion(tmpQ);
      // Orientación de reposo del hueso en espacio del personaje (this.root)
      const restWorldQuat = rootWorldInv.clone().multiply(tmpQ);
      const restWorldQuatInv = restWorldQuat.clone().invert();

      let parentRestWorldInv = new THREE.Quaternion();
      if (bone.parent) {
        bone.parent.getWorldQuaternion(tmpP);
        parentRestWorldInv = rootWorldInv.clone().multiply(tmpP).invert();
      }

      this._rig[canonKey] = {
        bone,
        restQuat: bone.quaternion.clone(),
        restPos: bone.position.clone(),
        axisX: CHAR_X.clone().applyQuaternion(restWorldQuatInv).normalize(),
        axisY: CHAR_Y.clone().applyQuaternion(restWorldQuatInv).normalize(),
        axisZ: CHAR_Z.clone().applyQuaternion(restWorldQuatInv).normalize(),
        parentAxisY: CHAR_Y.clone().applyQuaternion(parentRestWorldInv).normalize(),
        parentAxisZ: CHAR_Z.clone().applyQuaternion(parentRestWorldInv).normalize(),
      };
    }

    // Medir inclinación natural de reposo de los brazos (T-pose vs A-pose)
    this._armRestDropL = this._measureArmDrop('upperArmL', 'lowerArmL', 1);
    this._armRestDropR = this._measureArmDrop('upperArmR', 'lowerArmR', -1);

    // Estado suave de rotaciones por hueso para interpolar sin allocs excesivos
    this._poseAngles = {};
    this._dq = new THREE.Quaternion();
    this._dq2 = new THREE.Quaternion();
    this._dq3 = new THREE.Quaternion();
  }

  _measureArmDrop(upperKey, lowerKey, sideSign) {
    const upper = this._rig[upperKey]?.bone;
    const lower = this._rig[lowerKey]?.bone;
    if (!upper || !lower) return 1.05;
    const p1 = new THREE.Vector3();
    const p2 = new THREE.Vector3();
    upper.getWorldPosition(p1);
    lower.getWorldPosition(p2);
    const dir = p2.sub(p1);
    if (dir.lengthSq() < 1e-6) return 1.05;
    dir.normalize();
    // En reposo queremos que el brazo caiga ~22° separado del cuerpo (≈0.38 rad desde -Y)
    const downAngle = Math.acos(THREE.MathUtils.clamp(dir.dot(new THREE.Vector3(0, -1, 0)), -1, 1));
    const targetDownAngle = 0.34;
    const delta = Math.max(0, downAngle - targetDownAngle);
    return delta * sideSign; // +Z para lado izq (+X) baja el brazo, -Z para lado der (-X)
  }

  _dampVal(key, target, rate, dt) {
    const cur = this._poseAngles[key] ?? target;
    const next = THREE.MathUtils.lerp(cur, target, 1 - Math.exp(-rate * dt));
    this._poseAngles[key] = next;
    return next;
  }

  _applyCharEuler(canonKey, rx, ry, rz) {
    const entry = this._rig[canonKey];
    if (!entry) return;
    const { bone, restQuat, axisX, axisY, axisZ } = entry;
    bone.quaternion.copy(restQuat);
    if (Math.abs(ry) > 1e-4) {
      this._dq.setFromAxisAngle(axisY, ry);
      bone.quaternion.multiply(this._dq);
    }
    if (Math.abs(rx) > 1e-4) {
      this._dq2.setFromAxisAngle(axisX, rx);
      bone.quaternion.multiply(this._dq2);
    }
    if (Math.abs(rz) > 1e-4) {
      this._dq3.setFromAxisAngle(axisZ, rz);
      bone.quaternion.multiply(this._dq3);
    }
  }

  setDetail(level) {
    if (level === this._detail) return;
    this._detail = level;
    this.root.visible = level >= 0;
    if (level < 0) return;
    for (const m of this._casters) m.castShadow = level >= 1;
  }

  // Permite teñir suavemente o restaurar tintes de estados (ej. quemado/congelado)
  // sin destruir las texturas originales del arte hecho a mano.
  setPalette({ robe } = {}) {
    if (robe === undefined) return;
    const tint = new THREE.Color(robe);
    for (const m of this._materials) {
      const base = this._baseColors.get(m);
      if (!m.color || !base) continue;
      if (robe === 0xff7a3c) {
        m.color.copy(base).lerp(tint, 0.55);
      } else {
        m.color.copy(base);
      }
    }
  }

  triggerCast() {
    this._castTimer = CAST_DURATION;
  }

  _playClipForState(mode, speed01) {
    if (!this.mixer || !this._actions) return false;
    let wantedName = null;
    if (this._castTimer > 0 && this.clipMatch.cast) wantedName = this.clipMatch.cast;
    else if (mode === 'move' && speed01 > 0.65 && this.clipMatch.run) wantedName = this.clipMatch.run;
    else if (this.clipMatch[mode]) wantedName = this.clipMatch[mode];
    else if (mode === 'move' && this.clipMatch.idle) wantedName = this.clipMatch.idle;

    if (!wantedName || !this._actions[wantedName]) return false;
    const nextAction = this._actions[wantedName];
    if (this._activeAction !== nextAction) {
      nextAction.reset().fadeIn(0.18).play();
      if (this._activeAction) this._activeAction.fadeOut(0.18);
      this._activeAction = nextAction;
    }
    return true;
  }

  animate(dt, state = { mode: 'idle', speed01: 0 }) {
    const mode = state.mode || 'idle';
    const s = state.speed01 ?? 0;
    this._phase += dt * (4.2 + s * 8.2);
    const p = this._phase;
    if (this._castTimer > 0) this._castTimer = Math.max(0, this._castTimer - dt);
    const casting = this._castTimer > 0;

    // Escoba mágica durante vuelo
    if (this.broom) {
      const wantBroom = mode === 'fly' ? 1 : 0;
      this._broomT = THREE.MathUtils.lerp(this._broomT, wantBroom, 1 - Math.exp(-14 * dt));
      this.broom.visible = this._broomT > 0.03;
      if (this.broom.visible) this.broom.scale.setScalar(this._broomT);
    }

    // Si hay clips embebidos y coincide con el estado, usar AnimationMixer
    if (this.mixer && this._playClipForState(mode, s)) {
      this.mixer.update(dt);
      return;
    }

    // Si el modelo NO tiene esqueleto (por ej. un wisp o prop flotante), animar el nodo suavemente
    if (!this.hasSkeleton) {
      if (mode === 'move' || mode === 'idle') {
        this.modelNode.position.y = Math.sin(p * 0.85) * (0.03 + s * 0.05);
        this.modelNode.rotation.x = THREE.MathUtils.lerp(this.modelNode.rotation.x, s * 0.14, 1 - Math.exp(-8 * dt));
        this.modelNode.rotation.z = Math.sin(p) * 0.05 * s;
      } else if (mode === 'air' || mode === 'fly') {
        this.modelNode.rotation.x = THREE.MathUtils.lerp(this.modelNode.rotation.x, 0.25, 1 - Math.exp(-6 * dt));
      } else if (mode === 'dodge') {
        this.modelNode.rotation.x = (state.dodgeT ?? 0) * Math.PI * 2;
      }
      if (casting) {
        const pulse = 1 + castCurve(1 - this._castTimer / CAST_DURATION).thrust * 0.18;
        this.modelNode.scale.setScalar(pulse);
      } else {
        this.modelNode.scale.setScalar(1);
      }
      return;
    }

    // Animación procedural esquelética invariante a la pose de reposo
    const d = (k, tgt, rate = 12) => this._dampVal(k, tgt, rate, dt);

    let hipY = 0;
    let hipRx = 0;
    let hipRy = 0;
    let spineRx = 0;
    let spineRy = 0;
    let neckRx = 0;
    let spineRz = 0;
    let legLRx = 0;
    let legRRx = 0;
    let kneeLRx = 0;
    let kneeRRx = 0;
    let legLRz = 0;
    let legRRz = 0;
    let armLRx = 0;
    let armRRx = 0;
    let armLRz = -this._armRestDropL;
    let armRRz = -this._armRestDropR;
    let elbowLRx = -0.18;
    let elbowRRx = -0.18;

    if (mode === 'move' || mode === 'idle') {
      const moving = mode === 'move' && s > 0.03;
      const gait = walkGait(p, moving ? s : 0);
      const idleBreath = moving ? 0 : Math.sin(p * 0.45);

      hipY = d('hipY', gait.bounce - s * 0.02, 14);
      hipRx = d('hipRx', gait.hipPitch, 10);
      hipRy = d('hipRy', moving ? gait.hipYaw : 0, 12);
      spineRx = d('spineRx', moving ? gait.torsoPitch : idleBreath * 0.025, 8);
      spineRy = d('spineRy', moving ? gait.hipYaw * 0.55 : idleBreath * 0.02, 10);
      spineRz = d('spineRz', moving ? gait.torsoTilt : Math.sin(p * 0.45) * 0.015, 10);

      legLRx = d('legLRx', moving ? gait.legL : 0, 16);
      legRRx = d('legRRx', moving ? gait.legR : 0, 16);
      kneeLRx = d('kneeLRx', moving ? gait.kneeL : 0.04, 16);
      kneeRRx = d('kneeRRx', moving ? gait.kneeR : 0.04, 16);

      armLRx = d('armLRx', moving ? gait.armL : 0, 14);
      armRRx = d('armRRx', moving ? gait.armR : 0, 14);
      armLRz = d('armLRz', -this._armRestDropL + 0.08, 10);
      armRRz = d('armRRz', -this._armRestDropR - 0.08, 10);
      elbowLRx = d('elbowLRx', moving ? gait.elbowL : -0.22, 12);
      elbowRRx = d('elbowRRx', moving ? gait.elbowR : -0.22, 12);
    } else if (mode === 'air') {
      const rising = (state.airV ?? 0) > 0;
      hipY = d('hipY', 0, 10);
      hipRx = d('hipRx', rising ? -0.1 : 0.1, 8);
      legLRx = d('legLRx', rising ? -0.45 : -0.18, 8);
      legRRx = d('legRRx', rising ? 0.25 : -0.35, 8);
      kneeLRx = d('kneeLRx', 0.75, 8);
      kneeRRx = d('kneeRRx', 0.55, 8);
      armLRx = d('armLRx', -1.45, 7);
      armRRx = d('armRRx', -1.45, 7);
      armLRz = d('armLRz', -this._armRestDropL + 0.4, 7);
      armRRz = d('armRRz', -this._armRestDropR - 0.4, 7);
    } else if (mode === 'sit') {
      hipY = d('hipY', -0.26, 8);
      spineRx = d('spineRx', Math.sin(p * 0.35) * 0.03, 8);
      legLRx = d('legLRx', -1.45, 8);
      legRRx = d('legRRx', -1.45, 8);
      kneeLRx = d('kneeLRx', 1.45, 8);
      kneeRRx = d('kneeRRx', 1.45, 8);
      armLRx = d('armLRx', -0.75, 7);
      armRRx = d('armRRx', -0.75, 7);
      elbowLRx = d('elbowLRx', -0.65, 7);
      elbowRRx = d('elbowRRx', -0.65, 7);
    } else if (mode === 'climb') {
      const reach = Math.sin(p * 1.2) * (s || 0);
      hipRx = d('hipRx', -0.1, 8);
      armLRx = d('armLRx', -2.1 + reach * 0.5, 9);
      armRRx = d('armRRx', -2.1 - reach * 0.5, 9);
      legLRx = d('legLRx', -0.55 - reach * 0.35, 9);
      legRRx = d('legRRx', -0.55 + reach * 0.35, 9);
      kneeLRx = d('kneeLRx', 0.85, 8);
      kneeRRx = d('kneeRRx', 0.85, 8);
    } else if (mode === 'fly') {
      const fly = broomFlight(p, s, state.airV ?? 0);
      hipY = d('hipY', fly.hipY + fly.hover, 6);
      hipRx = d('hipRx', fly.hipPitch, 6);
      neckRx = d('neckRx', fly.neckPitch, 6);
      armLRx = d('armLRx', fly.armL, 7);
      armRRx = d('armRRx', fly.armR, 7);
      armLRz = d('armLRz', -this._armRestDropL + fly.armOutL, 7);
      armRRz = d('armRRz', -this._armRestDropR - fly.armOutR, 7);
      elbowLRx = d('elbowLRx', fly.elbowL, 7);
      elbowRRx = d('elbowRRx', fly.elbowR, 7);
      legLRx = d('legLRx', fly.thighL, 6);
      legRRx = d('legRRx', fly.thighR, 6);
      legLRz = d('legLRz', fly.thighOutL, 6);
      legRRz = d('legRRz', fly.thighOutR, 6);
      kneeLRx = d('kneeLRx', fly.kneeL, 6);
      kneeRRx = d('kneeRRx', fly.kneeR, 6);

      if (this.broom) {
        // The broom stays closer to level than the rider; climbing tips the
        // nose up and diving drops it instead of pitching the whole rig down.
        this.broom.rotation.x = d('broomRx', fly.broomPitch, 5);
        this.broom.position.y = d('broomY', this._broomRestY + fly.broomLift, 5);
      }
    } else if (mode === 'swim') {
      const stroke = Math.sin(p * 0.9);
      hipY = d('hipY', -0.35, 8);
      hipRx = d('hipRx', 1.2, 6);
      neckRx = d('neckRx', -0.85, 6);
      armLRx = d('armLRx', -1.5 + stroke * 0.85, 8);
      armRRx = d('armRRx', -1.5 - stroke * 0.85, 8);
      legLRx = d('legLRx', Math.sin(p * 1.5) * 0.35, 10);
      legRRx = d('legRRx', -Math.sin(p * 1.5) * 0.35, 10);
      kneeLRx = d('kneeLRx', 0.3, 8);
      kneeRRx = d('kneeRRx', 0.3, 8);
    } else if (mode === 'dodge') {
      const t = state.dodgeT ?? 0;
      hipRx = t * Math.PI * 2;
      legLRx = -1.1;
      legRRx = -1.1;
      kneeLRx = 1.8;
      kneeRRx = 1.8;
      armLRx = -0.8;
      armRRx = -0.8;
    }

    if (casting) {
      const cast = castCurve(1 - this._castTimer / CAST_DURATION);
      const thrust = cast.thrust;
      // Snap back, then drive the wand through the cast faster than before.
      armRRx = -1.35 * thrust - 0.1 - cast.windup * 0.35;
      armRRz = -this._armRestDropR - 0.12 * thrust;
      elbowRRx = -0.12 * thrust - 0.1;
      spineRy -= 0.22 * thrust;
      spineRx -= 0.05 * thrust;
      // Left hand closes on the wind-up and opens on release.
      armLRx = -0.35 - cast.windup * 0.4 + thrust * 0.12;
      elbowLRx = -0.55 - cast.windup * 0.2;
    }

    // Aplicar desplazamiento vertical de pelvis a lo largo de +Y del personaje
    const hips = this._rig.hips;
    if (hips) {
      hips.bone.position.copy(hips.restPos).addScaledVector(hips.parentAxisY, hipY);
      this._applyCharEuler('hips', hipRx, hipRy, 0);
    }

    this._applyCharEuler('spine1', spineRx * 0.35, spineRy * 0.35, spineRz * 0.4);
    this._applyCharEuler('spine2', spineRx * 0.35, spineRy * 0.35, spineRz * 0.4);
    this._applyCharEuler('chest', spineRx * 0.45, spineRy * 0.45, spineRz * 0.55);
    this._applyCharEuler('neck', neckRx * 0.6, 0, 0);
    this._applyCharEuler('head', neckRx * 0.4, 0, 0);

    this._applyCharEuler('thighL', legLRx, 0, legLRz);
    this._applyCharEuler('calfL', kneeLRx, 0, 0);
    this._applyCharEuler('thighR', legRRx, 0, legRRz);
    this._applyCharEuler('calfR', kneeRRx, 0, 0);

    this._applyCharEuler('upperArmL', armLRx, 0, armLRz);
    this._applyCharEuler('lowerArmL', elbowLRx, 0, 0);
    this._applyCharEuler('upperArmR', armRRx, 0, armRRz);
    this._applyCharEuler('lowerArmR', elbowRRx, 0, 0);
  }

  dispose() {
    this.mixer?.stopAllAction();
    for (const m of this._materials) {
      m?.dispose?.();
    }
    this._materials.length = 0;
    this._baseColors.clear();
    if (this.broom) {
      this.broom.traverse((obj) => {
        if (!obj.isMesh) return;
        obj.geometry?.dispose?.();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) m?.dispose?.();
      });
    }
  }
}

// Hornea clips AnimationClip (Idle, Walk, Run, Cast) muestreando el propio adaptador
// para que los .GLB exportados incluyan animaciones reales reproducibles en cualquier visor.
export function bakeProceduralClips(sourceScene, boneMap = null) {
  const { bones } = collectSkeletonBones(sourceScene);
  if (bones.length === 0) return [];

  const tempAdapter = new RiggedModelAdapter(sourceScene, {
    boneMap,
    useEmbeddedClips: false,
  });
  const trackedEntries = Object.values(tempAdapter._rig || {});
  if (trackedEntries.length === 0) {
    tempAdapter.dispose();
    return [];
  }

  const buildClip = (name, duration, sampleRate, driveFn) => {
    const times = [];
    const steps = Math.max(8, Math.round(duration * sampleRate));
    for (let i = 0; i <= steps; i++) times.push((i / steps) * duration);

    const quatData = new Map();
    for (const entry of trackedEntries) {
      quatData.set(entry.bone.name, []);
    }

    const dt = duration / steps;
    for (let i = 0; i <= steps; i++) {
      driveFn(tempAdapter, i, dt);
      for (const entry of trackedEntries) {
        const q = entry.bone.quaternion;
        quatData.get(entry.bone.name).push(q.x, q.y, q.z, q.w);
      }
    }

    const tracks = [];
    for (const [boneName, values] of quatData.entries()) {
      tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, values));
    }
    const clip = new THREE.AnimationClip(name, duration, tracks);
    clip.optimize();
    return clip;
  };

  const idleClip = buildClip('Idle', 2.0, 15, (a, i, dt) => {
    if (i === 0) a.animate(0.01, { mode: 'idle', speed01: 0 });
    else a.animate(dt, { mode: 'idle', speed01: 0 });
  });
  const walkClip = buildClip('Walk', 1.2, 20, (a, i, dt) => {
    a.animate(i === 0 ? 0.01 : dt, { mode: 'move', speed01: 0.45 });
  });
  const runClip = buildClip('Run', 0.8, 24, (a, i, dt) => {
    a.animate(i === 0 ? 0.01 : dt, { mode: 'move', speed01: 1.0 });
  });
  const castClip = buildClip('Cast', 0.45, 24, (a, i, dt) => {
    if (i === 0) a.triggerCast();
    a.animate(dt, { mode: 'idle', speed01: 0 });
  });

  tempAdapter.dispose();
  return [idleClip, walkClip, runClip, castClip];
}
