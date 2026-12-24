/**
 * The bill of materials, shared by the pages that use it:
 *   reserveParts()     a designer sets parts aside for a subsystem
 *   moveToSubsystem()  a builder puts them in the subsystem's place
 *   putBack()          and the way back
 *   addStepFile()      a custom part's 3D file, which goes to the fab queue
 *
 * Reserving only adds a row to the BOM tab. The Stock tab changes when the
 * parts really move.
 */
import { h, icon, field, openModal, plural, select, toast } from "./ui.js";
import { newId } from "./api.js";
import { makingFields, partPhoto, stepper, stockBadge } from "./components.js";
import { locationChooser } from "./picker.js";
import { navigate, refresh } from "./router.js";
import { cutEditor, isCuttable, joinCuts } from "./cut-list.js";
import { stepField } from "./step-file.js";
import { canReplacePhoto } from "./step-preview.js";
import {
  bomFor,
  bomForPart,
  bomPlace,
  can,
  getBom,
  getFab,
  getLocation,
  getPart,
  getSubsystem,
  isCustom,
  list,
  locationTitle,
  pickPlan,
  save,
  stockAt,
  stockFor,
  stockSummary,
  store,
  subsystems,
  trackBy,
} from "./store.js";

/** Remembered while the app is open, so adding many parts means picking once. */
let lastSubsystem = "";

/** The fab request can still change: nobody has started making it. */
const notStarted = (fab) => fab && ["Needs files", "Ready"].includes(fab.Status);

/** A BOM row's fab request, unless it was called off. */
export function fabFor(bom) {
  const fab = getFab(bom?.FabID);
  return fab?.Status === "Cancelled" ? undefined : fab;
}

/** The part's STEP file, if it was uploaded for any subsystem. */
export function stepFileOf(partId) {
  return bomForPart(partId).find((b) => b["STEP file"])?.["STEP file"] || "";
}

/** A custom part on a bill of materials whose STEP file is still missing. */
export function needsStep(bom) {
  return isCustom(getPart(bom.PartID)) && !bom["STEP file"];
}

/* ------------------------------------------------------------------------ */
/* Subsystems                                                                */
/* ------------------------------------------------------------------------ */

