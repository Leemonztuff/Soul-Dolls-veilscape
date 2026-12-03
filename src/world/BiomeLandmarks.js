import * as THREE from 'three';
import { terrainHeight, WATER_LEVEL } from './Terrain.js';
import { FOREST_CLEARINGS, BIOME_MAGICAL, BIOME_SWAMP } from './Biomes.js';
import { makeRng } from '../util/noise.js';
import { mergeStatics } from '../util/mergeStatics.js';
import {
  hydrateBuildingAnchor,
  setAnchorShadow,
  getBuildingAssetManager,
} from './BuildingAssets.js';
import { createBillboard } from './Billboards.js';
import { applyRampToonShader } from '../core/ToonShaders.js';

export const MOONSTONE_SANCTUARY = { x: -330, z: -190, r: 26 };
export const SUNKEN_WATCHTOWER = { x: 330, z: -30, r: 24 };
export const HERMIT_OVERLOOK = { x: -170, z: 240, r: 18 };
export const FORK_WATCHTOWER = { x: 54, z: 82, r: 14 };
export const ARCANE_WATCHTOWER = { x: -132, z: -26, r: 14 };

const RUNE_STONE = new THREE.MeshStandardMaterial({
  color: 0x484258,
  roughness: 0.75,
  metalness: 0.15,
  flatShading: true,
});

const RUNE_GLOW = new THREE.MeshBasicMaterial({
  color: 0x6beaff,
  transparent: true,
  opacity: 0.85,
});

const SWAMP_WOOD = new THREE.MeshStandardMaterial({
  color: 0x3d3024,
  roughness: 0.95,
});

const MOSSY_STONE = new THREE.MeshStandardMaterial({
  color: 0x4c523e,
  roughness: 0.9,
  flatShading: true,
});

const EMBER_GLOW = new THREE.MeshBasicMaterial({
  color: 0xff8833,
});

export class BiomeLandmarks {
  constructor(scene) {
    this.group = new THREE.Group();
    this.colliders = [];
    this.buildingRects = [];
    this._buildingAnchors = [];
    this.clearings = [
      { x: MOONSTONE_SANCTUARY.x, z: MOONSTONE_SANCTUARY.z, r: MOONSTONE_SANCTUARY.r },
      { x: SUNKEN_WATCHTOWER.x, z: SUNKEN_WATCHTOWER.z, r: SUNKEN_WATCHTOWER.r },
      { x: HERMIT_OVERLOOK.x, z: HERMIT_OVERLOOK.z, r: HERMIT_OVERLOOK.r },
      { x: FORK_WATCHTOWER.x, z: FORK_WATCHTOWER.z, r: FORK_WATCHTOWER.r },
      { x: ARCANE_WATCHTOWER.x, z: ARCANE_WATCHTOWER.z, r: ARCANE_WATCHTOWER.r },
      ...FOREST_CLEARINGS.map(({ x, z, r }) => ({ x, z, r })),
    ];

    const rng = makeRng(888192);
    this.buildMoonstoneSanctuary(rng);
    this.buildSunkenWatchtower(rng);
    this.buildRoadWatchtowers();
    this.buildHermitOverlook(rng);
    this.buildForestClearings(rng);

    this.mergeStats = mergeStatics(this.group, { cellSize: 60 });
    applyRampToonShader(this.group, { strength: 0.80 });
    scene.add(this.group);
  }

  applyCustomBuildings(modelStore) {
    this._modelStore = modelStore;
    for (const item of this._buildingAnchors) {
      hydrateBuildingAnchor(item.anchor, item.kind, item.targetHeight, modelStore);
    }
  }

