/**
 * Add a part, or edit one. Built to be quick:
 *   1. Paste the vendor link, or pick the store and type its part number:
 *      name, number, price and photo fill themselves in.
 *   2. Check the photo (optional): take one, use the vendor's, or paste a link.
 *   3. Check the type and specs, guessed from the product name.
 *   4. Tap where it lives on the storeroom map and say how many.
 */
import { mount, h, icon, field, select, suggestInput, toast } from "../ui.js";
import { pageBand, photoField, stepper, levelPicker, partPhoto, safeLink } from "../components.js";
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
import { PART_NUMBER_STORES, cleanLink, fillTemplate, guessFromTitle, linkKey, lookupByNumber, lookupVendor, vendorFromHost } from "../vendors.js";
import { photoToLink } from "../photos.js";
import { zoomedPhoto } from "../photo-zoom.js";
import { locationChooser } from "../picker.js";
import { newId } from "../api.js";
import { navigate } from "../router.js";

/** Columns on the "More details" part of the form. */
const DETAIL_FIELDS = [
  ["Vendor", "text"],
  ["Vendor part number", "text"],
  ["Mfr part number", "text", "Manufacturer part number"],
  ["Link", "url", "Vendor page link"],
  ["Unit price", "number"],
  ["Barcode", "text", "Barcode on the package"],
  ["Team part number", "text"],
  ["Reorder at", "number", "Warn when the count gets this low"],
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
    main.append(pageBand({ title: isNew ? "Add a part" : "Edit part" }), h("div", { class: "shell page" }, h("div", { class: "empty" }, h("strong", {}, "Your role can't change parts"), "Ask a lead or mentor.")));
    return;
  }

  /* ---- State ----------------------------------------------------------- */

  // A part someone started adding, then left to look something up, is kept
  // as a draft in this browser and comes back when they open Add a part
  // again. A link in the address (from a scan or "Add another") starts fresh.
  const draft = isNew && !query.get("link") ? readDraft() : null;
  let finished = false; // saved or cancelled: don't keep a draft

  const values = existing ? { ...existing } : draft ? { ...draft.values } : { Type: query.get("type") || "", "Track by": "" };
  // Has someone given the part a name of their own? Until they do, the name
  // follows the type's name template as the specs change. An existing part
  // whose name is still exactly what the template makes counts as untouched,
  // so changing its specs renames it too.
  let nameTouched = existing ? existing.Name !== fillTemplate(getType(existing.Type)?.["Name template"], existing) : Boolean(draft?.nameTouched);
  let vendorName = "";
  let amount = null; // set once the track-by is known
  const typeNames = allTypes().map((t) => t.Type);

  /* ---- 1. Vendor link -------------------------------------------------- */

  const linkInput = h("input", { type: "url", inputmode: "url", placeholder: "https://wcproducts.com/products/…", value: query.get("link") || existing?.Link || draft?.link || "", "aria-label": "Vendor link" });
  const lookupButton = h("button", { type: "button", class: "button button-primary" }, "Fill in");
  const lookupStatus = h("div", { class: "stack", style: { gap: "10px" } });
  const duplicateNotice = h("div");

  // The link last read, so pasting and then pressing Enter or "Fill in"
  // doesn't ask the vendor twice (some stores turn away repeat requests).
  let lastLookup = "";

  // Store + part number, for when there's no link handy.
  const storeSelect = select(["", ...PART_NUMBER_STORES.map((s) => s.vendor)], "");
  storeSelect.setAttribute("aria-label", "Store");
  storeSelect.options[0].textContent = "Store…";
  const numberInput = h("input", { type: "text", autocomplete: "off", autocapitalize: "characters", placeholder: "Part number", "aria-label": "Store part number" });
  // When editing, start from the part's own store and number, so "Find"
  // works straight away on parts that have a number but no link.
  if (existing && PART_NUMBER_STORES.some((s) => s.vendor === existing.Vendor)) {
    storeSelect.value = existing.Vendor;
    numberInput.value = existing["Vendor part number"] || "";
  }
  const numberButton = h("button", { type: "button", class: "button button-primary" }, "Find");
  storeSelect.addEventListener("change", () => {
    const store = PART_NUMBER_STORES.find((s) => s.vendor === storeSelect.value);
    numberInput.placeholder = store?.example ? `Part number, like ${store.example}` : "Part number";
    if (store) numberInput.focus();
  });

  async function runLookup() {
    const link = cleanLink(linkInput.value);
    if (!link) {
      lookupStatus.replaceChildren(h("p", { class: "error-text" }, "Paste a link that starts with https://"));
      return;
    }
    await showLookup(link, `Reading the ${vendorFromHost(new URL(link).hostname)} page…`, () => lookupVendor(link), () => {
      // Keep what we can: the link and vendor are still useful.
      values.Link = link;
      values.Vendor ||= vendorFromHost(new URL(link).hostname);
    });
  }

  async function runNumberLookup() {
    const vendor = storeSelect.value;
    const number = numberInput.value.trim();
    if (!vendor) return storeSelect.focus();
    if (!number) return numberInput.focus();
    await showLookup(`${vendor}|${number}`, `Looking up ${number} at ${vendor}…`, () => lookupByNumber(vendor, number), () => {
      // Keep the store and number even when the lookup fails.
      values.Vendor = vendor;
      values["Vendor part number"] = number;
    });
  }

  /** Run a lookup and show what it found, or why it didn't work. */
  async function showLookup(key, waiting, fetcher, onFail) {
    if (key === lastLookup) return;
    lastLookup = key;
    lookupButton.disabled = numberButton.disabled = true;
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
              h("span", {}, "No product had exactly that number, so this is the store's closest match. Check it's the right part."),
            )
          : null,
        found.unpickedVersions > 1
          ? h(
              "div",
              { class: "notice" },
              icon("alert"),
              h("span", {}, `This page sells ${found.unpickedVersions} versions and the link didn't say which, so the first one is filled in. Pick yours on the vendor page and paste that link, or fix the details below.`),
            )
          : null,
        h("p", { class: "hint", style: { margin: 0 } }, "Filled in below. The type and specs are guesses from the product name, so check them."),
      );
    } catch (error) {
      lastLookup = ""; // let them try again
      onFail();
      syncDetails();
      lookupStatus.replaceChildren(h("div", { class: "notice notice-danger" }, icon("alert"), h("span", {}, error.message)));
    } finally {
      lookupButton.disabled = numberButton.disabled = false;
      checkDuplicates();
    }
  }
  numberButton.addEventListener("click", runNumberLookup);
  numberInput.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), runNumberLookup()));
  lookupButton.addEventListener("click", runLookup);
  linkInput.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), runLookup()));
  linkInput.addEventListener("paste", () => setTimeout(runLookup, 0));

  function applyLookup(found) {
    vendorName = found.name;
    values.Link = found.link;
    values.Vendor = found.vendor || values.Vendor;
    values["Vendor part number"] = found.vendorPartNumber || values["Vendor part number"] || "";
    values["Unit price"] = found.price !== "" ? found.price : values["Unit price"] ?? "";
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
              h("strong", {}, "This part is already in the inventory. "),
              "Add stock to it instead of making a second copy.",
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
    required: false,
    findStorePhoto: isNew
      ? null
      : async () => {
          if (!values.Link) throw new Error("This part has no store link. Add a vendor page link under More details first.");
          return (await lookupVendor(values.Link)).photo;
        },
  });

  /* ---- 3. Type, specs and name ---------------------------------------- */

  const typeSelect = h("select", {}, h("option", { value: "" }, "Choose a type"));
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
  const nameHint = h("span", { class: "hint" });
  // Other names people use for it ("big pulley, 60t"). Search finds a part
  // by these too.
  const nicknameInput = h("input", { type: "text", value: values.Nickname || "", autocomplete: "off" });
  nicknameInput.addEventListener("input", () => (values.Nickname = nicknameInput.value));
  nameInput.addEventListener("input", () => {
    values.Name = nameInput.value;
    // Typing the same name the template makes isn't a name of your own.
    nameTouched = nameInput.value.trim() !== "" && nameInput.value !== templateName();
    nameHint.textContent = nameTouched ? "" : nameHint.textContent;
    if (!nameTouched) autoName();
    else syncRename();
  });

  function drawSpecs() {
    const fields = typeFields(values.Type);
    // Specs already filled in but not used by this type still show, so
    // switching type never hides data.
    const extra = SPEC_FIELDS.filter((f) => !fields.includes(f) && values[f] !== "" && values[f] !== undefined);
    specsWrap.replaceChildren(
      ...[...fields, ...extra].map((column) => {
        if (SPEC_LISTS.includes(column)) {
          // A box that suggests the choices on the Lists tab but accepts anything.
          const wrap = suggestInput(list(column), values[column] ?? "");
          wrap.input.addEventListener("input", () => setSpec(column, wrap.input.value));
          const el = field(column, wrap.input);
          el.appendChild(wrap.querySelector("datalist"));
          return el;
        }
        const control = h("input", { type: column === "Teeth" ? "number" : "text", inputmode: column === "Teeth" ? "numeric" : undefined, value: values[column] ?? "" });
        control.addEventListener("input", () => setSpec(column, control.value));
        return field(column, control);
      }),
    );
    if (!fields.length && !extra.length) {
      specsWrap.replaceChildren(h("p", { class: "hint", style: { margin: 0 } }, values.Type ? `The ${values.Type} type has no spec columns.` : "Choose a type to see its spec columns."));
    }
  }

  function setSpec(column, value) {
    values[column] = value;
    autoName();
  }

  // "Rename from specs": once someone has typed a name of their own (or the
  // part came with one), changing a spec no longer renames it by itself.
  // This button fills the name in again from the template, and from then on
  // it follows the specs again.
  const renameButton = h("button", { type: "button", class: "button button-ghost button-small" }, "Rename from specs");
  renameButton.hidden = true;
  renameButton.addEventListener("click", () => {
    nameTouched = false;
    autoName();
  });

  /** The name the type's template makes from the specs ("" if none). */
  function templateName() {
    return fillTemplate(getType(values.Type)?.["Name template"], values);
  }

  /** Show the button only for a name of someone's own that the specs would change. */
  function syncRename() {
    const fromTemplate = templateName();
    renameButton.hidden = !nameTouched || !fromTemplate || fromTemplate === nameInput.value;
  }

  function autoName() {
    syncRename();
    if (nameTouched) return;
    const template = getType(values.Type)?.["Name template"];
    const fromTemplate = fillTemplate(template, values);
    const name = fromTemplate || vendorName || "";
    nameInput.value = name;
    values.Name = name;
    nameHint.textContent = fromTemplate ? `Named from the ${values.Type} template. Change it if you like.` : vendorName ? "The vendor's name for it. Change it if you like." : "";
    syncRename();
  }

  /* ---- 4. Where it lives ---------------------------------------------- */

  const startLocation = query.get("location") || draft?.place || "";
  const place = locationChooser({ value: getLocation(startLocation) ? startLocation : "", title: "Home location" });
  const notStored = h("input", { type: "checkbox", checked: Boolean(draft?.notStored) });
  const trackSelect = select(
    [
      { value: "", label: "Type's default" },
      { value: "Count", label: "Count: exact numbers" },
      { value: "Level", label: "Level: Plenty, Low or Out" },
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
      amountSlot.replaceChildren(h("div", { class: "field" }, h("span", { class: "label" }, "Amount"), levelPicker("Plenty", (v) => (amount.value = v))));
    } else {
      amount = { mode, value: 1 };
      const control = stepper(1, (v) => (amount.value = v), { label: "Quantity" });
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
    field("Track by", trackSelect, { hint: "Count small, valuable things. Use a level for bolts and zip ties." }),
  );
  const notes = h("textarea", { rows: "3" }, values.Notes || "");
  notes.addEventListener("input", () => (values.Notes = notes.value));

  function syncDetails() {
    for (const [column, input] of Object.entries(detailInputs)) input.value = values[column] ?? "";
  }

  /* ---- Layout ---------------------------------------------------------- */

  const error = h("p", { class: "error-text", role: "alert", style: { margin: 0 } });
  const saveButton = h("button", { type: "submit", class: "button button-primary" }, isNew ? "Add the part" : "Save changes");
  let step = 0;
  const section = (title, ...children) => h("section", { class: "form-section" }, h("h2", {}, h("span", { class: "step-number", "aria-hidden": "true" }, String(++step)), title), ...children);

  const form = h(
    "form",
    { class: "form", novalidate: true, onsubmit: (event) => (event.preventDefault(), submit()) },
    // Adding: look the part up. Editing: the same lookup again, to fill in
    // what's missing (parts moved over from the old app often lack a photo,
    // price or specs). It only fills blank specs and never changes the name.
    section(
          "Store",
          h(
            "p",
            { class: "hint", style: { margin: 0 } },
            isNew
              ? "Paste the link (most robot stores work), or pick the store and type its part number. Neither? Skip this."
              : "Fill in again from the store: updates the photo, price, store number and barcode, and fills in blank specs. Names and specs you've set stay.",
          ),
          h("div", { class: "inline-input" }, linkInput, lookupButton),
          h("div", { class: "or-line", "aria-hidden": "true" }, "or"),
          h("div", { class: "inline-input number-lookup" }, storeSelect, numberInput, numberButton),
          lookupStatus,
          duplicateNotice,
        ),
    section("Photo", photo.element),
    section(
      "Part",
      field("Type", typeSelect, { hint: "The type decides which specs to ask for." }),
      specsWrap,
      h("div", { class: "field" }, h("label", { for: "part-name" }, "Name", h("span", { class: "req", "aria-hidden": "true" }, " *")), nameInput, nameHint, h("div", {}, renameButton)),
      field("Nickname", nicknameInput, { hint: "Other names people call it, separated by commas. Search finds these too." }),
    ),
    isNew
      ? section(
          "Location",
          place.el,
          amountSlot,
          h("label", { class: "small", style: { display: "flex", gap: "8px", "align-items": "center" } }, notStored, "It isn't anywhere yet (on order, or still being made)"),
        )
      : section("Home location", place.el),
    h(
      "details",
      { class: "form-section", open: !isNew },
      h("summary", { style: { cursor: "pointer", "font-family": "var(--font-display-stack)", "font-weight": "600", color: "var(--heading)" } }, "More details"),
      h("div", { class: "stack", style: { "margin-top": "14px" } }, detailsGrid, field("Notes", notes, { wide: true })),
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
            h("span", { class: "grow" }, "Picked up the part you were adding."),
            h("button", { type: "button", class: "button button-ghost button-small", onclick: () => (forgetDraft(), navigate("/add")) }, "Start over"),
          )
        : null,
      form,
    ),
  );

  drawSpecs();
  syncRename();
  syncTrackBy();
  if (isNew && linkInput.value) runLookup();
  else if (isNew) linkInput.focus({ preventScroll: true });

  /* ---- Draft ----------------------------------------------------------- */

  function keepDraft() {
    if (!isNew || finished) return;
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
    if (!values.Name) problems.push("a name");
    if (isNew && !place.value && !notStored.checked) problems.push("where it lives (or tick “It isn't anywhere yet”)");
    nameInput.toggleAttribute("aria-invalid", !values.Name);
    if (problems.length) {
      error.textContent = `Still needed: ${problems.join(", ")}.`;
      return;
    }
    if (values.Link) values.Link = cleanLink(values.Link) || values.Link;
    if (values.Link && !safeLink(values.Link)) {
      error.textContent = "The vendor link has to start with https://";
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
        await save(changes);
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
        toast("Saved.");
        navigate(`/part/${existing.PartID}`);
      }
    } catch (saveError) {
      error.textContent = saveError.message;
      saveButton.disabled = false;
      saveButton.textContent = isNew ? "Add the part" : "Save changes";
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
