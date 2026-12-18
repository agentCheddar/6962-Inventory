/**
 * Text sizes, set on the Settings page and remembered on this device only
 * (in the browser's localStorage), so each person can pick what they can read.
 *
 * Each kind of text has a CSS variable that multiplies its size, like
 * --size-titles: 1.2 for titles 20% bigger. In css/app.css, --size-all sets
 * the page's base size (so every rem follows it), and the others multiply
 * the type scale at the top (--step-…) and the map's labels.
 */

const KEY = "inventory-text-sizes";

/** The kinds of text, in the order the Settings page lists them. */
export const TEXT_KINDS = [
  { id: "all", label: "All text", hint: "Everything in the app. The ones below change on top of this." },
  { id: "titles", label: "Titles", hint: "Page titles and section headings." },
  { id: "small", label: "Small text", hint: "Field labels, hints, dates and counts." },
  { id: "map", label: "Map labels", hint: "Racks, shelves and bins on the map." },
];

export const SIZE_MIN = 0.8;
export const SIZE_MAX = 1.6;

/** { body: 1, titles: 1.2, … } — 1 is the normal size. */
export function getTextSizes() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
  } catch {
    saved = {};
  }
  return Object.fromEntries(
    TEXT_KINDS.map(({ id }) => {
      const n = Number(saved[id]);
      return [id, Number.isFinite(n) ? Math.min(SIZE_MAX, Math.max(SIZE_MIN, n)) : 1];
    }),
  );
}

/** Put the sizes on the page. */
export function applyTextSizes(sizes = getTextSizes()) {
  for (const { id } of TEXT_KINDS) {
    document.documentElement.style.setProperty(`--size-${id}`, String(sizes[id] ?? 1));
  }
}

/** Remember the sizes on this device and put them on the page. */
export function saveTextSizes(sizes) {
  try {
    localStorage.setItem(KEY, JSON.stringify(sizes));
  } catch {
    // Private browsing can refuse; the sizes still apply until the page closes.
  }
  applyTextSizes(sizes);
}
