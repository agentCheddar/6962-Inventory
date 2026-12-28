/** One part: its photo, where it is and how many, its specs, and actions. */
import { h, icon, field, openModal, confirmDialog, toast, formatDate, formatMoney } from "../ui.js";
import {
  amountControl,
  locationCrumbs,
  pageBand,
  partPhoto,
  safeLink,
  stepper,
  levelPicker,
  specLabel,
  stockBadge,
} from "../components.js";
import {
  isCustom,
  SPEC_FIELDS,
  bomForPart,
  can,
  events,
  getLocation,
  getPart,
  getSubsystem,
  partType,
  pitCaseIds,
  save,
  saveQuietly,
  stockFor,
  trackBy,
  typeFields,
  packItems,
} from "../store.js";
import { locationChooser, locationMap, pickLocation } from "../picker.js";
import { newId } from "../api.js";
import { navigate, refresh } from "../router.js";
import { openFabRequest } from "./fab.js";
import { reserveParts } from "../bom.js";
import { openOrderForm } from "../orders.js";
import { cutChips } from "../cut-list.js";

export default function partPage(main, { params: [id] }) {
  const part = getPart(id);
  if (!part) {
    main.append(
      pageBand({ eyebrow: "Parts", title: "Part not found" }),
      h("div", { class: "shell page" }, h("div", { class: "empty" }, h("strong", {}, `No part has the ID ${id}`), "The ID may be incorrect, or the part was deleted. ", h("a", { href: "#/parts" }, "Search parts"))),
    );
    return;
  }

  const type = partType(part);
  const editable = can("Parts");

  main.append(
    pageBand({
      crumbs: h("ol", { class: "crumbs" }, h("li", {}, h("a", { href: "#/parts" }, "Parts")), type?.Group ? h("li", {}, h("a", { href: `#/parts?group=${encodeURIComponent(type.Group)}` }, type.Group)) : null),
      title: part.Name || "Unnamed part",
      lede: part.Nickname ? `Nickname: ${part.Nickname}` : "",
      actions: [
        editable ? h("a", { class: "button button-primary", href: `#/part/${id}/edit` }, icon("edit"), "Edit") : null,
      ],
      children: h(
        "div",
        { class: "chip-row", style: { "margin-top": "12px" } },
        part["Team part number"] ? h("span", { class: "chip" }, `Team #${part["Team part number"]}`) : null,
        part.Archived === "Yes" ? h("span", { class: "chip chip-out" }, "Hidden") : null,
      ),
    }),
    h(
      "div",
      { class: "shell-wide page" },
      h(
        "div",
        { class: "part-layout" },
        h("div", { class: "stack" }, h("div", { class: "photo-frame" }, partPhoto(part)), actionsCard(part)),
        h("div", { class: "stack" }, whereCard(part), mapCard(part), detailsCard(part)),
      ),
    ),
  );
}

/* ------------------------------------------------------------------------ */
/* Location                                                                 */
/* ------------------------------------------------------------------------ */

function whereCard(part) {
  const rows = stockFor(part.PartID);
  const editable = can("Stock");
  const home = part["Home location"];
  return h(
    "section",
    { class: "card" },
    h("div", { class: "card-head" }, h("h2", {}, "Location"), stockBadge(part)),
    rows.length
      ? h(
          "div",
          {},
          rows.map((row) =>
            h(
              "div",
              { class: "stock-row" },
              h(
                "div",
                { class: "stock-place" },
                locationCrumbs(row.LocationID, { skipTop: true }),
                row.LocationID === home ? h("span", { class: "home-mark" }, "★ Home") : null,
                setAsideFor(row),
                row.Notes ? h("div", { class: "small muted" }, row.Notes) : null,
              ),
              h(
                "div",
                { class: "stock-actions" },
                editable
                  ? amountControl(part, row, (values) => {
                      Object.assign(row, values);
                      saveQuietly([{ tab: "Stock", action: "update", id: row.StockID, values }]).then(() => refresh());
                    })
                  : h("span", { class: "qty" }, trackBy(part) === "Level" ? row.Level : String(row.Quantity)),
                editable ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => moveStock(part, row) }, icon("move"), "Move") : null,
              ),
            ),
          ),
        )
      : h("p", { class: "muted" }, "No location."),
    reservedList(part),
    editable
      ? h(
          "div",
          { class: "button-row", style: { "margin-top": "14px" } },
          h("button", { type: "button", class: "button button-ghost button-small", onclick: () => addStock(part) }, icon("plus"), rows.length ? "Add location" : "Select location"),
        )
      : null,
  );
}

