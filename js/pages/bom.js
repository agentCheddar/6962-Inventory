/**
 * Bill of materials: the parts each subsystem needs. Designers reserve parts
 * here or from the Parts page; builders go down the list, fetch each part and
 * tap "Move to bin", which records it in the subsystem's place.
 */
import { FABRICATED } from "../fab-status.js";
import { h, icon, collator, field, openModal, plural, toast } from "../ui.js";
import { locationCrumbs, pageBand, partFinder, partOrMissing, partPhoto, safeFile, stepper } from "../components.js";
import { bomFor, can, getLocation, getPart, getSubsystem, isCustom, locationPath, locationTitle, pickPlan, save, stillToMove, stockFor, subsystems, trackBy } from "../store.js";
import { locationChooser } from "../picker.js";
import { navigate, refresh } from "../router.js";
import { addStepFile, countChanges, editSubsystem, fabFor, moveToSubsystem, needsStep, putBack, removeChanges, reserveNewCustomPart, reserveParts, tickCut } from "../bom.js";
import { cutEditor, cutTicks, hasPiecesLeft, isCuttable } from "../cut-list.js";
import { openFabRequest } from "./fab.js";
import { openOrderForm } from "../orders.js";

/* ------------------------------------------------------------------------ */
/* All subsystems                                                            */
/* ------------------------------------------------------------------------ */

export default function bomPage(main) {
  if (!can("BOM")) return notSetUp(main);
  const all = subsystems();
  main.append(
    pageBand({
      title: "Bill of materials",
      lede: "Parts required for each subsystem.",
      actions: can("Subsystems") ? [h("button", { type: "button", class: "button button-primary", onclick: () => editSubsystem(null, { onDone: (id) => navigate(`/bom/${id}`) }) }, icon("plus"), "New subsystem")] : null,
    }),
    h(
      "div",
      { class: "shell-wide page" },
      all.length
        ? h("div", { class: "dash" }, all.map(subsystemCard))
        : h("div", { class: "empty" }, h("strong", {}, "No subsystems"), can("Subsystems") ? "" : "A lead or mentor can add one."),
    ),
  );
}

function notSetUp(main) {
  main.append(pageBand({ title: "Bill of materials" }), h("div", { class: "shell page" }, h("div", { class: "empty" }, h("strong", {}, "Not set up"), "A mentor needs to update the server. See docs/setup.md, “Updating the server”.")));
}

/** How far along a list is: rows whose parts have all been moved. */
function progressOf(rows) {
  const done = rows.filter((b) => !stillToMove(b)).length;
  return { done, percent: rows.length ? Math.round((done / rows.length) * 100) : 0 };
}

function subsystemCard(subsystem) {
  const rows = bomFor(subsystem.SubsystemID);
  const { done, percent } = progressOf(rows);
  const noStep = rows.filter(needsStep).length;
  return h(
    "a",
    { class: "event-card", href: `#/bom/${subsystem.SubsystemID}` },
    h("div", { class: "card-head" }, h("h3", {}, subsystem.Name), noStep ? h("span", { class: "chip chip-fill" }, `${plural(noStep, "STEP file")} missing`) : null),
    h("span", { class: "small muted" }, getLocation(subsystem.Location) ? locationTitle(getLocation(subsystem.Location)) : "No location"),
    h("div", { class: "progress", "aria-hidden": "true" }, h("span", { style: { width: `${percent}%` } })),
    h("span", { class: "small muted" }, rows.length ? `${done} of ${plural(rows.length, "part")} moved` : "No parts"),
  );
}

/* ------------------------------------------------------------------------ */
/* One subsystem's list                                                      */
/* ------------------------------------------------------------------------ */

