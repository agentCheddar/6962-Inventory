/**
 * Makes each part fill its photo frame, instead of sitting small in the
 * middle of a store photo's white space.
 *
 * By default this is worked out by the app: it looks at a small copy of the
 * photo, finds the part against the plain background, and zooms to it with a
 * little margin. A photo with a busy background (one taken in the shop) fills
 * the frame instead. The answer is remembered on this device, not on the sheet.
 *
 * When someone sets the zoom by hand (the slider on the part form), that is
 * saved on the sheet, at the end of the photo's link:
 *   https://…/WCP-0354.png#zoom=1.8,0.5,0.46
 *                               zoom, and the spot in the middle of the
 *                               frame (0 to 1, across and down)
 * Browsers ignore what comes after "#" in a picture's address, so the link
 * still works everywhere else.
 */
import { h } from "./ui.js";

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 4;

/** Blank space left on each side of the part, as a share of the frame. */
const MARGIN = 0.05;
/** The whole photo, just fitting the frame. */
const WHOLE = { zoom: 1, x: 0.5, y: 0.5 };

/* ---- The zoom saved in a link ------------------------------------------ */

const ZOOM_PART = /#zoom=([\d.]+),([\d.]+),([\d.]+)$/;

/** Split a photo link into the photo itself and its hand-set zoom (or null). */
export function splitZoom(value) {
  const text = String(value || "").trim();
  const match = ZOOM_PART.exec(text);
  if (!match) return { src: text, fit: null };
  const [zoom, x, y] = match.slice(1).map(Number);
  const ok = zoom >= ZOOM_MIN && zoom <= ZOOM_MAX && x >= 0 && x <= 1 && y >= 0 && y <= 1;
  return { src: text.slice(0, match.index), fit: ok ? { zoom, x, y } : null };
}

/** Put a hand-set zoom on the end of a photo link. */
export function joinZoom(src, fit) {
  if (!src || !fit) return src;
  return `${src}#zoom=${[fit.zoom, fit.x, fit.y].map((n) => Number(n.toFixed(3))).join(",")}`;
}

/* ---- Showing a photo --------------------------------------------------- */

/**
 * A photo in a frame that crops to the part. Without a hand-set zoom it
 * shows the whole photo first, then zooms once the part has been found.
 */
export function zoomedPhoto(value, { className = "", alt = "", onError = null } = {}) {
  const { src, fit } = splitZoom(value);
  const img = h("img", { src, alt, loading: "lazy", referrerpolicy: "no-referrer" });
  const frame = h("span", { class: `photo ${className}`.trim() }, img);
  if (onError) img.addEventListener("error", () => onError(frame), { once: true });
  const known = fit || remembered(src);
  if (known) applyZoom(img, known);
  // Only once it has loaded, so photos further down the page (which load
  // when you scroll to them) aren't read before anyone sees them.
  else img.addEventListener("load", () => findPart(src).then((found) => applyZoom(img, found)), { once: true });
  return frame;
}

/** Zoom a picture in its frame. The frame is square and hides the rest. */
export function applyZoom(img, { zoom, x, y }) {
  img.style.transform = `scale(${zoom}) translate(${(0.5 - x) * 100}%, ${(0.5 - y) * 100}%)`;
}

/* ---- Finding the part -------------------------------------------------- */

// Change the number at the end when the finding below changes, so every
// device works its photos out again.
const KEY = "inventory-photo-zoom-1";
const REMEMBER = 1000;
let memory = null;
const looking = new Map();

function remembered(src) {
  if (!memory) {
    try {
      memory = new Map(JSON.parse(localStorage.getItem(KEY) || "[]"));
    } catch {
      memory = new Map();
    }
  }
  const found = memory.get(src);
  return found ? { zoom: found[0], x: found[1], y: found[2] } : null;
}

function remember(src, { zoom, x, y }) {
  if (src.startsWith("data:")) return; // a photo just taken: far too long to keep
  memory.set(src, [zoom, x, y].map((n) => Number(n.toFixed(3))));
  if (memory.size > REMEMBER) memory.delete(memory.keys().next().value);
  try {
    localStorage.setItem(KEY, JSON.stringify([...memory]));
  } catch {
    // No room: it's worked out again next time.
  }
}

/**
 * The zoom that makes the part fill the frame. If the photo can't be read,
 * that's the whole photo.
 */
export function findPart(src) {
  const known = remembered(src);
  if (known) return Promise.resolve(known);
  if (!looking.has(src)) {
    const work = readPhoto(src)
      .then((picture) => {
        const fit = fitBox(partBox(picture), picture);
        remember(src, fit);
        return fit;
      })
      .catch(() => WHOLE)
      .finally(() => looking.delete(src));
    looking.set(src, work);
  }
  return looking.get(src);
}

