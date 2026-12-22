// Pulls five colours out of album art, and turns them into what the presets use.

// Dusk: warm coral, slate blue, amber, plum, sea green.
export const DEFAULT_PALETTE = [
  [226, 104, 78],
  [74, 98, 156],
  [214, 164, 92],
  [118, 74, 116],
  [72, 138, 128],
];

export function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [(h * 60 + 360) % 360, Math.min(1, s), l];
}

export function hslToRgb([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const f = (n) => {
    const k = (n + (((h % 360) + 360) % 360) / 30) % 12;
    return Math.round(255 * (l - (c / 2) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

const hueDistance = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const vivid = ([h, s, l]) => hslToRgb([h, clamp(s * 1.1, 0.4, 0.9), clamp(l, 0.45, 0.66)]);

/** @param {Uint8ClampedArray} data RGBA pixels */
export function paletteFromPixels(data) {
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { n: 0, r: 0, g: 0, b: 0 }));
    b.n++; b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2];
  }

  const candidates = [...buckets.values()]
    .map((b) => {
      const hsl = rgbToHsl([b.r / b.n, b.g / b.n, b.b / b.n]);
      const [, s, l] = hsl;
      const chroma = s * (1 - Math.abs(2 * l - 1));
      return { hsl, chroma, score: Math.sqrt(b.n) * (chroma ** 2 + 0.01) };
    })
    .sort((a, b) => b.score - a.score);

  const picked = [];
  for (const c of candidates) {
    if (c.chroma < 0.18) continue;
    if (picked.every((p) => hueDistance(p[0], c.hsl[0]) > 28)) picked.push(c.hsl);
    if (picked.length === 5) break;
  }

  // Black-and-white covers get a cool silver-to-blue set instead of invented bright hues.
  if (!picked.length) {
    return [[214, 0.7, 0.68], [250, 0.55, 0.62], [195, 0.6, 0.66], [228, 0.45, 0.72], [265, 0.5, 0.66]].map(hslToRgb);
  }

  // Fill up with neighbours of the colours that are really there.
  const shifts = [34, -34, 62, -62];
  const found = picked.length;
  for (let i = 0; picked.length < 5; i++) {
    const [h, s, l] = picked[i % found];
    picked.push([(h + shifts[i % shifts.length] + 360) % 360, s, l]);
  }
  return picked.map(vivid);
}

/** Resolves to a palette, or null if the image can't be read. */
export function paletteFromUrl(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 48;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 48, 48);
        resolve(paletteFromPixels(ctx.getImageData(0, 0, 48, 48).data));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** A stable palette for songs without art (demo search results). */
export function paletteFromText(text) {
  let hash = 2166136261;
  for (const ch of String(text)) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619);
  const base = (hash >>> 0) % 360;
  return [0, -55, 160, 45, -105].map((d) => hslToRgb([(base + d + 360) % 360, 0.62, 0.56]));
}

const chromaOf = ([, s, l]) => s * (1 - Math.abs(2 * l - 1));

/**
 * Colours for the presets, from a five-colour palette:
 * accent  one word per line on black (always light enough to read),
 * mesh    four darkened colours behind white text,
 * tint    a near-black wash for the editorial background.
 */
export function presetColors(palette) {
  const hsl = palette.map(rgbToHsl);
  const best = hsl.reduce((a, b) => (chromaOf(b) > chromaOf(a) ? b : a));
  return {
    accent: hslToRgb([best[0], clamp(best[1], 0.72, 1), 0.64]),
    mesh: hsl.slice(0, 4).map(([h, s, l]) => hslToRgb([h, clamp(s, 0.35, 0.8), clamp(l, 0.3, 0.44)])),
    tint: hslToRgb([hsl[0][0], clamp(hsl[0][1] * 0.5, 0.1, 0.3), 0.12]),
  };
}
