/**
 * Makes the names on the map fit their boxes.
 *
 * A name goes onto more lines first. If it still doesn't fit, its text gets
 * smaller, a little at a time, until all of it shows. Each box has its own
 * size, kept in the CSS variable --fit (1 is full size, 0.5 is half), which
 * css/app.css multiplies the text by. The CSS also stops the text from getting
 * too small to read (--fit-least). A name that's too long even then ends in "…".
 */

const STEPS = [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58, 0.52, 0.46, 0.4];
// The boxes with a name in them. A "cell-whole" lists parts, not a name.
const BOXES = ".plan-item, .cell:not(.cell-whole), .row-label";

// A box's text fits when there's nothing to scroll to. One pixel is rounding.
const fits = (box) => box.scrollWidth <= box.clientWidth + 1 && box.scrollHeight <= box.clientHeight + 1;

/** Size every name inside `root`, or `root` itself if it's a box. */
export function fitNames(root) {
  let left = root.matches(BOXES) ? [root] : [...root.querySelectorAll(BOXES)];
  left = left.filter((box) => box.clientWidth);
  for (const box of left) box.removeAttribute("data-cut");
  // Change every box, then measure every box: going back and forth between
  // the two for each one would make the browser lay out the page every time.
  for (const step of STEPS) {
    for (const box of left) box.style.setProperty("--fit", String(step));
    left = left.filter((box) => !fits(box));
    if (!left.length) return;
  }
  // Too long even at the smallest size: show as many lines as there's room for.
  for (const box of left) {
    box.dataset.cut = "";
    for (let lines = 6; lines > 0; lines--) {
      box.style.setProperty("--lines", String(lines));
      if (fits(box)) break;
    }
  }
}

/** Keep the names inside `el` fitting when it's first shown and when its width changes. */
export function keepFitting(el) {
  let width = 0;
  new ResizeObserver(() => {
    if (el.clientWidth === width) return;
    width = el.clientWidth;
    fitNames(el);
  }).observe(el);
  // The team's fonts can arrive after the map is drawn, and are a different width.
  document.fonts?.ready.then(() => el.clientWidth && fitNames(el));
}

/**
 * Stops a line from breaking at the hyphen in a code, so "Rack-A", "SB-30" and
 * "10-32" stay in one piece. Longer words ("Single-Plane") can still break.
 */
export function inOnePiece(text) {
  return String(text ?? "").replace(/-(?=[\p{L}\p{N}]{1,3}(?![\p{L}\p{N}]))/gu, "-\u2060");
}