/** "For Intake" on a place where parts were moved for a subsystem. */
function setAsideFor(row) {
  const names = bomForPart(row.PartID)
    .filter((b) => b["Moved to"] === row.LocationID && Number(b.Moved) > 0)
    .map((b) => `${b.Moved} for ${getSubsystem(b.SubsystemID)?.Name || "a subsystem"}`);
  return names.length ? h("div", { class: "small muted" }, names.join(", ")) : null;
}

/** Which subsystems have some of this part reserved. */
function reservedList(part) {
  const rows = bomForPart(part.PartID);
  if (!rows.length) return null;
  return h(
    "div",
    { class: "reserved-list" },
    h("strong", {}, "Reserved"),
    rows.map((b) =>
      h("div", {}, `${b.Quantity} for `, h("a", { href: `#/bom/${b.SubsystemID}` }, getSubsystem(b.SubsystemID)?.Name || "a subsystem"), Number(b.Moved) > 0 ? ` (${Number(b.Moved) >= Number(b.Quantity) ? "all" : b.Moved} moved)` : "", cutChips(b["Cut to"])),
    ),
  );
}

/**
 * The map, on the part's own page: it opens on the storeroom floor plan
 * with the racks and pit cases that hold this part starred. Tapping one
 * shows its front view with the bin starred.
 */
function mapCard(part) {
  const places = stockFor(part.PartID).map((s) => s.LocationID);
  if (!places.length) return null;
  const map = locationMap({ mode: "browse", highlight: places, compact: true });
  return h(
    "section",
    { class: "card part-map", id: "part-map" },
    h("h2", {}, "Map"),
    map.el,
  );
}

/** Record that some of this part is in another place. */
async function addStock(part) {
  const start = stockFor(part.PartID)[0]?.LocationID || part["Home location"] || "";
  const locationId = await pickLocation({ title: "Add location", start });
  if (!locationId) return;
  if (stockFor(part.PartID).some((s) => s.LocationID === locationId)) {
    toast("The part is already in this location. Change the quantity instead.");
    return;
  }
  const amount = await askAmount(part, "Quantity");
  if (amount === null) return;
  try {
    const changes = [{ tab: "Stock", action: "add", values: { StockID: newId(), PartID: part.PartID, LocationID: locationId, ...amount } }];
    if (!part["Home location"] && can("Parts")) changes.push({ tab: "Parts", action: "update", id: part.PartID, values: { "Home location": locationId } });
    await save(changes);
    toast("Location added.");
    refresh();
  } catch (error) {
    toast(error.message, { error: true });
  }
}

/** Ask for a quantity or level. Resolves { Quantity } / { Level } or null. */
function askAmount(part, title, initial = null) {
  const isLevel = trackBy(part) === "Level";
  let value = initial ?? (isLevel ? "Plenty" : 1);
  const control = isLevel ? levelPicker(value, (v) => (value = v)) : stepper(value, (v) => (value = v));
  const modal = openModal({
    title,
    content: h("div", { class: "stack" }, h("p", { class: "muted", style: { margin: 0 } }, part.Name), control),
    actions: [
      { label: "Cancel", run: (m) => m.close(null) },
      {
        label: "Save",
        primary: true,
        run: (m) => {
          // The stepper waits for typing to stop; read the box directly.
          const typed = control.querySelector?.("input");
          if (typed) value = Math.max(0, Math.round(Number(typed.value) || 0));
          m.close(isLevel ? { Level: value } : { Quantity: value });
        },
      },
    ],
  });
  return modal.closed.then((v) => v ?? null);
}

