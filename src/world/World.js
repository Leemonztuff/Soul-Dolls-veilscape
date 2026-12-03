import * as THREE from 'three';
import { Sky } from './Sky.js';
import { Terrain, terrainHeight, WATER_LEVEL, biomeAt, DEFAULT_TERRAIN_SEED } from './Terrain.js';
import { Castle } from './Castle.js';
import { Vegetation } from './Vegetation.js';
import { Water } from './Water.js';
import { Settlements } from './Settlements.js';
import { Cavern, CAVERN } from './Cavern.js';
import { Classroom, MovingStair } from './Classroom.js';
import { BiomeLandmarks } from './BiomeLandmarks.js';
import { setBuildingAssetManager } from './BuildingAssets.js';
import { generateEnemySpawns } from './Ecosystem.js';
import { ProceduralTerrainSkin } from './ProceduralTerrainSkin.js';
import { setCastlePixelTextures } from './Castle.js';
import { resolveCapsuleColliders, ledgeHeight } from '../util/collisionMath.js';
import { isLowEndMobile, prefersTouchLayout } from '../util/deviceProfile.js';

// Aggregates all world content and provides collision queries for gameplay.

export class World {
  constructor(scene, { assetManager = null } = {}) {
    this.scene = scene;
    this.assetManager = assetManager;
    if (assetManager) setBuildingAssetManager(assetManager);
    this.mobileMode = prefersTouchLayout();
    this.lowEndMobile = isLowEndMobile();
    this._terrainSeed = DEFAULT_TERRAIN_SEED;
    this._terrainOptions = {};
    this._waterLevel = WATER_LEVEL;
    this._camProbeVec = new THREE.Vector3();
    this._camNearOut = [];
    this._camNearSeen = new Set();
    this._buildingVisOpts = {
      maxDist: this.lowEndMobile ? 175 : (this.mobileMode ? 240 : 360),
      shadowDist: this.lowEndMobile ? 36 : 52,
      allowShadows: true,
    };
    this.sky = new Sky(scene);
    this.terrain = new Terrain(scene);
    this.castle = new Castle(scene);
    this.settlements = new Settlements(scene, null); // spells wired in main
    this.cavern = new Cavern(scene);
    this.classroom = new Classroom(scene);
    this.stair = new MovingStair(scene);
    this.biomeLandmarks = new BiomeLandmarks(scene);
    this.vegetation = new Vegetation(scene,
      [
        ...this.castle.buildingRects, ...this.settlements.buildingRects,
        ...this.classroom.buildingRects, ...this.biomeLandmarks.buildingRects,
        // Nothing grows on the cavern floor
        {
          minX: CAVERN.x - CAVERN.r - 3, maxX: CAVERN.x + CAVERN.r + 3,
          minZ: CAVERN.z - CAVERN.r - 3, maxZ: CAVERN.z + CAVERN.r + 10,
        },
      ],
      [
        ...this.settlements.clearings,
        ...this.biomeLandmarks.clearings,
        { x: CAVERN.x, z: CAVERN.z, r: CAVERN.r + 14 },
      ]);
    this.water = new Water(scene);

    // Ecosystem-driven wilderness encounters are layered on top of the
    // authored camps by EnemyManager when the real World is available.
    this.enemySpawns = generateEnemySpawns({ count: 4, seed: 7341 });
    this.partition = {
      terrain: this.terrain.partition,
      vegetation: this.vegetation.partition,
    };

    if (assetManager) {
      assetManager.markPersistent(
        this.terrain.material,
        this.terrain.groundGrassTex,
        this.terrain.mesh,
        this.terrain.pathRibbon,
        this.vegetation.group,
        this.water.mesh,
        this.water.streamGroup,
        this.sky.group,
        this.castle.group,
        this.cavern.group,
        this.classroom.group,
        this.stair.mesh,
      );
      for (const item of this.settlements._houseAnchors) {
        const fb = item.anchor.getObjectByName('__fallbackBuilding');
        if (fb) assetManager.markPersistent(fb);
      }
      for (const item of this.biomeLandmarks._buildingAnchors) {
        const fb = item.anchor.getObjectByName('__fallbackBuilding');
        if (fb) assetManager.markPersistent(fb);
      }
    }

    // Seed-driven procedural Brand-Kit pixel-art PBR terrain + castle textures.
    this.pixelSkin = new ProceduralTerrainSkin(this.terrain, {
      seed: this._terrainSeed,
      tileSize: 64,
      tileMeters: 6.0,
      normalStrength: 1.05,
      worldOptions: this._terrainOptions,
    });
    const pixelRes = this.pixelSkin.enable();
    if (pixelRes && assetManager) {
      assetManager.markPersistent(
        pixelRes.albedoTex,
        pixelRes.normalRoughTex,
        pixelRes.controlTex,
      );
    }
    setCastlePixelTextures({ seed: 1337, tileSize: 64, normalStrength: 1.0 });

    this._rebuildColliderGrid();
  }

