/**
 * The storeroom map and pit cases, with what's in the selected spot beside
 * it. #/locations/<id>?part=<id> opens at a location with a part's places
 * starred.
 */
import { h, icon, field, select, openModal, toast, plural, confirmDialog } from "../ui.js";
import { countChip, pageBand, partOrMissing, partPhoto, levelChip } from "../components.js";
import {
  can,
  canManageLocations,
  childView,
  childrenOf,
  getLocation,
  hasChildren,
  getPart,
  isInside,
  list,
  locationTitle,
  save,
  stockAt,
  stockFor,
  stockWithin,
  trackBy,
} from "../store.js";
import { isOnFloorPlan, locationMap, newSpot, pickLocation } from "../picker.js";
import { refresh } from "../router.js";

export default function locationsPage(main, { params: [id], query }) {
  const partId = query.get("part") || "";
  const part = partId ? getPart(partId) : null;
  // Where the part is now, or its home if there's none in stock. The map opens
  // on the storeroom with these starred, like the map on the part's page.
  const stocked = part ? stockFor(partId).map((s) => s.LocationID) : [];
  const highlight = stocked.length ? stocked : [part?.["Home location"]].filter((home) => getLocation(home));
  const panel = h("aside", { class: "stack" });
  let ready = false;

  const map = locationMap({
    mode: "browse",
    reorder: true,
    start: id || "",
    highlight,
    onChange: (selected) => {
      drawPanel(selected);
      const hash = `#/locations/${selected}${partId ? `?part=${partId}` : ""}`;
      if (location.hash !== hash) history.replaceState(null, "", hash);
      // On a phone the contents are below the map: bring them into view
      // when someone taps a bin.
      if (ready && !hasChildren(selected) && matchMedia("(max-width: 1020px)").matches) {
        panel.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    },
  });
  ready = true;

  main.append(
    pageBand({
      title: part ? part.Name : "Map",
      actions: part ? [h("a", { class: "button button-ghost", href: `#/part/${part.PartID}` }, "View part")] : null,
    }),
    h("div", { class: "shell-wide page" }, h("div", { class: "locations-layout" }, h("div", {}, map.el), panel)),
  );

  function drawPanel(locationId) {
    const loc = getLocation(locationId);
    if (!loc) {
      panel.replaceChildren(h("div", { class: "empty" }, "Select a location on the map."));
      return;
    }
    // Everything here, including in the bins and shelves inside it.
    const direct = stockAt(loc.LocationID);
    const here = [...direct, ...stockWithin(loc.LocationID).filter((s) => s.LocationID !== loc.LocationID)];
    const partsBox = h("div");
    const FIRST = 12;
    const drawList = (all) =>
      partsBox.replaceChildren(
        stockList(all ? here : here.slice(0, FIRST), loc.LocationID),
        all || here.length <= FIRST ? "" : h("button", { type: "button", class: "button button-ghost button-small", style: { "margin-top": "12px" }, onclick: () => drawList(true) }, `Show all ${here.length}`),
      );
    drawList(false);

    panel.replaceChildren(
      h(
        "section",
        { class: "card" },
        h("h2", { style: { margin: 0 } }, locationTitle(loc), loc.Nickname ? h("span", { class: "muted" }, ` · ${loc.Nickname}`) : null),
        loc.Notes ? h("p", { class: "small muted", style: { margin: "10px 0 0" } }, loc.Notes) : null,
        h(
          "div",
          { class: "button-row", style: { "margin-top": "14px" } },
          can("Parts") ? h("a", { class: "button button-primary button-small", href: `#/add?location=${loc.LocationID}` }, icon("plus"), "Add part") : null,
          can("Locations") ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => editLocation(loc) }, icon("edit"), "Edit") : null,
          can("Locations") && loc.Parent ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => moveLocation(loc) }, icon("move"), "Move") : null,
        ),
      ),
      h(
        "section",
        { class: "card" },
        h("h3", {}, here.length ? plural(here.length, "part") : "Empty"),
        here.length ? partsBox : null,
      ),
    );
  }

  /** The parts, each with the bin it's in when that isn't `placeId` itself. */
  function stockList(rows, placeId) {
    return h(
      "ul",
      { class: "list" },
      rows.map((row) => {
        const p = partOrMissing(row.PartID);
        const amount = trackBy(p) === "Level" ? levelChip(row.Level || "Plenty") : countChip(row.Quantity || 0, "here");
        return h(
          "li",
          {},
          h(
            "a",
            { class: "list-item", href: `#/part/${row.PartID}` },
            partPhoto(p, "thumb"),
            h("span", { class: "grow" }, h("span", { class: "title" }, p.Name), row.LocationID !== placeId ? h("span", { class: "small muted" }, locationTitle(getLocation(row.LocationID))) : null),
            amount,
          ),
        );
      }),
    );
  }

  drawPanel(map.selected);
}

/**
 * Move a location (and everything in it) somewhere else, such as a bin to
 * another shelf. Only its Parent and where it sits in the new place change;
 * its ID, and so its QR label, stay the same.
 */
