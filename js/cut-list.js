/**
 * Cut lists: the lengths to cut a tube, shaft or other long stock into.
 *
 * A cut list is kept in the "Cut to" column of the BOM tab, as words anyone
 * can read or type on the sheet:
 *   2 x 18 1/2", 1 x 24"
 * That's two pieces 18 1/2 inches long and one piece 24 inches long. The ones
 * already cut and in the bin are kept the same way in "Cut done".
 *
 * Stock with a row of holes (nut strip, MAXTube) can also say where to start
 * the cut: how far the center of the first hole is from the end.
 *   2 x 18 1/2" (first hole 1/4")
 */
import { h, icon } from "./ui.js";
import { typeFields, getType } from "./store.js";

/** The saw turns this much of the tube into chips at every cut, in inches. */
const SAW = 0.125;
const MOST = 500; // pieces in one list; more is surely a typing slip

/**
 * Parts that get cut to length: anything in the "Raw stock" group of the
 * Part Types tab that has a Length but no Width (so tubes, not sheets), and
 * nut strip. Parts with no type yet go by their name.
 */
export function isCuttable(part) {
  if (!part) return false;
  if (!part.Type) return /\b(tube|tubing|shaft|extrusion|lumber|nut ?strip)\b/i.test(part.Name || "");
  if (part.Type === "Nutstrip") return true;
  const fields = typeFields(part.Type);
  return getType(part.Type)?.Group === "Raw stock" && fields.includes("Length") && !fields.includes("Width");
}

/** Shafts and lumber have no row of holes, so they don't ask for the first one. */
function hasHoles(part) {
  return !/shaft|lumber/i.test(part.Type || part.Name || "");
}

/* ---- Reading lengths --------------------------------------------------- */

// 18, 18.5, .5, 1/2, 18 1/2 or 18-1/2
const NUMBER = String.raw`(\d+[\s-]+\d+/\d+|\d+/\d+|\d*\.?\d+)`;
const INCHES = new RegExp(String.raw`^(?:${NUMBER}\s*(?:ft|feet|foot|'))?\s*(?:${NUMBER}\s*(?:inches|inch|in|")?)?$`);
const METRIC = new RegExp(String.raw`^${NUMBER}\s*(mm|cm|m)$`);

function toNumber(text) {
  if (!text) return 0;
  return text.split(/[\s-]+/).reduce((sum, bit) => {
    const [top, bottom] = bit.split("/").map(Number);
    return sum + (bottom === undefined ? top : top / bottom);
  }, 0);
}

/** Curly quotes and "18 in." become plain ones. */
function plain(text) {
  return String(text || "").toLowerCase().replace(/[”“″]/g, '"').replace(/[’‘′]/g, "'").replace(/\.$/, "").trim();
}

/** A length in inches, or null if it isn't one: 18 1/2 → 18.5, 450 mm → 17.7 */
export function parseLength(text) {
  const clean = plain(text);
  if (!clean) return null;
  const metric = METRIC.exec(clean);
  const inches = metric ? null : INCHES.exec(clean);
  let length = null;
  if (metric) length = (toNumber(metric[1]) * { mm: 1, cm: 10, m: 1000 }[metric[2]]) / 25.4;
  else if (inches) length = toNumber(inches[1]) * 12 + toNumber(inches[2]);
  return length > 0 && Number.isFinite(length) ? length : null;
}

/** How a length is written: a plain number means inches. */
export function tidyLength(text) {
  const clean = plain(text).replace(/\s*(inches|inch|in)$/, '"').replace(/(\d)-(\d+\/)/, "$1 $2");
  return /\d$/.test(clean) ? `${clean}"` : clean;
}

/**
 * "2 x 18 1/2\" (first hole 1/4), 24" → [{ count: 2, length: '18 1/2"', hole: '1/4"' },
 * { count: 1, length: '24"', hole: "" }]
 */
export function readCuts(text) {
  return String(text || "")
    .split(",")
    .map((piece) => piece.trim())
    .filter(Boolean)
    .map((piece) => {
      const [, size, hole = ""] = /^(.*?)\s*(?:\(?\s*first hole\s*([^)]*)\)?)?$/i.exec(piece);
      const match = /^(\d+)\s*[x×]\s*(.+)$/i.exec(size);
      return { count: match ? Number(match[1]) : 1, length: tidyLength(match ? match[2] : size), hole: tidyLength(hole) };
    });
}

function writeCuts(cuts) {
  return cuts.map((cut) => `${cut.count} x ${cut.length}${cut.hole ? ` (first hole ${cut.hole})` : ""}`).join(", ");
}

/** Is it the same length, however it was typed? (18.5 and 18 1/2) */
function sameLength(a, b) {
  return a === b || Math.abs(parseLength(a) - parseLength(b)) < 0.001;
}

