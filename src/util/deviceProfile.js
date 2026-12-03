export function isCompactViewport(width, height) {
  const shortSide = Math.min(width, height);
  const longSide = Math.max(width, height);
  return shortSide <= 600 && longSide <= 1000;
}

export function prefersTouchLayout() {
  if (typeof window === 'undefined') return false;
  const forced = new URLSearchParams(window.location.search).get('mobile') === '1';
  return forced
    || 'ontouchstart' in window
    || (navigator.maxTouchPoints || 0) > 0
    || window.matchMedia?.('(pointer: coarse)').matches
    || isCompactViewport(window.innerWidth, window.innerHeight);
}

let cachedGpuProfile = null;

export function detectGpuProfile() {
  if (cachedGpuProfile) return cachedGpuProfile;
  if (typeof document === 'undefined') {
    cachedGpuProfile = {
      renderer: '',
      isSoftwareGl: false,
      isLowEndGpu: false,
      maxTextureSize: 2048,
      maxAnisotropy: 1,
    };
    return cachedGpuProfile;
  }
  let rendererStr = '';
  let isSoftwareGl = false;
  let maxTextureSize = 2048;
  let maxAnisotropy = 1;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) {
      isSoftwareGl = true;
    } else {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      rendererStr = String(gl.getParameter(param) || '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
      maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 2048;
      const anisoExt = gl.getExtension('WEBGL_EXT_texture_filter_anisotropic')
        || gl.getExtension('EXT_texture_filter_anisotropic');
      if (anisoExt) {
        maxAnisotropy = Number(
          gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT),
        ) || 1;
      }
    }
  } catch {
    // Headless or restricted WebGL context
  }
  const isLowEndGpu = isSoftwareGl
    || /Mali-G3|Mali-G5[0-2]|Mali-T|Adreno\s*(?:TM\s*)?(?:3\d\d|4\d\d|50\d|51\d|530|610|612)|PowerVR|Apple A(?:8|9|10)\b/i.test(rendererStr);
  cachedGpuProfile = {
    renderer: rendererStr,
    isSoftwareGl,
    isLowEndGpu,
    maxTextureSize: Math.max(512, maxTextureSize),
    maxAnisotropy: Math.max(1, maxAnisotropy),
  };
  return cachedGpuProfile;
}

function readQualityOverride() {
  if (typeof window === 'undefined') return null;
  try {
    const qp = new URLSearchParams(window.location.search).get('perf');
    if (qp) return qp.toLowerCase();
  } catch { /* ignore */ }
  try {
    const ls = window.localStorage?.getItem('veilspire.quality');
    if (ls) return ls.toLowerCase();
  } catch { /* ignore */ }
  return null;
}

export function getDeviceTier({
  mobile = prefersTouchLayout(),
  deviceMemory = typeof navigator !== 'undefined' ? navigator.deviceMemory : undefined,
  hardwareConcurrency = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined,
  gpu = detectGpuProfile(),
  viewport = typeof window !== 'undefined'
    ? { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 }
    : null,
  override = readQualityOverride(),
} = {}) {
  if (override === 'eco' || override === 'potato' || override === 'ultra-low') return 'eco';
  if (override === 'low' || override === 'mid' || override === 'medium' || override === 'high') {
    return override === 'medium' ? 'mid' : override;
  }

  if (gpu?.isSoftwareGl) return 'low';
  if (!mobile) return 'high';

  const mem = Number.isFinite(deviceMemory) ? deviceMemory : 4;
  const cores = Number.isFinite(hardwareConcurrency) ? hardwareConcurrency : 6;
  const lowMem = mem <= 3;
  const lowCpu = cores <= 4;
  const tightBudget = mem <= 4 && cores <= 6;
  const highDprSmallPhone = Boolean(viewport && Math.min(viewport.width, viewport.height) <= 430 && (viewport.dpr || 1) >= 2.5);

  if (lowMem && lowCpu) return 'eco';
  if (gpu?.isLowEndGpu || lowMem || lowCpu || (tightBudget && highDprSmallPhone)) {
    return 'low';
  }
  return 'mid';
}

export function isLowEndMobile(opts) {
  const tier = getDeviceTier(opts);
  return tier === 'low' || tier === 'eco';
}
