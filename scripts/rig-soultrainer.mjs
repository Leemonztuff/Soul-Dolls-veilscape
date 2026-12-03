import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { parseModelBuffer, configureParsedModel, inspectModelStats } from '../src/studio/ModelAutoConfigurator.js';

// Shims mínimos para ejecutar GLTFLoader/GLTFExporter en Node.js
if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
if (typeof globalThis.createImageBitmap === 'undefined') {
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} });
}
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class MockFileReader {
    async readAsArrayBuffer(blob) {
      this.result = await blob.arrayBuffer();
      this.onloadend?.({ target: this });
      this.onload?.({ target: this });
    }
  };
}

const SRC_PATH = path.resolve(process.cwd(), 'public/assets/3d/characters/soultrainer/soultrainerSD.glb');
const OUT_PATH = path.resolve(process.cwd(), 'public/assets/3d/characters/soultrainer/soultrainerSD-rigged.glb');

// Extrae los buffers originales de imágenes WebP y samplers/material del GLB fuente
// para re-inyectarlos sin pérdida tras la exportación del esqueleto y skinning en Node.
function extractOriginalWebPAssets(glbBuffer) {
  const jsonLen = glbBuffer.readUInt32LE(12);
  const json = JSON.parse(glbBuffer.toString('utf8', 20, 20 + jsonLen));
  const binStart = 20 + jsonLen + 8;

  const images = (json.images || []).map((img) => {
    const bv = json.bufferViews[img.bufferView];
    const offset = binStart + (bv.byteOffset || 0);
    const bytes = Buffer.from(glbBuffer.subarray(offset, offset + bv.byteLength));
    return {
      mimeType: img.mimeType || 'image/webp',
      bytes,
    };
  });

  return {
    samplers: json.samplers || [],
    textures: json.textures || [],
    materials: json.materials || [],
    images,
  };
}

function pad4(buf) {
  const rem = buf.length % 4;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(4 - rem, 0)]);
}

function injectWebPAssetsIntoGLB(exportedArrayBuffer, originalAssets) {
  const src = Buffer.from(exportedArrayBuffer);
  const jsonLen = src.readUInt32LE(12);
  const json = JSON.parse(src.toString('utf8', 20, 20 + jsonLen));
  const binHeaderOffset = 20 + jsonLen;
  const binLen = src.readUInt32LE(binHeaderOffset);
  const binStart = binHeaderOffset + 8;
  let binBuf = pad4(Buffer.from(src.subarray(binStart, binStart + binLen)));

  json.bufferViews = json.bufferViews || [];
  json.images = [];
  json.samplers = originalAssets.samplers.length
    ? originalAssets.samplers
    : [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
  json.textures = [];

  for (let i = 0; i < originalAssets.images.length; i++) {
    const img = originalAssets.images[i];
    const byteOffset = binBuf.length;
    const paddedImg = pad4(img.bytes);
    binBuf = Buffer.concat([binBuf, paddedImg]);

    const bvIndex = json.bufferViews.length;
    json.bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: img.bytes.length,
    });

    json.images.push({
      bufferView: bvIndex,
      mimeType: img.mimeType,
    });

    const origTex = originalAssets.textures[i] || {};
    json.textures.push({
      sampler: origTex.sampler ?? 0,
      extensions: {
        EXT_texture_webp: {
          source: i,
        },
      },
    });
  }

  // Actualizar material con texturas reales sin KHR_texture_transform (UVs ya horneados)
  const origMat = originalAssets.materials[0] || {};
  json.materials = [
    {
      name: 'SoulTrainerSD_Material',
      doubleSided: origMat.doubleSided ?? true,
      pbrMetallicRoughness: {
        baseColorFactor: [1, 1, 1, 1],
        metallicFactor: 1,
        roughnessFactor: 1,
        baseColorTexture: { index: 0 },
        ...(originalAssets.images.length > 1 ? { metallicRoughnessTexture: { index: 1 } } : {}),
      },
      ...(originalAssets.images.length > 2 ? { normalTexture: { index: 2 } } : {}),
    },
  ];

  json.buffers[0].byteLength = binBuf.length;
  json.extensionsUsed = Array.from(new Set([...(json.extensionsUsed || []), 'EXT_texture_webp']));
  json.extensionsRequired = Array.from(new Set([...(json.extensionsRequired || []), 'EXT_texture_webp']));

  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonRem = jsonBuf.length % 4;
  if (jsonRem !== 0) {
    jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(4 - jsonRem, 0x20)]);
  }

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const out = Buffer.alloc(totalLength);
  out.write('glTF', 0, 4, 'ascii');
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLength, 8);

  out.writeUInt32LE(jsonBuf.length, 12);
  out.write('JSON', 16, 4, 'ascii');
  jsonBuf.copy(out, 20);

  const outBinHeader = 20 + jsonBuf.length;
  out.writeUInt32LE(binBuf.length, outBinHeader);
  out.write('BIN\0', outBinHeader + 4, 4, 'ascii');
  binBuf.copy(out, outBinHeader + 8);

  return out;
}

