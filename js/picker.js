/**
 * The location map: a top-down floor plan of the storeroom, and a front view
 * of each rack, cart or pit case with its shelves and bins. The same map is
 * the Locations page and the "where does it go?" picker.
 *
 * How a location is drawn comes from the Locations tab:
 *   Child view  Floor plan → its children are boxes on a grid (racks in a
 *                            room, or the SPOs and drawers of a pit case)
 *               Front view → its children are rows, theirs are cells (shelves, bins)
 *               Grid       → its children in fixed columns and rows, all
 *                            visible at once (Layout X = column, Layout Y = row),
 *                            like the small parts organizers and shoeboxes in
 *                            the pit cases
 *               Columns    → like Front view on its side: its children are
 *                            columns, theirs are stacked in them. On a row
 *                            inside a pit case it draws the same way within
 *                            that row (the Husky's three sides of drawers).
 *               List       → a plain list
 *   Layout X, Y, W, H      → where a rack sits on the floor plan, in grid squares.
 *                            On a room itself, Layout W and H are the room's
 *                            size in squares (width across, length down). A pit
 *                            case or drawer is as big as what's in it: its own
 *                            W and H are the space it takes up on the map it's on.
 *   Vertical label "Yes"   → the rack's name runs top to bottom on the floor
 *                            plan (the ⟳ corner in Edit layout), for a long,
 *                            narrow rack.
 *   Layout W on a bin       → how wide it is drawn: 1 small, 1.5 medium, 2 large.
 *                            Blank works out from the label: SB, MB or LB.
 *
 * Pit cases sit on the storeroom floor plan like racks (their Parent is the
 * storeroom), so they show up where they're kept.
 *
 * Leads and mentors can drag things around a floor plan and save the layout,
 * so nobody has to type coordinates into the sheet.
 */
import { h, icon, mount, openModal, field, select, toast, plural, collator } from "./ui.js";
import {
  can,
  canManageLocations,
  childView,
  getPart,
  trackBy,
  childrenOf,
  getLocation,
  hasChildren,
  isInside,
  list,
  locationPath,
  locationPathText,
  locationShort,
  locationTitle,
  allLocations,
  pitCaseIds,
  save,
  stockAt,
  stockWithin,
  storeroomId,
} from "./store.js";
import { locationCrumbs, partPhoto } from "./components.js";
import { newId } from "./api.js";
import { fitNames, inOnePiece, keepFitting } from "./fit-names.js";
import { navigate } from "./router.js";

// A room with no size set is at least this many squares (portrait, 9:16).
const PLAN_MIN_COLS = 9;
const PLAN_MIN_ROWS = 16;
// How tall one square of a pit case's map is, in pixels. An SPO is one square
// tall, so this leaves room for its name and its label.
const CASE_ROW = 46;

/** How wide a bin is drawn, or null if nothing says. */
export function binSize(loc) {
  const set = Number(loc["Layout W"]);
  if (set > 0) return set;
  const label = String(loc.Label || "").trim().toUpperCase();
  if (label.startsWith("LB")) return 2;
  if (label.startsWith("MB")) return 1.5;
  if (label.startsWith("SB")) return 1;
  return null;
}

/** Is this location drawn as a box on the map of the place it's in? */
export function isOnFloorPlan(loc) {
  const parent = getLocation(loc?.Parent);
  return Boolean(parent) && childView(parent) === "Floor plan";
}

/**
 * Where something new goes on a floor plan. In a room it's the top corner, at
 * the size of a rack. In a pit case or drawer it's under everything else, at
 * the size of an SPO, so it doesn't cover anything.
 */
export function newSpot(parent, boxes = null) {
  if (parent.Kind === "Room") return { "Layout X": 0, "Layout Y": 0, "Layout W": 4, "Layout H": 1.5 };
  const bottoms = boxes
    ? boxes.map((b) => b.y + b.h)
    : childrenOf(parent.LocationID)
        .filter((k) => k["Layout Y"] !== "" && Number(k["Layout H"]) > 0)
        .map((k) => Number(k["Layout Y"]) + Number(k["Layout H"]));
  return { "Layout X": 0, "Layout Y": Math.max(0, ...bottoms), "Layout W": 2, "Layout H": 1 };
}

/**
 * Build a map. Options:
 *   mode       "pick" shows a "Select" bar; "browse" doesn't
 *   start      the location to open at (and select)
 *   roots      the tabs across the top; defaults to the storeroom and pit cases
 *   highlight  location IDs to mark with a star, such as where a part is
 *   onSelect   called with the chosen ID (pick mode)
 *   onChange   called with the selected ID whenever it changes (browse mode)
 *   compact    true hides the "Find a bin" box and the edit buttons, for a
 *              map shown on another page
 *   still      a location ID: only a picture of that place, with "start"
 *              marked in it and nothing to press (see locationGuide)
 *
 * With highlight and no start, the map opens at the top (the storeroom
 * floor plan) with the racks and pit cases that hold them starred.
 */
// Kinds drawn as a front view with every shelf showing (see frontView).
const FRONT_KINDS = ["Rack", "Cart", "Case", "Wall"];

/**
 * True for a shelf that holds bins. A "Shelf" sitting on another shelf is
 * something small, like a tray, so it counts as a bin.
 */
function isShelf(id) {
  const loc = getLocation(id);
  return loc?.Kind === "Shelf" && getLocation(loc.Parent)?.Kind !== "Shelf";
}

/** Shown when a part's location is set to a shelf. It can still be used. */
function shelfWarning() {
  return h("p", { class: "shelf-warning", role: "status" }, icon("alert"), h("span", {}, "This location is a shelf, not a bin. Select a bin if possible."));
}

