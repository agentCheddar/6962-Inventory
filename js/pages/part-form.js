/**
 * Add a part, or edit one. Built to be quick:
 *   1. Paste the store link or type the part number (one box takes both):
 *      name, number, price and photo fill themselves in.
 *   2. Check the photo (optional): take one, use the store's, or paste a link.
 *   3. Check the type and specs, guessed from the product name.
 *   4. Tap where it lives on the storeroom map and say how many.
 */
import { mount, h, icon, field, select, suggestInput, toast } from "../ui.js";
import { focusOnComputer, pageBand, photoField, stepper, levelPicker, partPhoto, safeLink, specLabel } from "../components.js";
import {
  SPEC_FIELDS,
  SPEC_LISTS,
  allParts,
  allTypes,
  can,
  getLocation,
  getPart,
  getType,
  list,
  save,
  typeFields,
} from "../store.js";
import { PART_NUMBER_STORES, automaticName, cleanLink, guessFromTitle, linkKey, lookupByNumber, lookupVendor, readLinkOrNumber, vendorFromHost } from "../vendors.js";
import { photoToLink } from "../photos.js";
import { zoomedPhoto } from "../photo-zoom.js";
import { locationChooser } from "../picker.js";
import { newId } from "../api.js";
import { navigate } from "../router.js";
import { findOrder, partFromOrder, saveHomed } from "../orders.js";

/** Columns on the "More details" part of the form. */
const DETAIL_FIELDS = [
  ["Vendor", "text", "Store"],
  ["Vendor part number", "text", "Store part number"],
  ["Mfr part number", "text", "Manufacturer part number"],
  ["Link", "url", "Store link"],
  ["Unit price", "number", "Price"],
  ["Pack size", "number", "Quantity per pack"],
  ["Barcode", "text", "Barcode"],
  ["Team part number", "text"],
  ["Reorder at", "number", "Low stock at"],
  ["Onshape link", "url"],
];

