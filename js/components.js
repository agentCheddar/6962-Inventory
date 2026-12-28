/**
 * Pieces shared by several pages: the dark page band, part photos and cards,
 * location breadcrumbs, the quantity stepper and the photo picker.
 */
import { collator, field, h, icon, select, suggestInput } from "./ui.js";
import {
  LEVELS,
  allLocations,
  allParts,
  getLocation,
  getPart,
  isLow,
  list,
  locationPath,
  locationPathText,
  locationShort,
  locationTitle,
  matches,
  partHaystack,
  stockFor,
  stockSummary,
  storeroomId,
  trackBy,
} from "./store.js";
import { parseLength, tidyLength } from "./cut-list.js";
import { shrinkPhoto } from "./photos.js";
import { removeBackground } from "./background.js";
import { ZOOM_MAX, ZOOM_MIN, applyZoom, findPart, joinZoom, splitZoom, zoomedPhoto } from "./photo-zoom.js";
import { toast } from "./ui.js";

/** The dark brand band at the top of a page, like the website's page hero. */
export function pageBand({ eyebrow = "", title, lede = "", actions = null, crumbs = null, home = false, children = null }) {
  return h(
    "section",
    { class: home ? "band band-home" : "band", "data-scheme": "dark" },
    h(
      "div",
      { class: "shell-wide" },
      crumbs,
      h(
        "div",
        { class: "band-head" },
        h(
          "div",
          {},
          eyebrow ? h("p", { class: "eyebrow" }, eyebrow) : null,
          h("h1", {}, title),
          lede ? h("p", { class: "band-lede" }, lede) : null,
        ),
        actions ? h("div", { class: "button-row" }, actions) : null,
      ),
      children,
    ),
  );
}

/** A part's photo, zoomed to the part, or a box icon if it has none or the
 *  link is broken. */
export function partPhoto(part, className = "") {
  const src = safeImage(part?.Photo);
  if (!src) return emptyThumb(className);
  return zoomedPhoto(src, { className, onError: (frame) => frame.replaceWith(emptyThumb(className)) });
}

function emptyThumb(className) {
  return h("span", { class: `${className} thumb-empty`, title: "No photo" }, icon("image"));
}

