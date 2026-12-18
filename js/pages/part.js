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
  stockBadge,
} from "../components.js";
import {
  SPEC_FIELDS,
  can,
  events,
  getLocation,
  getPart,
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

export default function partPage(main, { params: [id] }) {
  const part = getPart(id);
  if (!part) {
    main.append(
      pageBand({ eyebrow: "Parts", title: "Part not found" }),
      h("div", { class: "shell page" }, h("div", { class: "empty" }, h("strong", {}, `No part has the ID ${id}`), "It may have been typed wrong, or removed. ", h("a", { href: "#/parts" }, "Search parts"))),
    );
    return;
  }

  const type = partType(part);
  const editable = can("Parts");

  main.append(
    pageBand({
      crumbs: h("ol", { class: "crumbs" }, h("li", {}, h("a", { href: "#/parts" }, "Parts")), type?.Group ? h("li", {}, h("a", { href: `#/parts?group=${encodeURIComponent(type.Group)}` }, type.Group)) : null),
      eyebrow: part.Type || "Part",
      title: part.Name || "Unnamed part",
      lede: part.Nickname ? `Also called ${part.Nickname}` : "",
      actions: [
        stockFor(id).length
          ? h(
              "button",
              {
                type: "button",
                class: "button button-ghost",
                onclick: () => document.getElementById("part-map")?.scrollIntoView({ behavior: "smooth", block: "start" }),
              },
              icon("map"),
              "Show on map",
            )
          : null,
        editable ? h("a", { class: "button button-primary", href: `#/part/${id}/edit` }, icon("edit"), "Edit") : null,
      ],
      children: h(
        "div",
        { class: "chip-row", style: { "margin-top": "12px" } },
        part["Team part number"] ? h("span", { class: "chip" }, `Team #${part["Team part number"]}`) : null,
        part.Archived === "Yes" ? h("span", { class: "chip chip-out" }, "Archived") : null,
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
    h("div", { class: "card-head" }, h("h2", {}, "Location"), stockBadge(part, { totalLabel: true })),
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
                row.LocationID === home ? h("span", { class: "home-mark" }, "★ Home location") : null,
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
                editable ? h("button", { type: "button", class: "icon-button", "aria-label": "Move", title: "Move", onclick: () => moveStock(part, row) }, icon("move")) : null,
              ),
            ),
          ),
        )
      : h("p", { class: "muted" }, "This part isn't in any location yet."),
    editable
      ? h(
          "div",
          { class: "button-row", style: { "margin-top": "14px" } },
          h("button", { type: "button", class: "button button-ghost button-small", onclick: () => addStock(part) }, icon("plus"), rows.length ? "Add location" : "Put it somewhere"),
        )
      : null,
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
    h("div", { class: "card-head" }, h("h2", {}, "Map"), h("a", { class: "small", href: `#/locations/${places[0]}?part=${part.PartID}` }, "Open the full map")),
    h("p", { class: "small muted", style: { margin: "0 0 12px" } }, "Starred: where it is. Tap a starred rack or pit case to see the bin; double-tap a spot to open its page."),
    map.el,
  );
}