/** The photo's pixels, shrunk to at most 200 a side. */
async function readPhoto(src) {
  const img = new Image();
  // Asks the store for permission to read the pixels, not just show them.
  img.crossOrigin = "anonymous";
  img.referrerPolicy = "no-referrer";
  img.src = readableLink(src, 400);
  await img.decode();
  const scale = 200 / Math.max(img.naturalWidth, img.naturalHeight);
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#ffffff"; // behind see-through PNGs, like the frame
  context.fillRect(0, 0, width, height);
  context.drawImage(img, 0, 0, width, height);
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

/** The address of a copy whose pixels can be read, about `size` pixels wide
 *  from the sites that can make one that size. */
export function readableLink(src, size) {
  if (src.startsWith("data:")) return src;
  const url = new URL(src);
  // Drive's own address can't be read by other sites; Google's picture
  // address for the same file can.
  if (url.hostname === "drive.google.com" && url.searchParams.get("id")) {
    return `https://lh3.googleusercontent.com/d/${encodeURIComponent(url.searchParams.get("id"))}=w${size}`;
  }
  if (url.hostname === "cdn.shopify.com") url.searchParams.set("width", String(size));
  return url.toString();
}

/**
 * The box around the part, in pixels, or null if the background isn't plain.
 *   1. The background is the usual colour along the photo's edge.
 *   2. Everything clearly different from it is grouped into blobs.
 *   3. Small blobs in a corner are the store's logos: leave them out.
 */
export function partBox({ width, height, data }) {
  const edge = [];
  for (let x = 0; x < width; x++) edge.push(x, (height - 1) * width + x);
  for (let y = 0; y < height; y++) edge.push(y * width, y * width + width - 1);
  const middle = (channel) => edge.map((i) => data[i * 4 + channel]).sort((a, b) => a - b)[edge.length >> 1];
  const back = [middle(0), middle(1), middle(2)];
  const differs = (i) => Math.max(Math.abs(data[i * 4] - back[0]), Math.abs(data[i * 4 + 1] - back[1]), Math.abs(data[i * 4 + 2] - back[2])) > 22;
  if (edge.filter(differs).length > edge.length * 0.3) return null;

  const seen = new Uint8Array(width * height);
  const blobs = [];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || !differs(start)) continue;
    const blob = { size: 0, left: width, right: 0, top: height, bottom: 0 };
    const queue = [start];
    seen[start] = 1;
    while (queue.length) {
      const i = queue.pop();
      const x = i % width;
      const y = (i - x) / width;
      blob.size++;
      blob.left = Math.min(blob.left, x);
      blob.right = Math.max(blob.right, x + 1);
      blob.top = Math.min(blob.top, y);
      blob.bottom = Math.max(blob.bottom, y + 1);
      // Reach over gaps of a pixel or two, so a logo's letters are one blob.
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (!seen[n] && differs(n)) {
            seen[n] = 1;
            queue.push(n);
          }
        }
      }
    }
    blobs.push(blob);
  }

  const biggest = Math.max(0, ...blobs.map((b) => b.size));
  const inCorner = (b) => {
    const x = (b.left + b.right) / 2 / width;
    const y = (b.top + b.bottom) / 2 / height;
    return (x < 0.3 || x > 0.7) && (y < 0.25 || y > 0.75);
  };
  const keep = blobs.filter((b) => b.size >= 12 && (b.size === biggest || !(inCorner(b) && b.size < biggest * 0.3)));
  if (!keep.length) return null;
  return {
    left: Math.min(...keep.map((b) => b.left)),
    right: Math.max(...keep.map((b) => b.right)),
    top: Math.min(...keep.map((b) => b.top)),
    bottom: Math.max(...keep.map((b) => b.bottom)),
  };
}

/** The zoom that shows a box as big as fits a square frame. */
export function fitBox(box, { width, height }) {
  const side = Math.max(width, height); // the whole photo fits the frame by its longer side
  // No plain background: fill the frame, cutting a little off the two long
  // ends. Not more than a third in all, or a very long photo loses the part.
  if (!box) return { ...WHOLE, zoom: Math.min(1.5, side / Math.min(width, height)) };
  // The part runs off the photo (a long belt): shrinking it to make a margin
  // would only show where the photo was cut.
  if (box.right - box.left >= width - 2 || box.bottom - box.top >= height - 2) return WHOLE;
  const biggest = Math.max(box.right - box.left, box.bottom - box.top) / side;
  return {
    zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, (1 - 2 * MARGIN) / biggest)),
    x: 0.5 + ((box.left + box.right) / 2 - width / 2) / side,
    y: 0.5 + ((box.top + box.bottom) / 2 - height / 2) / side,
  };
}