  _rebuildColliderGrid() {
    this.cellSize = 24;
    this.colliders = [
      ...this.castle.colliders, ...this.settlements.colliders,
      ...this.cavern.colliders, ...this.classroom.colliders,
      ...this.biomeLandmarks.colliders,
      ...this.vegetation.colliders,
    ];
    this.grid = new Map();
    for (const c of this.colliders) {
      let minX, maxX, minZ, maxZ;
      if (c.type === 'cylinder') {
        minX = c.x - c.r; maxX = c.x + c.r; minZ = c.z - c.r; maxZ = c.z + c.r;
      } else {
        minX = c.box.min.x; maxX = c.box.max.x; minZ = c.box.min.z; maxZ = c.box.max.z;
      }
      for (let gx = Math.floor(minX / this.cellSize); gx <= Math.floor(maxX / this.cellSize); gx++) {
        for (let gz = Math.floor(minZ / this.cellSize); gz <= Math.floor(maxZ / this.cellSize); gz++) {
          const key = gx + ':' + gz;
          if (!this.grid.has(key)) this.grid.set(key, []);
          this.grid.get(key).push(c);
        }
      }
    }
  }

  // Applies the studio rules to the live world. Terrain, water, vegetation, and
  // procedural pixel-art PBR skins are rebuilt deterministically from the rules.
  regenerate(rules = {}) {
    this.pixelSkin?.dispose();

    if (this.terrain) {
      if (this.terrain.partition?.disposeAll) this.terrain.partition.disposeAll();
      this.scene.remove(this.terrain.mesh);
      if (this.terrain.pathRibbon) {
        this.scene.remove(this.terrain.pathRibbon);
        this.terrain.pathRibbon.traverse((obj) => {
          obj.geometry?.dispose?.();
          obj.material?.dispose?.();
        });
      }
    }
    if (this.vegetation?.partition?.disposeAll) this.vegetation.partition.disposeAll();
    if (this.vegetation?.group) this.scene.remove(this.vegetation.group);

    this._terrainSeed = rules.seed ?? this._terrainSeed;
    this._terrainOptions = {
      elevationScale: rules.elevationScale,
      octaves: rules.octaves,
      waterLevel: rules.waterLevel,
      biomeThreshold: rules.biomeThreshold,
    };
    this._waterLevel = rules.waterLevel ?? WATER_LEVEL;

    this.terrain = new Terrain(this.scene, this._terrainSeed, this._terrainOptions);
    if (this.water) {
      this.water.setWaterLevel(this._waterLevel);
      this.water.rebuildStreams(this._terrainSeed, this._terrainOptions);
    }
    this.vegetation = new Vegetation(
      this.scene,
      [
        ...this.castle.buildingRects, ...this.settlements.buildingRects,
        ...this.classroom.buildingRects, ...this.biomeLandmarks.buildingRects,
        {
          minX: CAVERN.x - CAVERN.r - 3, maxX: CAVERN.x + CAVERN.r + 3,
          minZ: CAVERN.z - CAVERN.r - 3, maxZ: CAVERN.z + CAVERN.r + 10,
        },
      ],
      [
        ...this.settlements.clearings,
        ...this.biomeLandmarks.clearings,
        { x: CAVERN.x, z: CAVERN.z, r: CAVERN.r + 14 },
      ],
      rules.vegDensity,
      this._terrainSeed,
      this._terrainOptions,
    );
    this.partition = {
      terrain: this.terrain.partition,
      vegetation: this.vegetation.partition,
    };
    this._rebuildColliderGrid();

    const tileSize = rules.tileSize ?? 64;
    const tileMeters = rules.tileMeters ?? 6.0;
    const normalStrength = rules.normalStrength ?? 1.05;
    this.pixelSkin = new ProceduralTerrainSkin(this.terrain, {
      seed: this._terrainSeed,
      tileSize,
      tileMeters,
      normalStrength,
      worldOptions: this._terrainOptions,
    });
    const pixelRes = this.pixelSkin.enable();
    setCastlePixelTextures({
      seed: this._terrainSeed + 1326,
      tileSize,
      normalStrength,
    });

    if (this.assetManager) {
      this.assetManager.markPersistent(
        this.terrain.material,
        this.terrain.groundGrassTex,
        this.terrain.mesh,
        this.terrain.pathRibbon,
        this.vegetation.group,
        this.water.streamGroup,
      );
      if (pixelRes) {
        this.assetManager.markPersistent(
          pixelRes.albedoTex,
          pixelRes.normalRoughTex,
          pixelRes.controlTex,
        );
      }
    }
  }