/** Move some or all of a part from one place to another. */
function moveStock(part, row) {
  const isLevel = trackBy(part) === "Level";
  const total = Number(row.Quantity) || 0;
  const destination = locationChooser({ title: "Select location" });
  const qty = h("input", { type: "number", min: "1", max: String(total), value: String(total), inputmode: "numeric" });

  const modal = openModal({
    title: "Move",
    wide: false,
    content: h(
      "div",
      { class: "stack" },
      h("div", {}, h("p", { class: "small muted", style: { margin: "0 0 4px" } }, "From"), locationCrumbs(row.LocationID, { link: false })),
      h("div", {}, h("p", { class: "small muted", style: { margin: "0 0 4px" } }, "To"), destination.el),
      isLevel ? null : total > 1 ? field(`Quantity (${total} available)`, qty) : null,
      h(
        "button",
        {
          type: "button",
          class: "button button-danger button-small",
          style: { "justify-self": "start" },
          onclick: async () => {
            if (await confirmDialog("Remove from this location?", "Use this when no parts are left in this location.", "Remove", { danger: true })) {
              await saveQuietly([{ tab: "Stock", action: "delete", id: row.StockID }]);
              modal.close();
              refresh();
            }
          },
        },
        icon("trash"),
        "Remove from this location",
      ),
    ),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Move",
        primary: true,
        run: async (m) => {
          const to = destination.value;
          if (!to) return toast("Select a location.", { error: true });
          if (to === row.LocationID) return toast("The part is already in this location.", { error: true });
          const moving = isLevel ? 0 : Math.min(total, Math.max(1, Math.round(Number(qty.value) || 0)));
          const existing = stockFor(part.PartID).find((s) => s.LocationID === to);
          const changes = [];
          if (isLevel) {
            if (existing) changes.push({ tab: "Stock", action: "delete", id: row.StockID });
            else changes.push({ tab: "Stock", action: "update", id: row.StockID, values: { LocationID: to } });
          } else {
            if (existing) changes.push({ tab: "Stock", action: "update", id: existing.StockID, values: { Quantity: (Number(existing.Quantity) || 0) + moving } });
            else changes.push({ tab: "Stock", action: "add", values: { StockID: newId(), PartID: part.PartID, LocationID: to, Quantity: moving } });
            if (moving >= total) changes.push({ tab: "Stock", action: "delete", id: row.StockID });
            else changes.push({ tab: "Stock", action: "update", id: row.StockID, values: { Quantity: total - moving } });
          }
          // All of it left its home: the new place is home now.
          if (row.LocationID === part["Home location"] && (isLevel || moving >= total) && can("Parts")) changes.push({ tab: "Parts", action: "update", id: part.PartID, values: { "Home location": to } });
          // Parts set aside for a subsystem are still its parts in the new place.
          if ((isLevel || moving >= total) && can("BOM")) {
            for (const b of bomForPart(part.PartID)) {
              if (b["Moved to"] === row.LocationID) changes.push({ tab: "BOM", action: "update", id: b.BOMID, values: { "Moved to": to } });
            }
          }
          try {
            await save(changes);
            m.close();
            toast("Part moved.");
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
/* Details                                                                   */
/* ------------------------------------------------------------------------ */

function detailsCard(part) {
  const fields = typeFields(part.Type);
  const shown = [...fields, ...SPEC_FIELDS.filter((f) => !fields.includes(f) && part[f] !== "" && part[f] !== undefined)];
  const specs = shown.filter((f) => part[f] !== "" && part[f] !== undefined);
  const onshape = safeLink(part["Onshape link"]);
  const home = getLocation(part["Home location"]);

  const row = (label, value) => (value === "" || value === undefined || value === null ? null : [h("dt", {}, label), h("dd", {}, value)]);

  return h(
    "section",
    { class: "card" },
    h("h2", {}, "Details"),
    h(
      "dl",
      { class: "specs" },
      specs.map((f) => row(specLabel(part.Type, f), String(part[f]))),
      row("Store", part.Vendor),
      row("Store part number", part["Vendor part number"]),
      row("Manufacturer part number", part["Mfr part number"]),
      row("Price", part["Unit price"] !== "" ? formatMoney(part["Unit price"]) : ""),
      row("Quantity per pack", Number(part["Pack size"]) > 1 ? String(part["Pack size"]) : ""),
      row("Low stock at", String(part["Reorder at"] ?? "")),
      // The list of places already stars the home; say it here only if it isn't there now.
      row("Home location", home && !stockFor(part.PartID).some((s) => s.LocationID === home.LocationID) ? locationCrumbs(home.LocationID, { skipTop: true }) : ""),
      row("Onshape", onshape ? h("a", { href: onshape, target: "_blank", rel: "noopener noreferrer" }, "View CAD ", icon("external")) : ""),
      row("Notes", part.Notes),
      row("Added", part["Created on"] ? `${formatDate(part["Created on"])}${part["Created by"] ? ` by ${part["Created by"]}` : ""}` : ""),
    ),
  );
}

/* ------------------------------------------------------------------------ */
/* Actions                                                                   */
/* ------------------------------------------------------------------------ */

function actionsCard(part) {
  const link = safeLink(part.Link);
  const buttons = [];
  const remove = []; // kept behind "Hide or delete", away from stray taps
  if (can("BOM") && part.Archived !== "Yes") {
    buttons.push(h("button", { type: "button", class: "button button-primary button-small", onclick: () => reserveParts([part]) }, icon("list"), "Reserve for a subsystem"));
  }
  if (can("Pack List") && events().some((e) => e.Status !== "Done")) {
    buttons.push(h("button", { type: "button", class: "button button-ghost button-small", onclick: () => addToPackList(part) }, icon("case"), "Add to a pack list"));
  }
  if (can("Fab Queue")) {
    buttons.push(h("button", { type: "button", class: "button button-ghost button-small", onclick: () => openFabRequest({ part }) }, icon("wrench"), "Request fabrication"));
  }
  if (can("Orders") && !isCustom(part)) {
    buttons.push(h("button", { type: "button", class: "button button-ghost button-small", onclick: () => openOrderForm({ part }) }, icon("cart"), "Order"));
  }
  if (link) {
    buttons.push(h("a", { class: "button button-ghost button-small", href: link, target: "_blank", rel: "noopener noreferrer" }, icon("external"), "Store page"));
  }
  if (can("Parts")) {
    const archived = part.Archived === "Yes";
    remove.push(
      h(
        "button",
        {
          type: "button",
          class: "button button-quiet button-small",
          onclick: async () => {
            const ok = await confirmDialog(
              archived ? "Show this part?" : "Hide this part?",
              archived ? "The part will appear in searches." : "The part will not appear in searches. It can be restored later.",
              archived ? "Show" : "Hide",
            );
            if (!ok) return;
            await saveQuietly([{ tab: "Parts", action: "update", id: part.PartID, values: { Archived: archived ? "" : "Yes" } }]);
            refresh();
          },
        },
        icon("archive"),
        archived ? "Show part" : "Hide part",
      ),
      h(
        "button",
        {
          type: "button",
          class: "button button-quiet button-small button-delete",
          onclick: async () => {
            // Deleting the part takes its location entries (Stock rows) with
            // it. Fab requests and pack lists that name it keep their rows and
            // show it as a missing part.
            const places = stockFor(part.PartID);
            const ok = await confirmDialog(
              `Delete ${part.Name || "this part"}?`,
              "This cannot be undone. To keep the part, hide it instead.",
              "Delete",
              { danger: true },
            );
            if (!ok) return;
            try {
              await save([
                ...places.map((row) => ({ tab: "Stock", action: "delete", id: row.StockID })),
                { tab: "Parts", action: "delete", id: part.PartID },
              ]);
              toast(`Deleted ${part.Name || "the part"}.`);
              navigate("/parts");
            } catch (error) {
              toast(error.message, { error: true });
            }
          },
        },
        icon("trash"),
        "Delete part",
      ),
    );
  }
  if (!buttons.length && !remove.length) return null;
  return h(
    "section",
    { class: "card part-actions" },
    h("div", { class: "button-row" }, buttons),
    remove.length ? h("details", { class: "part-remove" }, h("summary", { class: "small" }, "Hide or delete"), h("div", { class: "button-row" }, remove)) : null,
  );
}

function addToPackList(part) {
  const open = events().filter((e) => e.Status !== "Done");
  const eventSelect = h("select", {}, open.map((e) => h("option", { value: e.Event }, e.Event)));
  const qty = h("input", { type: "number", min: "1", value: "1", inputmode: "numeric" });
  const into = locationChooser({ title: "Pack into", roots: pitCaseIds(), emptyText: "No location" });
  openModal({
    title: "Add to a pack list",
    content: h("div", { class: "stack" }, h("p", { class: "muted", style: { margin: 0 } }, part.Name), field("Event", eventSelect), field("Quantity", qty), h("div", { class: "field" }, h("span", { class: "label" }, "Pack into"), into.el)),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Add",
        primary: true,
        run: async (m) => {
          const event = eventSelect.value;
          if (packItems(event).some((p) => p.PartID === part.PartID)) {
            toast(`This part is already on the ${event} list.`, { error: true });
            return;
          }
          try {
            await save([{ tab: "Pack List", action: "add", values: { PackID: newId(), Event: event, PartID: part.PartID, Quantity: Math.max(1, Number(qty.value) || 1), "Pack into": into.value } }]);
            m.close();
            toast(`Added to ${event}.`, { action: { label: "View list", run: () => navigate(`/pack/event/${encodeURIComponent(event)}`) } });
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
}

export { askAmount };
