import * as THREE from 'three';

// Capa de Three.js reservada para entidades con silueta JFA (bzztbomb/three_js_outline).
// La capa 0 sigue siendo la escena principal; los personajes habilitan ambas capas.
export const OUTLINE_LAYER = 1;

let cachedToonRamp = null;

/**
 * Habilita o deshabilita la capa de contorno JFA en toda la jerarquía de mallas
 * conservando intacta la capa 0 de renderizado principal.
 */
export function enableOutlineLayer(root, enabled = true) {
  if (!root || typeof root.traverse !== 'function') return root;
  root.traverse((obj) => {
    if (!obj || !obj.layers) return;
    if (obj.isMesh || obj.isSkinnedMesh) {
      obj.layers.enable(0);
      if (enabled) obj.layers.enable(OUTLINE_LAYER);
      else obj.layers.disable(OUTLINE_LAYER);
    }
  });
  return root;
}

/**
 * Crea una textura rampa 1D estilo `manbust/three-js-toon-shader` con 4 bandas
 * discretas suavizadas ligeramente en los bordes para evitar aliasing.
 */
export function createToonRampTexture(bands = [0.40, 0.66, 0.90, 1.0]) {
  const width = 256;
  const data = new Uint8Array(width * 4);
  const thresholds = [0.24, 0.52, 0.80];
  const edge = 0.025;

  const smooth = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-5, e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  for (let i = 0; i < width; i++) {
    const u = i / (width - 1);
    let lum = bands[0];
    for (let k = 0; k < thresholds.length; k++) {
      const target = bands[Math.min(k + 1, bands.length - 1)];
      const m = smooth(thresholds[k] - edge, thresholds[k] + edge, u);
      lum = lum + (target - lum) * m;
    }
    const v = Math.max(0, Math.min(255, Math.round(lum * 255)));
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function getToonRampTexture() {
  if (!cachedToonRamp) {
    cachedToonRamp = createToonRampTexture();
  }
  return cachedToonRamp;
}

function forEachStandardMaterial(target, fn) {
  if (!target) return;
  if (target.isMaterial) {
    if (target.isMeshStandardMaterial) fn(target);
    return;
  }
  if (typeof target.traverse === 'function') {
    target.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && m.isMeshStandardMaterial) fn(m);
      }
    });
  }
}

/**
 * Encadena `onBeforeCompile` y `customProgramCacheKey` sin destruir hooks previos
 * (como `Terrain.js` uWet/uSnow o `Castle.js` addStoneDetail).
 */
export function chainOnBeforeCompile(mat, tag, injectFn) {
  if (!mat || !mat.isMeshStandardMaterial) return mat;
  if (mat.onBeforeCompile && mat.onBeforeCompile.__veilspireTag === tag) {
    return mat;
  }
  // Si el material ya tiene otro shader estilizado acoplado y conserva su hook, no duplicar.
  if (mat.onBeforeCompile && mat.onBeforeCompile.__veilspireTag) {
    return mat;
  }

  const prevCompile = typeof mat.onBeforeCompile === 'function' ? mat.onBeforeCompile : null;
  const prevCacheKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey : null;

  const wrappedCompile = (shader, renderer) => {
    if (prevCompile) prevCompile.call(mat, shader, renderer);
    injectFn(shader, mat, renderer);
  };
  wrappedCompile.__veilspireTag = tag;

  mat.onBeforeCompile = wrappedCompile;
  mat.customProgramCacheKey = () => {
    const prev = prevCacheKey ? prevCacheKey.call(mat) : '';
    return prev ? `${prev}|${tag}` : tag;
  };
  mat.userData.__veilspireShader = tag;
  mat.needsUpdate = true;
  return mat;
}

/**
 * 1) ZaneAtega/Three-js-Anime-Shader:
 *    Cel-shading de 2+1 bandas limpio sobre iluminación PBR (normalizando 1/PI),
 *    sombra violeta luminosa para conservar lectura facial y Fresnel rim light
 *    fino y nítido en el borde de la silueta.
 */