  // Walkable height: terrain, raised by interior floors, the moving stair, and
  // the tops of box colliders you are already standing at or above (ledges).
  groundHeight(x, z, fromY = -Infinity) {
    let base = terrainHeight(x, z, this._terrainSeed, this._terrainOptions);
    if (fromY > -Infinity) {
      const boxes = [];
      for (const c of this.collidersNear(x, z, 1)) {
        if (c.type === 'box' && c.box) boxes.push(c.box);
      }
      base = ledgeHeight(x, z, fromY, boxes, base);
    }
    const cr = this.classroom;
    if (cr) {
      const b = cr.bounds;
      // The classroom sits on a plinth, so its floor is the walking surface
      if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) {
        base = Math.max(base, cr.floorY + 0.3);
      }
    }
    if (this.stair) {
      const s = this.stair.surfaceHeight({ x, z });
      if (s !== null && s > base) return s;
    }
    return base;
  }

  get waterLevel() { return WATER_LEVEL; }

  collidersNear(x, z, radius = 2) {
    const out = [];
    const seen = new Set();
    const min = -Math.ceil(radius / this.cellSize), max = Math.ceil(radius / this.cellSize);
    const bx = Math.floor(x / this.cellSize), bz = Math.floor(z / this.cellSize);
    for (let gx = bx + min; gx <= bx + max; gx++) {
      for (let gz = bz + min; gz <= bz + max; gz++) {
        const cell = this.grid.get(gx + ':' + gz);
        if (!cell) continue;
        for (const c of cell) {
          if (!seen.has(c)) { seen.add(c); out.push(c); }
        }
      }
    }
    return out;
  }

  // Push a capsule (foot position + radius) out of colliders. Mutates pos.
  resolveCollisions(pos, radius, height) {
    resolveCapsuleColliders(
      pos,
      radius,
      height,
      this.collidersNear(pos.x, pos.z, radius + 2),
    );
  }

  // Camera obstruction: march from target toward desired camera pos, return
  // safe distance (against terrain + colliders).
  cameraClearance(from, dir, maxDist, margin = 0.35) {
    const steps = this.mobileMode ? 14 : 24;
    const p = this._camProbeVec;
    const out = this._camNearOut;
    const seen = this._camNearSeen;
    // Interiors have flat floors laid over sloped ground — the raw heightfield
    // would shove the camera into the player, so skip it while indoors.
    const indoors = (this._interior ?? 0) > 0.5;
    const min = -Math.ceil((margin + 1) / this.cellSize);
    const max = Math.ceil((margin + 1) / this.cellSize);
    for (let i = 1; i <= steps; i++) {
      const d = (i / steps) * maxDist;
      p.copy(from).addScaledVector(dir, d);
      if (!indoors && p.y < terrainHeight(p.x, p.z, this._terrainSeed, this._terrainOptions) + margin) return Math.max(0.5, d - margin * 2);

      out.length = 0;
      seen.clear();
      const bx = Math.floor(p.x / this.cellSize), bz = Math.floor(p.z / this.cellSize);
      for (let gx = bx + min; gx <= bx + max; gx++) {
        for (let gz = bz + min; gz <= bz + max; gz++) {
          const cell = this.grid.get(gx + ':' + gz);
          if (!cell) continue;
          for (let k = 0; k < cell.length; k++) {
            const c = cell[k];
            if (!seen.has(c)) { seen.add(c); out.push(c); }
          }
        }
      }
      for (let k = 0; k < out.length; k++) {
        const c = out[k];
        if (c.camBlock === false) continue;
        if (c.type === 'cylinder') {
          if (p.y < c.topY && Math.hypot(p.x - c.x, p.z - c.z) < c.r + margin) {
            return Math.max(0.5, d - margin * 2);
          }
        } else if (c.box.distanceToPoint(p) < margin) {
          return Math.max(0.5, d - margin * 2);
        }
      }
    }
    return maxDist;
  }

  setBuildingQuality(opts) {
    Object.assign(this._buildingVisOpts, opts);
  }

  update(dt, elapsed, weather = null, playerPos = null) {
    // Indoor factor eases fog/sun down inside the great hall
    let biomeWeights = null;
    if (playerPos) {
      const inside = (this.castle.isInsideHall(playerPos) || this.cavern.isInside(playerPos)
        || this.classroom.isInside(playerPos)) ? 1 : 0;
      this._interior = THREE.MathUtils.lerp(this._interior ?? 0, inside, 1 - Math.exp(-3 * dt));
      this.sky.interiorFactor = this._interior;
      biomeWeights = biomeAt(playerPos.x, playerPos.z).weights;
    }
    this.sky.update(dt, elapsed, weather, biomeWeights);
    if (playerPos) this.terrain.update(playerPos);
    this.vegetation.update(dt, elapsed, playerPos);
    this.water.update(dt, elapsed);
    this.castle.update(dt, elapsed, playerPos);
    this.settlements.update(dt, elapsed, playerPos, this._buildingVisOpts);
    this.biomeLandmarks.updateVisibility(playerPos, this._buildingVisOpts);
    this.cavern.update(dt, elapsed, playerPos);
    this.classroom.update(dt, elapsed, playerPos);
    this.stair.update(dt, elapsed);
    if (weather) {
      this.terrain.setWetness(weather.wetness);
      this.terrain.setSnow(weather.snowCover);
      this.vegetation.setSnow(weather.snowCover);
    }
    // Window glow at night
    const night = 1 - THREE.MathUtils.smoothstep(this.sky.sunElevation ?? 1, -0.12, 0.15);
    this.castle.setNightAmount(night);
    this.settlements.setNightAmount(night);
  }
}
