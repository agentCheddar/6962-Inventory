/**
 * TEMPORARY: a slider on the Settings page for trying out how round the
 * buttons are. It's remembered on this device only.
 *
 * When the team has picked a number: put it in --round at the top of
 * css/app.css, then delete this file and the lines marked "rounding" in
 * js/main.js and js/pages/settings.js.
 */

const KEY = "inventory-rounding";

/** The normal rounding, in pixels: the same number as --round in app.css. */
export const ROUND_NORMAL = 10;
/** At 25 the tallest thing (the search box) is fully round, like a pill. */
export const ROUND_MAX = 25;

export function getRounding() {
  let saved = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    saved = null;
  }
  const n = Number(saved);
  return saved !== null && Number.isFinite(n) ? Math.min(ROUND_MAX, Math.max(0, n)) : ROUND_NORMAL;
}

export function applyRounding(pixels = getRounding()) {
  document.documentElement.style.setProperty("--round", `${pixels}px`);
}

export function saveRounding(pixels) {
  try {
    localStorage.setItem(KEY, String(pixels));
  } catch {
    // Private browsing can refuse; it still applies until the page closes.
  }
  applyRounding(pixels);
}
