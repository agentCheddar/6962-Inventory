/**
 * The fab queue: parts the team needs to make. A request moves
 * CAD in progress → CAD done → CAM done → Fabricated. "CAD done" needs the
 * part's STEP file, so the app asks for it on the way. "CAM done" can take an
 * .SBP or .GCODE file too, but doesn't have to. Once it's fabricated, the app asks where the
 * finished parts went, so they land in the inventory.
 */
import { h, icon, field, select, openModal, toast, todayText } from "../ui.js";
import { fileButton, makingFields, pageBand, partFinder, partOrMissing, partPhoto, photoField, safeLink } from "../components.js";
import { bomForFab, bomPlace, can, fabQueue, getLocation, getPart, getSubsystem, isCustom, list, save, stillToMove, stockFor } from "../store.js";
import { locationChooser } from "../picker.js";
import { photoToLink } from "../photos.js";
import { newId } from "../api.js";
import { busy, movedChange, newStepValues, photoChanges, stepFileOf } from "../bom.js";
import { stepField } from "../step-file.js";
import { camField } from "../cam-file.js";
import { CAD_DONE, CAD_IN_PROGRESS, CAM_DONE, CANCELLED, FAB_STATUSES, FABRICATED, missingFile, needsStepFile, offersCamFile } from "../fab-status.js";
import { refresh } from "../router.js";

/** What each status's main button does. */
const NEXT = {
  [CAD_IN_PROGRESS]: { to: CAD_DONE, label: "Mark CAD as done" },
  [CAD_DONE]: { to: CAM_DONE, label: "Mark CAM as done" },
  [CAM_DONE]: { to: FABRICATED, label: "Mark as fabricated" },
};

/** The process the board is showing ("" for all). Kept while the app is open,
 *  so it stays put when a request moves on and the page draws again. */
let onlyProcess = "";
const NO_PROCESS = "No process";
const processOf = (row) => String(row.Process || "").trim() || NO_PROCESS;

export default function fabPage(main) {
  const rows = fabQueue().filter((r) => FAB_STATUSES.includes(r.Status));
  const chips = h("div", { class: "chip-row", role: "group", "aria-label": "Process" });
  const board = h("div", { class: "board" });

  main.append(
    pageBand({
      title: "Fab queue",
      lede: "Custom parts to fabricate.",
      actions: can("Fab Queue") ? [h("button", { type: "button", class: "button button-primary", onclick: () => openFabRequest() }, icon("plus"), "New request")] : null,
    }),
    h("div", { class: "shell-wide page" }, h("div", { class: "toolbar" }, chips), board),
  );

  // Only the processes in the queue, in the Lists tab's order. The chosen one
  // stays even once its last request is gone.
  const used = new Set(rows.map(processOf));
  if (onlyProcess) used.add(onlyProcess);
  const processes = [...new Set([...list("Fab process"), ...used])].filter((p) => p !== NO_PROCESS && used.has(p));
  if (used.has(NO_PROCESS)) processes.push(NO_PROCESS);

  function draw() {
    const chip = (label, process) =>
      h("button", { type: "button", class: "chip", "aria-pressed": String(onlyProcess === process), onclick: () => ((onlyProcess = onlyProcess === process ? "" : process), draw()) }, label);
    chips.replaceChildren(chip("All", ""), ...processes.map((p) => chip(p, p)));
    chips.hidden = !processes.length;
    const shown = rows.filter((r) => !onlyProcess || processOf(r) === onlyProcess);
    board.replaceChildren(...FAB_STATUSES.map((status) => column(status, shown.filter((r) => r.Status === status))));
  }
  draw();
}