  updateVisibility(playerPos, { maxDist = 260, shadowDist = 48, allowShadows = true } = {}) {
    if (!playerPos || !this._buildingAnchors.length) return;
    const maxD2 = maxDist * maxDist;
    const shadowD2 = shadowDist * shadowDist;
    const assetManager = getBuildingAssetManager();
    for (const item of this._buildingAnchors) {
      const a = item.anchor;
      const dx = a.position.x - playerPos.x;
      const dz = a.position.z - playerPos.z;
      const d2 = dx * dx + dz * dz;
      const vis = d2 <= maxD2;
      if (a.visible !== vis) a.visible = vis;
      if (vis) {
        if (
          !a.userData.buildingHydrated
          && !a.userData.buildingLoading
          && (!a.userData.needsFrustumToHydrate || !assetManager || assetManager.isInFrustum(a, undefined, 6))
        ) {
          hydrateBuildingAnchor(a, item.kind, item.targetHeight, this._modelStore || null);
        }
        setAnchorShadow(a, allowShadows && d2 <= shadowD2);
      }
    }
  }

  _box(x, y, z, w, h, d, mat, camBlock = true) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    this.group.add(m);
    const box = new THREE.Box3().setFromCenterAndSize(
      new THREE.Vector3(x, y, z),
      new THREE.Vector3(w, h, d)
    );
    this.colliders.push({ type: 'box', box, camBlock });
    return m;
  }

  _cylinder(x, y, z, r, h, mat, camBlock = true) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 8), mat);
    m.position.set(x, y + h / 2, z);
    m.castShadow = m.receiveShadow = true;
    this.group.add(m);
    this.colliders.push({ type: 'cylinder', x, z, r, topY: y + h, camBlock });
    return m;
  }

  /**
   * Magical Forest POI: Moonstone Sanctuary.
   * Ring of 6 tall rune obelisks surrounding a raised stone dais and an ancient aether altar.
   */
  buildMoonstoneSanctuary(rng) {
    const { x: cx, z: cz } = MOONSTONE_SANCTUARY;
    const floorY = terrainHeight(cx, cz);

    // Central circular stone dais
    const daisH = 0.8;
    this._cylinder(cx, floorY - 0.2, cz, 7.5, daisH, RUNE_STONE, true);

    // Central altar
    this._box(cx, floorY + daisH + 0.45, cz, 1.8, 0.9, 1.4, RUNE_STONE, true);

    // Pedestal de captura y cristales 2D (capsule_pedestal.png, crystal.png)
    const pedestal = createBillboard('capsule_pedestal.png', 2.2, 2.8);
    pedestal.position.set(cx, floorY + daisH + 1.2, cz);
    this.group.add(pedestal);

    const crystalSpr = createBillboard('crystal.png', 1.5, 2.2);
    crystalSpr.position.set(cx, floorY + daisH + 2.8, cz);
    this.group.add(crystalSpr);

    // Ring of 6 runic monoliths
    const numPillars = 6;
    const radius = 10.5;
    for (let i = 0; i < numPillars; i++) {
      const angle = (i / numPillars) * Math.PI * 2;
      const px = cx + Math.sin(angle) * radius;
      const pz = cz + Math.cos(angle) * radius;
      const py = terrainHeight(px, pz);
      const h = 4.2 + (rng() - 0.5) * 0.8;

      // Monolith pillar
      this._box(px, py + h / 2, pz, 1.1, h, 1.1, RUNE_STONE, true);

      // Embedded glowing rune strip
      const rune = new THREE.Mesh(new THREE.BoxGeometry(0.2, h * 0.5, 0.05), RUNE_GLOW);
      rune.position.set(px, py + h * 0.6, pz + 0.56);
      this.group.add(rune);
    }

    this.buildingRects.push({
      minX: cx - 14, maxX: cx + 14,
      minZ: cz - 14, maxZ: cz + 14,
    });
  }

  /**
   * Swamp POI: Sunken Watchtower.
   * Uses the handmade watchtower GLB (`casa2.glb`) with wooden pier boardwalks.
   */
  buildSunkenWatchtower(rng) {
    void rng;
    const { x: cx, z: cz } = SUNKEN_WATCHTOWER;
    const floorY = Math.max(WATER_LEVEL + 0.2, terrainHeight(cx, cz));

    const targetHeight = 9.4;
    const anchor = new THREE.Group();
    anchor.userData.dynamic = true;
    anchor.position.set(cx, floorY - 0.55, cz);
    anchor.rotation.y = -0.35;
    this.group.add(anchor);

    const fallback = new THREE.Group();
    fallback.name = '__fallbackBuilding';
    anchor.add(fallback);
    const towerH = 10.0;
    const towerR = 3.6;
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(towerR, towerR * 1.08, towerH, 10), MOSSY_STONE);
    cyl.position.y = towerH / 2 - 0.4;
    cyl.castShadow = cyl.receiveShadow = true;
    fallback.add(cyl);

    const box = new THREE.Box3().setFromCenterAndSize(
      new THREE.Vector3(cx, floorY + targetHeight * 0.42, cz),
      new THREE.Vector3(8.2, targetHeight * 0.9, 8.6),
    );
    this.colliders.push({ type: 'box', box, camBlock: true });

    this._buildingAnchors.push({ anchor, kind: 'watchtower', targetHeight });
    hydrateBuildingAnchor(anchor, 'watchtower', targetHeight);

    // Wooden walkway boardwalk stretching across the swamp
    const walkwaySegments = [
      { sx: cx - 13, sz: cz + 4, ex: cx - 5.0, ez: cz },
      { sx: cx + 5.0, sz: cz, ex: cx + 15, ez: cz - 6 },
    ];

    for (const seg of walkwaySegments) {
      const steps = 4;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const wx = seg.sx + (seg.ex - seg.sx) * t;
        const wz = seg.sz + (seg.ez - seg.sz) * t;
        const wy = Math.max(WATER_LEVEL + 0.35, terrainHeight(wx, wz) + 0.25);

        // Plank surface
        this._box(wx, wy, wz, 2.2, 0.15, 2.2, SWAMP_WOOD, false);

        // Wooden stilt pilings
        this._cylinder(wx - 0.8, wy - 2.5, wz, 0.14, 2.6, SWAMP_WOOD, false);
        this._cylinder(wx + 0.8, wy - 2.5, wz, 0.14, 2.6, SWAMP_WOOD, false);
      }
    }

    this.buildingRects.push({
      minX: cx - 16, maxX: cx + 16,
      minZ: cz - 16, maxZ: cz + 16,
    });
  }

  /**
   * Frontier watchtowers (`casa2.glb`) guarding the Mirefall road fork
   * and the Arcane Trail border into the Magical Forest.
   */
  buildRoadWatchtowers() {
    const spots = [
      { x: FORK_WATCHTOWER.x, z: FORK_WATCHTOWER.z, rot: -0.65, height: 9.0 },
      { x: ARCANE_WATCHTOWER.x, z: ARCANE_WATCHTOWER.z, rot: 0.22, height: 9.0 },
    ];

    for (const s of spots) {
      const floorY = terrainHeight(s.x, s.z);
      const anchor = new THREE.Group();
      anchor.userData.dynamic = true;
      anchor.position.set(s.x, floorY - 0.45, s.z);
      anchor.rotation.y = s.rot;
      this.group.add(anchor);

      const fallback = new THREE.Group();
      fallback.name = '__fallbackBuilding';
      anchor.add(fallback);
      const baseMesh = new THREE.Mesh(new THREE.BoxGeometry(6.8, s.height * 0.9, 6.8), MOSSY_STONE);
      baseMesh.position.y = s.height * 0.45;
      baseMesh.castShadow = baseMesh.receiveShadow = true;
      fallback.add(baseMesh);

      const box = new THREE.Box3().setFromCenterAndSize(
        new THREE.Vector3(s.x, floorY + s.height * 0.42, s.z),
        new THREE.Vector3(8.0, s.height * 0.9, 8.2),
      );
      this.colliders.push({ type: 'box', box, camBlock: true });
      this.buildingRects.push({
        minX: s.x - 7, maxX: s.x + 7,
        minZ: s.z - 7, maxZ: s.z + 7,
      });

      this._buildingAnchors.push({ anchor, kind: 'watchtower', targetHeight: s.height });
      hydrateBuildingAnchor(anchor, 'watchtower', s.height);
    }
  }

  /**
   * Temperate POI: Hermit's Overlook.
   * Uses the handmade cottage GLB (`casa.glb`) beside a stone campfire ring.
   */
  buildHermitOverlook(rng) {
    void rng;
    const { x: cx, z: cz } = HERMIT_OVERLOOK;
    const floorY = terrainHeight(cx, cz);

    const targetHeight = 5.2;
    const anchor = new THREE.Group();
    anchor.userData.dynamic = true;
    anchor.position.set(cx, floorY - 0.22, cz);
    anchor.rotation.y = 0.85;
    this.group.add(anchor);

    const fallback = new THREE.Group();
    fallback.name = '__fallbackBuilding';
    anchor.add(fallback);
    const w = 4.8, h = 3.2, d = 4.2;
    const hut = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), MOSSY_STONE);
    hut.position.y = h / 2 + 0.22;
    hut.castShadow = hut.receiveShadow = true;
    fallback.add(hut);

    const box = new THREE.Box3().setFromCenterAndSize(
      new THREE.Vector3(cx, floorY + targetHeight * 0.45, cz),
      new THREE.Vector3(5.2, targetHeight * 0.9, 5.4),
    );
    this.colliders.push({ type: 'box', box, camBlock: true });

    this._buildingAnchors.push({ anchor, kind: 'house', targetHeight });
    hydrateBuildingAnchor(anchor, 'house', targetHeight);

    // Campfire ring beside the hut
    const fx = cx + 5.8, fz = cz + 1.5;
    const fy = terrainHeight(fx, fz);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const rx = fx + Math.sin(a) * 0.9;
      const rz = fz + Math.cos(a) * 0.9;
      this._box(rx, fy + 0.15, rz, 0.35, 0.25, 0.35, MOSSY_STONE, false);
    }
    // Glowing embers in center
    const embers = new THREE.Mesh(new THREE.DodecahedronGeometry(0.3, 0), EMBER_GLOW);
    embers.position.set(fx, fy + 0.2, fz);
    this.group.add(embers);

    this.buildingRects.push({
      minX: cx - 9, maxX: cx + 9,
      minZ: cz - 9, maxZ: cz + 9,
    });
  }

  /**
   * Small off-path clearings distributed across each biome with subtle focal markers
   * (waystone, crystal cairn, bog lantern post) to reward exploration.
   */
  buildForestClearings(rng) {
    for (const clearing of FOREST_CLEARINGS) {
      const { x: cx, z: cz, biome } = clearing;
      const floorY = Math.max(WATER_LEVEL + 0.15, terrainHeight(cx, cz));

      if (biome === BIOME_MAGICAL) {
        this._cylinder(cx, floorY - 0.1, cz, 2.2, 0.45, RUNE_STONE, false);
        const spire = new THREE.Mesh(new THREE.OctahedronGeometry(0.65, 0), RUNE_GLOW);
        spire.scale.set(0.7, 1.9, 0.7);
        spire.position.set(cx, floorY + 1.4, cz);
        this.group.add(spire);
        this.colliders.push({ type: 'cylinder', x: cx, z: cz, r: 0.9, topY: floorY + 2.4, camBlock: false });
      } else if (biome === BIOME_SWAMP) {
        this._cylinder(cx, floorY - 0.3, cz, 0.25, 2.8, SWAMP_WOOD, false);
        this._box(cx + 0.45, floorY + 2.35, cz, 0.9, 0.16, 0.16, SWAMP_WOOD, false);
        const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.32), EMBER_GLOW);
        lantern.position.set(cx + 0.8, floorY + 2.0, cz);
        this.group.add(lantern);
      } else {
        // Temperate forest waystone
        const h = 2.6 + rng() * 0.4;
        this._box(cx, floorY + h / 2 - 0.1, cz, 0.85, h, 0.65, MOSSY_STONE, true);
        this._box(cx - 1.4, floorY + 0.3, cz + 0.8, 0.8, 0.6, 0.7, MOSSY_STONE, false);
        this._box(cx + 1.2, floorY + 0.25, cz - 0.9, 0.7, 0.5, 0.6, MOSSY_STONE, false);
      }

      this.buildingRects.push({
        minX: cx - 2.6, maxX: cx + 2.6,
        minZ: cz - 2.6, maxZ: cz + 2.6,
      });
    }
  }
}
