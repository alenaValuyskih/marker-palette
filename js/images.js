// Image helpers: decode photos (EXIF orientation applied by the browser), downscale, thumbnails, blob URLs.

/** Decode an image blob into a canvas no larger than maxSide. */
export async function decodeImage(blob, maxSide = 2400) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    return { canvas, ctx, w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const toJpeg = (canvas, quality = 0.85) => new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));

/** Re-encode as a JPEG no larger than maxSide: keeps the device storage and backups small. */
export async function downscale(blob, maxSide, quality = 0.85) {
  const { canvas } = await decodeImage(blob, maxSide);
  return toJpeg(canvas, quality);
}

const quarter = (turns) => ((turns % 4) + 4) % 4;

/** Where a point of a w x h picture lands after clockwise quarter turns. */
export function turnPoint([x, y], w, h, turns) {
  return [[x, y], [h - y, x], [w - x, h - y], [y, w - x]][quarter(turns)];
}

/** Copy of a canvas after clockwise quarter turns. Pixels are moved, not resampled: colours stay exact. */
export function turnCanvas(canvas, turns) {
  const t = quarter(turns), w = canvas.width, h = canvas.height;
  const out = document.createElement("canvas");
  out.width = t % 2 ? h : w; out.height = t % 2 ? w : h;
  const ctx = out.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(...[[1, 0, 0, 1, 0, 0], [0, 1, -1, 0, h, 0], [-1, 0, 0, -1, w, h], [0, -1, 1, 0, 0, w]][t]);
  ctx.drawImage(canvas, 0, 0);
  return out;
}

/** Turn a stored picture. Returns the new picture and the size of the old one (for turnPoint). */
export async function turnImage(blob, turns) {
  const { canvas, w, h } = await decodeImage(blob, Infinity);
  return { blob: await toJpeg(turnCanvas(canvas, turns), 0.92), w, h };
}

const live = new Set();

/** Object URL that is released once no screen uses it any more (see revokeBlobUrls). */
export function blobUrl(blob) {
  const url = URL.createObjectURL(blob);
  live.add(url);
  return url;
}

/** Release every object URL except the ones the new screen shows. */
export function revokeBlobUrls(keep = new Set()) {
  for (const url of live) if (!keep.has(url)) { URL.revokeObjectURL(url); live.delete(url); }
}
