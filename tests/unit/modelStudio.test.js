import '../setup-localstorage.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  parseModelBuffer,
  inspectModelStats,
  configureParsedModel,
  exportConfiguredGLB,
} from '../../src/studio/ModelAutoConfigurator.js';
import { RiggedModelAdapter } from '../../src/studio/RiggedModelAdapter.js';
import { ModelStore } from '../../src/studio/ModelStore.js';
import { analyzeMeshAnatomy } from '../../src/studio/AutoRigger.js';
import { BUILDING_URLS, normalizeBuildingScene } from '../../src/world/BuildingAssets.js';
import { DEFAULT_PLAYER_MODEL_URL } from '../../src/player/PlayerAssets.js';
import { BILLBOARD_PATHS, resolveBillboardUrl } from '../../src/world/Billboards.js';
import { Settlements } from '../../src/world/Settlements.js';
import {
  BiomeLandmarks,
  FORK_WATCHTOWER,
  ARCANE_WATCHTOWER,
  SUNKEN_WATCHTOWER,
  HERMIT_OVERLOOK,
} from '../../src/world/BiomeLandmarks.js';
import { canPlaceTreeAt } from '../../src/world/Vegetation.js';

// Mínimos shims para que GLTFLoader y GLTFExporter funcionen en Node.js headless
// cuando el GLB incluye texturas embebidas (como model base-rigged.glb).
if (typeof globalThis.self === 'undefined') {
  globalThis.self = globalThis;
}
if (typeof globalThis.createImageBitmap === 'undefined') {
  globalThis.createImageBitmap = async () => ({
    width: 4,
    height: 4,
    close() {},
  });
}
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class MockFileReader {
    async readAsArrayBuffer(blob) {
      this.result = await blob.arrayBuffer();
      this.onloadend?.({ target: this });
      this.onload?.({ target: this });
    }
    async readAsDataURL(blob) {
      const ab = await blob.arrayBuffer();
      const b64 = Buffer.from(ab).toString('base64');
      this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
      this.onloadend?.({ target: this });
      this.onload?.({ target: this });
    }
  };
}
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    createElementNS: () => ({
      addEventListener() {},
      removeEventListener() {},
      style: {},
    }),
    createElement: () => ({
      width: 4,
      height: 4,
      getContext: () => ({
        drawImage() {},
        getImageData: () => ({ data: new Uint8ClampedArray(64) }),
      }),
      toBlob: (cb) => cb(new Blob([new Uint8Array(8)], { type: 'image/png' })),
    }),
  };
}

function buildUnriggedHumanoid() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x6b7c93 });

  const addBox = (w, h, d, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    g.add(m);
  };

  // Figura humanoide centrada en Y=0 (pies en -1.0, cabeza en +1.0) mirando +Z
  addBox(0.18, 0.88, 0.18, 0.16, -0.56, 0); // pierna izq
  addBox(0.18, 0.88, 0.18, -0.16, -0.56, 0); // pierna der
  addBox(0.46, 0.68, 0.24, 0, 0.22, 0); // torso
  addBox(0.28, 0.30, 0.28, 0, 0.74, 0); // cabeza
  addBox(0.62, 0.14, 0.14, 0.56, 0.44, 0); // brazo izq T-pose
  addBox(0.62, 0.14, 0.14, -0.56, 0.44, 0); // brazo der T-pose
  return g;
}

function assertSkinnedBoundingSafe(root) {
  root.updateMatrixWorld(true);
  let count = 0;
  root.traverse((obj) => {
    if (!obj.isSkinnedMesh) return;
    count++;
    assert.ok(obj.skeleton, 'SkinnedMesh must have skeleton');
    assert.ok(obj.skeleton.bones.length > 0, 'skeleton must have bones');
    assert.ok(obj.skeleton.bones.every((b) => b && b.isBone), 'every bone in skeleton.bones must be defined');
    obj.computeBoundingSphere();
    assert.ok(Number.isFinite(obj.boundingSphere.radius) && obj.boundingSphere.radius > 0);
    obj.computeBoundingBox();
    assert.ok(!obj.boundingBox.isEmpty());
  });
  return count;
}