/** Add a subsystem, or edit one. onDone(id) runs after it's saved. */
export function editSubsystem(subsystem = null, { onDone = null } = {}) {
  const name = h("input", { type: "text", value: subsystem?.Name || "", placeholder: "Intake" });
  const place = locationChooser({ value: subsystem?.Location || "", title: "Where do its parts go?" });
  const notes = h("textarea", { rows: "2" }, subsystem?.Notes || "");
  const empty = subsystem && !bomFor(subsystem.SubsystemID).length;
  openModal({
    title: subsystem ? `Edit ${subsystem.Name}` : "New subsystem",
    content: h(
      "div",
      { class: "stack" },
      field("Name", name, { required: true }),
      h("div", { class: "field" }, h("span", { class: "label" }, "Where do its parts go?"), place.el),
      subsystem ? field("Notes", notes) : null,
    ),
    actions: [
      empty
        ? {
            label: "Delete it",
            danger: true,
            run: async (m) => {
              try {
                await save([{ tab: "Subsystems", action: "delete", id: subsystem.SubsystemID }]);
                m.close();
                navigate("/bom");
              } catch (error) {
                toast(error.message, { error: true });
              }
            },
          }
        : { label: "Cancel", run: (m) => m.close() },
      {
        label: subsystem ? "Save" : "Add it",
        primary: true,
        run: async (m) => {
          const newName = name.value.trim();
          if (!newName) return toast("Give it a name.", { error: true });
          if (!place.value) return toast("Pick where its parts go.", { error: true });
          if (subsystems().some((s) => s !== subsystem && s.Name.toLowerCase() === newName.toLowerCase())) return toast(`There's already a ${newName}.`, { error: true });
          const id = subsystem?.SubsystemID || newId();
          const values = { Name: newName, Location: place.value, Notes: notes.value };
          try {
            await save([subsystem ? { tab: "Subsystems", action: "update", id, values } : { tab: "Subsystems", action: "add", values: { SubsystemID: id, ...values } }]);
            m.close();
            if (onDone) onDone(id);
            else refresh();
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
}

/* ------------------------------------------------------------------------ */
/* Reserving                                                                 */
/* ------------------------------------------------------------------------ */

/**
 * The fab-queue change for a custom part: make `make` more, and pass on the
 * STEP file. Adds to the request this BOM row already has if nobody has
 * started it; otherwise makes a new one. Returns { changes, fabId }.
 */
function fabChanges({ part, subsystem, bom = null, make, step, process = "" }) {
  const fab = fabFor(bom);
  if (fab && (notStarted(fab) || !make)) {
    const values = {};
    if (make && notStarted(fab)) values.Quantity = (Number(fab.Quantity) || 0) + make;
    if (step) values["Files link"] = step;
    if (step && fab.Status === "Needs files") values.Status = "Ready";
    return { fabId: fab.FabID, changes: Object.keys(values).length ? [{ tab: "Fab Queue", action: "update", id: fab.FabID, values }] : [] };
  }
  if (!make) return { fabId: "", changes: [] };
  const fabId = newId();
  return {
    fabId,
    changes: [
      {
        tab: "Fab Queue",
        action: "add",
        values: {
          FabID: fabId,
          PartID: part.PartID,
          Quantity: make,
          Process: process,
          Material: part.Material || "",
          Status: step ? "Ready" : "Needs files",
          Priority: list("Priority").find((p) => p.startsWith("P2")) || "",
          Subsystem: subsystem.Name,
          "Onshape link": part["Onshape link"] || "",
          "Files link": step,
        },
      },
    ],
  };
}

/** Use the picture made from the STEP file as the part's photo. */
function photoChanges(part, photo) {
  if (!photo || !can("Parts") || !canReplacePhoto(part.Photo)) return [];
  return [{ tab: "Parts", action: "update", id: part.PartID, values: { Photo: photo } }];
}

/** The changes that reserve `count` of a part for a subsystem. */
function reserveChanges({ part, subsystem, count, step = "", cuts = "", process = "" }) {
  const custom = isCustom(part);
  const bom = bomFor(subsystem.SubsystemID).find((b) => b.PartID === part.PartID);
  const file = custom ? step || stepFileOf(part.PartID) : "";
  // Only the ones that aren't already made need making.
  const make = custom ? Math.max(0, count - stockSummary(part).free) : 0;
  const fab = custom ? fabChanges({ part, subsystem, bom, make, step: file, process }) : { changes: [], fabId: "" };
  const values = { Quantity: (Number(bom?.Quantity) || 0) + count };
  if (file) values["STEP file"] = file;
  if (cuts) values["Cut to"] = joinCuts(bom?.["Cut to"], cuts);
  if (fab.fabId) values.FabID = fab.fabId;
  return [
    ...fab.changes,
    bom
      ? { tab: "BOM", action: "update", id: bom.BOMID, values, expect: { Quantity: bom.Quantity ?? "" } }
      : { tab: "BOM", action: "add", values: { BOMID: newId(), SubsystemID: subsystem.SubsystemID, PartID: part.PartID, ...values } },
  ];
}

/** One part in the dialog: how many, its STEP file if it's a custom part, and
 *  the lengths to cut if it's a tube or shaft. */
function reserveRow(part) {
  const count = stepper(1, () => {}, { min: 1, label: `How many ${part.Name}` });
  const input = count.querySelector("input");
  const read = () => Math.max(1, Math.round(Number(input.value) || 1));
  const custom = isCustom(part);
  const step = custom ? stepField({ alreadyHave: Boolean(stepFileOf(part.PartID)), onChange: () => draw() }) : null;
  // The lengths set how many whole ones to take, until someone sets it by hand.
  let byHand = false;
  const cuts = isCuttable(part)
    ? cutEditor(part, {
        onCount: (n) => {
          if (byHand) return;
          input.value = String(n ?? 1);
          input.dispatchEvent(new Event("change"));
          draw();
        },
      })
    : null;
  const note = h("p", { class: "small muted", style: { margin: 0 } });

  function draw() {
    const summary = stockSummary(part);
    if (custom) {
      const make = Math.max(0, read() - summary.free);
      const waiting = !step.chosen && !stepFileOf(part.PartID);
      note.textContent = !make ? "Already made, so nothing goes to the fab queue." : waiting ? "The shop needs its STEP file to make it. You can add it later." : `${make} will go to the fab queue.`;
    } else if (summary.kind === "count" && read() > summary.free) {
      note.textContent = `Only ${summary.free} free. You can still reserve them, and the list will say how many to get.`;
    } else note.textContent = "";
    note.hidden = !note.textContent;
  }
  input.addEventListener("input", () => ((byHand = true), draw()));
  count.addEventListener("click", (event) => {
    if (event.target.closest("button")) byHand = true;
    setTimeout(draw);
  });
  draw();

  return {
    part,
    read,
    step,
    cuts,
    el: h(
      "div",
      { class: "reserve-row" },
      partPhoto(part, "thumb"),
      h("div", { class: "reserve-info" }, h("strong", {}, part.Name), stockBadge(part)),
      count,
      h("div", { class: "reserve-extra" }, step?.el || null, cuts?.el || null, note),
    ),
  };
}

/** Which subsystem: a dropdown, starting on the one used last. */
function subsystemPicker(subsystemId) {
  const all = subsystems();
  const start = subsystemId || (all.some((s) => s.SubsystemID === lastSubsystem) ? lastSubsystem : all.length === 1 ? all[0].SubsystemID : "");
  return select([{ value: "", label: "Pick a subsystem" }, ...all.map((s) => ({ value: s.SubsystemID, label: s.Name }))], start);
}

/**
 * Reserve parts for a subsystem. Used from a part's page, from "Select" on
 * the Parts page (several at once), and from a subsystem's own list.
 */
export function reserveParts(parts, { subsystemId = "", onDone = null } = {}) {
  if (!subsystems().length) {
    if (!can("Subsystems")) return toast("There are no subsystems yet. Ask a lead to add one.", { error: true });
    return editSubsystem(null, { onDone: (id) => reserveParts(parts, { subsystemId: id, onDone }) });
  }
  const picker = subsystemPicker(subsystemId);
  const rowsShown = parts.map(reserveRow);
  openModal({
    title: parts.length === 1 ? "Reserve this part" : `Reserve ${plural(parts.length, "part")}`,
    content: h("div", { class: "stack" }, field("Subsystem", picker), h("div", {}, rowsShown.map((r) => r.el))),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Reserve",
        primary: true,
        run: (m) =>
          busy(m, async () => {
            const subsystem = getSubsystem(picker.value);
            if (!subsystem) throw new Error("Pick a subsystem first.");
            const changes = [];
            const lengths = rowsShown.map((row) => row.cuts?.read() || ""); // checked before any upload
            for (const [i, row] of rowsShown.entries()) {
              const { step, photo } = row.step ? await row.step.upload() : { step: "", photo: "" };
              changes.push(...photoChanges(row.part, photo), ...reserveChanges({ part: row.part, subsystem, count: row.read(), step, cuts: lengths[i] }));
            }
            await save(changes);
            lastSubsystem = subsystem.SubsystemID;
            m.close();
            toast(`Reserved for ${subsystem.Name}.`, { action: { label: "See the list", run: () => navigate(`/bom/${subsystem.SubsystemID}`) } });
            if (onDone) onDone();
            else refresh();
          }),
      },
    ],
  });
}

/** A custom part that isn't in the inventory yet, straight onto the list. */
export function reserveNewCustomPart(subsystem) {
  const name = h("input", { type: "text", placeholder: "Intake side plate" });
  const count = h("input", { type: "number", min: "1", value: "1", inputmode: "numeric" });
  const making = makingFields();
  const step = stepField();
  openModal({
    title: "New custom part",
    content: h(
      "div",
      { class: "stack" },
      field("Name", name, { required: true }),
      h("div", { class: "form-grid" }, field("How many?", count), making.fields),
      h("div", { class: "field" }, h("span", { class: "label" }, "STEP file"), step.el, h("p", { class: "small muted", style: { margin: 0 } }, "The shop needs it to make the part. You can add it later.")),
    ),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Add it",
        primary: true,
        run: (m) =>
          busy(m, async () => {
            if (!name.value.trim()) throw new Error("Give the part a name.");
            const { Process: process, Material: material, thickness } = making.read();
            const part = { PartID: newId(), Name: name.value.trim(), Type: "Custom part", Material: material, "Cross section": thickness, "Track by": "Count" };
            const { step: link, photo } = await step.upload();
            if (photo) part.Photo = photo;
            await save([{ tab: "Parts", action: "add", values: part }, ...reserveChanges({ part, subsystem, count: Math.max(1, Math.round(Number(count.value) || 1)), step: link, process })]);
            m.close();
            toast("Added to the list and the fab queue.");
            refresh();
          }),
      },
    ],
  });
}

/** Upload a missing (or newer) STEP file. The fab request gets it too. */
export function addStepFile(bom) {
  const part = getPart(bom.PartID);
  const step = stepField({ alreadyHave: Boolean(bom["STEP file"]) });
  openModal({
    title: bom["STEP file"] ? "Change the STEP file" : "Add the STEP file",
    content: h("div", { class: "stack" }, h("strong", {}, part?.Name || ""), step.el, h("p", { class: "small muted", style: { margin: 0 } }, "In Onshape: right-click the part, then Export, then STEP.")),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Upload",
        primary: true,
        run: (m) =>
          busy(m, async () => {
            if (!step.chosen) throw new Error("Choose the STEP file first.");
            const { step: link, photo } = await step.upload();
            const now = getBom(bom.BOMID) || bom;
            const make = fabFor(now) ? 0 : pickPlan(now).short;
            const fab = fabChanges({ part, subsystem: getSubsystem(now.SubsystemID), bom: now, make, step: link });
            await save([...photoChanges(getPart(bom.PartID) || part, photo), ...fab.changes, { tab: "BOM", action: "update", id: now.BOMID, values: { "STEP file": link, ...(fab.fabId ? { FabID: fab.fabId } : {}) } }]);
            m.close();
            toast(fab.fabId ? "Uploaded. The fab queue has it." : "Uploaded.");
            refresh();
          }),
      },
    ],
  });
}

