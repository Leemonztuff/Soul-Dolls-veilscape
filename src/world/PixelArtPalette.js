// SoulDolls - Veilspire Brand Kit Palette & Hue-Shifted Pixel Art Ramps.
//
// Core brand hexes come directly from src/index.css & src/ui/HUD.js so world
// terrain, architecture and foliage share one cohesive visual identity.

export const BRAND_KIT = {
  obsidian: '#0b090e',
  slateNight: '#14111c',
  plumShadow: '#24123a',
  arcanePurple: '#3c1c6f',
  violetGlow: '#9b6bff',
  bronzeUmber: '#5c4227',
  brassGold: '#a67f46',
  sunGold: '#e8b84a',
  amberGlow: '#f4d072',
  parchment: '#f1e6c8',
  ivory: '#fff9ef',
  deepTeal: '#1f6c66',
  aetherTeal: '#5fe4d3',
  iceMint: '#85e9dd',
  crimsonDeep: '#911934',
  crimsonRose: '#c2234b',
  emberPink: '#e33e66',
};

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// 4-stop hue-shifted pixel-art ramps (deep shadow -> mid shadow -> midtone -> highlight)
// plus optional accent flecks pulled from the SoulDolls Brand Bible.
export const PIXEL_BIOME_RAMPS = {
  grass: {
    label: 'Pradera Esmeralda',
    preview: '#3f8452',
    stops: ['#142029', '#1f5343', '#3f8452', '#7cb368'].map(hexToRgb),
    accent: hexToRgb('#f4d072'),
  },
  meadow: {
    label: 'Pradera Dorada',
    preview: '#a67f46',
    stops: ['#221828', '#5c4227', '#a67f46', '#e8b84a'].map(hexToRgb),
    accent: hexToRgb('#f1e6c8'),
  },
  magical: {
    label: 'Bosque Arcano',
    preview: '#3c1c6f',
    stops: ['#0b090e', '#24123a', '#245864', '#5fe4d3'].map(hexToRgb),
    accent: hexToRgb('#9b6bff'),
  },
  leafLitter: {
    label: 'Hojarasca Carmesí',
    preview: '#6b323b',
    stops: ['#14111c', '#3d1c2b', '#73383c', '#b97b49'].map(hexToRgb),
    accent: hexToRgb('#e33e66'),
  },
  swamp: {
    label: 'Pantano Umbrío',
    preview: '#264538',
    stops: ['#0b090e', '#172826', '#264538', '#4d6f52'].map(hexToRgb),
    accent: hexToRgb('#5fe4d3'),
  },
  road: {
    label: 'Camino Real',
    preview: '#806143',
    stops: ['#1b131e', '#4d3729', '#806143', '#bfa065'].map(hexToRgb),
    accent: hexToRgb('#f1e6c8'),
  },
  sand: {
    label: 'Arena Pergamino',
    preview: '#d1b57b',
    stops: ['#3a2824', '#8b683b', '#cfa968', '#f1e6c8'].map(hexToRgb),
    accent: hexToRgb('#fff9ef'),
  },
  rock: {
    label: 'Roca Pizarra',
    preview: '#5b5268',
    stops: ['#14111c', '#2e253d', '#5b5268', '#988fa2'].map(hexToRgb),
    accent: hexToRgb('#a67f46'),
  },
  snow: {
    label: 'Nieve Aether',
    preview: '#dff2ef',
    stops: ['#2e3354', '#5d7b9b', '#b8dcd9', '#fff9ef'].map(hexToRgb),
    accent: hexToRgb('#5fe4d3'),
  },
  castleWall: {
    label: 'Sillar Veilspire',
    preview: '#968b9b',
    stops: ['#14111c', '#3a3047', '#7b7184', '#d8cfbe'].map(hexToRgb),
    accent: hexToRgb('#a67f46'),
  },
  castleCourtyard: {
    label: 'Patio Real',
    preview: '#84788c',
    stops: ['#14111c', '#342b40', '#6d6478', '#c6bcaf'].map(hexToRgb),
    accent: hexToRgb('#e8b84a'),
  },
  woodPlank: {
    label: 'Madera Antigua',
    preview: '#6b4933',
    stops: ['#14111c', '#3b2421', '#6b4933', '#a67f46'].map(hexToRgb),
    accent: hexToRgb('#e8b84a'),
  },
};

export function quantizeRampColor(stops, t, bayerOffset = 0) {
  const n = stops.length - 1;
  const scaled = Math.max(0, Math.min(n - 1e-4, t * n + bayerOffset * 0.42));
  const idx = Math.floor(scaled);
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[Math.min(n, idx + 1)];
  // Blend tightly near transitions for authentic crisp stepped pixel clusters
  const stepT = frac < 0.35 ? 0 : (frac > 0.65 ? 1 : (frac - 0.35) / 0.3);
  return [
    Math.round(a[0] + (b[0] - a[0]) * stepT),
    Math.round(a[1] + (b[1] - a[1]) * stepT),
    Math.round(a[2] + (b[2] - a[2]) * stepT),
  ];
}