/**
 * The place to show for `id`: if it's a shelf of a cart, rack, case or
 * wall, the whole thing (every shelf at once) instead of the one shelf.
 * Not when the whole thing is a floor plan: that shows its drawers, but not
 * what's in them.
 */
function wholeFront(id) {
  const parent = getLocation(getLocation(id)?.Parent);
  return parent && FRONT_KINDS.includes(parent.Kind) && childView(parent) !== "Floor plan" ? parent.LocationID : id;
}

export function locationMap({ mode = "pick", start = "", roots = null, highlight = [], onSelect = null, onChange = null, confirmLabel = "Select", compact = false, reorder = false, still = "", forPart = false } = {}) {
  const rootIds = (roots || [storeroomId(), ...pitCaseIds()]).filter((id, i, all) => id && all.indexOf(id) === i);
  let selected = getLocation(start) ? start : "";
  const highlightTop = highlight.map((id) => locationPath(id)[0]?.LocationID).find(Boolean);
  let current =
    still ||
    (selected
      ? wholeFront(hasChildren(selected) ? selected : getLocation(selected).Parent || selected)
      : (rootIds.includes(highlightTop) ? highlightTop : "") || rootIds[0] || "");
  let editing = null; // floor-plan edits in progress: Map id → {x, y, w, h}
  // "Swap locations": null when off, otherwise the first spot tapped ("" until then).
  let swapping = null;
  const marks = new Set(highlight.flatMap((id) => locationPath(id).map((l) => l.LocationID)));

  const el = h("div", { class: "picker" });

  // Two quick taps (a double tap, or a double click) open the spot's own
  // page on the Locations tab. Only on maps you browse, not in the pop-ups
  // that pick a place, so a quick second tap there can't take you away from
  // the form you're filling in. The first tap already does its usual thing
  // (opening a rack redraws the map), so the second tap may land on a
  // different spot: it opens the one the first tap hit.
  let lastTap = { id: "", at: 0 };
  function tap(id, single) {
    const now = Date.now();
    if (mode === "browse" && lastTap.id && now - lastTap.at < 400) {
      id = lastTap.id;
      lastTap = { id: "", at: 0 };
      navigate(`/locations/${id}`);
      return;
    }
    lastTap = { id, at: now };
    single();
  }

  function go(id, { select: choose = true } = {}) {
    current = id;
    if (choose) setSelected(id, false);
    editing = null;
    draw();
  }

  function setSelected(id, redraw = true) {
    selected = id;
    if (onChange) onChange(id);
    if (redraw) draw();
  }

  /**
   * Swap locations: the first tap marks a spot, the second swaps the two. Each
   * takes the other's place (shelf, Layout X, Layout Y and Order, and on a
   * floor plan its size too, so nothing overlaps); what's inside and its QR
   * label go with it. Tapping the marked spot again
   * unmarks it. It stays on, to swap more, until "Cancel swap".
   */
  async function swapTap(loc) {
    if (!swapping || swapping === loc.LocationID) {
      swapping = swapping === loc.LocationID ? "" : loc.LocationID;
      draw();
      return;
    }
    const a = getLocation(swapping);
    const b = loc;
    if (a.LocationID === b.Parent || isInside(b.LocationID, a.LocationID) || isInside(a.LocationID, b.LocationID)) {
      toast("Select two separate locations. One cannot be inside the other.", { error: true });
      return;
    }
    const place = (l) => ({
      Parent: l.Parent,
      "Layout X": l["Layout X"] ?? "",
      "Layout Y": l["Layout Y"] ?? "",
      Order: l.Order ?? "",
      ...(isOnFloorPlan(l) ? { "Layout W": l["Layout W"] ?? "", "Layout H": l["Layout H"] ?? "" } : {}),
    });
    const [aPlace, bPlace] = [place(a), place(b)];
    swapping = "";
    try {
      await save([
        { tab: "Locations", action: "update", id: a.LocationID, values: bPlace },
        { tab: "Locations", action: "update", id: b.LocationID, values: aPlace },
      ]);
      toast(`Swapped ${locationTitle(a)} and ${locationTitle(b)}.`);
    } catch (error) {
      toast(error.message, { error: true });
    }
    draw();
  }

  /** Open a location: into it if it holds things, otherwise select it. */
  function open(loc) {
    if (hasChildren(loc.LocationID)) go(loc.LocationID);
    else setSelected(loc.LocationID);
  }

  function draw() {
    const loc = getLocation(current);
    mount(
      el,
      top(),
      loc ? stage(loc) : h("div", { class: "empty" }, h("strong", {}, "No locations"), "A mentor can add the storeroom on the sheet."),
      mode === "pick" ? footer() : null,
    );
    fitNames(el);
    requestAnimationFrame(revealBins);
  }

  /**
   * Shelves scroll sideways, and so do columns and wide grids on a phone: bring
   * a selected or starred bin into view.
   */
  function revealBins() {
    for (const row of el.querySelectorAll(".row-cells, .front-columns, .cell-matrix[data-wide]")) {
      const bin = row.querySelector("[data-selected]") || row.querySelector(".cell[data-highlight]");
      if (!bin) continue;
      const offset = bin.getBoundingClientRect().left - row.getBoundingClientRect().left;
      if (offset < 0 || offset + bin.offsetWidth > row.clientWidth) row.scrollLeft += offset - 12;
    }
  }

  /* ---- Tabs and search ------------------------------------------------- */

  function top() {
    if (still) return null;
    // Back goes up one level (bin → shelf → rack → storeroom). A map limited
    // to a few places (roots) doesn't go above them; the full map goes all
    // the way up, pit cases to the storeroom they sit in.
    const here = getLocation(current);
    const atTop = roots ? rootIds.includes(current) : false;
    const up = here && !atTop && getLocation(here.Parent) ? here.Parent : "";
    const back = up
      ? h("button", { type: "button", class: "button button-ghost button-small picker-back", onclick: () => go(up, { select: false }) }, icon("back"), "Back")
      : null;
    // A map limited to a few places that don't share a parent (the pit cases,
    // when packing) needs buttons to switch between them. The full map starts
    // at the storeroom, where everything else is, so it doesn't.
    const tabs =
      roots && rootIds.length > 1
        ? h(
            "div",
            { class: "picker-tabs", role: "group", "aria-label": "Areas" },
            rootIds.map((id) => {
              const loc = getLocation(id);
              if (!loc) return null;
              const inside = locationPath(current).some((l) => l.LocationID === id);
              return h("button", { type: "button", class: "chip", "aria-pressed": String(inside), onclick: () => go(id) }, locationTitle(loc) + (loc.Nickname ? ` (${loc.Nickname})` : ""));
            }),
          )
        : null;
    if (!back && !tabs && compact) return null;
    return h("div", { class: "picker-top" }, back, tabs, compact ? null : searchBox());
  }

  function searchBox() {
    const results = h("div", { class: "picker-results", hidden: true });
    const input = h("input", { type: "search", placeholder: "Search locations", "aria-label": "Search locations", autocomplete: "off" });
    input.addEventListener("input", () => {
      const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) {
        results.hidden = true;
        return;
      }
      const found = allLocations()
        .map((l) => ({ loc: l, text: `${l.Label} ${l.Name} ${l.Nickname} ${locationPathText(l.LocationID)}`.toLowerCase() }))
        .filter(({ text }) => words.every((w) => text.includes(w)))
        .sort((a, b) => collator.compare(locationTitle(a.loc), locationTitle(b.loc)))
        .slice(0, 12);
      results.replaceChildren(
        ...(found.length
          ? found.map(({ loc }) =>
              h(
                "button",
                {
                  type: "button",
                  onclick: () => {
                    input.value = "";
                    results.hidden = true;
                    // A shelf, or a bin on one, opens the whole cart or
                    // rack it's on, with it picked out.
                    const view = hasChildren(loc.LocationID) ? loc.LocationID : loc.Parent || loc.LocationID;
                    if (wholeFront(view) === view && view === loc.LocationID) go(loc.LocationID);
                    else {
                      current = wholeFront(view);
                      setSelected(loc.LocationID);
                    }
                  },
                },
                h("strong", {}, locationTitle(loc)),
                h("span", { class: "small muted" }, locationPathText(loc.LocationID)),
              ),
            )
          : [h("p", { class: "small muted", style: { margin: "8px" } }, "No results.")]),
      );
      results.hidden = false;
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        input.value = "";
        results.hidden = true;
      }
    });
    return h("div", { class: "picker-search" }, h("div", { class: "search" }, icon("search"), input), results);
  }

  /* ---- The current location ------------------------------------------- */

  function stage(loc) {
    const view = childView(loc);
    const kids = childrenOf(loc.LocationID);
    const editable = can("Locations") && !compact;
    const actions = [];
    if (editable && canManageLocations() && view === "Floor plan" && !editing) {
      actions.push(h("button", { type: "button", class: "button button-ghost button-small", onclick: startEditing }, icon("move"), "Edit layout"));
    }
    if (editable && !editing && swapping === null) {
      actions.push(h("button", { type: "button", class: "button button-ghost button-small", onclick: () => addInside(loc) }, icon("plus"), "Add location"));
    }
    // Swapping is for spots in rows, grids and pit cases (SPOs, bins). Not
    // for a room, where racks have different sizes: drag those instead.
    if (editable && !editing && !(view === "Floor plan" && loc.Kind === "Room") && kids.length) {
      actions.push(
        swapping === null
          ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => ((swapping = ""), draw()) }, icon("swap"), "Swap locations")
          : h("button", { type: "button", class: "button button-primary button-small", onclick: () => ((swapping = null), draw()) }, icon("x"), "Cancel swap"),
      );
    }

    let body;
    if (!kids.length) {
      // Nothing inside to draw, so show the parts kept here.
      const stock = stockAt(loc.LocationID);
      body = stock.length ? h("div", { class: "front" }, shelfParts(stock, { links: mode === "browse" })) : h("div", { class: "empty" }, h("strong", {}, "No parts"));
    } else if (view === "Floor plan") {
      body = floorPlan(loc, kids);
    } else if (view === "Front view") {
      body = frontView(loc, kids);
    } else if (view === "Columns") {
      body = columnsView(kids);
    } else if (view === "Grid") {
      body = h("div", { class: "front" }, gridCells(kids));
    } else {
      body = listView(kids);
    }
    // Parts on this shelf itself, next to its bins.
    const loose = kids.length && loc.Kind !== "Room" ? looseParts(loc) : null;

    return h(
      "div",
      { class: "picker-stage" },
      h(
        "div",
        { class: "picker-head" },
        h(
          "div",
          {},
          // At the top, the crumbs would just repeat the title.
          loc.Parent && !still ? locationCrumbs(loc.LocationID, { onClick: (id) => go(id) }) : null,
          h("h3", {}, locationTitle(loc), loc.Nickname ? h("span", { class: "muted" }, ` · ${loc.Nickname}`) : null),
        ),
        actions.length ? h("div", { class: "button-row" }, actions) : null,
      ),
      swapping !== null
        ? h(
            "p",
            { class: "notice", role: "status", style: { margin: "0 0 10px" } },
            icon("swap"),
            swapping ? `Select the location to swap with ${locationTitle(getLocation(swapping))}.` : "Select two locations to swap.",
          )
        : null,
      body,
      loose ? h("div", { class: "front front-loose" }, loose) : null,
    );
  }

  /* ---- Floor plan ------------------------------------------------------ */

  function layoutOf(loc) {
    if (editing?.has(loc.LocationID)) return editing.get(loc.LocationID);
    const n = (v) => (v === "" || v === undefined || v === null ? NaN : Number(v));
    const box = { x: n(loc["Layout X"]), y: n(loc["Layout Y"]), w: n(loc["Layout W"]), h: n(loc["Layout H"]), vertical: loc["Vertical label"] === "Yes" };
    return [box.x, box.y].some(Number.isNaN) ? null : { ...box, w: box.w || 4, h: box.h || 1.5 };
  }

  function floorPlan(room, kids) {
    const placed = kids.filter((k) => layoutOf(k));
    const unplaced = kids.filter((k) => !layoutOf(k));
    const isCase = room.Kind === "Case";
    // The size typed for a room. Anything drawn on another map uses those
    // columns for the space it takes up there, so they don't count here.
    const size = (column, least) => (isOnFloorPlan(room) ? 0 : Number(room[column])) || (isCase ? 1 : least);
    const cols = Math.max(size("Layout W", PLAN_MIN_COLS), ...placed.map((k) => layoutOf(k).x + layoutOf(k).w));
    const rows = Math.max(size("Layout H", PLAN_MIN_ROWS), ...placed.map((k) => layoutOf(k).y + layoutOf(k).h));
    // A room is seen from above, so its squares are square, and it's never
    // taller than the screen. A pit case is seen from the front: it's as wide
    // as the page, with rows tall enough to read the names. While it's being
    // edited it has to fit the screen, because dragging a finger on it moves
    // things instead of scrolling.
    const shape = isCase
      ? { height: editing || still ? `min(${rows * CASE_ROW}px, var(--plan-tall, 72svh))` : `${rows * CASE_ROW}px` }
      : { "aspect-ratio": `${cols} / ${rows}`, width: `min(100%, calc(var(--plan-tall, 72svh) * ${(cols / rows).toFixed(4)}))` };
    const plan = h("div", {
      class: "plan",
      "data-editing": Boolean(editing),
      "data-case": isCase,
      style: { "background-size": `${100 / cols}% ${100 / rows}%`, ...shape },
    });

    for (const kid of placed) plan.appendChild(planItem(kid, plan, cols, rows));

    const wrap = h("div", {}, plan);
    if (unplaced.length && !still) {
      wrap.appendChild(
        h(
          "div",
          {},
          h("p", { class: "small muted", style: { margin: "12px 0 0" } }, editing ? "Not on the map. Select one to add it:" : "Not on the map:"),
          h(
            "div",
            { class: "unplaced" },
            unplaced.map((kid) =>
              h(
                "button",
                {
                  type: "button",
                  class: "chip",
                  onclick: () => {
                    if (editing) {
                      const spot = newSpot(room, [...editing.values()]);
                      editing.set(kid.LocationID, { x: spot["Layout X"], y: spot["Layout Y"], w: spot["Layout W"], h: spot["Layout H"], vertical: kid["Vertical label"] === "Yes" });
                      draw();
                    } else open(kid);
                  },
                },
                locationTitle(kid),
              ),
            ),
          ),
        ),
      );
    }
    if (editing) {
      wrap.appendChild(
        h(
          "div",
          { class: "notice", style: { "margin-top": "12px" } },
          icon("info"),
          h(
            "div",
            { class: "grow" },
            "Drag a location to move it, or drag its corner to resize it.",
            // The spots in a pit case are too small for the ⟳ button.
            isCase ? null : " Select ⟳ to rotate its name.",
            h(
              "div",
              { class: "button-row", style: { "margin-top": "10px" } },
              h("button", { type: "button", class: "button button-primary button-small", onclick: () => saveLayout() }, "Save"),
              h("button", { type: "button", class: "button button-ghost button-small", onclick: () => ((editing = null), draw()) }, "Cancel"),
            ),
          ),
        ),
      );
    }
    return wrap;
  }

  function planItem(kid, plan, cols, rows) {
    const box = layoutOf(kid);
    // Racks go by their label and nickname. In a pit case or a drawer, what's
    // in each spot matters more: its name, then its label.
    const inRoom = getLocation(kid.Parent)?.Kind === "Room";
    const title = inRoom ? locationShort(kid) : kid.Name || locationShort(kid);
    const subtitle = inRoom ? kid.Nickname : kid.Label !== title ? kid.Label : "";
    const item = h(
      "button",
      {
        type: "button",
        class: "plan-item",
        "data-kind": kid.Kind || "",
        "data-selected": swapping !== null ? swapping === kid.LocationID : selected === kid.LocationID,
        "data-highlight": marks.has(kid.LocationID),
        "data-vertical": box.vertical,
        "aria-label": `${locationTitle(kid)}${kid.Nickname ? `, ${kid.Nickname}` : ""}`,
        onclick: () => {
          if (swapping !== null) swapTap(kid);
          else if (!editing) tap(kid.LocationID, () => open(kid));
        },
      },
      h("strong", {}, inOnePiece(title)),
      subtitle ? h("span", {}, inOnePiece(subtitle)) : null,
    );
    const place = (b) => {
      item.style.left = `${(b.x / cols) * 100}%`;
      item.style.top = `${(b.y / rows) * 100}%`;
      item.style.width = `${(b.w / cols) * 100}%`;
      item.style.height = `${(b.h / rows) * 100}%`;
    };
    place(box);

    if (editing) {
      const handle = h("span", { class: "resize-handle", "aria-hidden": "true" });
      item.appendChild(handle);
      // Turns the name sideways (or back). A span, not a button: the rack
      // itself is already a button, and buttons can't hold buttons.
      const rotate = h("span", { class: "rotate-handle", title: "Rotate name", "aria-hidden": "true" }, "⟳");
      if (!plan.hasAttribute("data-case")) item.appendChild(rotate);
      item.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        if (event.target === rotate) {
          const now = editing.get(kid.LocationID);
          editing.set(kid.LocationID, { ...now, vertical: !now.vertical });
          draw();
          return;
        }
        item.setPointerCapture(event.pointerId);
        const unit = plan.getBoundingClientRect().width / cols;
        const unitDown = plan.getBoundingClientRect().height / rows;
        const start = { px: event.clientX, py: event.clientY, ...layoutOf(kid) };
        const resizing = event.target === handle;
        const snap = (v) => Math.round(v * 2) / 2;
        const move = (e) => {
          const dx = (e.clientX - start.px) / unit;
          const dy = (e.clientY - start.py) / unitDown;
          const next = { ...start };
          if (resizing) {
            next.w = Math.max(1, snap(start.w + dx));
            next.h = Math.max(1, snap(start.h + dy));
          } else {
            next.x = Math.max(0, snap(start.x + dx));
            next.y = Math.max(0, snap(start.y + dy));
          }
          editing.set(kid.LocationID, { x: next.x, y: next.y, w: next.w, h: next.h, vertical: start.vertical });
          place(editing.get(kid.LocationID));
          if (resizing) fitNames(item);
        };
        const up = () => {
          item.removeEventListener("pointermove", move);
          item.removeEventListener("pointerup", up);
          item.removeEventListener("pointercancel", up);
          // Redraw so the map grows if something was dragged past the edge.
          draw();
        };
        item.addEventListener("pointermove", move);
        item.addEventListener("pointerup", up);
        item.addEventListener("pointercancel", up);
      });
    }
    return item;
  }

  function startEditing() {
    editing = new Map();
    for (const kid of childrenOf(current)) {
      const box = layoutOf(kid);
      if (box) editing.set(kid.LocationID, box);
    }
    draw();
  }

  async function saveLayout() {
    const changes = [];
    for (const [id, box] of editing) {
      const loc = getLocation(id);
      const before = [loc["Layout X"], loc["Layout Y"], loc["Layout W"], loc["Layout H"]].map(Number);
      const values = {};
      if (before.join() !== [box.x, box.y, box.w, box.h].join()) Object.assign(values, { "Layout X": box.x, "Layout Y": box.y, "Layout W": box.w, "Layout H": box.h });
      if (box.vertical !== (loc["Vertical label"] === "Yes")) values["Vertical label"] = box.vertical ? "Yes" : "";
      if (Object.keys(values).length) changes.push({ tab: "Locations", action: "update", id, values });
    }
    if (!changes.length) {
      editing = null;
      draw();
      return;
    }
    try {
      await save(changes);
      toast(`Saved the layout of ${locationTitle(getLocation(current))}.`);
      editing = null;
      draw();
    } catch (error) {
      toast(error.message, { error: true });
    }
  }

  /* ---- Front view ------------------------------------------------------ */

  function frontView(loc, kids) {
    const rowsMode = kids.some((k) => hasChildren(k.LocationID)) || FRONT_KINDS.includes(loc.Kind);
    if (!rowsMode) return h("div", { class: "front" }, sortable(h("div", { class: "cell-grid", "data-sized": kids.some((k) => binSize(k)) }, kids.map(cell)), kids, loc.LocationID));
    return h(
      "div",
      { class: "front" },
      kids.map((row) => {
        const cells = childrenOf(row.LocationID);
        const loose = cells.length ? looseParts(row) : null;
        return h(
          "div",
          { class: "front-row" },
          h(
            "button",
            { type: "button", class: "row-label", "data-selected": selected === row.LocationID, onclick: () => tap(row.LocationID, () => setSelected(row.LocationID)) },
            h("strong", {}, inOnePiece(locationShort(row) || locationTitle(row))),
            row.Label && row.Name !== row.Label ? h("span", {}, row.Name) : null,
          ),
          !cells.length
            ? sortable(h("div", { class: "row-cells" }, wholeRowCell(row)), [], row.LocationID)
            : childView(row) === "Grid"
              ? gridCells(cells)
              : childView(row) === "Columns"
                ? // A chest of drawers: its sides side by side, every drawer
                  // stacked in them, so all of it shows on the pit case page.
                  columnsView(cells)
                : sortable(h("div", { class: "row-cells", "data-sized": cells.some((c) => binSize(c)) }, cells.map(cell)), cells, row.LocationID),
          loose,
        );
      }),
    );
  }

  /**
   * Like the front view turned on its side: each shelf is a column, and what
   * sits in it is stacked top to bottom (a chest of drawers).
   */
  function columnsView(kids) {
    return h(
      "div",
      { class: "front front-columns" },
      kids.map((column) => {
        const cells = childrenOf(column.LocationID);
        return h(
          "div",
          { class: "front-col" },
          h(
            "button",
            { type: "button", class: "row-label", "data-selected": selected === column.LocationID, onclick: () => tap(column.LocationID, () => setSelected(column.LocationID)) },
            h("strong", {}, inOnePiece(locationShort(column) || locationTitle(column))),
            column.Label && column.Name !== column.Label ? h("span", {}, column.Name) : null,
          ),
          sortable(h("div", { class: "col-cells" }, cells.length ? cells.map(cell) : wholeRowCell(column)), cells, column.LocationID),
          cells.length ? looseParts(column) : null,
        );
      }),
    );
  }

  function cell(loc) {
    const inside = hasChildren(loc.LocationID);
    const count = (inside ? stockWithin(loc.LocationID) : stockAt(loc.LocationID)).length;
    // The name on top, the printed label (or nickname) underneath.
    const name = String(loc.Name || "").trim();
    const title = name || locationShort(loc) || locationTitle(loc);
    const subtitle = loc.Label && name && name !== loc.Label ? loc.Label : loc.Nickname || "";
    return h(
      "button",
      {
        type: "button",
        class: "cell",
        style: { "--size": String(binSize(loc) || 1) },
        "data-selected": swapping !== null ? swapping === loc.LocationID : selected === loc.LocationID,
        "data-highlight": marks.has(loc.LocationID),
        "data-has-children": inside,
        onclick: () => (swapping !== null ? swapTap(loc) : tap(loc.LocationID, () => open(loc))),
      },
      h("strong", {}, inOnePiece(title)),
      subtitle ? h("span", {}, inOnePiece(subtitle)) : null,
      // The little part photos, except in the pit cases: their SPOs and
      // shoeboxes are too small for them.
      count && !inPitCase(loc) ? partStrip(inside ? stockWithin(loc.LocationID) : stockAt(loc.LocationID)) : null,
      inside ? h("span", { class: "cell-more" }, plural(childrenOf(loc.LocationID).length, "spot")) : null,
    );
  }

  /** Is this spot inside one of the pit cases? */
  function inPitCase(loc) {
    const cases = pitCaseIds();
    return locationPath(loc.LocationID).some((l) => cases.includes(l.LocationID));
  }

  /**
   * Little photos of what's in a bin, in place of "3 parts": the parts there
   * are most of first. The strip never makes the bin bigger; as many as fit
   * in one line show, and the rest are cut off. A screen reader hears the
   * count instead.
   */
  function partStrip(stock) {
    return h(
      "span",
      { class: "cell-parts", role: "img", "aria-label": plural(stock.length, "part") },
      byAmount(stock).slice(0, 16).map((part) => {
        const thumb = partPhoto(part, "cell-thumb");
        thumb.title = part.Name;
        return thumb;
      }),
    );
  }

  /** The parts in these stock rows, the ones there are most of first. */
  function byAmount(stock) {
    const rank = (s) => {
      const part = getPart(s.PartID);
      if (part && trackBy(part) === "Level") return { Plenty: 50, Low: 5, Out: 0 }[s.Level] ?? 0;
      return Number(s.Quantity) || 0;
    };
    const parts = [];
    for (const s of [...stock].sort((a, b) => rank(b) - rank(a))) {
      const part = getPart(s.PartID);
      if (part && !parts.includes(part)) parts.push(part);
    }
    return parts;
  }

  /**
   * Everything in fixed columns and rows, so it's all visible at once. Each
   * cell sits at its Layout X (column) and Layout Y (row); ones without a
   * spot fill in after.
   */
  function gridCells(kids) {
    const num = (v) => (Number(v) > 0 ? Number(v) : 0);
    const cols = Math.max(1, ...kids.map((k) => num(k["Layout X"])));
    return h(
      "div",
      { class: "cell-matrix", "data-wide": cols > 6, style: { "--cols": String(cols) } },
      kids.map((kid) => {
        const box = cell(kid);
        if (num(kid["Layout X"]) && num(kid["Layout Y"])) {
          box.style.gridColumn = String(num(kid["Layout X"]));
          box.style.gridRow = String(num(kid["Layout Y"]));
        }
        return box;
      }),
    );
  }

  /** The parts kept straight on a shelf, with photos and names. */
  function shelfParts(stock, { links = false, most = Infinity } = {}) {
    const parts = byAmount(stock);
    return h(
      "span",
      { class: "shelf-parts" },
      parts.slice(0, most).map((part) =>
        h(links ? "a" : "span", { class: "shelf-part", title: part.Name, href: links ? `#/part/${part.PartID}` : null }, partPhoto(part, "shelf-thumb"), h("span", { class: "shelf-part-name" }, part.Name)),
      ),
      parts.length > most ? h("em", {}, `+${parts.length - most} more`) : null,
    );
  }

  /** A shelf or drawer with no bins: the parts on it, or that it's empty. */
  function wholeRowCell(row) {
    const stock = stockAt(row.LocationID);
    const kind = String(row.Kind || "shelf").toLowerCase();
    return partsCell(row, stock, stock.length ? plural(stock.length, "part") : `Empty ${kind}`);
  }

  /** The parts kept on a shelf but not in any of its bins. Null if none. */
  function looseParts(loc) {
    const stock = stockAt(loc.LocationID);
    return stock.length ? partsCell(loc, stock, plural(stock.length, "loose part"), "cell-loose") : null;
  }

  /** A wide box listing the parts right on `row`. Tapping it selects `row`. */
  function partsCell(row, stock, title, extra = "") {
    return h(
      "button",
      {
        type: "button",
        class: `cell cell-whole ${extra}`,
        "data-selected": selected === row.LocationID,
        "data-highlight": marks.has(row.LocationID),
        onclick: () => swapping === null && tap(row.LocationID, () => setSelected(row.LocationID)),
      },
      h("strong", {}, title),
      // Not in the pit cases, where the drawers are too small for them.
      stock.length && !inPitCase(row) ? shelfParts(stock, { most: 6 }) : null,
    );
  }

  function listView(kids) {
    return sortable(h("div", { class: "cell-grid", "data-sized": kids.some((k) => binSize(k)) }, kids.map(cell)), kids);
  }

  /* ---- Reordering and moving bins ------------------------------------ */

  /**
   * Lets people drag bins around the page: into a new order on
   * their shelf, or onto another shelf, column or drawer of the same cart
   * or case. On a computer, press and drag; on a phone, hold a bin for a
   * moment, then drag. The order is saved in each bin's Order column, and a
   * bin dropped on another shelf gets that shelf as its Parent. Only on the
   * Locations page (reorder: true), so a quick swipe on the small map on a
   * part page can't move anything.
   *
   * box holds one button per bin, in the same order as kids. parentId is the
   * shelf the box shows (needed for an empty shelf, which has no kids).
   */
  function sortable(box, kids, parentId = kids[0]?.Parent || "") {
    if (!reorder || mode !== "browse" || !can("Locations")) return box;
    box.dataset.sortable = "";
    box.dataset.parent = parentId;
    const buttons = [...box.children];
    kids.forEach((kid, i) => (buttons[i].dataset.id = kid.LocationID));

    let press = null; // { button, x, y, id, timer, dragging, from }
    let moved = false; // a drag just ended: ignore the click that follows

    // Every shelf on this page a bin can be dropped on.
    const shelves = () => [...(box.closest(".picker") || document).querySelectorAll("[data-sortable]")];

    // True when `id` is `inside`, or holds it somewhere below. A bin can't
    // be dropped into itself (a chest of drawers into one of its drawers).
    const holds = (id, inside) => {
      for (let at = inside, guard = 0; at && guard < 50; at = getLocation(at)?.Parent, guard++) if (at === id) return true;
      return false;
    };

    const begin = () => {
      press.dragging = true;
      press.button.dataset.dragging = "";
      for (const shelf of shelves()) shelf.dataset.dragActive = "";
      if (navigator.vibrate) navigator.vibrate(15);
    };

    const finish = async () => {
      const was = press;
      press = null;
      clearTimeout(was?.timer);
      if (!was?.dragging) return;
      moved = true;
      setTimeout(() => (moved = false), 0);
      delete was.button.dataset.dragging;
      for (const shelf of shelves()) delete shelf.dataset.dragActive;
      const to = was.button.parentElement;
      const changes = [];
      // Renumber the shelf it left and the shelf it landed on.
      for (const shelf of new Set([was.from, to])) {
        [...shelf.children]
          .filter((b) => b.dataset.id)
          .forEach((b, i) => {
            const loc = getLocation(b.dataset.id);
            const values = {};
            if (Number(loc?.Order) !== i + 1 || loc?.Order === "") values.Order = i + 1;
            if (loc && loc.Parent !== shelf.dataset.parent) values.Parent = shelf.dataset.parent;
            if (Object.keys(values).length) changes.push({ tab: "Locations", action: "update", id: b.dataset.id, values });
          });
      }
      if (changes.length) {
        try {
          await save(changes);
        } catch (error) {
          toast(error.message, { error: true });
        }
      }
      draw();
    };

    box.addEventListener("pointerdown", (event) => {
      const button = event.target.closest("[data-id]");
      if (!button || button.parentElement !== box || event.button > 0) return;
      press = { button, x: event.clientX, y: event.clientY, pointerId: event.pointerId, dragging: false, timer: 0, from: box };
      // A finger has to hold still first; a mouse can drag straight away.
      if (event.pointerType !== "mouse") press.timer = setTimeout(() => press && begin(), 450);
    });

    box.addEventListener("pointermove", (event) => {
      if (!press || event.pointerId !== press.pointerId) return;
      if (!press.dragging) {
        const far = Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6;
        if (!far) return;
        // A finger that moves before the hold is up is scrolling the page.
        if (event.pointerType !== "mouse") return finishWithoutDrag();
        begin();
      }
      try {
        box.setPointerCapture(event.pointerId);
      } catch {}
      const inRect = (el) => {
        const r = el.getBoundingClientRect();
        return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
      };
      // Which shelf is the pointer over? (Its own, unless it has left it.)
      const id = press.button.dataset.id;
      const shelf = shelves().find((s) => inRect(s) && !holds(id, s.dataset.parent));
      if (shelf) {
        // Drop the bin in front of, or after, the one under the pointer,
        // depending on which part of that bin the pointer is over. Going by
        // the pointer, not by which way it's moving, keeps a small bin from
        // flipping back and forth past a big one. The split is at 40%, not
        // the middle, so it leans towards dropping after (to the right, or
        // below in the Columns view).
        const over = [...shelf.children].find((b) => b !== press.button && b.dataset.id && inRect(b));
        if (over) {
          const r = over.getBoundingClientRect();
          const down = shelf.classList.contains("col-cells");
          const after = down ? event.clientY > r.top + r.height * 0.4 : event.clientX > r.left + r.width * 0.4;
          const target = after ? over.nextSibling : over;
          if (target !== press.button && target !== press.button.nextSibling) shelf.insertBefore(press.button, target);
        } else if (press.button.parentElement !== shelf) {
          // Over an empty part of another shelf: put it at the end.
          shelf.appendChild(press.button);
        }
      }
      // Near the end of a shelf that scrolls sideways: scroll it along.
      const here = press.button.parentElement;
      const r = here.getBoundingClientRect();
      if (here.scrollWidth > here.clientWidth) {
        if (event.clientX < r.left + 30) here.scrollLeft -= 12;
        else if (event.clientX > r.right - 30) here.scrollLeft += 12;
      }
    });

    const finishWithoutDrag = () => {
      clearTimeout(press?.timer);
      press = null;
    };
    box.addEventListener("pointerup", finish);
    box.addEventListener("pointercancel", () => (press?.dragging ? finish() : finishWithoutDrag()));
    // While dragging with a finger, the page mustn't scroll.
    box.addEventListener("touchmove", (event) => press?.dragging && event.cancelable && event.preventDefault(), { passive: false });
    // A held finger would otherwise open the phone's copy/share menu.
    box.addEventListener("contextmenu", (event) => press && event.preventDefault());
    box.addEventListener("click", (event) => moved && (event.stopPropagation(), event.preventDefault()), true);
    return box;
  }

  /* ---- Picking --------------------------------------------------------- */

  function footer() {
    return h(
      "div",
      { class: "picker-footer", "data-scheme": "dark" },
      forPart && isShelf(selected) ? shelfWarning() : null,
      selected ? locationCrumbs(selected, { link: false }) : h("span", { class: "muted" }, "Select a location"),
      h("button", { type: "button", class: "button button-primary", disabled: !selected, onclick: () => onSelect && onSelect(selected) }, confirmLabel),
    );
  }

  /* ---- Adding locations ------------------------------------------------ */

  function addInside(parent) {
    const kinds = list("Location kind");
    const childKind = { Room: "Rack", Rack: "Shelf", Cart: "Shelf", Shelf: "Bin", Case: "Drawer", Bay: "Slot", Drawer: "Box" }[parent.Kind] || "Bin";
    const name = h("input", { type: "text", required: true, placeholder: childKind === "Bin" ? "Hex Hubs" : `${childKind}-1` });
    const label = h("input", { type: "text", placeholder: childKind === "Bin" ? "SB-30" : "" });
    const nickname = h("input", { type: "text" });
    const kind = select(kinds.length ? kinds : [childKind], childKind);
    openModal({
      title: `Add location in ${locationTitle(parent)}`,
      content: h(
        "div",
        { class: "form-grid" },
        field("Name", name, { required: true }),
        field("Label", label, { hint: "Printed label. Example: SB-30" }),
        field("Kind", kind),
        field("Nickname", nickname, {}),
      ),
      actions: [
        { label: "Cancel", run: (m) => m.close() },
        {
          label: "Add",
          primary: true,
          run: async (m) => {
            if (!name.value.trim()) {
              name.setAttribute("aria-invalid", "true");
              name.focus();
              return;
            }
            const id = newId();
            const values = { LocationID: id, Name: name.value, Label: label.value, Nickname: nickname.value, Kind: kind.value, Parent: parent.LocationID };
            if (childView(parent) === "Floor plan") Object.assign(values, newSpot(parent));
            try {
              await save([{ tab: "Locations", action: "add", values }]);
              m.close();
              toast(`Added ${name.value.trim()}.`);
              go(parent.LocationID, { select: false });
              setSelected(id);
            } catch (error) {
              toast(error.message, { error: true });
            }
          },
        },
      ],
    });
    name.focus();
  }

  draw();
  keepFitting(el);
  return {
    el,
    get selected() {
      return selected;
    },
    redraw: draw,
  };
}