/** Record that some of this part is in another place. */
async function addStock(part) {
  const start = stockFor(part.PartID)[0]?.LocationID || part["Home location"] || "";
  const locationId = await pickLocation({ title: "Add location", start });
  if (!locationId) return;
  if (stockFor(part.PartID).some((s) => s.LocationID === locationId)) {
    toast("That place is already listed. Change its amount instead.");
    return;
  }
  const amount = await askAmount(part, "Quantity");
  if (amount === null) return;
  try {
    const changes = [{ tab: "Stock", action: "add", values: { StockID: newId(), PartID: part.PartID, LocationID: locationId, ...amount } }];
    if (!part["Home location"] && can("Parts")) changes.push({ tab: "Parts", action: "update", id: part.PartID, values: { "Home location": locationId } });
    await save(changes);
    toast("Added.");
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
  const destination = locationChooser({ title: "Move to", emptyText: "Choose" });
  const qty = h("input", { type: "number", min: "1", max: String(total), value: String(total), inputmode: "numeric" });
  const makeHome = h("input", { type: "checkbox", checked: row.LocationID === part["Home location"] });

  const modal = openModal({
    title: "Move",
    wide: false,
    content: h(
      "div",
      { class: "stack" },
      h("div", {}, h("p", { class: "small muted", style: { margin: "0 0 4px" } }, "From"), locationCrumbs(row.LocationID, { link: false })),
      h("div", {}, h("p", { class: "small muted", style: { margin: "0 0 4px" } }, "To"), destination.el),
      isLevel ? null : field(`How many? (${total} here)`, qty),
      can("Parts") ? h("label", { style: { display: "flex", gap: "8px", "align-items": "center" } }, makeHome, "Make the new place its home location") : null,
      h(
        "button",
        {
          type: "button",
          class: "button button-danger button-small",
          style: { "justify-self": "start" },
          onclick: async () => {
            if (await confirmDialog("Remove this place?", `Stop listing ${part.Name} at this location. Use this when the place is empty or the listing was wrong.`, "Remove", { danger: true })) {
              await saveQuietly([{ tab: "Stock", action: "delete", id: row.StockID }]);
              modal.close();
              refresh();
            }
          },
        },
        icon("trash"),
        "Remove this place instead",
      ),
    ),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Move",
        primary: true,
        run: async (m) => {
          const to = destination.value;
          if (!to) return toast("Choose where it went.", { error: true });
          if (to === row.LocationID) return toast("That's where it already is.", { error: true });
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
          if (makeHome.checked && can("Parts")) changes.push({ tab: "Parts", action: "update", id: part.PartID, values: { "Home location": to } });
          try {
            await save(changes);
            m.close();
            toast("Moved.");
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
  const link = safeLink(part.Link);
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
      specs.map((f) => row(f, String(part[f]))),
      row("Vendor", part.Vendor),
      row("Vendor part number", part["Vendor part number"]),
      row("Manufacturer part number", part["Mfr part number"]),
      row("Unit price", part["Unit price"] !== "" ? formatMoney(part["Unit price"]) : ""),
      row("Barcode", part.Barcode),
      row("Tracked by", trackBy(part) === "Level" ? "Level (Plenty, Low, Out)" : "Count"),
      row("Reorder at", part["Reorder at"] !== "" ? String(part["Reorder at"]) : ""),
      row("Home location", home ? locationCrumbs(home.LocationID, { skipTop: true }) : ""),
      row("Vendor page", link ? h("a", { href: link, target: "_blank", rel: "noopener noreferrer" }, new URL(link).hostname.replace(/^www\./, ""), " ", icon("external")) : ""),
      row("Onshape", onshape ? h("a", { href: onshape, target: "_blank", rel: "noopener noreferrer" }, "Open the CAD ", icon("external")) : ""),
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
  if (can("Pack List") && events().some((e) => e.Status !== "Done")) {
    buttons.push(h("button", { type: "button", class: "button button-ghost button-small", onclick: () => addToPackList(part) }, icon("case"), "Add to a pack list"));
  }
  if (can("Fab Queue")) {
    buttons.push(h("button", { type: "button", class: "button button-ghost button-small", onclick: () => openFabRequest({ part }) }, icon("wrench"), "Ask the shop to make more"));
  }
  if (link) {
    buttons.push(h("a", { class: "button button-ghost button-small", href: link, target: "_blank", rel: "noopener noreferrer" }, icon("external"), "Vendor page"));
  }
  if (can("Parts")) {
    const archived = part.Archived === "Yes";
    buttons.push(
      h(
        "button",
        {
          type: "button",
          class: "button button-quiet button-small",
          onclick: async () => {
            const ok = await confirmDialog(
              archived ? "Bring this part back?" : "Archive this part?",
              archived ? "It will show up in searches again." : "Archived parts are hidden from searches but kept on the sheet, so their QR labels still work. Use this for parts the team no longer keeps.",
              archived ? "Bring it back" : "Archive",
            );
            if (!ok) return;
            await saveQuietly([{ tab: "Parts", action: "update", id: part.PartID, values: { Archived: archived ? "" : "Yes" } }]);
            refresh();
          },
        },
        icon("archive"),
        archived ? "Unarchive" : "Archive",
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
              `This removes the part${places.length ? ` and its ${places.length === 1 ? "1 location" : `${places.length} locations`}` : ""} from the sheet for good, and its QR label stops working. This can't be undone. To only hide it, use Archive instead.`,
              "Delete for good",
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
        "Delete",
      ),
    );
  }
  if (!buttons.length) return null;
  return h("section", { class: "card part-actions" }, h("div", { class: "button-row" }, buttons));
}

function addToPackList(part) {
  const open = events().filter((e) => e.Status !== "Done");
  const eventSelect = h("select", {}, open.map((e) => h("option", { value: e.Event }, e.Event)));
  const qty = h("input", { type: "number", min: "1", value: "1", inputmode: "numeric" });
  const into = locationChooser({ title: "Pack into", roots: pitCaseIds(), emptyText: "Not decided yet" });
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
            toast(`It's already on the ${event} list.`, { error: true });
            return;
          }
          try {
            await save([{ tab: "Pack List", action: "add", values: { PackID: newId(), Event: event, PartID: part.PartID, Quantity: Math.max(1, Number(qty.value) || 1), "Pack into": into.value } }]);
            m.close();
            toast(`Added to ${event}.`, { action: { label: "Open list", run: () => navigate(`/pack/event/${encodeURIComponent(event)}`) } });
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
}

export { askAmount };