function column(status, all) {
  let items = all.sort(byPriority);
  const total = items.length;
  if (status === FABRICATED) items = items.sort((a, b) => String(b["Done on"]).localeCompare(String(a["Done on"]))).slice(0, 8);
  return h(
    "section",
    { class: "board-col", "aria-label": status },
    h("h2", {}, status, h("span", { class: "chip chip-tint" }, String(total))),
    items.length ? items.map(fabCard) : h("p", { class: "small muted", style: { margin: "4px" } }, "None."),
    status === FABRICATED && total > items.length ? h("p", { class: "small muted", style: { margin: "4px" } }, `Showing the latest ${items.length}.`) : null,
  );
}

function byPriority(a, b) {
  return String(a.Priority || "P9").localeCompare(String(b.Priority || "P9")) || String(a["Requested on"]).localeCompare(String(b["Requested on"]));
}

function fabCard(row) {
  const part = partOrMissing(row.PartID);
  const onshape = safeLink(row["Onshape link"] || part["Onshape link"]);
  const files = [fileButton(row["Files link"], "STEP file", `${part.Name}.step`), fileButton(row["CAM file"], "CAM file", "cam-file")].filter(Boolean);
  const next = NEXT[row.Status];
  const priority = String(row.Priority || "").slice(0, 2);
  return h(
    "article",
    { class: "fab-card" },
    h(
      "div",
      { class: "fab-card-top" },
      partPhoto(part, "thumb"),
      h(
        "div",
        { class: "grow" },
        h("a", { class: "fab-card-name", href: `#/part/${row.PartID}` }, part.Name),
        h("span", { class: "small muted" }, `×${row.Quantity || 1}${row.Subsystem ? ` · ${row.Subsystem}` : ""}`),
      ),
    ),
    h(
      "div",
      { class: "chip-row" },
      row.Priority ? h("span", { class: `chip priority-${priority}` }, row.Priority) : null,
      row.Process ? h("span", { class: "chip chip-tint" }, row.Process) : null,
      row.Material || part["Cross section"] ? h("span", { class: "chip" }, [part["Cross section"], row.Material].filter(Boolean).join(" ")) : null,
    ),
    h(
      "div",
      { class: "small muted" },
      row["Assigned to"] ? h("div", {}, `Assigned to ${row["Assigned to"]}`) : null,
      row["Requested by"] ? h("div", {}, `Requested by ${row["Requested by"]}`) : null,
      row.Notes ? h("div", {}, row.Notes) : null,
    ),
    onshape || files.length
      ? h(
          "div",
          { class: "button-row" },
          onshape ? h("a", { class: "button button-quiet button-small", href: onshape, target: "_blank", rel: "noopener noreferrer" }, "Onshape ", icon("external")) : null,
          files,
        )
      : null,
    can("Fab Queue")
      ? h(
          "div",
          { class: "button-row" },
          next ? h("button", { type: "button", class: "button button-primary button-small", onclick: () => advance(row, next.to) }, next.label) : null,
          h("button", { type: "button", class: "button button-ghost button-small", onclick: () => editRequest(row) }, "Edit"),
        )
      : null,
  );
}

/** Move a request on, asking first for the files that go with the new status. */
function advance(row, status) {
  const step = needsStepFile(status) && !row["Files link"] ? stepField() : null;
  const cam = offersCamFile(status) && !row["CAM file"] ? camField() : null;
  if (!step && !cam) return setStatus(row, status);
  const part = partOrMissing(row.PartID);
  openModal({
    title: NEXT[row.Status].label,
    content: h(
      "div",
      { class: "stack" },
      h("strong", {}, part.Name),
      step ? fileBox("STEP file", step, "To export from Onshape, right-click the part and select Export, then STEP.") : null,
      cam ? fileBox("CAM file", cam, "Optional.") : null,
    ),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Save",
        primary: true,
        run: (m) =>
          busy(m, async () => {
            const missing = missingFile(status, !step || step.chosen);
            if (missing) throw new Error(missing);
            const { values, others } = await uploadFiles(row, step, cam);
            await save([...others, { tab: "Fab Queue", action: "update", id: row.FabID, values: { ...values, Status: status } }]);
            m.close();
            toast(`Moved to ${status}.`);
            refresh();
          }),
      },
    ],
  });
}