/** The same piece: the same length, with the first hole in the same place. */
function samePiece(a, b) {
  return sameLength(a.length, b.length) && (a.hole || b.hole ? Boolean(a.hole && b.hole) && sameLength(a.hole, b.hole) : true);
}

/** Two cut lists in one. The same piece twice becomes one line. */
export function joinCuts(...texts) {
  const all = [];
  for (const cut of texts.flatMap(readCuts)) {
    const same = all.find((c) => samePiece(c, cut));
    if (same) same.count += cut.count;
    else all.push(cut);
  }
  return writeCuts(all);
}

/**
 * How many whole ones the pieces fit on, if each is `whole` inches long.
 * Puts the longest piece first, each on the first one with room, and leaves
 * room for the saw between pieces.
 */
export function wholesNeeded(cuts, whole) {
  const pieces = cuts.flatMap((cut) => Array(cut.count).fill(parseLength(cut.length))).sort((a, b) => b - a);
  const room = [];
  for (const piece of pieces) {
    let i = room.findIndex((left) => left >= piece - 1e-6);
    if (i < 0) i = room.push(whole) - 1;
    room[i] -= piece + SAW;
  }
  return room.length;
}

/** Each length on a BOM row, with how many of its pieces are done. */
function cutProgress(bom) {
  const done = readCuts(bom["Cut done"]);
  return readCuts(joinCuts(bom["Cut to"])).map((cut) => ({
    ...cut,
    done: Math.min(cut.count, done.find((d) => samePiece(d, cut))?.count || 0),
  }));
}

/** Are there pieces on this BOM row still to cut? */
export function hasPiecesLeft(bom) {
  return cutProgress(bom).some((cut) => cut.done < cut.count);
}

/* ---- On screen --------------------------------------------------------- */

/** ", first hole 1/4"" after a length, or nothing. */
function holeText(cut) {
  return cut.hole ? `, first hole ${cut.hole}` : "";
}

/** The pieces, easy to read at the saw: "Cut to  2 × 18 1/2"   1 × 24"" */
export function cutChips(text) {
  const cuts = readCuts(text);
  if (!cuts.length) return null;
  return h("span", { class: "cut-chips" }, h("b", {}, "Cut to"), cuts.map((cut) => h("span", { class: "chip" }, `${cut.count} × `, h("strong", {}, cut.length), holeText(cut))));
}

/** More pieces of one length than this share a single tick box. */
const TICKS = 12;

/**
 * A tick box for every piece, to tap once it's cut and in the bin.
 * onTick(done, finished) gets the new "Cut done" text, and whether that was
 * the last piece.
 */
export function cutTicks(bom, onTick) {
  const cuts = cutProgress(bom);
  if (!cuts.length) return null;
  const tick = (cut, done) => {
    const next = cuts.map((c) => (c === cut ? { ...c, done } : c));
    onTick(writeCuts(next.filter((c) => c.done).map((c) => ({ ...c, count: c.done }))), next.every((c) => c.done >= c.count));
  };
  const box = (cut, pressed, done, text, label) =>
    h("button", { type: "button", class: "check", "aria-pressed": String(pressed), "aria-label": label, onclick: () => tick(cut, done) }, h("span", { class: "box" }, pressed ? icon("check") : null), h("span", {}, h("strong", {}, text), holeText(cut)));
  return h(
    "div",
    { class: "cut-ticks", role: "group", "aria-label": "Pieces to cut" },
    h("span", {}, h("b", {}, "Cut to."), hasPiecesLeft(bom) ? " Select each piece once it is in the bin." : " Complete."),
    h(
      "div",
      { class: "cut-chips" },
      cuts.flatMap((cut) =>
        cut.count > TICKS
          ? [box(cut, cut.done >= cut.count, cut.done >= cut.count ? 0 : cut.count, `${cut.count} × ${cut.length}`, `All ${cut.count} pieces, ${cut.length}${holeText(cut)}`)]
          : Array.from({ length: cut.count }, (_, i) => box(cut, i < cut.done, cut.done + (i < cut.done ? -1 : 1), cut.length, `${cut.length}${holeText(cut)}, piece ${i + 1} of ${cut.count}`)),
      ),
    ),
  );
}

/**
 * Type in the lengths: how many × how long, with a button for another. Stock
 * with a row of holes also asks for the first hole, which can stay blank.
 * onCount(n) is told how many whole ones the pieces need, whenever that can
 * be worked out from the part's own Length, and null once the last length is
 * removed. read() gives the text to save,
 * and throws if a length can't be understood.
 */