/** Run a dialog's save with its buttons off, so a slow upload isn't sent twice. */
async function busy(modal, work) {
  const buttons = [...modal.foot.querySelectorAll("button")];
  const main = buttons.at(-1);
  const label = main.textContent;
  for (const b of buttons) b.disabled = true;
  main.textContent = "One moment…";
  try {
    await work();
  } catch (error) {
    toast(error.message, { error: true });
  } finally {
    for (const b of buttons) b.disabled = false;
    main.textContent = label;
  }
}

/* ------------------------------------------------------------------------ */
/* Moving                                                                    */
/* ------------------------------------------------------------------------ */

/** Change a place's count of a part by `by`, adding or removing its row. */
function stockChange(partId, locationId, by) {
  const row = stockAt(locationId).find((s) => s.PartID === partId);
  if (!row) return by > 0 ? [{ tab: "Stock", action: "add", values: { StockID: newId(), PartID: partId, LocationID: locationId, Quantity: by } }] : [];
  const expect = { Quantity: row.Quantity ?? "" };
  const next = (Number(row.Quantity) || 0) + by;
  if (next <= 0) return [{ tab: "Stock", action: "delete", id: row.StockID, expect }];
  return [{ tab: "Stock", action: "update", id: row.StockID, values: { Quantity: next }, expect }];
}