async function setStatus(row, status) {
  try {
    await save([{ tab: "Fab Queue", action: "update", id: row.FabID, values: { Status: status, ...(status === FABRICATED ? { "Done on": todayText() } : {}) } }]);
    if (status === FABRICATED) putAway(row);
    else toast(`Moved to ${status}.`);
    refresh();
  } catch (error) {
    toast(error.message, { error: true });
  }
}

function fileBox(label, picker, help = "") {
  return h("div", { class: "field" }, h("span", { class: "label" }, label), picker.el, help ? h("p", { class: "small muted", style: { margin: 0 } }, help) : null);
}

/**
 * Upload the files picked for a request. values: what changes on the request.
 * others: the changes that go with a new STEP file, which are the part's
 * photo and its row on the bill of materials.
 */
async function uploadFiles(row, step, cam) {
  const values = {};
  const others = [];
  if (step?.chosen) {
    const { step: link, photo } = await step.upload();
    Object.assign(values, newStepValues(row, link));
    const part = getPart(row.PartID);
    const bom = bomForFab(row.FabID);
    if (part) others.push(...photoChanges(part, photo));
    if (bom && can("BOM")) others.push({ tab: "BOM", action: "update", id: bom.BOMID, values: { "STEP file": link } });
  }
  if (cam?.chosen) values["CAM file"] = await cam.upload();
  return { values, others };
}

/**
 * Finished parts go somewhere: record it so they show up in the inventory.
 * Parts made for a subsystem start on its place; put there, they're ticked
 * off its bill of materials too.
 */