export function applyAnimeCharacterShader(target, opts = {}) {
  const shadowTint = new THREE.Color(opts.shadowTint ?? 0x4b3f72);
  const rimColor = new THREE.Color(opts.rimColor ?? 0xe4f1ff);
  const rimPower = opts.rimPower ?? 4.8;
  const rimStrength = opts.rimStrength ?? 0.22;
  const specThreshold = opts.specThreshold ?? 0.24;

  forEachStandardMaterial(target, (mat) => {
    chainOnBeforeCompile(mat, 'veilspire-anime-v1', (shader) => {
      shader.uniforms.uAnimeShadowTint = { value: shadowTint.clone() };
      shader.uniforms.uAnimeRimColor = { value: rimColor.clone() };
      shader.uniforms.uAnimeRimPower = { value: rimPower };
      shader.uniforms.uAnimeRimStrength = { value: rimStrength };
      shader.uniforms.uAnimeSpecThreshold = { value: specThreshold };

      shader.fragmentShader =
        `uniform vec3 uAnimeShadowTint;\n` +
        `uniform vec3 uAnimeRimColor;\n` +
        `uniform float uAnimeRimPower;\n` +
        `uniform float uAnimeRimStrength;\n` +
        `uniform float uAnimeSpecThreshold;\n` +
        shader.fragmentShader.replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          {
            vec3 vsLitDir = reflectedLight.directDiffuse;
            float vsLitLum = dot(vsLitDir, vec3(0.2126, 0.7152, 0.0722));
            float vsAlbedoLum = max(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.06);
            // Compensamos el factor 1/PI de PBR Lambert para obtener N·L efectivo
            float vsNdotL = clamp((vsLitLum / vsAlbedoLum) * 2.45, 0.0, 1.45);

            float vsCelMain = smoothstep(0.24, 0.34, vsNdotL);
            float vsCelHigh = smoothstep(0.84, 0.96, vsNdotL);
            float vsBand = mix(0.45, 1.12, vsCelMain) + vsCelHigh * 0.14;
            float vsScale = clamp(vsBand / max(vsNdotL, 0.28), 0.78, 1.42);

            reflectedLight.directDiffuse = vsLitDir * vsScale
              + diffuseColor.rgb * uAnimeShadowTint * (1.0 - vsCelMain) * 0.08;
            reflectedLight.indirectDiffuse *= mix(
              vec3(0.86) + uAnimeShadowTint * 0.36,
              vec3(1.10),
              vsCelMain
            );

            float vsSpecLum = dot(reflectedLight.directSpecular, vec3(0.2126, 0.7152, 0.0722));
            float vsSpecStep = smoothstep(uAnimeSpecThreshold * 0.75, uAnimeSpecThreshold * 1.15, vsSpecLum);
            reflectedLight.directSpecular *= (0.28 + 1.10 * vsSpecStep);

            float vsNV = clamp(dot(normalize(geometryNormal), normalize(geometryViewDir)), 0.0, 1.0);
            float vsFresnel = pow(1.0 - vsNV, uAnimeRimPower);
            float vsRimMask = smoothstep(0.58, 0.74, vsFresnel) * (0.30 + 0.70 * vsCelMain);
            reflectedLight.indirectSpecular += uAnimeRimColor * vsRimMask * uAnimeRimStrength * (0.45 + 0.55 * vsAlbedoLum);
          }`
        );
    });
  });
  return target;
}

/**
 * 2) craftzdog/ghibli-style-shader:
 *    Bandas pictóricas por umbrales de irradiancia normalizada (`brightnessThresholds`),
 *    luces solares cálidas sobre praderas vibrantes y sombras cerúleas aireadas,
 *    conservando vertexColors, nieve (`uSnow`) y humedad (`uWet`) del terreno.
 */
export function applyGhibliTerrainShader(target, opts = {}) {
  const thresholds = opts.thresholds
    ? new THREE.Vector3(...opts.thresholds)
    : new THREE.Vector3(0.26, 0.56, 0.88);
  const shadowTint = new THREE.Color(opts.shadowTint ?? 0x35537a);
  const sunTint = new THREE.Color(opts.sunTint ?? 0xfff5d6);

  forEachStandardMaterial(target, (mat) => {
    chainOnBeforeCompile(mat, 'veilspire-ghibli-v1', (shader) => {
      shader.uniforms.uGhibliThresholds = { value: thresholds.clone() };
      shader.uniforms.uGhibliShadowTint = { value: shadowTint.clone() };
      shader.uniforms.uGhibliSunTint = { value: sunTint.clone() };

      shader.fragmentShader =
        `uniform vec3 uGhibliThresholds;\n` +
        `uniform vec3 uGhibliShadowTint;\n` +
        `uniform vec3 uGhibliSunTint;\n` +
        shader.fragmentShader.replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          {
            vec3 vsLitDir = reflectedLight.directDiffuse;
            float vsLitLum = dot(vsLitDir, vec3(0.2126, 0.7152, 0.0722));
            float vsAlbedoLum = max(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.06);
            float vsNdotL = clamp((vsLitLum / vsAlbedoLum) * 2.45, 0.0, 1.45);

            float vsT0 = smoothstep(uGhibliThresholds.x - 0.055, uGhibliThresholds.x + 0.055, vsNdotL);
            float vsT1 = smoothstep(uGhibliThresholds.y - 0.055, uGhibliThresholds.y + 0.055, vsNdotL);
            float vsT2 = smoothstep(uGhibliThresholds.z - 0.06,  uGhibliThresholds.z + 0.06,  vsNdotL);
            float vsStep = 0.36 + vsT0 * 0.28 + vsT1 * 0.28 + vsT2 * 0.20;
            float vsScale = clamp(vsStep / max(vsNdotL, 0.22), 0.72, 1.54);

            vec3 vsWarm = mix(vec3(1.0), uGhibliSunTint, 0.45 * vsT1 + 0.55 * vsT2);
            vec3 vsGhibliDir = vsLitDir * vsScale * vsWarm;
            float vsOutLum = dot(vsGhibliDir, vec3(0.2126, 0.7152, 0.0722));
            vsGhibliDir = mix(vec3(vsOutLum), vsGhibliDir, 1.12);

            reflectedLight.directDiffuse = mix(vsLitDir, vsGhibliDir, 0.86);
            reflectedLight.indirectDiffuse *= mix(
              vec3(0.86) + uGhibliShadowTint * 0.36,
              vec3(1.12),
              vsT0
            );
            reflectedLight.directSpecular *= 0.16;
          }`
        );
    });
  });
  return target;
}