/** Note on the BOM row that `count` are now in `place`. */
export function movedChange(bom, count, place) {
  return {
    tab: "BOM",
    action: "update",
    id: bom.BOMID,
    values: { Moved: (Number(bom.Moved) || 0) + count, "Moved to": place, "Moved by": store.user.name, "Moved on": new Date().toISOString() },
    expect: { Moved: bom.Moved ?? "" },
  };
}

/** The first `count` of the parts in a plan's take list. */
function takeSome(take, count) {
  const some = [];
  for (const t of take) {
    const part = Math.min(t.count, count);
    if (part > 0) some.push({ stock: t.stock, count: part });
    count -= part;
  }
  return some;
}

/**
 * Tick a piece of a cut list on or off. The last one also moves the part
 * itself, so nobody has to press "Move to bin" as well.
 */
export async function tickCut(bom, done, finished) {
  if (finished && pickPlan(bom).ready) return moveToSubsystem(bom, Infinity, done);
  try {
    await save([{ tab: "BOM", action: "update", id: bom.BOMID, values: { "Cut done": done }, expect: { "Cut done": bom["Cut done"] ?? "" } }]);
    refresh();
  } catch (error) {
    toast(error.message, { error: true });
  }
}

/**
 * Move `count` of what's ready for this BOM row into its subsystem's place.
 * cutDone: the row's new "Cut done", when ticking the last piece did this.
 */
export async function moveToSubsystem(bom, count = Infinity, cutDone = null) {
  const part = getPart(bom.PartID);
  const place = bomPlace(bom);
  const plan = pickPlan(bom);
  const ready = Math.min(plan.ready, count);
  const take = takeSome(plan.take, ready);
  if (!ready) return;
  if (!getLocation(place)) return toast("This subsystem has no place yet. Ask a lead to pick one.", { error: true });

  const changes = [];
  if (trackBy(part) === "Level") {
    // Nobody counts these, so the bin they came from keeps its level.
    if (!stockAt(place).some((s) => s.PartID === part.PartID)) changes.push({ tab: "Stock", action: "add", values: { StockID: newId(), PartID: part.PartID, LocationID: place, Level: "Plenty" } });
  } else {
    const travelling = take.filter((t) => t.stock.LocationID !== place);
    for (const t of travelling) changes.push(...stockChange(part.PartID, t.stock.LocationID, -t.count));
    const total = travelling.reduce((sum, t) => sum + t.count, 0);
    if (total) changes.push(...stockChange(part.PartID, place, total));
  }
  const moved = movedChange(bom, ready, place);
  const cutBefore = cutDone === null ? null : bom["Cut done"] ?? "";
  if (cutDone !== null) {
    moved.values["Cut done"] = cutDone;
    moved.expect["Cut done"] = cutBefore;
  }
  changes.push(moved);

  const from = take.map((t) => ({ to: t.stock.LocationID, count: t.count }));
  try {
    await save(changes);
    toast(`Moved ${ready} to ${locationTitle(getLocation(place))}.`, { action: { label: "Undo", run: () => putBack(bom.BOMID, from, cutBefore) } });
    refresh();
  } catch (error) {
    toast(error.message, { error: true });
  }
}