export function cutEditor(part, { value = "", onCount = null } = {}) {
  const whole = parseLength(part.Length);
  const holes = hasHoles(part) || readCuts(value).some((cut) => cut.hole);
  const list = h("div", { class: "cut-rows" });
  const holeHelp = h("p", { class: "small muted", style: { margin: 0 } }, "First hole: distance from the end to the center of the first hole. Optional.");
  const note = h("p", { class: "small muted", role: "status", style: { margin: 0 } });
  const add = h("button", { type: "button", class: "button button-ghost button-small", onclick: () => addRow().focus() }, icon("plus"), h("span", {}));

  function addRow(cut = { count: 1, length: "", hole: "" }) {
    const count = h("input", { type: "number", min: "1", max: String(MOST), value: String(cut.count), inputmode: "numeric", "aria-label": "Number of pieces", onfocus: (e) => e.target.select() });
    const length = h("input", { type: "text", value: cut.length, placeholder: '18 1/2"', autocomplete: "off", "aria-label": "Length" });
    const hole = holes ? h("input", { type: "text", value: cut.hole, placeholder: '1/4"', autocomplete: "off", "aria-label": "First hole" }) : null;
    const row = h(
      "div",
      { class: "cut-row" },
      count,
      h("span", { "aria-hidden": "true" }, "×"),
      length,
      hole ? h("label", { class: "cut-hole" }, h("span", { class: "small" }, "First hole"), hole) : null,
      h("button", { type: "button", class: "icon-button", "aria-label": "Remove length", title: "Remove", onclick: () => (row.remove(), changed()) }, icon("x")),
    );
    row.addEventListener("input", changed);
    length.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      if (length.value.trim()) addRow().focus();
    });
    list.append(row);
    draw();
    return length;
  }

  /** The rows someone has filled in. */
  const filled = () =>
    [...list.children]
      .map((row) => [...row.querySelectorAll("input")].map((input) => input.value.trim()))
      .filter(([, length, hole]) => length || hole)
      .map(([count, length, hole = ""]) => ({ count: Number(count), length, hole }));

  function problem(cuts) {
    if (cuts.some((c) => !Number.isInteger(c.count) || c.count < 1)) return "Enter the number of pieces for each length.";
    const odd = cuts.find((c) => parseLength(c.length) === null);
    if (odd && !odd.length) return "Enter a length for each piece.";
    if (odd) return `“${odd.length}” is not a valid length. Example: 18.5 or 18 1/2.`;
    if (cuts.reduce((sum, c) => sum + c.count, 0) > MOST) return `The limit is ${MOST} pieces.`;
    const long = whole && cuts.find((c) => parseLength(c.length) > whole + 1e-6);
    if (long) return `${tidyLength(long.length)} is too long. The stock length is ${tidyLength(part.Length)}.`;
    const oddHole = cuts.find((c) => c.hole && parseLength(c.hole) === null);
    if (oddHole) return `“${oddHole.hole}” is not a valid first hole distance. Example: 0.25 or 1/4.`;
    const far = cuts.find((c) => c.hole && parseLength(c.hole) >= parseLength(c.length));
    if (far) return `The first hole must be less than ${tidyLength(far.length)} from the end.`;
    return "";
  }

  function draw() {
    add.lastChild.textContent = list.children.length ? "Add length" : "Add lengths to cut";
    holeHelp.hidden = !holes || !list.children.length;
    const cuts = filled();
    note.classList.remove("error-text");
    if (!cuts.length || problem(cuts)) note.textContent = "";
    else if (whole) note.textContent = `Stock needed: ${wholesNeeded(cuts, whole)} (${tidyLength(part.Length)} each).`;
    else note.textContent = "Confirm that the quantity covers these pieces.";
    note.hidden = !note.textContent;
  }

  function changed() {
    draw();
    const cuts = filled();
    if (!onCount || !whole || problem(cuts)) return;
    if (cuts.length) onCount(wholesNeeded(cuts, whole));
    else if (!list.children.length) onCount(null);
  }

  for (const cut of readCuts(value)) addRow(cut);
  // Wait until they've finished typing before saying a length is wrong.
  list.addEventListener("change", () => {
    const wrong = problem(filled());
    if (!wrong) return;
    note.textContent = wrong;
    note.classList.add("error-text");
    note.hidden = false;
  });
  draw();

  return {
    el: h("div", { class: "cut-editor", role: "group", "aria-label": "Lengths to cut" }, list, holeHelp, h("div", {}, add), note),
    read() {
      const cuts = filled();
      const wrong = problem(cuts);
      if (wrong) throw new Error(wrong);
      return joinCuts(writeCuts(cuts.map((c) => ({ count: c.count, length: tidyLength(c.length), hole: tidyLength(c.hole) }))));
    },
  };
}