/**
 * 3) manbust/three-js-toon-shader:
 *    Lookup en textura rampa 1D (`uToonRamp`) por irradiancia normalizada para dar
 *    volumen estilizado limpio a castillo, cabañas, ruinas, caverna y props físicos.
 */
export function applyRampToonShader(target, opts = {}) {
  const rampTex = opts.rampTexture ?? getToonRampTexture();
  const shadowTint = new THREE.Color(opts.shadowTint ?? 0x3b4266);
  const strength = opts.strength ?? 0.82;

  forEachStandardMaterial(target, (mat) => {
    chainOnBeforeCompile(mat, 'veilspire-ramp-v1', (shader) => {
      shader.uniforms.uToonRamp = { value: rampTex };
      shader.uniforms.uToonShadowTint = { value: shadowTint.clone() };
      shader.uniforms.uToonStrength = { value: strength };

      shader.fragmentShader =
        `uniform sampler2D uToonRamp;\n` +
        `uniform vec3 uToonShadowTint;\n` +
        `uniform float uToonStrength;\n` +
        shader.fragmentShader.replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          {
            vec3 vsLitDir = reflectedLight.directDiffuse;
            float vsLitLum = dot(vsLitDir, vec3(0.2126, 0.7152, 0.0722));
            float vsAlbedoLum = max(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.06);
            float vsNdotL = clamp((vsLitLum / vsAlbedoLum) * 2.45, 0.0, 1.45);

            float vsRampU = clamp(vsNdotL / 1.15, 0.02, 0.98);
            float vsRampVal = texture2D(uToonRamp, vec2(vsRampU, 0.5)).r;
            float vsScale = clamp((vsRampVal * 1.12) / max(vsNdotL, 0.22), 0.70, 1.44);

            reflectedLight.directDiffuse = mix(vsLitDir, vsLitDir * vsScale, uToonStrength);
            reflectedLight.indirectDiffuse *= mix(
              vec3(0.88) + uToonShadowTint * 0.30,
              vec3(1.06),
              smoothstep(0.18, 0.42, vsNdotL)
            );
            float vsSpec = dot(reflectedLight.directSpecular, vec3(0.2126, 0.7152, 0.0722));
            reflectedLight.directSpecular *= (0.28 + 0.72 * smoothstep(0.16, 0.42, vsSpec));
          }`
        );
    });
  });
  return target;
}