export function subsystemPage(main, { params: [id] }) {
  if (!can("BOM")) return notSetUp(main);
  const subsystem = getSubsystem(id);
  if (!subsystem) {
    main.append(pageBand({ title: "Subsystem not found" }), h("div", { class: "shell page" }, h("a", { href: "#/bom" }, "Bill of materials")));
    return;
  }
  const rows = bomFor(id);
  const { done, percent } = progressOf(rows);

  // Three piles: go and get these, can't yet, and finished.
  const piles = { get: [], wait: [], done: [] };
  for (const bom of rows) {
    const plan = pickPlan(bom);
    piles[!stillToMove(bom) ? "done" : plan.ready ? "get" : "wait"].push({ bom, plan });
  }
  const byName = (a, b) => collator.compare(partOrMissing(a.bom.PartID).Name, partOrMissing(b.bom.PartID).Name);
  // In walking order: things on the same shelf are next to each other.
  piles.get.sort((a, b) => collator.compare(placeText(a.plan.take[0].stock.LocationID), placeText(b.plan.take[0].stock.LocationID)) || byName(a, b));
  piles.wait.sort(byName);
  piles.done.sort(byName);

  main.append(
    pageBand({
      crumbs: h("ol", { class: "crumbs" }, h("li", {}, h("a", { href: "#/bom" }, "Bill of materials"))),
      title: subsystem.Name,
      lede: subsystem.Notes,
      actions: [
        h("button", { type: "button", class: "button button-primary", onclick: () => addPart(subsystem) }, icon("plus"), "Add part"),
        can("Subsystems") ? h("button", { type: "button", class: "button button-ghost", onclick: () => editSubsystem(subsystem) }, icon("edit"), "Edit") : null,
      ],
      children: h(
        "div",
        { class: "bom-progress" },
        h("div", { class: "bom-place" }, h("span", {}, "Location"), locationCrumbs(subsystem.Location, { skipTop: true })),
        h("div", { class: "progress", role: "progressbar", "aria-valuenow": String(percent), "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": "Moved" }, h("span", { style: { width: `${percent}%` } })),
        rows.length ? h("span", { class: "small" }, `${done} of ${plural(rows.length, "part")} moved`) : null,
      ),
    }),
    h(
      "div",
      { class: "shell-wide page" },
      rows.length ? null : h("div", { class: "empty" }, h("strong", {}, "No parts"), "Add the parts required for this subsystem."),
      pile("To move", piles.get),
      pile("Unavailable", piles.wait),
      pile("Moved", piles.done),
    ),
  );
}

function pile(title, items) {
  if (!items.length) return null;
  return h("section", { class: "pack-group" }, h("h2", {}, title), items.map(({ bom, plan }) => bomRow(bom, plan)));
}

/** "Shelf-B-3 › HTD Pulley Rack": the last two steps, enough to walk to. */
function placeText(locationId) {
  return locationPath(locationId).slice(1).slice(-2).map(locationTitle).join(" › ") || locationTitle(getLocation(locationId));
}

function bomRow(bom, { take, ready, short }) {
  const part = partOrMissing(bom.PartID);
  const known = getPart(bom.PartID);
  const custom = isCustom(known);
  const isLevel = known && trackBy(known) === "Level";
  const left = stillToMove(bom);
  const moved = Number(bom.Moved) || 0;
  const step = safeFile(bom["STEP file"]);
  const fab = fabFor(bom);
  const making = fab && fab.Status !== FABRICATED;
  // A cut list is ticked off piece by piece, and the last tick moves the part.
  const cutting = hasPiecesLeft(bom);
  // How many to move now. It starts at all of them.
  const amount = ready > 1 && !cutting ? stepper(ready, () => {}, { min: 1, max: ready, label: `Quantity of ${part.Name} to move` }) : null;
  const move = (event) => {
    const count = amount ? Number(amount.querySelector("input").value) : 1;
    if (!(count >= 1 && count <= ready)) return toast(`Enter a number from 1 to ${ready}.`, { error: true });
    event.currentTarget.disabled = true;
    moveToSubsystem(bom, Math.round(count));
  };
  const line = (label, text) => h("span", {}, h("b", {}, label), " ", text);

  return h(
    "div",
    { class: "pack-row", "data-done": !left },
    partPhoto(part, "thumb"),
    h(
      "div",
      { class: "pack-meta" },
      h("a", { class: "pack-name", href: `#/part/${bom.PartID}` }, part.Name, ` ×${bom.Quantity}`),
      cutTicks(bom, (done, finished) => tickCut(bom, done, finished)),
      take.map(({ stock, count }) => line(take.length > 1 ? `Take ${count} from` : "Take from", placeText(stock.LocationID))),
      moved ? line(left ? `${moved} moved to` : "Moved to", getLocation(bom["Moved to"]) ? placeText(bom["Moved to"]) : "a deleted location") : null,
      // Why some of it can't be fetched yet.
      short && making ? line(`${short} in fabrication:`, h("a", { href: "#/fab" }, fab.Status)) : null,
      short && !making && known ? line(isLevel ? "Out of stock." : `${short} more needed.`, custom || can("Orders") ? "" : "Contact a lead to order more.") : null,
      bom.Notes ? h("span", {}, bom.Notes) : null,
    ),
    h(
      "div",
      { class: "button-row" },
      amount,
      ready && !cutting ? h("button", { type: "button", class: "button button-primary button-small", onclick: move }, icon("move"), "Move to bin") : null,
      needsStep(bom) ? h("button", { type: "button", class: "button button-primary button-small", onclick: () => addStepFile(bom) }, icon("plus"), "Add STEP file") : null,
      custom && short && !making && !needsStep(bom) ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => openFabRequest({ part: known }) }, icon("wrench"), "Request fabrication") : null,
      known && !custom && short && !making && can("Orders") ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => openOrderForm({ part: known, quantity: isLevel ? 1 : short, subsystem: getSubsystem(bom.SubsystemID)?.Name }) }, icon("cart"), "Order") : null,
      step ? h("a", { class: "button button-quiet button-small", href: step, ...(step.startsWith("data:") ? { download: `${part.Name}.step` } : { target: "_blank", rel: "noopener noreferrer" }) }, "STEP file") : null,
      h("button", { type: "button", class: "icon-button", "aria-label": `Edit ${part.Name}`, title: "Edit", onclick: () => editRow(bom) }, icon("edit")),
    ),
  );
}