function putAway(row) {
  const part = getPart(row.PartID);
  if (!part || !can("Stock")) return;
  const bom = bomForFab(row.FabID);
  const bomSpot = bom && stillToMove(bom) && getLocation(bomPlace(bom)) ? bomPlace(bom) : "";
  const start = bomSpot || part["Home location"] || stockFor(part.PartID)[0]?.LocationID || "";
  const place = locationChooser({ value: start, title: "Store finished parts" });
  const qty = h("input", { type: "number", min: "0", value: String(row.Quantity || 1), inputmode: "numeric" });
  openModal({
    title: "Store finished parts",
    content: h("div", { class: "stack" }, h("p", { class: "muted", style: { margin: 0 } }, bomSpot ? `${part.Name}, for ${getSubsystem(bom.SubsystemID).Name}` : part.Name), place.el, field("Quantity", qty)),
    actions: [
      { label: "Skip", run: (m) => m.close() },
      {
        label: "Save",
        primary: true,
        run: async (m) => {
          if (!place.value) return toast("Select a location.", { error: true });
          const count = Math.max(0, Math.round(Number(qty.value) || 0));
          const existing = stockFor(part.PartID).find((s) => s.LocationID === place.value);
          const changes = existing
            ? [{ tab: "Stock", action: "update", id: existing.StockID, values: { Quantity: (Number(existing.Quantity) || 0) + count } }]
            : [{ tab: "Stock", action: "add", values: { StockID: newId(), PartID: part.PartID, LocationID: place.value, Quantity: count } }];
          const forBom = bomSpot && place.value === bomSpot ? Math.min(count, stillToMove(bom)) : 0;
          if (forBom) changes.push(movedChange(bom, forBom, bomSpot));
          if (!forBom && !part["Home location"] && can("Parts")) changes.push({ tab: "Parts", action: "update", id: part.PartID, values: { "Home location": place.value } });
          try {
            await save(changes);
            m.close();
            toast(`Added ${count} to the inventory.`);
            refresh();
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
}

/* ------------------------------------------------------------------------ */
/* Requests                                                                  */
/* ------------------------------------------------------------------------ */

function requestFields(row = {}, part = null, { showAll = false } = {}) {
  const inputs = {
    Quantity: h("input", { type: "number", min: "1", value: String(row.Quantity || 1), inputmode: "numeric" }),
    Priority: select(list("Priority"), row.Priority || list("Priority").find((p) => p.startsWith("P2")) || ""),
    Subsystem: h("input", { type: "text", value: row.Subsystem || "", placeholder: "Intake, drivetrain…" }),
    "Assigned to": h("input", { type: "text", value: row["Assigned to"] || "" }),
    "Onshape link": h("input", { type: "url", value: row["Onshape link"] || part?.["Onshape link"] || "", placeholder: "https://cad.onshape.com/…" }),
    Notes: h("textarea", { rows: "2" }, row.Notes || ""),
  };
  const knownStep = row["Files link"] || (part ? stepFileOf(part.PartID) : "");
  const step = stepField({ alreadyHave: Boolean(knownStep) });
  const making = makingFields({ process: row.Process, material: row.Material || part?.Material, thickness: part?.["Cross section"], askThickness: !part || isCustom(part) });
  // The few things every request needs; the rest can wait or be left blank.
  const grid = h(
    "div",
    { class: "stack" },
    h(
      "div",
      { class: "form-grid" },
      field("Quantity", inputs.Quantity),
      field("Priority", inputs.Priority),
      field("Onshape link", inputs["Onshape link"], { wide: true }),
      field("Notes", inputs.Notes, { wide: true }),
    ),
    fileBox("STEP file", step, row.FabID ? "" : "Required when the CAD is done. It can be added later."),
    h(
      "details",
      { open: showAll },
      h("summary", { class: "small" }, "More details"),
      h(
        "div",
        { class: "form-grid", style: { "margin-top": "12px" } },
        making.fields,
        field("Subsystem", inputs.Subsystem),
        field("Assigned to", inputs["Assigned to"]),
      ),
    ),
  );
  const read = () => {
    const values = {};
    for (const [column, el] of Object.entries(inputs)) values[column] = el.value;
    const { thickness, ...made } = making.read();
    Object.assign(values, made);
    values.Quantity = Math.max(1, Math.round(Number(values.Quantity) || 1));
    if (values["Onshape link"] && !safeLink(values["Onshape link"])) throw new Error("The Onshape link must start with https://");
    return { values, thickness };
  };
  return { grid, read, step, knownStep };
}

/** Thickness belongs to the part, not the request. */
function thicknessChange(part, thickness) {
  if (!thickness || !part?.PartID || thickness === part["Cross section"] || !can("Parts")) return [];
  return [{ tab: "Parts", action: "update", id: part.PartID, values: { "Cross section": thickness } }];
}

/**
 * Ask the shop to make something. Pick an existing part, or describe a new
 * custom part (a photo or CAD screenshot helps, but isn't required).
 */
export function openFabRequest({ part = null } = {}) {
  let chosen = part;
  let fields = requestFields({}, chosen);
  const partSlot = h("div");
  const fieldsSlot = h("div", {}, fields.grid);

  const newName = h("input", { type: "text", placeholder: "Intake side plate" });
  const newPhoto = photoField();
  let makingNew = false;

  function drawPart() {
    if (chosen) {
      partSlot.replaceChildren(
        h(
          "div",
          { class: "picked-location" },
          partPhoto(chosen, "thumb"),
          h("strong", { class: "grow" }, chosen.Name),
          part ? null : h("button", { type: "button", class: "button button-ghost button-small", onclick: () => ((chosen = null), drawPart()) }, "Change"),
        ),
      );
      return;
    }
    if (makingNew) {
      partSlot.replaceChildren(
        h(
          "div",
          { class: "stack" },
          field("Name", newName, { required: true }),
          h("div", { class: "field" }, h("span", { class: "label" }, "Photo"), newPhoto.element),
          h("button", { type: "button", class: "button button-quiet button-small", style: { "justify-self": "start" }, onclick: () => ((makingNew = false), drawPart()) }, "Select an existing part"),
        ),
      );
      return;
    }
    partSlot.replaceChildren(
      h(
        "div",
        { class: "stack", style: { gap: "8px" } },
        partFinder(
          (p) => {
            chosen = p;
            fields = requestFields({}, chosen);
            fieldsSlot.replaceChildren(fields.grid);
            drawPart();
          },
          { placeholder: "Name, part number or ID" },
        ),
        h("button", { type: "button", class: "button button-ghost button-small", style: { "justify-self": "start" }, onclick: () => ((makingNew = true), drawPart()) }, icon("plus"), "New part"),
      ),
    );
  }
  drawPart();

  openModal({
    title: "New fab request",
    content: h("div", { class: "stack" }, partSlot, fieldsSlot),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Submit request",
        primary: true,
        run: (m) =>
          busy(m, async () => {
            const { values, thickness } = fields.read();
            const changes = thicknessChange(chosen, thickness);
            let partId = chosen?.PartID;
            if (!partId && !makingNew) throw new Error("Select a part.");
            if (!partId && !newName.value.trim()) throw new Error("Enter a name.");
            const { step, photo: picture } = await fields.step.upload();
            if (partId) changes.push(...photoChanges(chosen, picture));
            else {
              partId = newId();
              const photo = (await photoToLink(newPhoto.value, newName.value)) || picture;
              changes.push({
                tab: "Parts",
                action: "add",
                values: { PartID: partId, Name: newName.value, Type: "Custom part", Photo: photo, Material: values.Material, "Cross section": thickness, "Onshape link": values["Onshape link"], "Track by": "Count" },
              });
            }
            values["Files link"] = step || fields.knownStep;
            values.Status = values["Files link"] ? CAD_DONE : CAD_IN_PROGRESS;
            changes.push({ tab: "Fab Queue", action: "add", values: { FabID: newId(), PartID: partId, ...values } });
            await save(changes);
            m.close();
            toast("Added to the fab queue.");
            refresh();
          }),
      },
    ],
  });
}

function editRequest(row) {
  const part = partOrMissing(row.PartID);
  const fields = requestFields(row, part, { showAll: true });
  const cam = camField({ alreadyHave: Boolean(row["CAM file"]) });
  const status = select(FAB_STATUSES, row.Status || "");
  openModal({
    title: part.Name,
    content: h("div", { class: "stack" }, field("Status", status), fields.grid, fileBox("CAM file", cam, "Optional.")),
    actions: [
      { label: "Remove from queue", danger: true, run: (m) => busy(m, () => removeRequest(m, row)) },
      {
        label: "Save",
        primary: true,
        run: (m) =>
          busy(m, async () => {
            const { values: typed, thickness } = fields.read();
            // The CAM was made from the old STEP file, so it has to be done again.
            const redoCam = row.Status === CAM_DONE && status.value === CAM_DONE && fields.step.chosen && !cam.chosen;
            const to = redoCam ? CAD_DONE : status.value;
            const missing = missingFile(to, fields.step.chosen || row["Files link"]);
            if (missing) throw new Error(missing);
            const { values: files, others } = await uploadFiles(row, fields.step, cam);
            const values = { ...typed, ...files, Status: to };
            if (to === FABRICATED && !row["Done on"]) values["Done on"] = todayText();
            await save([...thicknessChange(getPart(row.PartID), thickness), ...others, { tab: "Fab Queue", action: "update", id: row.FabID, values }]);
            m.close();
            if (redoCam) toast("Moved to CAD done. The CAM needs to be done again.");
            if (to === FABRICATED && row.Status !== FABRICATED) putAway(row);
            refresh();
          }),
      },
    ],
  });
}

/** Take a request off the queue. "Undo" puts it back where it was. */
async function removeRequest(modal, row) {
  const before = row.Status;
  const change = (status) => save([{ tab: "Fab Queue", action: "update", id: row.FabID, values: { Status: status } }]);
  await change(CANCELLED);
  modal.close();
  const undo = () => change(before).then(refresh, (error) => toast(error.message, { error: true }));
  toast("Removed from the fab queue.", { action: { label: "Undo", run: undo } });
  refresh();
}
