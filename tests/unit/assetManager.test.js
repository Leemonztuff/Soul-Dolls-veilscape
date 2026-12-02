import '../setup-localstorage.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { AssetManager } from '../../src/core/AssetManager.js';
import { Prop, PropManager } from '../../src/world/Props.js';
import { WispFiend, EnemyManager } from '../../src/combat/Enemies.js';
import { hydrateBuildingAnchor, dehydrateBuildingAnchor } from '../../src/world/BuildingAssets.js';
import { makeRng } from '../../src/util/noise.js';

function spyDispose(resource) {
  let count = 0;
  const orig = resource.dispose?.bind(resource);
  resource.dispose = () => {
    count++;
    orig?.();
  };
  return () => count;
}

function makeCameraFacingNegativeZ() {
  const cam = new THREE.PerspectiveCamera(60, 1.5, 0.2, 500);
  cam.position.set(0, 2, 0);
  cam.lookAt(0, 2, -20);
  cam.updateMatrixWorld(true);
  return cam;
}

describe('AssetManager frustum culling and GPU disposal', () => {
  it('keeps objects in frustum alive, resets timer if seen again, and disposes after evictDelay out of frustum', () => {
    const scene = new THREE.Scene();
    const camera = makeCameraFacingNegativeZ();
    const am = new AssetManager({ scene, camera, sweepInterval: 0.25 });

    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const geo = new THREE.BoxGeometry(2, 2, 2);
    const mat = new THREE.MeshStandardMaterial({ map: tex });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, 2, -15); // clearly in front of camera
    scene.add(mesh);

    const texDisposed = spyDispose(tex);
    const geoDisposed = spyDispose(geo);
    const matDisposed = spyDispose(mat);

    am.trackObject(mesh, { frustumEvict: true, evictDelay: 2.0 });

    // Inside frustum across multiple seconds -> never disposed
    am.update(0.5, 0.5, camera);
    am.update(0.5, 1.0, camera);
    am.update(2.5, 3.5, camera);
    assert.equal(scene.children.includes(mesh), true);
    assert.equal(geoDisposed(), 0);
    assert.equal(matDisposed(), 0);
    assert.equal(texDisposed(), 0);

    // Move mesh behind the camera (out of frustum)
    mesh.position.set(0, 2, 25);
    am.update(0.5, 4.0, camera); // outOfFrustumSince = 4.0
    am.update(0.5, 5.2, camera); // elapsed 1.2s < 2.0s grace TTL -> still alive
    assert.equal(scene.children.includes(mesh), true);
    assert.equal(geoDisposed(), 0);

    // Bring it briefly back into frustum -> resets timer!
    mesh.position.set(0, 2, -12);
    am.update(0.5, 5.7, camera);
    assert.equal(geoDisposed(), 0);

    // Move out again and let grace TTL expire completely
    mesh.position.set(0, 2, 30);
    am.update(0.5, 6.2, camera); // outOfFrustumSince = 6.2
    am.update(0.5, 8.3, camera); // elapsed 2.1s >= 2.0s -> evicted & disposed!

    assert.equal(scene.children.includes(mesh), false);
    assert.equal(geoDisposed(), 1);
    assert.equal(matDisposed(), 1);
    assert.equal(texDisposed(), 1);
    assert.equal(am.stats.frustumEvictions, 1);
  });

  it('reference-counts shared geometries/materials/textures and disposes only when last owner is released', () => {
    const scene = new THREE.Scene();
    const camera = makeCameraFacingNegativeZ();
    const am = new AssetManager({ scene, camera, sweepInterval: 0.1 });

    const sharedTex = new THREE.DataTexture(new Uint8Array([128, 200, 255, 255]), 1, 1);
    const sharedGeo = new THREE.SphereGeometry(1, 8, 6);
    const sharedMat = new THREE.MeshBasicMaterial({ map: sharedTex });
    const uniqueMatA = new THREE.MeshBasicMaterial({ color: 0xff0000 });
    const uniqueMatB = new THREE.MeshBasicMaterial({ color: 0x00ff00 });

    const meshA = new THREE.Mesh(sharedGeo, [sharedMat, uniqueMatA]);
    meshA.position.set(0, 2, 25); // behind camera
    const meshB = new THREE.Mesh(sharedGeo, [sharedMat, uniqueMatB]);
    meshB.position.set(0, 2, -15); // visible in frustum
    scene.add(meshA, meshB);

    const sharedGeoDisposed = spyDispose(sharedGeo);
    const sharedMatDisposed = spyDispose(sharedMat);
    const sharedTexDisposed = spyDispose(sharedTex);
    const uniqueADisposed = spyDispose(uniqueMatA);
    const uniqueBDisposed = spyDispose(uniqueMatB);

    am.trackObject(meshA, { frustumEvict: true, evictDelay: 1.0 });
    am.trackObject(meshB, { frustumEvict: true, evictDelay: 1.0 });

    // meshA leaves frustum & expires: uniqueMatA disposes, shared resources stay alive for meshB
    am.update(0.2, 0.2, camera);
    am.update(0.2, 1.3, camera);
    assert.equal(scene.children.includes(meshA), false);
    assert.equal(scene.children.includes(meshB), true);
    assert.equal(uniqueADisposed(), 1);
    assert.equal(sharedGeoDisposed(), 0);
    assert.equal(sharedMatDisposed(), 0);
    assert.equal(sharedTexDisposed(), 0);
    assert.equal(uniqueBDisposed(), 0);

    // Now move meshB out of frustum too and expire -> last ref drops -> shared resources dispose!
    meshB.position.set(0, 2, 35);
    am.update(0.2, 1.5, camera);
    am.update(0.2, 2.6, camera);
    assert.equal(scene.children.includes(meshB), false);
    assert.equal(uniqueBDisposed(), 1);
    assert.equal(sharedGeoDisposed(), 1);
    assert.equal(sharedMatDisposed(), 1);
    assert.equal(sharedTexDisposed(), 1);
  });

  it('auto-disposes orphaned dynamic objects detached from the scene and never disposes persistent assets', () => {
    const scene = new THREE.Scene();
    const camera = makeCameraFacingNegativeZ();
    const am = new AssetManager({ scene, camera, sweepInterval: 0.1 });

    const persistentGeo = new THREE.PlaneGeometry(10, 10);
    const persistentMat = new THREE.MeshBasicMaterial();
    const persistentMesh = new THREE.Mesh(persistentGeo, persistentMat);
    persistentMesh.position.set(0, 2, 40); // outside frustum
    scene.add(persistentMesh);
    am.markPersistent(persistentMesh);
    am.trackObject(persistentMesh, { frustumEvict: false });

    const pGeoDisp = spyDispose(persistentGeo);
    const pMatDisp = spyDispose(persistentMat);

    const orphanGeo = new THREE.ConeGeometry(1, 2, 6);
    const orphanMat = new THREE.MeshBasicMaterial();
    const orphanMesh = new THREE.Mesh(orphanGeo, orphanMat);
    orphanMesh.position.set(0, 2, -10);
    scene.add(orphanMesh);
    am.trackObject(orphanMesh, { frustumEvict: false, disposeWhenDetached: true });

    const oGeoDisp = spyDispose(orphanGeo);
    const oMatDisp = spyDispose(orphanMat);

    // Detach orphan without explicitly releasing it
    scene.remove(orphanMesh);
    am.update(0.2, 10.0, camera);

    assert.equal(oGeoDisp(), 1);
    assert.equal(oMatDisp(), 1);
    assert.equal(am.stats.detachedEvictions, 1);

    // Persistent mesh remains completely untouched even after long time outside frustum
    assert.equal(pGeoDisp(), 0);
    assert.equal(pMatDisp(), 0);
  });

  it('evicts unused shared template cache entries after all instances dehydrate outside frustum', () => {
    const scene = new THREE.Scene();
    const camera = makeCameraFacingNegativeZ();
    const am = new AssetManager({ scene, camera, sweepInterval: 0.1 });

    const tplTex = new THREE.DataTexture(new Uint8Array([200, 180, 140, 255]), 1, 1);
    const tplGeo = new THREE.BoxGeometry(4, 4, 4);
    const tplMat = new THREE.MeshStandardMaterial({ map: tplTex });
    const tplRoot = new THREE.Group();
    tplRoot.add(new THREE.Mesh(tplGeo, tplMat));

    const texDisp = spyDispose(tplTex);
    const geoDisp = spyDispose(tplGeo);
    const matDisp = spyDispose(tplMat);

    let cacheEvicted = false;
    am.registerCacheEntry('building:house', tplRoot, {
      ttl: 1.5,
      onEvict: () => {
        cacheEvicted = true;
      },
    });

    const anchor = new THREE.Group();
    anchor.position.set(0, 0, -15);
    const fallback = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshBasicMaterial());
    fallback.name = '__fallbackBuilding';
    fallback.visible = false;
    anchor.add(fallback);
    am.markPersistent(fallback);

    const instance = tplRoot.clone(true);
    instance.name = '__glbBuilding';
    anchor.add(instance);
    anchor.userData.buildingHydrated = true;
    scene.add(anchor);

    am.trackObject(instance, {
      cacheKey: 'building:house',
      frustumEvict: true,
      evictDelay: 1.0,
      removeFromParent: false,
      onEvict: () => {
        dehydrateBuildingAnchor(anchor, am);
        return false;
      },
    });

    // Move anchor behind camera
    anchor.position.set(0, 0, 45);
    am.update(0.2, 1.0, camera); // instance out of frustum at t=1.0
    am.update(0.2, 2.1, camera); // t=2.1 -> instance dehydrated, cache idle starts at t=2.1

    assert.equal(anchor.userData.buildingHydrated, false);
    assert.equal(anchor.userData.needsFrustumToHydrate, true);
    assert.equal(fallback.visible, true);
    assert.equal(cacheEvicted, false);
    assert.equal(geoDisp(), 0); // cache still within TTL

    // Advance past cache TTL (1.5s)
    am.update(0.2, 3.7, camera);
    assert.equal(cacheEvicted, true);
    assert.equal(geoDisp(), 1);
    assert.equal(matDisp(), 1);
    assert.equal(texDisp(), 1);
    assert.equal(am.stats.cacheEvictions, 1);

    // Ensure hydrateBuildingAnchor cleanly restores fallback if null template
    hydrateBuildingAnchor(anchor, 'unknown', 5, null, am);
    assert.equal(fallback.visible, true);
  });

  it('cleans up Prop debris and defeated WispFiend resources via AssetManager', () => {
    const scene = new THREE.Scene();
    const camera = makeCameraFacingNegativeZ();
    const am = new AssetManager({ scene, camera, sweepInterval: 0.1 });
    const fakeWorld = { groundHeight: () => 0 };

    const propMgr = new PropManager(scene, fakeWorld, am);
    const prop = new Prop(scene, fakeWorld, 0, 25, 'barrel', makeRng(1), am);
    propMgr.props.push(prop);

    const barrelGeo = prop.mesh.children[0].geometry;
    const barrelMat = prop.mesh.children[0].material;
    const barrelGeoDisp = spyDispose(barrelGeo);
    const barrelMatDisp = spyDispose(barrelMat);

    prop.break_(null, null);
    assert.equal(barrelGeoDisp(), 1, 'breaking prop should dispose its own geometry');
    assert.equal(barrelMatDisp(), 0, 'shared WOOD prop material must stay persistent');
    assert.equal(prop.debris.length, 7);

    const debrisGeoDisp = spyDispose(prop.debris[0].mesh.geometry);
    // Debris sits behind camera (z=25) -> expires after evictDelay (1.5s)
    am.update(0.2, 1.0, camera);
    am.update(0.2, 2.6, camera);
    prop.update(0.016, null, null, null);
    assert.equal(debrisGeoDisp(), 1, 'out-of-frustum debris geometry should auto-dispose');
    assert.equal(prop.debris.length, 0);

    // WispFiend cleanup on death
    const enemyMgr = new EnemyManager(scene, fakeWorld, { position: new THREE.Vector3() }, {}, {}, am);
    const wisp = new WispFiend(scene, fakeWorld, 0, -10, am);
    enemyMgr.enemies.push(wisp);
    const wispCoreGeoDisp = spyDispose(wisp.core.geometry);
    const wispCoreMatDisp = spyDispose(wisp.coreMat);
    const sharedShardMatDisp = spyDispose(wisp.shards[0].material);

    wisp.dead = true;
    wisp.deathTimer = 0.01;
    wisp.update(0.05, 1.0, { position: new THREE.Vector3() }, () => {}, () => {});

    assert.equal(wisp.removed, true);
    assert.equal(wispCoreGeoDisp(), 1);
    assert.equal(wispCoreMatDisp(), 1);
    assert.equal(sharedShardMatDisp(), 0, 'shared SHARD_MAT must not be disposed on enemy death');
  });
});