async function main() {
  const srcBuf = fs.readFileSync(SRC_PATH);
  const originalAssets = extractOriginalWebPAssets(srcBuf);
  const ab = srcBuf.buffer.slice(srcBuf.byteOffset, srcBuf.byteOffset + srcBuf.byteLength);

  const parsed = await parseModelBuffer(ab, 'soultrainerSD.glb');
  const configured = configureParsedModel(parsed, {
    slotId: 'player',
    autoScale: true,
    autoGround: true,
    yawOffsetDeg: 0,
    autoRigIfUnrigged: true,
    skinningMode: 'smooth',
  });

  // Hornear KHR_texture_transform (repeat/offset) directamente en TEXCOORD_0 Float32
  // y limpiar texturas temporales antes de exportar la geometría/esqueleto con GLTFExporter.
  configured.root.traverse((obj) => {
    if (!obj.isMesh) return;
    const geom = obj.geometry;
    const uv = geom.attributes.uv;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const rep = mat?.map?.repeat || new THREE.Vector2(1, 1);
    const off = mat?.map?.offset || new THREE.Vector2(0, 0);
    if (uv) {
      const bakedUV = new Float32Array(uv.count * 2);
      for (let i = 0; i < uv.count; i++) {
        bakedUV[i * 2] = uv.getX(i) * rep.x + off.x;
        bakedUV[i * 2 + 1] = uv.getY(i) * rep.y + off.y;
      }
      geom.setAttribute('uv', new THREE.Float32BufferAttribute(bakedUV, 2));
    }
    obj.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1 });
  });

  const exporter = new GLTFExporter();
  const baseGlb = await new Promise((resolve, reject) => {
    exporter.parse(configured.root, resolve, reject, { binary: true, animations: [] });
  });

  const finalGlb = injectWebPAssetsIntoGLB(baseGlb, originalAssets);
  fs.writeFileSync(OUT_PATH, finalGlb);

  // Verificación round-trip del archivo generado
  const verifyAb = finalGlb.buffer.slice(finalGlb.byteOffset, finalGlb.byteOffset + finalGlb.byteLength);
  const reparsed = await parseModelBuffer(verifyAb, 'soultrainerSD-rigged.glb');
  const stats = inspectModelStats(reparsed.scene, reparsed.animations);
  const box = new THREE.Box3().setFromObject(reparsed.scene);

  console.log('Rigged GLB generado:', OUT_PATH);
  console.log('Tamaño:', `${(finalGlb.length / 1024).toFixed(1)} KB`);
  console.log('Stats:', {
    hasRig: stats.hasRig,
    rigStandard: stats.rigStandard,
    boneCount: stats.boneCount,
    rigCoverage: stats.rigCoverage,
    textureCount: stats.textureCount,
    rawSize: stats.rawSize,
    rawMinY: stats.rawMinY,
    boxMin: box.min.toArray().map((n) => +n.toFixed(3)),
    boxMax: box.max.toArray().map((n) => +n.toFixed(3)),
  });

  // Verificar integridad byte-a-byte de las 3 texturas WebP dentro del GLB final
  const outAssets = extractOriginalWebPAssets(finalGlb);
  for (let i = 0; i < originalAssets.images.length; i++) {
    const h1 = crypto.createHash('sha256').update(originalAssets.images[i].bytes).digest('hex').slice(0, 12);
    const h2 = crypto.createHash('sha256').update(outAssets.images[i].bytes).digest('hex').slice(0, 12);
    if (h1 !== h2) throw new Error(`Texture ${i} hash mismatch: ${h1} != ${h2}`);
  }
  console.log('Integridad WebP verificada: 3/3 texturas idénticas byte-a-byte.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