/**
 * Ask where something goes. Resolves the chosen location ID, or null if the
 * person closed the map. `forPart: false` is for moving a bin or anything
 * else that belongs on a shelf: it leaves out the warning about shelves.
 */
export function pickLocation({ title = "Select location", start = "", roots = null, highlight = [], confirmLabel, forPart = true } = {}) {
  let modal;
  const map = locationMap({
    mode: "pick",
    start,
    roots,
    highlight,
    confirmLabel,
    forPart,
    onSelect: (id) => modal.close(id),
  });
  modal = openModal({ title, content: map.el, wide: true });
  return modal.closed.then((id) => id || null);
}

/**
 * Pictures of how to get to a location: the storeroom with the rack marked,
 * then the rack with the bin marked. It stops at the first picture that shows
 * the location itself, and leaves out any that can't show the way (a rack
 * that isn't on the floor plan). Null if there's nothing to show.
 *
 * They're only to look at. The location is in words beside them, so a screen
 * reader skips the pictures ("inert").
 */
export function locationGuide(id) {
  const views = [];
  const shown = new Set();
  for (const { LocationID } of locationPath(id).slice(0, -1)) {
    const place = wholeFront(LocationID);
    if (shown.has(place)) continue;
    shown.add(place);
    const { el } = locationMap({ mode: "browse", start: id, highlight: [id], compact: true, still: place });
    if (el.querySelector("[data-highlight], [data-selected]")) views.push(el);
    if (el.querySelector("[data-selected]")) break;
  }
  return views.length ? h("div", { class: "location-guide", inert: true }, views) : null;
}

/** A row showing the chosen location, with a button to change it. */
export function locationChooser({ value = "", title, roots = null, onChange = null, emptyText = "", forPart = true } = {}) {
  let current = value;
  const el = h("div", { class: "picked-location" });
  const draw = () => {
    el.replaceChildren(
      icon("map"),
      current ? locationCrumbs(current, { link: false }) : h("span", { class: "grow muted" }, emptyText),
      h(
        "button",
        {
          type: "button",
          class: current ? "button button-ghost button-small" : "button button-primary button-small",
          onclick: async () => {
            const id = await pickLocation({ title, start: current, roots, forPart });
            if (id) {
              current = id;
              draw();
              if (onChange) onChange(id);
            }
          },
        },
        current ? "Change" : "Select location",
      ),
      ...(forPart && isShelf(current) ? [shelfWarning()] : []),
    );
  };
  draw();
  return {
    el,
    get value() {
      return current;
    },
    set value(id) {
      current = id;
      draw();
    },
  };
}
