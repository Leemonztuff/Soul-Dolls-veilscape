import * as THREE from 'three';

// Gestor y creador de billboards 2D utilizando las texturas PNG de vegetación y decoraciones.

const textureLoader = new THREE.TextureLoader();
const textureCache = new Map();

export function getBillboardTexture(filename) {
  const url = `./assets/${filename}`;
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
