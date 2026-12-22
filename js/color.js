// Colour math: sRGB <-> linear <-> XYZ (D65) <-> CIELAB, CIEDE2000, sampling helpers.
// Pure functions, no DOM: unit-tested in tests/color.test.mjs.

const M_SRGB = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.0721750],
  [0.0193339, 0.1191920, 0.9503041],
];
const M_SRGB_INV = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.9692660, 1.8760108, 0.0415560],
  [0.0556434, -0.2040259, 1.0572252],
];
const WHITE = [0.95047, 1.0, 1.08883];
/** Linear value the paper is normalised to (≈ L* 95, like real white paper). */
export const PAPER = 0.88;

const mul = (m, v) => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];

export function srgbToLinear(c8) {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb8(c) {
  const v = Math.min(1, Math.max(0, c));
  const s = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

export function xyzToLab([x, y, z]) {
  const d = 6 / 29;
  const f = (t) => (t > d ** 3 ? Math.cbrt(t) : t / (3 * d * d) + 4 / 29);
  const fx = f(x / WHITE[0]), fy = f(y / WHITE[1]), fz = f(z / WHITE[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToXyz([L, a, b]) {
  const d = 6 / 29;
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const inv = (t) => (t > d ? t ** 3 : 3 * d * d * (t - 4 / 29));
  return [inv(fx) * WHITE[0], inv(fy) * WHITE[1], inv(fz) * WHITE[2]];
}

/** sRGB 0..255 triple -> Lab, with the given paper colour (0..255 triple) mapped to PAPER white. */
export function rgbToLab(rgb, paper = [255, 255, 255]) {
  const lin = rgb.map((c, i) => (srgbToLinear(c) / Math.max(1e-6, srgbToLinear(paper[i]))) * PAPER);
  return xyzToLab(mul(M_SRGB, lin));
}

export function labToHex(lab) {
  const lin = mul(M_SRGB_INV, labToXyz(lab));
  return "#" + lin.map((c) => linearToSrgb8(c).toString(16).padStart(2, "0")).join("");
}

export function hexToRgb(hex) {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

export const chroma = (lab) => Math.hypot(lab[1], lab[2]);

/** CIEDE2000 colour difference. */
export function deltaE2000(l1, l2) {
  const [L1, a1, b1] = l1, [L2, a2, b2] = l2;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
  const Cb = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const hue = (b, a) => { const h = Math.atan2(b, a) / rad; return h < 0 ? h + 360 : h; };
  const h1p = hue(b1, a1p), h2p = hue(b2, a2p);
  const dLp = L2 - L1, dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360; else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lbp = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
  let hbp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbp /= 2;
    else hbp = hbp < 360 ? (hbp + 360) / 2 : (hbp - 360) / 2;
  }
  const T = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad)
    + 0.32 * Math.cos((3 * hbp + 6) * rad) - 0.2 * Math.cos((4 * hbp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp, Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

/**
 * Robust colour of a printed legend square: drop the printed glyph by 2-means on the pixels
 * and take the per-channel median of the majority cluster.
 * @param {Uint8ClampedArray} data RGBA pixels
 */
export function dominantColor(data) {
  const px = [];
  for (let i = 0; i < data.length; i += 4) px.push([data[i], data[i + 1], data[i + 2]]);
  if (!px.length) return [255, 255, 255];
  const lum = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
  let A = px.reduce((m, p) => (lum(p) < lum(m) ? p : m)), B = px.reduce((m, p) => (lum(p) > lum(m) ? p : m));
  let sel = new Array(px.length).fill(true);
  const d2 = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
  for (let it = 0; it < 10; it++) {
    sel = px.map((p) => d2(p, A) < d2(p, B));
    const ga = px.filter((_, i) => sel[i]), gb = px.filter((_, i) => !sel[i]);
    if (!ga.length || !gb.length) break;
    const mean = (g) => [0, 1, 2].map((k) => g.reduce((s, p) => s + p[k], 0) / g.length);
    A = mean(ga); B = mean(gb);
  }
  const ga = px.filter((_, i) => sel[i]), gb = px.filter((_, i) => !sel[i]);
  const major = ga.length >= gb.length ? ga : gb;
  const med = (k) => { const v = major.map((p) => p[k]).sort((x, y) => x - y); return v[v.length >> 1]; };
  return [med(0), med(1), med(2)];
}

/**
 * Colour of a legend square around a tap, robust to the printed glyph and to paper gaps:
 * pixels close to the paper colour (white glyphs, gaps between squares) are dropped first,
 * then dominantColor() splits off dark glyphs. Very pale squares fall back to all pixels.
 */
export function swatchColor(data, paper) {
  if (!paper) return dominantColor(data);
  const keep = [];
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    total++;
    const d = Math.hypot(data[i] - paper[0], data[i + 1] - paper[1], data[i + 2] - paper[2]);
    if (d > 28) keep.push(data[i], data[i + 1], data[i + 2], 255);
  }
  if (keep.length / 4 < total * 0.2) return dominantColor(data);
  return dominantColor(new Uint8ClampedArray(keep));
}

/** Bright paper colour of a region: median of the brightest quarter of pixels. */
export function paperColor(data) {
  const px = [];
  for (let i = 0; i < data.length; i += 4) px.push([data[i], data[i + 1], data[i + 2]]);
  px.sort((p, q) => (q[0] + q[1] + q[2]) - (p[0] + p[1] + p[2]));
  const top = px.slice(0, Math.max(1, px.length >> 2));
  const med = (k) => { const v = top.map((p) => p[k]).sort((x, y) => x - y); return v[v.length >> 1]; };
  return [med(0), med(1), med(2)];
}