/** Only web links and photos the app made itself; never script: links. */
export function safeImage(value) {
  const text = String(value || "").trim();
  if (/^https:\/\//i.test(text) || /^data:image\/(jpeg|png|webp);base64,/i.test(text)) return text;
  return "";
}

export function safeLink(value) {
  const text = String(value || "").trim();
  return /^https?:\/\//i.test(text) ? text : "";
}

/**
 * How much of a part there is, always with a word beside the number
 * ("10 in stock", "2 left"), because part names are full of numbers.
 */
export function stockBadge(part) {
  const summary = stockSummary(part);
  if (!summary.reserved) return amountChip(part, summary);
  // Some are spoken for by a subsystem: say what's free and what isn't.
  return h("span", { class: "chip-row stock-chips" }, amountChip(part, summary), h("span", { class: "chip" }, h("span", {}, h("strong", {}, String(summary.reserved)), " reserved")));
}

function amountChip(part, summary) {
  if (summary.kind === "level") {
    if (!summary.level) return h("span", { class: "chip" }, "Not stocked");
    return levelChip(summary.level);
  }
  if (!isLow(part)) return countChip(summary.free, summary.reserved ? "available" : "in stock");
  if (summary.total === 0) return levelChip("Out");
  if (summary.free === 0) return h("span", { class: "chip chip-fill" }, "None available");
  return h("span", { class: "chip chip-fill" }, h("span", {}, h("strong", {}, String(summary.free)), " left"));
}

/** A number with the word that says what it counts: "4 here". */
export function countChip(count, word) {
  return h("span", { class: "chip chip-tint" }, h("span", {}, h("strong", {}, String(count)), ` ${word}`));
}

export function levelChip(level) {
  const cls = level === "Out" ? "chip chip-out" : level === "Low" ? "chip chip-fill" : "chip chip-tint";
  return h("span", { class: cls }, level);
}

/**
 * A link to a file: a web address, or (in the prototype only) a STEP or CAM
 * file kept in this browser. Never a script: link.
 */
export function safeFile(value) {
  const text = String(value || "").trim();
  return safeLink(text) || (/^data:(application\/step|text\/plain;name=[\w.%()-]+);base64,/i.test(text) ? text : "");
}

/** A small button that downloads a file, or null if there isn't one. */
export function fileButton(value, label, name) {
  const file = safeFile(value);
  if (!file) return null;
  // Only the prototype's own files need a name; Drive already knows theirs.
  const kept = /^data:text\/plain;name=([^;]+)/i.exec(file);
  const how = file.startsWith("data:") ? { download: kept ? decodeURIComponent(kept[1]) : name } : { target: "_blank", rel: "noopener noreferrer" };
  return h("a", { class: "button button-quiet button-small", href: file, ...how }, `${label} `, icon("external"));
}

/**
 * The process, material and thickness boxes for a part to make. Thickness
 * only shows (and has to be filled in) for the CNC router, which cuts parts
 * out of a sheet. It's kept in the part's "Cross section", like the
 * thickness of a sheet in stock. read() gives { Process, Material,
 * thickness }, and throws if the thickness is missing or isn't a length.
 * askThickness: false for a part from a store, whose size is known already.
 */
export function makingFields({ process = "", material = "", thickness = "", askThickness = true } = {}) {
  const processBox = select(["", ...list("Fab process")], process);
  const materialBox = suggestInput(list("Material"), material);
  // The choices are the Thickness column of the Lists tab. A sheet without
  // that column yet gets a box to type in.
  const choices = list("Thickness");
  const picking = choices.length > 0;
  if (thickness && !choices.includes(thickness)) choices.push(thickness);
  const thicknessBox = picking ? select(["", ...choices], thickness) : h("input", { type: "text", value: thickness, placeholder: '1/4"', autocomplete: "off" });
  const thicknessField = field("Thickness", thicknessBox, { required: true });
  // "CNC router" is on the Lists tab, under Fab process.
  const needsThickness = () => askThickness && processBox.value === "CNC router";
  const draw = () => (thicknessField.hidden = !needsThickness());
  processBox.addEventListener("change", draw);
  draw();
  const materialField = field("Material", materialBox.input);
  materialField.append(materialBox.querySelector("datalist"));
  return {
    fields: [field("Process", processBox), materialField, thicknessField],
    read() {
      const typed = thicknessBox.value.trim();
      if (needsThickness() && !typed) throw new Error("Select a material thickness for the CNC router.");
      if (needsThickness() && !picking && parseLength(typed) === null) throw new Error(`“${typed}” is not a valid thickness. Example: 1/4 or 0.125.`);
      return { Process: processBox.value, Material: materialBox.input.value.trim(), thickness: !needsThickness() ? "" : picking ? typed : tidyLength(typed) };
    },
  };
}

/** What a spec is called on this part: a custom part's "Cross section" is its thickness. */
export function specLabel(type, column) {
  return type === "Custom part" && column === "Cross section" ? "Thickness" : column;
}

/** Where a part is, in a few words: "Rack-B › SB-30 Hex Hubs", "+2 more". */
export function whereText(part) {
  const rows = stockFor(part.PartID);
  if (!rows.length) return "No location";
  const first = locationPath(rows[0].LocationID);
  const short = first
    .slice(1)
    .slice(-2)
    .map((l) => locationTitle(l))
    .join(" › ");
  return rows.length > 1 ? `${short || locationTitle(first[0])} +${rows.length - 1} more` : short || locationTitle(first[0]);
}

export function partCard(part) {
  return h(
    "a",
    { class: "part-card", href: `#/part/${part.PartID}` },
    // The type only where there's no photo to show what it is.
    h("div", { class: "part-card-photo" }, partPhoto(part), part.Type && !safeImage(part.Photo) ? h("span", { class: "chip" }, part.Type) : null),
    h(
      "div",
      { class: "part-card-body" },
      h("span", { class: "part-card-name" }, part.Name || "Unnamed part"),
      h("div", { class: "part-card-meta" }, stockBadge(part)),
      h("span", { class: "where" }, whereText(part)),
    ),
  );
}

/** One line in a list: thumbnail, name, detail, and something on the right. */
export function partListItem(part, detail = "", right = null) {
  return h(
    "li",
    {},
    h(
      "a",
      { class: "list-item", href: `#/part/${part.PartID}` },
      partPhoto(part, "thumb"),
      h("span", { class: "grow" }, h("span", { class: "title" }, part.Name), detail ? h("span", { class: "small muted" }, detail) : null),
      right,
    ),
  );
}

/**
 * Places whose name, label or nickname match a search, as a list of links to
 * the map. Null when none do. They're shown after the matching parts.
 */
export function placeResults(query) {
  const q = query.trim();
  if (!q) return null;
  const found = allLocations()
    .filter((l) => matches([l.LocationID, l.Name, l.Label, l.Nickname, l.Kind].filter(Boolean).join(" ").toLowerCase(), q))
    .sort((a, b) => collator.compare(locationTitle(a), locationTitle(b)));
  if (!found.length) return null;
  return h(
    "section",
    { style: { "margin-top": "28px" } },
    h("h2", { class: "h3" }, "Places"),
    h(
      "ul",
      { class: "list card" },
      found.slice(0, 30).map((loc) =>
        h(
          "li",
          {},
          h(
            "a",
            { class: "list-item", href: `#/locations/${loc.LocationID}` },
            icon("map"),
            h("span", { class: "grow" }, h("span", { class: "title" }, locationTitle(loc)), h("span", { class: "small muted" }, locationPathText(loc.LocationID))),
          ),
        ),
      ),
    ),
  );
}

/**
 * Put the typing cursor in a box when a page opens, on computers only. On a
 * phone that would pop the keyboard up over half the page.
 */
export function focusOnComputer(input) {
  if (matchMedia("(pointer: fine)").matches) input.focus({ preventScroll: true });
}

/**
 * Storeroom › Rack-B › Shelf-B-3 › SB-30 Hex Hubs, each a link to the map.
 * skipTop leaves off "Storeroom" (but keeps a pit case's name).
 */
export function locationCrumbs(id, { link = true, skipTop = false, onClick = null } = {}) {
  let path = locationPath(id);
  if (skipTop && path.length > 1 && path[0].LocationID === storeroomId()) path = path.slice(1);
  if (!path.length) return h("ol", { class: "crumbs" }, h("li", {}, id ? "Unknown location" : "No location"));
  return h(
    "ol",
    { class: "crumbs" },
    path.map((loc) => {
      const text = locationTitle(loc) + (loc.Nickname ? ` (${loc.Nickname})` : "");
      if (onClick) return h("li", {}, h("button", { type: "button", onclick: () => onClick(loc.LocationID) }, text));
      if (!link) return h("li", {}, text);
      return h("li", {}, h("a", { href: `#/locations/${loc.LocationID}` }, text));
    }),
  );
}

/**
 * − 12 + for a count. Calls onChange once the person stops tapping, so ten
 * quick taps are one save.
 */
export function stepper(value, onChange, { min = 0, max = Infinity, label = "Quantity" } = {}) {
  let current = Number(value) || 0;
  let timer = null;
  const input = h("input", { type: "number", inputmode: "numeric", min, max: max === Infinity ? null : max, value: String(current), "aria-label": label });
  const commit = (next) => {
    current = Math.min(max, Math.max(min, Math.round(Number(next) || 0)));
    input.value = String(current);
    clearTimeout(timer);
    timer = setTimeout(() => onChange(current), 600);
  };
  input.addEventListener("change", () => commit(input.value));
  input.addEventListener("focus", () => input.select());
  return h(
    "span",
    { class: "stepper" },
    h("button", { type: "button", "aria-label": `One fewer`, onclick: () => commit(current - 1) }, "−"),
    input,
    h("button", { type: "button", "aria-label": `One more`, onclick: () => commit(current + 1) }, "+"),
  );
}

/** Plenty | Low | Out */
export function levelPicker(value, onChange) {
  const wrap = h("span", { class: "segmented", role: "group", "aria-label": "Stock level" });
  const draw = (current) => {
    wrap.replaceChildren(
      ...LEVELS.map((level) =>
        h(
          "button",
          {
            type: "button",
            "data-level": level,
            "aria-pressed": String(level === current),
            onclick: () => {
              draw(level);
              onChange(level);
            },
          },
          level,
        ),
      ),
    );
  };
  draw(value);
  return wrap;
}

/** A count or a level control, whichever the part is tracked by. */
export function amountControl(part, stockRow, onChange) {
  return trackBy(part) === "Level"
    ? levelPicker(stockRow.Level || "Plenty", (level) => onChange({ Level: level }))
    : stepper(stockRow.Quantity, (qty) => onChange({ Quantity: qty }));
}

/**
 * Find a part by typing. Shows the best matches; calls onPick(part).
 */
export function partFinder(onPick, { placeholder = "Search parts", filter = null } = {}) {
  const results = h("ul", { class: "list" });
  const input = h("input", { type: "search", placeholder, autocomplete: "off", "aria-label": "Search parts" });
  const draw = () => {
    const query = input.value.trim();
    const found = query
      ? allParts()
          .filter((p) => (!filter || filter(p)) && matches(partHaystack(p), query))
          .slice(0, 8)
      : [];
    results.replaceChildren(
      ...found.map((part) =>
        h(
          "li",
          {},
          h(
            "button",
            { type: "button", class: "list-item", style: { width: "100%", border: "0", background: "none", "text-align": "left", cursor: "pointer" }, onclick: () => onPick(part) },
            partPhoto(part, "thumb"),
            h("span", { class: "grow" }, h("span", { class: "title" }, part.Name), h("span", { class: "small muted" }, whereText(part))),
          ),
        ),
      ),
    );
    if (query && !found.length) results.replaceChildren(h("li", { class: "muted small", style: { padding: "10px 2px" } }, "No parts found."));
  };
  input.addEventListener("input", draw);
  const wrap = h("div", { class: "stack", style: { gap: "8px" } }, h("div", { class: "search" }, icon("search"), input), results);
  wrap.focus = () => input.focus();
  return wrap;
}

/**
 * The photo picker. `value` is the current photo: a link or a data: URL.
 * A photo is always optional.
 *
 * Besides taking or choosing a photo, "Use link" opens a box to paste the
 * address of one (any https:// image address).
 *
 * `findStorePhoto`, if given, adds a "Use store photo" button. It is an
 * async function that reads the part's store page and returns the photo's
 * address (the part form passes one when editing a part).
 *
 * The photo zooms to the part by itself. The slider (and dragging the photo)
 * changes that by hand, and `value` then carries the zoom at the end of the
 * link; see js/photo-zoom.js.
 */
export function photoField({ value = "", vendorPhoto = "", onChange = null, findStorePhoto = null } = {}) {
  let { src: current, fit: handFit } = splitZoom(value); // handFit: null while the app picks the zoom
  let vendor = vendorPhoto;
  let shownFit = handFit; // what the preview shows now
  const preview = h("div", { class: "photo-preview" });
  const fileInput = h("input", { type: "file", accept: "image/*", class: "visually-hidden", "aria-label": "Take or select a photo" });
  const status = h("span", { class: "hint" });
  const useVendor = h("button", { type: "button", class: "button button-ghost button-small", onclick: () => set(vendor) }, icon("globe"), "Use store photo");

  // Reads the store page again and uses the photo it shows.
  const useStore = findStorePhoto
    ? h("button", { type: "button", class: "button button-ghost button-small" }, icon("globe"), "Use store photo")
    : null;
  useStore?.addEventListener("click", async () => {
    useStore.disabled = true;
    status.textContent = "Loading photo…";
    try {
      const found = safeImage(await findStorePhoto());
      if (!found) throw new Error("No photo found on the store page.");
      vendor = found;
      set(found);
    } catch (error) {
      toast(error.message, { error: true });
      draw();
    } finally {
      useStore.disabled = false;
    }
  });

  // Paste a link to a photo instead.
  const linkInput = h("input", { type: "url", inputmode: "url", placeholder: "Photo link", "aria-label": "Photo link", autocomplete: "off", hidden: true });
  const linkButton = h("button", { type: "button", class: "button button-ghost button-small", onclick: () => ((linkInput.hidden = !linkInput.hidden), linkInput.focus()) }, "Use link");
  const useLink = () => {
    const link = linkInput.value.trim();
    if (!link) return;
    if (!safeImage(link)) {
      status.textContent = "The photo link must start with https://";
      return;
    }
    linkInput.value = "";
    linkInput.hidden = true;
    set(link);
  };
  linkInput.addEventListener("change", useLink);
  linkInput.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), useLink()));
  linkInput.addEventListener("paste", () => setTimeout(useLink, 0));

  const remove = h("button", { type: "button", class: "button button-quiet button-small", onclick: () => set("") }, "Remove photo");
  const takeText = h("span", {}, "Add photo");

  // Makes everything behind the part white. Pressed again, it puts the photo back.
  let before = ""; // the photo as it was, with its zoom
  let whitened = ""; // the same photo with a white background
  const backgroundText = h("span", {}, "Remove background");
  const background = h("button", { type: "button", class: "button button-ghost button-small" }, icon("image"), backgroundText);
  background.addEventListener("click", async () => {
    if (current === whitened) return set(before);
    const src = current;
    background.disabled = true;
    status.textContent = "Removing background. The first time takes longer.";
    try {
      const done = await removeBackground(safeImage(src));
      if (current !== src) return; // the photo changed meanwhile
      before = joinZoom(src, handFit);
      whitened = done;
      set(done);
    } catch (error) {
      if (current !== src) return;
      toast(error.message, { error: true });
      status.textContent = "";
    } finally {
      background.disabled = false;
    }
  });

  /* Zoom: the slider, and dragging the photo to move it. */
  const zoomSlider = h("input", { type: "range", min: String(ZOOM_MIN), max: String(ZOOM_MAX), step: "0.01", "aria-label": "Photo zoom" });
  const zoomValue = h("output", { class: "small muted" });
  const zoomAuto = h("button", { type: "button", class: "button button-ghost button-small", onclick: () => setFit(null) }, "Fit to part");
  const zoomRow = h("div", { class: "photo-zoom" }, h("div", { class: "photo-zoom-head" }, h("span", { class: "label" }, "Zoom"), zoomValue, zoomAuto), zoomSlider, h("span", { class: "hint" }, "Drag the photo to reposition it."));

  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

  function showFit(fit) {
    shownFit = fit;
    const img = preview.querySelector("img");
    if (img) applyZoom(img, fit);
    zoomSlider.value = String(fit.zoom);
    zoomValue.textContent = `${Math.round(fit.zoom * 100)}%`;
    zoomAuto.hidden = !handFit;
  }

  /** Set the zoom by hand, or null to let the app fit the part again. */
  async function setFit(fit) {
    handFit = fit;
    if (fit) showFit(fit);
    else {
      const src = current;
      const found = await findPart(src);
      if (current === src && !handFit) showFit(found); // not if it changed meanwhile
    }
    if (onChange) onChange(joinZoom(current, handFit));
  }

  zoomSlider.addEventListener("input", () => shownFit && setFit({ ...shownFit, zoom: Number(zoomSlider.value) }));

  let drag = null;
  preview.addEventListener("pointerdown", (event) => {
    if (!shownFit || !safeImage(current)) return;
    event.preventDefault();
    preview.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY, fit: shownFit, side: preview.clientWidth * shownFit.zoom };
  });
  preview.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const { fit, side } = drag;
    setFit({ zoom: fit.zoom, x: clamp(fit.x - (event.clientX - drag.x) / side, 0, 1), y: clamp(fit.y - (event.clientY - drag.y) / side, 0, 1) });
  });
  for (const end of ["pointerup", "pointercancel"]) preview.addEventListener(end, () => (drag = null));

  function draw() {
    const src = safeImage(current);
    preview.hidden = !src; // no big empty box
    preview.replaceChildren(src ? zoomedPhoto(joinZoom(src, handFit), { alt: "The part's photo" }) : "");
    zoomRow.hidden = !src;
    shownFit = null;
    if (handFit) showFit(handFit);
    else if (src) findPart(src).then((found) => current === src && !handFit && showFit(found));
    useVendor.hidden = !vendor || vendor === current || Boolean(useStore);
    remove.hidden = !src;
    background.hidden = !src;
    backgroundText.textContent = src && current === whitened ? "Restore background" : "Remove background";
    takeText.textContent = src ? "Change photo" : "Add photo";
    status.textContent = "";
  }

  function set(next) {
    const { src, fit } = splitZoom(next);
    // The same photo again (looking the part up twice) keeps a zoom set by
    // hand; a new photo starts out fitted to the part.
    if (src !== current) handFit = fit;
    current = src;
    draw();
    if (onChange) onChange(joinZoom(current, handFit));
  }

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    status.textContent = "Processing…";
    try {
      set(await shrinkPhoto(file));
    } catch (error) {
      toast(error.message, { error: true });
      draw();
    }
  });

  const element = h(
    "div",
    { class: "photo-field" },
    preview,
    h(
      "div",
      { class: "stack", style: { gap: "10px" } },
      h(
        "div",
        { class: "button-row" },
        h("label", { class: "button button-primary button-small", role: "button", tabindex: "0", onkeydown: (e) => (e.key === "Enter" || e.key === " ") && fileInput.click() }, icon("camera"), takeText, fileInput),
        useVendor,
        useStore,
        linkButton,
        background,
        remove,
      ),
      zoomRow,
      linkInput,
      status,
    ),
  );
  draw();
  return {
    element,
    get value() {
      return joinZoom(current, handFit);
    },
    setVendorPhoto(photo, { use = false } = {}) {
      vendor = photo || "";
      if (use || !current) set(vendor);
      else draw();
    },
  };
}

/** The part a stock or pack row points at, or a stand-in if it's gone. */
export function partOrMissing(id) {
  return getPart(id) || { PartID: id, Name: `Missing part ${id}`, Photo: "" };
}

export function locationLabel(id) {
  const loc = getLocation(id);
  return loc ? locationTitle(loc) : id ? `Missing location ${id}` : "No location";
}

export { locationShort };