/* ------------------------------------------------------------------------ */
/* Changing the list                                                         */
/* ------------------------------------------------------------------------ */

/** Find a part in the inventory, or describe a custom part that's new. */
function addPart(subsystem) {
  const finder = partFinder((part) => {
    modal.close();
    reserveParts([part], { subsystemId: subsystem.SubsystemID });
  }, { placeholder: "Name, part number or ID" });
  const modal = openModal({
    title: `Add to ${subsystem.Name}`,
    content: h(
      "div",
      { class: "stack" },
      finder,
      can("Parts")
        ? h("button", { type: "button", class: "button button-ghost button-small", style: { "justify-self": "start" }, onclick: () => (modal.close(), reserveNewCustomPart(subsystem)) }, icon("plus"), "New custom part")
        : null,
    ),
  });
  finder.focus();
}

function editRow(bom) {
  const part = partOrMissing(bom.PartID);
  const moved = Number(bom.Moved) || 0;
  const count = h("input", { type: "number", min: String(Math.max(1, moved)), value: String(bom.Quantity || 1), inputmode: "numeric" });
  const notes = h("textarea", { rows: "2" }, bom.Notes || "");
  // The lengths set how many whole ones to take, until someone sets it by hand.
  let byHand = false;
  count.addEventListener("input", () => (byHand = true));
  const cuts =
    isCuttable(part) || bom["Cut to"]
      ? cutEditor(part, { value: bom["Cut to"], onCount: (n) => byHand || (count.value = String(Math.max(moved, n ?? (bom.Quantity || 1)))) })
      : null;
  const modal = openModal({
    title: part.Name,
    content: h(
      "div",
      { class: "stack" },
      field(cuts ? "Quantity (full pieces)" : "Quantity", count),
      cuts ? h("div", { class: "field" }, h("span", { class: "label" }, "Cut to"), cuts.el) : null,
      field("Notes", notes),
      h(
        "div",
        { class: "button-row" },
        moved ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => (modal.close(), askPutBack(bom)) }, icon("back"), "Return parts") : null,
        bom["STEP file"] ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => (modal.close(), addStepFile(bom)) }, "Change STEP file") : null,
      ),
    ),
    actions: [
      {
        label: "Remove from list",
        danger: true,
        run: async (m) => {
          if (moved) return toast("Return the parts first.", { error: true });
          await saveAndClose(m, removeChanges(bom));
        },
      },
      {
        label: "Save",
        primary: true,
        run: async (m) => {
          const next = Math.max(1, Math.round(Number(count.value) || 1));
          if (next < moved) return toast(`${moved} have already been moved. Return them first.`, { error: true });
          let lengths = "";
          try {
            if (cuts) lengths = cuts.read();
          } catch (error) {
            return toast(error.message, { error: true });
          }
          const changes = countChanges(bom, next);
          if (cuts && lengths !== (bom["Cut to"] || "")) changes.push({ tab: "BOM", action: "update", id: bom.BOMID, values: { "Cut to": lengths } });
          if (notes.value.trim() !== (bom.Notes || "")) changes.push({ tab: "BOM", action: "update", id: bom.BOMID, values: { Notes: notes.value } });
          await saveAndClose(m, changes);
        },
      },
    ],
  });
}

async function saveAndClose(modal, changes) {
  try {
    await save(changes);
    modal.close();
    refresh();
  } catch (error) {
    toast(error.message, { error: true });
  }
}

/** Put moved parts back on the shelf: their home, unless told otherwise. */
function askPutBack(bom) {
  const part = partOrMissing(bom.PartID);
  const elsewhere = stockFor(bom.PartID).find((s) => s.LocationID !== bom["Moved to"])?.LocationID;
  const place = locationChooser({ value: getLocation(part["Home location"]) ? part["Home location"] : elsewhere || "", title: "Select location" });
  openModal({
    title: "Return parts",
    content: h("div", { class: "stack" }, h("p", { class: "muted", style: { margin: 0 } }, `${bom.Moved} × ${part.Name}`), place.el),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Return",
        primary: true,
        run: (m) => {
          if (!place.value) return toast("Select a location.", { error: true });
          m.close();
          putBack(bom.BOMID, [{ to: place.value, count: Number(bom.Moved) }]);
        },
      },
    ],
  });
}
