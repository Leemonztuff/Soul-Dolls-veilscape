import * as THREE from 'three';

// Gestor y creador de billboards 2D utilizando las texturas PNG de vegetación y decoraciones.

const textureLoader = new THREE.TextureLoader();
const textureCache = new Map();

export const BILLBOARD_PATHS = Object.freeze({
  // 2D Vegetation - Trees
  'arbol_hongo.png': '2d/vegetation/trees/arbol_hongo.png',
  'arbol_hongo_arcano.png': '2d/vegetation/trees/arbol_hongo_arcano.png',
  'arbol_pino.png': '2d/vegetation/trees/arbol_pino.png',
  'arbol_pino_nieve.png': '2d/vegetation/trees/arbol_pino_nieve.png',
  'arbol_roble.png': '2d/vegetation/trees/arbol_roble.png',
  'arbol_sauce.png': '2d/vegetation/trees/arbol_sauce.png',
  // 2D Vegetation - Shrubs
  'arbusto_arcano.png': '2d/vegetation/shrubs/arbusto_arcano.png',
  'arbusto_espinoso.png': '2d/vegetation/shrubs/arbusto_espinoso.png',
  // 2D Vegetation - Ground flora
  'flower_patch.png': '2d/vegetation/ground_flora/flower_patch.png',
  'hierba_alta_clump.png': '2d/vegetation/ground_flora/hierba_alta_clump.png',
  'hierba_alta_flower.png': '2d/vegetation/ground_flora/hierba_alta_flower.png',
  'mushroom.png': '2d/vegetation/ground_flora/mushroom.png',
  'stump.png': '2d/vegetation/ground_flora/stump.png',
  // 2D Props & Structures
  'boulder.png': '2d/props/boulder.png',
  'capsule_pedestal.png': '2d/props/capsule_pedestal.png',
  'cave_entrance.png': '2d/props/cave_entrance.png',
  'crystal.png': '2d/props/crystal.png',
  'faroles_ciudad.png': '2d/props/faroles_ciudad.png',
  'fence.png': '2d/props/fence.png',
  'heal_machine.png': '2d/props/heal_machine.png',
  'pillar.png': '2d/props/pillar.png',
});

export function resolveBillboardUrl(filename) {
  const rel = BILLBOARD_PATHS[filename] || filename;
  return `./assets/${rel}`;
}

export function getBillboardTexture(filename) {
  const url = resolveBillboardUrl(filename);
  if (!textureCache.has(url)) {
    const tex = textureLoader.load(url);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    textureCache.set(url, tex);
  }
  return textureCache.get(url);
}

export function createBillboard(filename, width = 2, height = 3, options = {}) {
  const tex = getBillboardTexture(filename);
  const mat = new THREE.SpriteMaterial({
    map: tex,
    color: options.color ?? 0xf3f5ef,
    transparent: true,
    alphaTest: 0.15,
    depthWrite: options.depthWrite ?? false,
    ...options,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(width, height, 1);
  return sprite;
}