/**
 * Take parts back out of the subsystem's place: from is [{ to, count }].
 * cutDone: which pieces should be ticked afterwards. Left out, the ticks go
 * only if nothing is left in the bin.
 */
export async function putBack(bomId, from, cutDone = null) {
  const bom = getBom(bomId);
  const part = bom && getPart(bom.PartID);
  if (!part) return;
  const place = bom["Moved to"];
  const count = Math.min(Number(bom.Moved) || 0, from.reduce((sum, f) => sum + f.count, 0));
  if (!count) return;

  const changes = [];
  if (trackBy(part) === "Level") {
    const othersHere = bomForPart(part.PartID).some((b) => b !== bom && b["Moved to"] === place && Number(b.Moved) > 0);
    const here = stockAt(place).find((s) => s.PartID === part.PartID);
    const to = from[0].to;
    if (here && !othersHere && to !== place) {
      if (stockFor(part.PartID).some((s) => s.LocationID === to)) changes.push({ tab: "Stock", action: "delete", id: here.StockID });
      else changes.push({ tab: "Stock", action: "update", id: here.StockID, values: { LocationID: to } });
    }
  } else {
    // Only what's really still there: some may have been used up since.
    let here = Number(stockAt(place).find((s) => s.PartID === part.PartID)?.Quantity) || 0;
    const leaving = [];
    for (const f of from) {
      if (f.to === place) continue;
      const going = Math.min(f.count, here);
      here -= going;
      if (going) leaving.push({ to: f.to, count: going });
    }
    const total = leaving.reduce((sum, f) => sum + f.count, 0);
    if (total) changes.push(...stockChange(part.PartID, place, -total));
    for (const f of leaving) changes.push(...stockChange(part.PartID, f.to, f.count));
  }
  const left = Number(bom.Moved) - count;
  changes.push({ tab: "BOM", action: "update", id: bom.BOMID, values: { Moved: left || "", ...(left ? {} : { "Moved to": "", "Moved by": "", "Moved on": "" }), ...(cutDone !== null ? { "Cut done": cutDone } : left ? {} : { "Cut done": "" }) }, expect: { Moved: bom.Moved ?? "" } });
  try {
    await save(changes);
    toast("Put back.");
    refresh();
  } catch (error) {
    toast(error.message, { error: true });
  }
}

/** Change how many a subsystem needs, and how many the shop has to make. */
export function countChanges(bom, count) {
  const part = getPart(bom.PartID);
  const by = count - (Number(bom.Quantity) || 0);
  if (!by) return [];
  const row = { tab: "BOM", action: "update", id: bom.BOMID, values: { Quantity: count }, expect: { Quantity: bom.Quantity ?? "" } };
  if (!isCustom(part)) return [row];
  if (by > 0) {
    const make = Math.max(0, by - stockSummary(part).free);
    const fab = fabChanges({ part, subsystem: getSubsystem(bom.SubsystemID), bom, make, step: bom["STEP file"] });
    if (fab.fabId) row.values.FabID = fab.fabId;
    return [...fab.changes, row];
  }
  const fab = fabFor(bom);
  if (!notStarted(fab)) return [row];
  const making = Math.max(0, (Number(fab.Quantity) || 0) + by);
  return [{ tab: "Fab Queue", action: "update", id: fab.FabID, values: making ? { Quantity: making } : { Status: "Cancelled" } }, row];
}

/** Take a row off the list. A fab request nobody has started is called off. */
export function removeChanges(bom) {
  const fab = fabFor(bom);
  return [
    ...(notStarted(fab) ? [{ tab: "Fab Queue", action: "update", id: fab.FabID, values: { Status: "Cancelled" } }] : []),
    { tab: "BOM", action: "delete", id: bom.BOMID },
  ];
}