async function moveLocation(loc) {
  const to = await pickLocation({ title: "Move to", start: loc.Parent, confirmLabel: "Move here", forPart: false });
  if (!to || to === loc.Parent) return;
  if (to === loc.LocationID || isInside(to, loc.LocationID)) {
    toast("A location cannot be moved inside itself.", { error: true });
    return;
  }
  const target = getLocation(to);
  const values = { Parent: to };
  const number = (v) => (v === "" || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
  const view = childView(target);
  if (view === "Floor plan") {
    // In a room, keep its spot and size if it had one. Otherwise a new spot, to drag later.
    if (target.Kind !== "Room" || [loc["Layout X"], loc["Layout Y"], loc["Layout W"], loc["Layout H"]].some((v) => number(v) === null)) {
      Object.assign(values, newSpot(target));
    }
  } else {
    // Rows and shelves: put it at the end. A grid fills it into the next gap.
    const others = childrenOf(to).filter((k) => k.LocationID !== loc.LocationID);
    const xs = others.map((k) => number(k["Layout X"])).filter((v) => v !== null);
    const ys = others.map((k) => number(k["Layout Y"])).filter((v) => v !== null);
    if (view === "Grid") Object.assign(values, { "Layout X": "", "Layout Y": "" });
    else if (xs.length || !ys.length) Object.assign(values, { "Layout X": (xs.length ? Math.max(...xs) : 0) + 1, "Layout Y": "" });
    else Object.assign(values, { "Layout X": "", "Layout Y": Math.max(...ys) + 1 });
    // A floor-plan footprint means nothing on a shelf.
    if (childView(getLocation(loc.Parent)) === "Floor plan") Object.assign(values, { "Layout W": "", "Layout H": "" });
  }
  try {
    await save([{ tab: "Locations", action: "update", id: loc.LocationID, values }]);
    toast(`Moved to ${locationTitle(target)}.`);
    location.hash = `#/locations/${loc.LocationID}`;
    refresh();
  } catch (error) {
    toast(error.message, { error: true });
  }
}

/** Rename a location or change how it's drawn. Only leads and mentors see Hide and Delete. */
function editLocation(loc) {
  const inputs = {
    Name: h("input", { type: "text", value: loc.Name || "" }),
    Label: h("input", { type: "text", value: loc.Label || "" }),
    Nickname: h("input", { type: "text", value: loc.Nickname || "" }),
    Kind: select(["", ...list("Location kind")], loc.Kind || ""),
    "Child view": select(["", ...list("Child view")], loc["Child view"] || ""),
    Notes: h("textarea", { rows: "2" }, loc.Notes || ""),
  };
  // A room drawn as a floor plan keeps its size in squares in Layout W / H.
  // For something that's a box on another map, those are the box's size: drag
  // its corner in "Edit layout" instead.
  const manage = canManageLocations();
  const isPlan = manage && childView(loc) === "Floor plan" && !isOnFloorPlan(loc);
  if (isPlan) {
    inputs["Layout W"] = h("input", { type: "number", min: "1", step: "0.5", inputmode: "decimal", value: loc["Layout W"] ?? "" });
    inputs["Layout H"] = h("input", { type: "number", min: "1", step: "0.5", inputmode: "decimal", value: loc["Layout H"] ?? "" });
  }
  const modal = openModal({
    title: `Edit ${locationTitle(loc)}`,
    content: h(
      "div",
      { class: "form-grid" },
      field("Name", inputs.Name, { required: true }),
      field("Label", inputs.Label, { hint: "Printed label. Example: SB-30" }),
      field("Nickname", inputs.Nickname),
      field("Notes", inputs.Notes, { wide: true }),
      h("details", { class: "field-wide" }, h("summary", { class: "small" }, "More details"), h("div", { class: "form-grid", style: { "margin-top": "12px" } },
      field("Kind", inputs.Kind),
      field("Map view", inputs["Child view"], { hint: "Leave blank for automatic" }),
      isPlan ? field("Room width (squares)", inputs["Layout W"]) : null,
      isPlan ? field("Room length (squares)", inputs["Layout H"]) : null,
      manage && h(
        "button",
        {
          type: "button",
          class: "button button-danger button-small",
          style: { "justify-self": "start" },
          onclick: async () => {
            if (stockWithin(loc.LocationID).length) {
              toast("Move the parts to another location first.", { error: true });
              return;
            }
            if (!(await confirmDialog("Hide this location?", "It will not appear on the map. A mentor can restore it on the sheet.", "Hide"))) return;
            await save([{ tab: "Locations", action: "update", id: loc.LocationID, values: { Archived: "Yes" } }]);
            modal.close();
            location.hash = `#/locations/${loc.Parent || ""}`;
          },
        },
        icon("archive"),
        "Hide location",
      ),
      manage && h(
        "button",
        {
          type: "button",
          class: "button button-danger button-small",
          style: { "justify-self": "start" },
          onclick: async () => {
            // Only an empty place can go: deleting one with things inside
            // would leave them pointing at nothing. The server checks too.
            const inside = childrenOf(loc.LocationID).length;
            if (inside) {
              toast(`This location contains ${plural(inside, "other location")}. Move them first.`, { error: true });
              return;
            }
            if (stockWithin(loc.LocationID).length) {
              toast("Move the parts to another location first.", { error: true });
              return;
            }
            const ok = await confirmDialog(
              `Delete ${locationTitle(loc)}?`,
              "This cannot be undone.",
              "Delete",
              { danger: true },
            );
            if (!ok) return;
            try {
              await save([{ tab: "Locations", action: "delete", id: loc.LocationID }]);
              modal.close();
              toast(`Deleted ${locationTitle(loc)}.`);
              location.hash = `#/locations/${loc.Parent || ""}`;
            } catch (error) {
              toast(error.message, { error: true });
            }
          },
        },
        icon("trash"),
        "Delete location",
      ))),
    ),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Save",
        primary: true,
        run: async (m) => {
          if (!inputs.Name.value.trim()) return inputs.Name.focus();
          const values = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, k.startsWith("Layout") && el.value !== "" ? Number(el.value) : el.value]));
          try {
            await save([{ tab: "Locations", action: "update", id: loc.LocationID, values }]);
            m.close();
            toast("Changes saved.");
            refresh();
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
}
