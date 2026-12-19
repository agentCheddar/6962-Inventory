/**
 * The storeroom map and pit cases, with what's in the selected spot beside
 * it. #/locations/<id>?part=<id> opens at a location with a part's places
 * starred, which is how "Show on map" works.
 */
import { h, icon, field, select, openModal, toast, plural, confirmDialog } from "../ui.js";
import { locationCrumbs, pageBand, partOrMissing, partPhoto, levelChip } from "../components.js";
import {
  can,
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
import { locationMap, pickLocation } from "../picker.js";
import { refresh } from "../router.js";

export default function locationsPage(main, { params: [id], query }) {
  const partId = query.get("part") || "";
  const part = partId ? getPart(partId) : null;
  const highlight = part ? stockFor(partId).map((s) => s.LocationID) : [];
  const panel = h("aside", { class: "stack" });
  let ready = false;

  const map = locationMap({
    mode: "browse",
    reorder: true,
    start: id || highlight[0] || "",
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
      title: part ? part.Name : "Storeroom and pit cases",
      actions: part ? [h("a", { class: "button button-ghost", href: `#/part/${part.PartID}` }, "Back to the part")] : null,
    }),
    h("div", { class: "shell-wide page" }, h("div", { class: "locations-layout" }, h("div", {}, map.el), panel)),
  );

  function drawPanel(locationId) {
    const loc = getLocation(locationId);
    if (!loc) {
      panel.replaceChildren(h("div", { class: "empty" }, "Tap a place on the map."));
      return;
    }
    const direct = stockAt(loc.LocationID);
    const inside = stockWithin(loc.LocationID).filter((s) => s.LocationID !== loc.LocationID);
    const kidCount = childrenOf(loc.LocationID).length;

    panel.replaceChildren(
      h(
        "section",
        { class: "card" },
        locationCrumbs(loc.LocationID, { onClick: null }),
        h("h2", { style: { "margin-bottom": "6px" } }, locationTitle(loc)),
        h(
          "div",
          { class: "chip-row" },
          loc.Kind ? h("span", { class: "chip chip-tint" }, loc.Kind) : null,
          loc.Nickname ? h("span", { class: "chip" }, `“${loc.Nickname}”`) : null,
        ),
        loc.Notes ? h("p", { class: "small muted", style: { margin: "10px 0 0" } }, loc.Notes) : null,
        h(
          "div",
          { class: "button-row", style: { "margin-top": "14px" } },
          can("Parts") ? h("a", { class: "button button-primary button-small", href: `#/add?location=${loc.LocationID}` }, icon("plus"), "Add a part here") : null,
          can("Locations") ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => editLocation(loc) }, icon("edit"), "Edit") : null,
          can("Locations") && loc.Parent ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => moveLocation(loc) }, icon("move"), "Move") : null,
          can("Locations") && loc.Parent && childrenOf(loc.Parent).length > 1 ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => swapLocation(loc) }, icon("swap"), "Swap places") : null,
        ),
      ),
      h(
        "section",
        { class: "card" },
        h("h3", {}, direct.length ? `In ${locationTitle(loc)}` : kidCount ? "Nothing loose here" : "Empty"),
        direct.length ? stockList(direct) : h("p", { class: "small muted", style: { margin: 0 } }, kidCount ? `It holds ${plural(kidCount, "spot")}; tap one on the map.` : "No parts are listed here yet."),
        inside.length ? h("details", { style: { "margin-top": "12px" } }, h("summary", { style: { cursor: "pointer" } }, `${plural(inside.length, "more part")} inside it`), stockList(inside, true)) : null,
      ),
    );
  }

  function stockList(rows, withPlace = false) {
    return h(
      "ul",
      { class: "list" },
      rows.map((row) => {
        const p = partOrMissing(row.PartID);
        const amount = trackBy(p) === "Level" ? levelChip(row.Level || "Plenty") : h("span", { class: "qty" }, String(row.Quantity || 0));
        return h(
          "li",
          {},
          h(
            "a",
            { class: "list-item", href: `#/part/${row.PartID}` },
            partPhoto(p, "thumb"),
            h("span", { class: "grow" }, h("span", { class: "title" }, p.Name), withPlace ? h("span", { class: "small muted" }, locationTitle(getLocation(row.LocationID))) : null),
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
  const to = await pickLocation({ title: "Move to", start: loc.Parent, confirmLabel: "Move it here" });
  if (!to || to === loc.Parent) return;
  if (to === loc.LocationID || isInside(to, loc.LocationID)) {
    toast("It can't go inside itself. Pick a place outside it.", { error: true });
    return;
  }
  const target = getLocation(to);
  const values = { Parent: to };
  const number = (v) => (v === "" || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
  const view = childView(target);
  if (view === "Floor plan") {
    // Keep its spot and size if it had one; otherwise the top corner, to drag later.
    if ([loc["Layout X"], loc["Layout Y"], loc["Layout W"], loc["Layout H"]].some((v) => number(v) === null)) {
      Object.assign(values, { "Layout X": 0, "Layout Y": 0, "Layout W": 4, "Layout H": 1.5 });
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

/**
 * Swap two spots that sit side by side, such as two SPOs in a pit case
 * grid or two bins on a shelf: each takes the other's place (its Layout X,
 * Layout Y and Order). Nothing else about them changes, so what's inside
 * each, and its QR label, go with it.
 */
function swapLocation(loc) {
  const others = childrenOf(loc.Parent).filter((k) => k.LocationID !== loc.LocationID);
  const modal = openModal({
    title: `Swap ${locationTitle(loc)} with…`,
    content: h(
      "ul",
      { class: "list" },
      others.map((other) =>
        h(
          "li",
          {},
          h(
            "button",
            { type: "button", class: "list-item", style: { width: "100%", border: "0", background: "none", "text-align": "left", cursor: "pointer" }, onclick: () => swap(other) },
            h("span", { class: "grow" }, h("span", { class: "title" }, other.Label || locationTitle(other)), other.Label && other.Name !== other.Label ? h("span", { class: "small muted" }, other.Name) : null),
          ),
        ),
      ),
    ),
  });

  async function swap(other) {
    const place = (l) => ({ "Layout X": l["Layout X"] ?? "", "Layout Y": l["Layout Y"] ?? "", Order: l.Order ?? "" });
    try {
      await save([
        { tab: "Locations", action: "update", id: loc.LocationID, values: place(other) },
        { tab: "Locations", action: "update", id: other.LocationID, values: place(loc) },
      ]);
      modal.close();
      toast(`Swapped ${locationTitle(loc)} and ${locationTitle(other)}.`);
      refresh();
    } catch (error) {
      toast(error.message, { error: true });
    }
  }
}

/** Leads and mentors can rename a location or change how it's drawn. */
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
  const isPlan = childView(loc) === "Floor plan";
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
      field("Label", inputs.Label, { hint: "Printed on it, like SB-30" }),
      field("Nickname", inputs.Nickname),
      field("Kind", inputs.Kind),
      field("Inside view", inputs["Child view"], { hint: "Blank picks from the kind" }),
      isPlan ? field("Room width (squares)", inputs["Layout W"], { hint: "Across the map. 9 wide by 16 long is a tall room." }) : null,
      isPlan ? field("Room length (squares)", inputs["Layout H"], { hint: "Down the map" }) : null,
      field("Notes", inputs.Notes, { wide: true }),
      h(
        "button",
        {
          type: "button",
          class: "button button-danger button-small",
          style: { "justify-self": "start" },
          onclick: async () => {
            if (stockWithin(loc.LocationID).length) {
              toast("Move the parts out first. Archiving a place with parts in it would hide them.", { error: true });
              return;
            }
            if (!(await confirmDialog("Archive this location?", "It disappears from the map. Its row stays on the sheet, so its QR label still works.", "Archive"))) return;
            await save([{ tab: "Locations", action: "update", id: loc.LocationID, values: { Archived: "Yes" } }]);
            modal.close();
            location.hash = `#/locations/${loc.Parent || ""}`;
          },
        },
        icon("archive"),
        "Archive",
      ),
      h(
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
              toast(`Empty it first: ${plural(inside, "location")} inside. Delete or move ${inside === 1 ? "it" : "them"}, then try again.`, { error: true });
              return;
            }
            if (stockWithin(loc.LocationID).length) {
              toast("Move the parts out first.", { error: true });
              return;
            }
            const ok = await confirmDialog(
              `Delete ${locationTitle(loc)}?`,
              "This removes the location from the sheet for good, and its QR label stops working. This can't be undone. To only hide it, use Archive instead.",
              "Delete for good",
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
        "Delete",
      ),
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
            toast("Saved.");
            refresh();
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
}