export default function partFormPage(main, { params: [id], query }) {
  const existing = id ? getPart(id) : null;
  const isNew = !id;

  if (id && !existing) {
    main.append(pageBand({ title: "Part not found" }), h("div", { class: "shell page" }, h("a", { href: "#/parts" }, "Back to parts")));
    return;
  }
  if (!can("Parts")) {
    main.append(pageBand({ title: isNew ? "Add a part" : "Edit part" }), h("div", { class: "shell page" }, h("div", { class: "empty" }, h("strong", {}, "Your role cannot change parts"), "Contact a lead or mentor.")));
    return;
  }

  /* ---- State ----------------------------------------------------------- */

  // A part someone started adding, then left to look something up, is kept
  // as a draft in this browser and comes back when they open Add a part
  // again. A link in the address (from a scan or "Add another") starts fresh.
  // A received order that's new to the inventory fills in what it can. Saving
  // the part then marks that order as homed.
  const order = isNew && query.get("order") ? findOrder(query.get("order"), query.get("item")) : null;
  const draft = isNew && !query.get("link") && !order ? readDraft() : null;
  let finished = false; // saved or cancelled: don't keep a draft

  const values = existing ? { ...existing } : draft ? { ...draft.values } : { Type: query.get("type") || "", "Track by": "" };
  // Has someone given the part a name of their own? Until they do, the name
  // follows the type's name template as the specs change. An existing part
  // whose name is still exactly the automatic one counts as untouched,
  // so changing its specs renames it too.
  if (order) Object.assign(values, partFromOrder(order));
  let nameTouched = existing ? existing.Name !== automaticName(getType(existing.Type), existing) : Boolean(draft?.nameTouched);
  let vendorName = order ? values.Name : "";
  let amount = null; // set once the track-by is known
  const typeNames = allTypes().map((t) => t.Type);

  /* ---- 1. Store link or part number ------------------------------------ */

  // One box for both. When editing it starts with the part's own link or
  // number, so "Load details" works straight away.
  const linkInput = h("input", {
    type: "text",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
    placeholder: "Link or part number",
    value: query.get("link") || order && (values.Link || values["Vendor part number"]) || existing?.Link || existing?.["Vendor part number"] || draft?.link || "",
    "aria-label": "Store link or part number",
  });
  const lookupButton = h("button", { type: "button", class: "button button-primary" }, "Load details");
  const lookupStatus = h("div", { class: "stack", style: { gap: "10px" } });
  const duplicateNotice = h("div");

  // The link last read, so pasting and then pressing Enter or "Load details"
  // doesn't ask the vendor twice (some stores turn away repeat requests).
  let lastLookup = "";

  async function runLookup() {
    if (!linkInput.value.trim()) return linkInput.focus();
    const { link, number, store } = readLinkOrNumber(linkInput.value);
    if (link === "") {
      lookupStatus.replaceChildren(h("p", { class: "error-text" }, "This link is not valid. Copy it again."));
      return;
    }
    if (link) {
      const vendor = vendorFromHost(new URL(link).hostname);
      await showLookup(link, "Loading details…", () => lookupVendor(link), () => {
        // Keep what we can: the link and store are still useful.
        values.Link = link;
        values.Vendor ||= vendor;
      });
      return;
    }
    // A part being edited may already say which store it's from.
    const known = PART_NUMBER_STORES.some((s) => s.vendor === existing?.Vendor) ? existing.Vendor : "";
    if (store || known) return runNumberLookup(store || known, number);
    lookupStatus.replaceChildren(
      h("strong", {}, "Select the store"),
      h("div", { class: "button-row" }, PART_NUMBER_STORES.map((s) => h("button", { type: "button", class: "button button-ghost button-small", onclick: () => runNumberLookup(s.vendor, number) }, s.vendor))),
    );
  }

  async function runNumberLookup(vendor, number) {
    await showLookup(`${vendor}|${number}`, "Loading details…", () => lookupByNumber(vendor, number), () => {
      // Keep the store and number even when the lookup fails.
      values.Vendor = vendor;
      values["Vendor part number"] = number;
    });
  }

  /** Run a lookup and show what it found, or why it didn't work. */
  async function showLookup(key, waiting, fetcher, onFail) {
    if (key === lastLookup) return;
    lastLookup = key;
    lookupButton.disabled = true;
    lookupStatus.replaceChildren(h("p", { class: "saving" }, h("span", { class: "spinner" }), waiting));
    try {
      const found = await fetcher();
      applyLookup(found);
      mount(
        lookupStatus,
        h(
          "div",
          { class: "lookup-result" },
          found.photo ? zoomedPhoto(found.photo) : h("span"),
          h(
            "div",
            {},
            h("strong", {}, found.name || "No name found"),
            h("div", { class: "small muted" }, [found.vendor, found.vendorPartNumber, found.price !== "" ? `$${Number(found.price).toFixed(2)}` : ""].filter(Boolean).join(" · ")),
          ),
        ),
        found.notExact
          ? h(
              "div",
              { class: "notice" },
              icon("alert"),
              h("span", {}, "This is the closest match. Confirm it is the correct part."),
            )
          : null,
        found.unpickedVersions > 1
          ? h(
              "div",
              { class: "notice" },
              icon("alert"),
              h("span", {}, `This page sells ${found.unpickedVersions} versions. The first one is shown. For another version, select it on the store page and paste that link.`),
            )
          : null,
        h("p", { class: "hint", style: { margin: 0 } }, "Details loaded. Review them below."),
      );
    } catch (error) {
      lastLookup = ""; // let them try again
      onFail();
      syncDetails();
      lookupStatus.replaceChildren(h("div", { class: "notice notice-danger" }, icon("alert"), h("span", {}, error.message)));
    } finally {
      lookupButton.disabled = false;
      checkDuplicates();
    }
  }
  lookupButton.addEventListener("click", runLookup);
  linkInput.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), runLookup()));
  linkInput.addEventListener("paste", () => setTimeout(runLookup, 0));

  function applyLookup(found) {
    vendorName = found.name;
    values.Link = found.link;
    values.Vendor = found.vendor || values.Vendor;
    values["Vendor part number"] = found.vendorPartNumber || values["Vendor part number"] || "";
    values["Unit price"] = found.price !== "" ? found.price : values["Unit price"] ?? "";
    values["Pack size"] = found.packSize || values["Pack size"] || "";
    values.Barcode = found.barcode || values.Barcode || "";
    // Guesses only fill blanks; nothing someone typed gets overwritten.
    const guesses = guessFromTitle(found.name, typeNames);
    if (!values.Type && guesses.Type) values.Type = guesses.Type;
    for (const [column, value] of Object.entries(guesses)) {
      if (column !== "Type" && (values[column] === "" || values[column] === undefined)) values[column] = value;
    }
    // A part with no name yet (some came over from the old app that way)
    // takes the store's name.
    if (!String(values.Name || "").trim()) nameTouched = false;
    if (found.photo) photo.setVendorPhoto(found.photo, { use: !photo.value || !photo.value.startsWith("data:") });
    typeSelect.value = values.Type || "";
    drawSpecs();
    syncTrackBy();
    syncDetails();
    autoName();
  }

  function checkDuplicates() {
    const key = linkKey(values.Link);
    const number = String(values["Vendor part number"] || "").toLowerCase();
    const match = allParts({ archived: true }).find(
      (p) => p.PartID !== existing?.PartID && ((key && linkKey(p.Link) === key) || (number && String(p["Vendor part number"]).toLowerCase() === number && p.Vendor === values.Vendor)),
    );
    duplicateNotice.replaceChildren(
      match
        ? h(
            "div",
            { class: "notice" },
            icon("info"),
            h(
              "div",
              { class: "grow" },
              h("strong", {}, "This part is already in the inventory. Open it to change the quantity:"),
              h("div", { class: "list-item", style: { "margin-top": "8px" } }, partPhoto(match, "thumb"), h("a", { href: `#/part/${match.PartID}` }, match.Name)),
            ),
          )
        : "",
    );
  }

  /* ---- 2. Photo -------------------------------------------------------- */

  // When editing, a button can fetch the photo from the part's store link.
  const photo = photoField({
    value: existing?.Photo || draft?.photo || "",
    findStorePhoto: isNew
      ? null
      : async () => {
          if (!values.Link) throw new Error("No store link. Enter one at the top first.");
          return (await lookupVendor(values.Link)).photo;
        },
  });

  /* ---- 3. Type, specs and name ---------------------------------------- */

  const typeSelect = h("select", {}, h("option", { value: "" }, "Select a type"));
  for (const group of [...new Set(allTypes().map((t) => t.Group || "Other"))]) {
    typeSelect.appendChild(h("optgroup", { label: group }, allTypes().filter((t) => (t.Group || "Other") === group).map((t) => h("option", { value: t.Type }, t.Type))));
  }
  typeSelect.value = values.Type || "";
  typeSelect.addEventListener("change", () => {
    values.Type = typeSelect.value;
    drawSpecs();
    syncTrackBy();
    autoName();
  });

  const specsWrap = h("div", { class: "form-grid" });
  const nameInput = h("input", { type: "text", value: values.Name || "", required: true, autocomplete: "off" });
  // Other names people use for it ("big pulley, 60t"). Search finds a part
  // by these too.
  const nicknameInput = h("input", { type: "text", value: values.Nickname || "", autocomplete: "off" });
  nicknameInput.addEventListener("input", () => (values.Nickname = nicknameInput.value));
  nameInput.addEventListener("input", () => {
    values.Name = nameInput.value;
    // Typing the same name the specs make isn't a name of your own.
    nameTouched = nameInput.value.trim() !== "" && nameInput.value !== fromSpecs();
    renameNote.textContent = "";
    if (!nameTouched) autoName();
  });

  function drawSpecs() {
    const fields = typeFields(values.Type);
    // Specs already filled in but not used by this type still show, so
    // switching type never hides data.
    const extra = SPEC_FIELDS.filter((f) => !fields.includes(f) && values[f] !== "" && values[f] !== undefined);
    specsWrap.replaceChildren(
      ...[...fields, ...extra].map((column) => {
        const label = specLabel(values.Type, column); // a custom part's Cross section is its Thickness
        if (SPEC_LISTS.includes(column) || label === "Thickness") {
          // A box that suggests the choices on the Lists tab but accepts anything.
          const wrap = suggestInput(list(label), values[column] ?? "");
          wrap.input.addEventListener("input", () => setSpec(column, wrap.input.value));
          const el = field(label, wrap.input);
          el.appendChild(wrap.querySelector("datalist"));
          return el;
        }
        const control = h("input", { type: column === "Teeth" ? "number" : "text", inputmode: column === "Teeth" ? "numeric" : undefined, value: values[column] ?? "" });
        control.addEventListener("input", () => setSpec(column, control.value));
        return field(label, control);
      }),
    );
    specsWrap.hidden = !fields.length && !extra.length;
  }

  function setSpec(column, value) {
    values[column] = value;
    autoName();
  }

  // "Use the automatic name": once someone has typed a name of their own (or the
  // part came with one), changing a spec no longer renames it by itself.
  // This button makes the name from the specs again, and from then on it
  // follows them. It always shows; the note beside it says why when pressing
  // it changes nothing.
  const renameButton = h("button", { type: "button", class: "button button-ghost button-small" }, "Use the automatic name");
  const renameNote = h("span", { class: "small muted", role: "status" });
  renameButton.addEventListener("click", () => {
    const name = fromSpecs();
    if (!name) {
      renameNote.textContent = values.Type ? "Enter more specifications first." : "Select a type first.";
      return;
    }
    const same = name === nameInput.value;
    nameTouched = false;
    autoName();
    renameNote.textContent = same ? "This is the automatic name." : "";
  });

  /** The name the type and specs make ("" if there's too little to go on). */
  function fromSpecs() {
    return automaticName(getType(values.Type), values, vendorName);
  }

  function autoName() {
    renameNote.textContent = "";
    if (nameTouched) return;
    nameInput.value = fromSpecs();
    values.Name = nameInput.value;
  }

  /* ---- 4. Where it lives ---------------------------------------------- */

  const startLocation = query.get("location") || draft?.place || "";
  const place = locationChooser({ value: getLocation(startLocation) ? startLocation : "", title: "Location", onChange: () => clearError() });
  const notStored = h("input", { type: "checkbox", checked: Boolean(draft?.notStored) });
  const trackSelect = select(
    [
      { value: "", label: "Default for this type" },
      { value: "Count", label: "Quantity" },
      { value: "Level", label: "Plenty, Low or Out" },
    ],
    values["Track by"] || "",
  );
  const amountSlot = h("div");
  trackSelect.addEventListener("change", () => {
    values["Track by"] = trackSelect.value;
    syncTrackBy();
  });

  function effectiveTrackBy() {
    return values["Track by"] || getType(values.Type)?.["Track by default"] || "Count";
  }

  function syncTrackBy() {
    const mode = effectiveTrackBy();
    if (amount && amount.mode === mode) return;
    if (mode === "Level") {
      amount = { mode, value: "Plenty" };
      amountSlot.replaceChildren(h("div", { class: "field" }, h("span", { class: "label" }, "Quantity"), levelPicker("Plenty", (v) => (amount.value = v))));
    } else {
      const start = Math.round(Number(order?.qty) || 1);
      amount = { mode, value: start };
      const control = stepper(start, (v) => (amount.value = v), { label: "Quantity" });
      amount.read = () => Number(control.querySelector("input").value) || 0;
      amountSlot.replaceChildren(h("div", { class: "field" }, h("span", { class: "label" }, "Quantity"), control));
    }
  }

  /* ---- More details ---------------------------------------------------- */

  const detailInputs = {};
  const detailsGrid = h(
    "div",
    { class: "form-grid" },
    DETAIL_FIELDS.map(([column, type, label]) => {
      const input = h("input", { type, value: values[column] ?? "", step: type === "number" ? "any" : undefined, inputmode: type === "number" ? "decimal" : undefined });
      input.addEventListener("input", () => {
        values[column] = input.value;
        if (column === "Link" || column === "Vendor part number") checkDuplicates();
      });
      detailInputs[column] = input;
      return field(label || column, input);
    }),
    field("Track by", trackSelect),
  );
  const notes = h("textarea", { rows: "3" }, values.Notes || "");
  notes.addEventListener("input", () => (values.Notes = notes.value));

  function syncDetails() {
    for (const [column, input] of Object.entries(detailInputs)) input.value = values[column] ?? "";
  }

  /* ---- Layout ---------------------------------------------------------- */

  const error = h("p", { class: "error-text", role: "alert", style: { margin: 0 } });
  const saveButton = h("button", { type: "submit", class: "button button-primary" }, isNew ? "Add part" : "Save");
  let step = 0;
  const section = (title, ...children) => h("section", { class: "form-section" }, h("h2", {}, h("span", { class: "step-number", "aria-hidden": "true" }, String(++step)), title), ...children);

  // The "Still needed" message goes as soon as something is filled in.
  const clearError = () => (error.textContent = "");
  const form = h(
    "form",
    { class: "form", novalidate: true, oninput: clearError, onsubmit: (event) => (event.preventDefault(), submit()) },
    // Adding: look the part up. Editing: the same lookup again, to fill in
    // what's missing (parts moved over from the old app often lack a photo,
    // price or specs). It only fills blank specs and never changes the name.
    section(isNew ? "Store" : "Store", h("div", { class: "inline-input" }, linkInput, lookupButton), isNew ? h("p", { class: "hint", style: { margin: 0 } }, "Optional. Fills in the details below.") : null, lookupStatus, duplicateNotice),
    section("Photo", photo.element),
    section(
      "Part",
      field("Type", typeSelect),
      specsWrap,
      h("div", { class: "field" }, h("label", { for: "part-name" }, "Name", h("span", { class: "req", "aria-hidden": "true" }, " *")), nameInput, h("div", { class: "button-row" }, renameButton, renameNote)),
    ),
    isNew
      ? section(
          "Location",
          place.el,
          amountSlot,
          h("label", { class: "small", style: { display: "flex", gap: "8px", "align-items": "center" } }, notStored, "Not in stock"),
        )
      : section("Home location", place.el),
    h(
      "details",
      { class: "form-section" },
      h("summary", { style: { cursor: "pointer", "font-family": "var(--font-display-stack)", "font-weight": "600", color: "var(--heading)" } }, "More details"),
      h("div", { class: "stack", style: { "margin-top": "14px" } }, field("Nicknames", nicknameInput, { hint: "Also used in searches." }), detailsGrid, field("Notes", notes, { wide: true })),
    ),
    h(
      "div",
      { class: "form-actions" },
      h("div", { class: "grow" }, error),
      h("a", { class: "button button-ghost", href: existing ? `#/part/${existing.PartID}` : "#/parts", onclick: () => forgetDraft() }, "Cancel"),
      saveButton,
    ),
  );
  nameInput.id = "part-name";
  if (!isNew) place.value = existing["Home location"] || "";

  main.append(
    pageBand({
      crumbs: h("ol", { class: "crumbs" }, h("li", {}, h("a", { href: "#/parts" }, "Parts")), existing ? h("li", {}, h("a", { href: `#/part/${existing.PartID}` }, existing.Name)) : null),
      title: isNew ? "Add a part" : existing.Name,
    }),
    h(
      "div",
      { class: "shell page", style: { "max-width": "880px" } },
      draft
        ? h(
            "div",
            { class: "notice", role: "status", style: { display: "flex", gap: "12px", "align-items": "center", "flex-wrap": "wrap", "margin-bottom": "18px" } },
            h("span", { class: "grow" }, "Unsaved part restored."),
            h("button", { type: "button", class: "button button-ghost button-small", onclick: () => (forgetDraft(), navigate("/add")) }, "Start over"),
          )
        : null,
      form,
    ),
  );

  drawSpecs();
  syncTrackBy();
  if (isNew && linkInput.value) runLookup();
  else if (isNew) focusOnComputer(linkInput);

  /* ---- Draft ----------------------------------------------------------- */

  function keepDraft() {
    if (!isNew || finished || order) return;
    values.Name = nameInput.value;
    const started = Object.entries(values).some(([k, v]) => k !== "Track by" && v !== "" && v != null) || linkInput.value || photo.value || place.value;
    if (!started) return localStorage.removeItem(DRAFT_KEY);
    const data = { values, nameTouched, link: linkInput.value, photo: photo.value, place: place.value, notStored: notStored.checked };
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(data));
    } catch {
      // A photo just taken can be too big to keep; keep the rest.
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...data, photo: "" }));
      } catch {}
    }
  }

  function forgetDraft() {
    finished = true;
    localStorage.removeItem(DRAFT_KEY);
  }

  // Keep it when leaving for another page, and when the tab is closed.
  window.addEventListener("pagehide", keepDraft);

  /* ---- Saving ---------------------------------------------------------- */

  async function submit() {
    error.textContent = "";
    values.Name = nameInput.value.trim();
    values.Nickname = nicknameInput.value.trim();
    const problems = [];
    if (!values.Name) problems.push("name");
    if (isNew && !place.value && !notStored.checked) problems.push("location (or select “Not in stock”)");
    nameInput.toggleAttribute("aria-invalid", !values.Name);
    if (problems.length) {
      error.textContent = `Required: ${problems.join(" and ")}.`;
      return;
    }
    if (values.Link) values.Link = cleanLink(values.Link) || values.Link;
    if (values.Link && !safeLink(values.Link)) {
      error.textContent = "The store link must start with https://";
      return;
    }

    saveButton.disabled = true;
    saveButton.textContent = "Saving…";
    try {
      const photoLink = await photoToLink(photo.value, values.Name);
      const partValues = {};
      for (const column of ["Name", "Nickname", "Type", ...SPEC_FIELDS, ...DETAIL_FIELDS.map(([c]) => c), "Track by", "Notes"]) {
        if (values[column] !== undefined) partValues[column] = values[column];
      }
      partValues.Photo = photoLink;
      partValues["Home location"] = place.value || "";

      if (isNew) {
        const partId = newId();
        const changes = [{ tab: "Parts", action: "add", values: { PartID: partId, ...partValues } }];
        if (place.value && !notStored.checked) {
          const stock = amount.mode === "Level" ? { Level: amount.value } : { Quantity: amount.read ? amount.read() : amount.value };
          changes.push({ tab: "Stock", action: "add", values: { StockID: newId(), PartID: partId, LocationID: place.value, ...stock } });
        }
        if (order && changes.length > 1) await saveHomed(order, changes);
        else await save(changes);
        forgetDraft();
        toast(`Added ${values.Name}.`, { action: { label: "Add another", run: () => navigate("/add") } });
        navigate(`/part/${partId}`);
      } else {
        // Send only what was changed here. The form may have been drawn from
        // an older copy, and someone else may have changed other fields since.
        const changed = Object.fromEntries(
          Object.entries(partValues).filter(([column, value]) => String(value ?? "") !== String(existing[column] ?? "")),
        );
        if (Object.keys(changed).length) await save([{ tab: "Parts", action: "update", id: existing.PartID, values: changed }]);
        toast("Changes saved.");
        navigate(`/part/${existing.PartID}`);
      }
    } catch (saveError) {
      error.textContent = saveError.message;
      saveButton.disabled = false;
      saveButton.textContent = isNew ? "Add part" : "Save";
    }
  }

  // The router calls this when the page is left.
  return () => {
    keepDraft();
    window.removeEventListener("pagehide", keepDraft);
  };
}

/* ---- Draft storage ------------------------------------------------------ */

const DRAFT_KEY = "inventory-add-part-draft";

/** The part someone was in the middle of adding, or null. */
function readDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
    return draft && typeof draft.values === "object" ? draft : null;
  } catch {
    return null;
  }
}