describe('Veilspire 3D Model Studio pipeline', () => {
  it('loads and configures model base-rigged.glb with normalized height, ground pivot, bone map and animations', async () => {
    const filePath = path.resolve(process.cwd(), 'public/assets/3d/characters/model-base-rigged.glb');
    const buf = fs.readFileSync(filePath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

    const parsed = await parseModelBuffer(ab, 'model base-rigged.glb');
    const stats = inspectModelStats(parsed.scene, parsed.animations);

    assert.equal(stats.hasRig, true);
    assert.equal(stats.boneCount, 66);
    assert.ok(stats.rigCoverage > 0.9, `expected high bone coverage, got ${stats.rigCoverage}`);
    assert.equal(stats.rigStandard, 'Veilspire / UE Mannequin');

    const configured = configureParsedModel(parsed, { slotId: 'player' });
    assert.equal(configured.autoRigged, false);
    assert.ok(
      Math.abs(configured.stats.normalizedMinY) <= 0.02,
      `expected ground pivot Y≈0, got ${configured.stats.normalizedMinY}`,
    );
    assert.ok(
      Math.abs(configured.stats.normalizedSize.y - 1.75) <= 0.05,
      `expected player height ≈1.75, got ${configured.stats.normalizedSize.y}`,
    );

    const adapter = new RiggedModelAdapter(configured.root, {
      clips: configured.clips,
      boneMap: configured.boneMap,
      slotId: 'player',
      broom: true,
    });
    assert.ok(adapter.wandTip, 'adapter must expose wandTip anchor');
    assert.ok(adapter.broom, 'player adapter must expose broom mount');

    const armBone = adapter._rig.upperArmL?.bone;
    assert.ok(armBone, 'upperArmL bone should be resolved');
    const qBefore = armBone.quaternion.clone();

    adapter.triggerCast();
    for (let i = 0; i < 20; i++) {
      adapter.animate(1 / 60, { mode: 'move', speed01: 0.9 });
    }

    assert.ok(assertSkinnedBoundingSafe(configured.root) > 0, 'configured root SkinnedMeshes must compute bounding sphere');
    assert.ok(assertSkinnedBoundingSafe(adapter.root) > 0, 'adapter root SkinnedMeshes must compute bounding sphere');

    const qAfter = armBone.quaternion;
    assert.ok(!Number.isNaN(qAfter.x) && !Number.isNaN(qAfter.w), 'bone quaternion must stay finite');
    assert.ok(qBefore.angleTo(qAfter) > 0.01, 'procedural animation should drive rigged bones');
    adapter.dispose();
  });

  it('auto-rigs an unrigged humanoid mesh, normalizes weights, animates and exports a valid rigged GLB', async () => {
    const rawGroup = buildUnriggedHumanoid();
    const anatomy = analyzeMeshAnatomy(rawGroup);
    assert.equal(anatomy.poseType, 'T-Pose');
    assert.ok(anatomy.landmarks.pelvis);
    assert.ok(anatomy.landmarks.wristL);

    const configured = configureParsedModel(
      { scene: rawGroup, animations: [], format: 'OBJ' },
      { slotId: 'player', autoRigIfUnrigged: true, skinningMode: 'smooth' },
    );

    assert.equal(configured.autoRigged, true);
    assert.equal(configured.rigInfo.hasRig, true);
    assert.ok(configured.rigInfo.coverage > 0.9);

    let skinnedCount = 0;
    configured.root.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      skinnedCount++;
      const weights = o.geometry.attributes.skinWeight;
      assert.ok(weights && weights.count > 0);
      // Verificar que los pesos están normalizados (~1.0) en todos los vértices
      for (let i = 0; i < weights.count; i++) {
        const sum = weights.getX(i) + weights.getY(i) + weights.getZ(i) + weights.getW(i);
        assert.ok(Math.abs(sum - 1) < 0.02, `expected weight sum ≈ 1, got ${sum}`);
      }
    });
    assert.ok(skinnedCount >= 6, `expected skinned meshes, got ${skinnedCount}`);

    const adapter = new RiggedModelAdapter(configured.root, {
      clips: configured.clips,
      boneMap: configured.boneMap,
      slotId: 'player',
      broom: true,
    });
    adapter.animate(1 / 60, { mode: 'fly', speed01: 1 });
    adapter.animate(1 / 60, { mode: 'jump', speed01: 0.4 });
    assert.ok(assertSkinnedBoundingSafe(adapter.root) >= 6);
    assert.ok(adapter.wandTip);
    adapter.dispose();

    const glb = await exportConfiguredGLB(configured, { includeBakedClips: true });
    assert.ok(glb instanceof ArrayBuffer && glb.byteLength > 1000, 'exported GLB must be non-empty');
    const magic = new TextDecoder().decode(new Uint8Array(glb, 0, 4));
    assert.equal(magic, 'glTF');

    const reparsed = await parseModelBuffer(glb, 'auto-rigged-export.glb');
    const restats = inspectModelStats(reparsed.scene, reparsed.animations);
    assert.equal(restats.hasRig, true);
    assert.ok(restats.animationNames.length >= 4, 'exported GLB should embed baked procedural clips');
    assert.ok(assertSkinnedBoundingSafe(reparsed.scene) >= 6);
  });

  it('persists configured slots in ModelStore (Node-safe) and emits live hot-swap notifications', async () => {
    const store = new ModelStore();
    const events = [];
    store.subscribe((slotId, rec) => events.push({ slotId, active: Boolean(rec) }));

    const filePath = path.resolve(process.cwd(), 'public/assets/3d/characters/model-base-rigged.glb');
    const buf = fs.readFileSync(filePath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

    await store.saveSlot('player', {
      fileName: 'hero.glb',
      glbBuffer: ab,
      config: { slotId: 'player' },
      alreadyExported: false,
    });

    assert.equal(store.hasSlot('player'), true);
    const adapter = store.createAdapter('player', { broom: true });
    assert.ok(adapter);
    assert.ok(assertSkinnedBoundingSafe(adapter.root) > 0);
    adapter.dispose();

    await store.removeSlot('player');
    assert.equal(store.hasSlot('player'), false);
    assert.deepEqual(events, [
      { slotId: 'player', active: true },
      { slotId: 'player', active: false },
    ]);
  });

  it('normalizes casa.glb and casa2.glb building assets and integrates them into Settlements and BiomeLandmarks', async () => {
    for (const [kind, relPublic] of [
      ['house', 'public/assets/3d/buildings/casa.glb'],
      ['watchtower', 'public/assets/3d/buildings/casa2.glb'],
    ]) {
      assert.ok(BUILDING_URLS[kind], `BUILDING_URLS must define ${kind}`);
      const fullPath = path.resolve(process.cwd(), relPublic);
      assert.ok(fs.existsSync(fullPath), `${relPublic} must exist in public/assets`);
      const buf = fs.readFileSync(fullPath);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const parsed = await parseModelBuffer(ab, path.basename(fullPath));
      const stats = inspectModelStats(parsed.scene, parsed.animations);
      assert.ok(stats.triangleCount > 1000, `${relPublic} should contain detailed geometry`);

      const normalized = normalizeBuildingScene(parsed.scene);
      assert.ok(Math.abs(normalized.unitSize.y - 1.0) < 0.02, `${kind} unit height should normalize to 1.0`);
      const box = new THREE.Box3().setFromObject(normalized.root);
      const center = new THREE.Vector3();
      box.getCenter(center);
      assert.ok(Math.abs(box.min.y) < 0.02, `${kind} base pivot must sit on Y=0, got ${box.min.y}`);
      assert.ok(Math.abs(center.x) < 0.02 && Math.abs(center.z) < 0.02, `${kind} must center X/Z around 0`);
    }

    const settlements = new Settlements(new THREE.Scene(), null);
    assert.equal(settlements._houseAnchors.length, 12, 'Mirefall must anchor every cottage pad');
    for (const h of settlements._houseAnchors) {
      assert.equal(h.anchor.userData.dynamic, true);
      // Village lanterns are dynamic props too; cottages must stay in the
      // original 5.0-6.2 height band.
      if (h.targetHeight < 5.0) assert.equal(h.targetHeight, 2.4);
      else assert.ok(h.targetHeight <= 6.2);
      assert.ok(h.anchor.getObjectByName('__fallbackBuilding'));
    }
    assert.ok(
      settlements._houseAnchors.filter((h) => h.targetHeight >= 5.0 && h.targetHeight <= 6.2).length >= 7
    );
    assert.ok(settlements.colliders.length >= 12);
    assert.ok(settlements.buildingRects.length >= 7);

    const landmarks = new BiomeLandmarks(new THREE.Scene());
    assert.equal(landmarks._buildingAnchors.length, 4, 'BiomeLandmarks must place 3 watchtowers + 1 hermit cottage');
    const kinds = landmarks._buildingAnchors.map((b) => b.kind).sort();
    assert.deepEqual(kinds, ['house', 'watchtower', 'watchtower', 'watchtower']);
    for (const b of landmarks._buildingAnchors) {
      assert.equal(b.anchor.userData.dynamic, true);
      assert.ok(b.anchor.getObjectByName('__fallbackBuilding'));
    }

    for (const poi of [SUNKEN_WATCHTOWER, FORK_WATCHTOWER, ARCANE_WATCHTOWER, HERMIT_OVERLOOK]) {
      assert.equal(
        canPlaceTreeAt(poi.x, poi.z, landmarks.buildingRects, landmarks.clearings),
        false,
        `trees must stay outside building clearing (${poi.x}, ${poi.z})`,
      );
    }
  });

  it('auto-rigs soultrainerSD.glb (chibi SD proportions) and serves valid pre-rigged soultrainerSD-rigged.glb with WebP PBR textures', async () => {
    const rawPath = path.resolve(process.cwd(), 'public/assets/3d/characters/soultrainer/soultrainerSD.glb');
    const riggedPath = path.resolve(process.cwd(), 'public/assets/3d/characters/soultrainer/soultrainerSD-rigged.glb');
    assert.ok(fs.existsSync(rawPath), 'soultrainerSD.glb must exist');
    assert.ok(fs.existsSync(riggedPath), 'soultrainerSD-rigged.glb must exist');

    // 1) Auto-rigging del modelo fuente cuantizado/estilizado
    const rawBuf = fs.readFileSync(rawPath);
    const rawParsed = await parseModelBuffer(
      rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength),
      'soultrainerSD.glb',
    );
    const rawConfigured = configureParsedModel(rawParsed, {
      slotId: 'player',
      autoRigIfUnrigged: true,
    });
    assert.equal(rawConfigured.autoRigged, true);
    assert.equal(rawConfigured.rigInfo.hasRig, true);
    assert.ok(rawConfigured.rigInfo.coverage >= 0.99);
    assert.ok(assertSkinnedBoundingSafe(rawConfigured.root) > 0);

    // 2) Modelo pre-riggeado listo para el engine
    const riggedBuf = fs.readFileSync(riggedPath);
    const riggedParsed = await parseModelBuffer(
      riggedBuf.buffer.slice(riggedBuf.byteOffset, riggedBuf.byteOffset + riggedBuf.byteLength),
      'soultrainerSD-rigged.glb',
    );
    const stats = inspectModelStats(riggedParsed.scene, riggedParsed.animations);
    assert.equal(stats.hasRig, true);
    assert.equal(stats.rigStandard, 'Veilspire / UE Mannequin');
    assert.equal(stats.rigCoverage, 1);
    assert.equal(stats.textureCount, 3);
    assert.ok(Math.abs(stats.rawSize.y - 1.75) < 0.02, `expected 1.75m height, got ${stats.rawSize.y}`);
    assert.ok(Math.abs(stats.rawMinY) < 0.02, `expected ground pivot Y≈0, got ${stats.rawMinY}`);

    const adapter = new RiggedModelAdapter(riggedParsed.scene, {
      clips: riggedParsed.animations,
      boneMap: stats.boneMap,
      slotId: 'player',
      broom: true,
      useEmbeddedClips: false,
    });
    assert.ok(adapter.wandTip, 'adapter must expose wandTip anchor');
    assert.ok(adapter.broom, 'player adapter must expose broom mount');
    assert.ok(adapter.broom.position.y < 0.55, `broom mount should align with SD pelvis (${adapter.broom.position.y})`);

    const legBefore = adapter._rig.thighL.bone.quaternion.clone();
    const armBefore = adapter._rig.upperArmR.bone.quaternion.clone();
    adapter.triggerCast();
    for (let i = 0; i < 16; i++) {
      adapter.animate(1 / 60, { mode: 'move', speed01: 0.9 });
    }
    assert.ok(assertSkinnedBoundingSafe(adapter.root) > 0);
    assert.ok(legBefore.angleTo(adapter._rig.thighL.bone.quaternion) > 0.05, 'move should animate thighL');
    assert.ok(armBefore.angleTo(adapter._rig.upperArmR.bone.quaternion) > 0.05, 'cast/move should animate upperArmR');

    adapter.animate(1 / 60, { mode: 'fly', speed01: 0.8 });
    assert.equal(adapter.broom.visible, true);
    adapter.dispose();
  });

  it('resolves all organized 3D models and 2D billboard assets inside public/assets without missing paths', () => {
    const resolvePublic = (relUrl) => path.resolve(process.cwd(), 'public', relUrl.replace(/^\.?\//, ''));

    assert.ok(fs.existsSync(resolvePublic(DEFAULT_PLAYER_MODEL_URL)), 'default player model must exist');
    for (const [kind, url] of Object.entries(BUILDING_URLS)) {
      assert.ok(fs.existsSync(resolvePublic(url)), `building asset ${kind} (${url}) must exist`);
    }
    for (const filename of Object.keys(BILLBOARD_PATHS)) {
      const url = resolveBillboardUrl(filename);
      assert.ok(fs.existsSync(resolvePublic(url)), `billboard asset ${filename} (${url}) must exist`);
    }
  });
});
