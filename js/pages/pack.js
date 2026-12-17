/**
 * Packing for events. Each event has a pack list: what to bring, where it is
 * now in the storeroom, and where it goes in the pit cases. The Pit Kit is
 * the list of things that go to every event; one tap copies it in.
 */
import { h, icon, field, select, openModal, toast, formatDate, plural, collator, confirmDialog } from "../ui.js";
import { locationCrumbs, pageBand, partFinder, partOrMissing, partPhoto } from "../components.js";
import {
  can,
  events,
  getPart,
  list,
  locationPath,
  locationTitle,
  packItems,
  pitCaseIds,
  pitKit,
  save,
  saveQuietly,
  stockFor,
  store,
  trackBy,
} from "../store.js";
import { locationChooser } from "../picker.js";
import { newId } from "../api.js";
import { navigate, refresh } from "../router.js";

/* ------------------------------------------------------------------------ */
/* All events                                                                */
/* ------------------------------------------------------------------------ */

export default function packPage(main) {
  const all = events()
    .slice()
    .sort((a, b) => (a.Status === "Done") - (b.Status === "Done") || String(a["Start date"]).localeCompare(String(b["Start date"])));

  main.append(
    pageBand({
      eyebrow: "Events",
      title: "Pack lists",
      lede: "What to bring to each event, where it is now, and where it goes in the pit cases.",
      actions: [
        h("a", { class: "button button-ghost", href: "#/pack/kit" }, icon("list"), "Pit kit"),
        can("Events") ? h("button", { type: "button", class: "button button-primary", onclick: newEvent }, icon("plus"), "New event") : null,
      ],
    }),
    h(
      "div",
      { class: "shell-wide page" },
      all.length
        ? h(
            "div",
            { class: "dash" },
            all.map((event) => {
              const items = packItems(event.Event);
              const packed = items.filter((i) => i.Packed === "Yes").length;
              const percent = items.length ? Math.round((packed / items.length) * 100) : 0;
              return h(
                "a",
                { class: "event-card", href: `#/pack/event/${encodeURIComponent(event.Event)}` },
                h("div", { class: "card-head" }, h("h3", {}, event.Event), event.Status ? h("span", { class: "chip chip-tint" }, event.Status) : null),
                h("span", { class: "small muted" }, dateRange(event)),
                h("div", { class: "progress", "aria-hidden": "true" }, h("span", { style: { width: `${percent}%` } })),
                h("span", { class: "small muted" }, items.length ? `${packed} of ${plural(items.length, "item")} packed` : "Nothing on the list yet"),
              );
            }),
          )
        : h("div", { class: "empty" }, h("strong", {}, "No events yet"), can("Events") ? "Add the next competition with “New event”." : "A lead or mentor can add one."),
    ),
  );
}

function dateRange(event) {
  const start = formatDate(event["Start date"]);
  const end = formatDate(event["End date"]);
  return start && end && start !== end ? `${start} to ${end}` : start || "No dates yet";
}

function newEvent() {
  const name = h("input", { type: "text", placeholder: "Week 2 regional" });
  const start = h("input", { type: "date" });
  const end = h("input", { type: "date" });
  openModal({
    title: "New event",
    content: h("div", { class: "form-grid" }, field("Name", name, { required: true, wide: true }), field("Starts", start), field("Ends", end)),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Add event",
        primary: true,
        run: async (m) => {
          const eventName = name.value.trim();
          if (!eventName) return name.focus();
          try {
            await save([{ tab: "Events", action: "add", values: { Event: eventName, "Start date": start.value, "End date": end.value, Status: list("Event status")[0] || "Planning" } }]);
            m.close();
            navigate(`/pack/event/${encodeURIComponent(eventName)}`);
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
  name.focus();
}

/* ------------------------------------------------------------------------ */
/* One event's pack list                                                     */
/* ------------------------------------------------------------------------ */

let groupBy = "case"; // "case" or "storeroom", remembered while the app is open
let hidePacked = false;

export function eventPage(main, { params: [name] }) {
  const event = events().find((e) => e.Event === name);
  if (!event) {
    main.append(pageBand({ title: "Event not found" }), h("div", { class: "shell page" }, h("a", { href: "#/pack" }, "All pack lists")));
    return;
  }
  const items = packItems(name);
  const packed = items.filter((i) => i.Packed === "Yes").length;
  const percent = items.length ? Math.round((packed / items.length) * 100) : 0;
  const editable = can("Pack List");
  const afterEvent = ["At event", "Unpacking", "Done"].includes(event.Status);
  const kitToAdd = pitKit().filter((k) => !items.some((i) => i.PartID === k.PartID));

  const statusControl = can("Events")
    ? select(list("Event status"), event.Status || "", {
        "aria-label": "Event status",
        style: { width: "auto" },
        onchange: async (e) => {
          await saveQuietly([{ tab: "Events", action: "update", id: event.Event, values: { Status: e.target.value } }]);
          refresh();
        },
      })
    : h("span", { class: "chip" }, event.Status || "");

  main.append(
    pageBand({
      crumbs: h("ol", { class: "crumbs" }, h("li", {}, h("a", { href: "#/pack" }, "Pack lists"))),
      eyebrow: dateRange(event),
      title: event.Event,
      actions: [
        editable && kitToAdd.length ? h("button", { type: "button", class: "button button-ghost", onclick: () => addKit(event, kitToAdd) }, icon("list"), `Add the pit kit (${kitToAdd.length})`) : null,
        editable ? h("button", { type: "button", class: "button button-primary", onclick: () => addItem(event) }, icon("plus"), "Add an item") : null,
      ],
      children: h(
        "div",
        { style: { display: "grid", gap: "8px", "margin-top": "16px", "max-width": "640px" } },
        h("div", { class: "progress", role: "progressbar", "aria-valuenow": String(percent), "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": "Packed" }, h("span", { style: { width: `${percent}%` } })),
        h("div", { class: "toolbar-row" }, h("span", { class: "small" }, `${packed} of ${plural(items.length, "item")} packed`), statusControl),
      ),
    }),
  );

  const body = h("div", { class: "shell-wide page" });
  main.append(body);

  if (!items.length) {
    body.append(h("div", { class: "empty" }, h("strong", {}, "Nothing on this list yet"), kitToAdd.length ? "Start with the pit kit, then add anything special for this event." : "Add what this event needs."));
    return;
  }

  const chip = (label, pressed, onclick) => h("button", { type: "button", class: "chip", "aria-pressed": String(pressed), onclick }, label);
  body.append(
    h(
      "div",
      { class: "toolbar-row", style: { "margin-bottom": "18px" } },
      h(
        "div",
        { class: "chip-row", role: "group", "aria-label": "Group by" },
        chip("By pit case", groupBy === "case", () => ((groupBy = "case"), refresh())),
        chip("By where it is now", groupBy === "storeroom", () => ((groupBy = "storeroom"), refresh())),
      ),
      chip("Hide packed", hidePacked, () => ((hidePacked = !hidePacked), refresh())),
    ),
  );

  const shown = items.filter((i) => !hidePacked || i.Packed !== "Yes");
  const groups = new Map();
  for (const item of shown) {
    const key = groupBy === "case" ? item["Pack into"] ? groupKey(item["Pack into"], 2) : "" : storeroomKey(item.PartID);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const keys = [...groups.keys()].sort((a, b) => (a === "") - (b === "") || collator.compare(groupTitle(a), groupTitle(b)));

  for (const key of keys) {
    const groupItems = groups.get(key).sort((a, b) => collator.compare(partOrMissing(a.PartID).Name, partOrMissing(b.PartID).Name));
    body.append(
      h(
        "section",
        { class: "pack-group" },
        h("h3", {}, key ? groupTitle(key) : groupBy === "case" ? "Not assigned to a pit case yet" : "Not in the storeroom", h("span", { class: "small muted" }, plural(groupItems.length, "item"))),
        groupItems.map((item) => packRow(item, { editable, afterEvent })),
      ),
    );
  }
  if (!shown.length) body.append(h("div", { class: "empty" }, h("strong", {}, "Everything is packed"), "Nice work."));
}

/**
 * A location's path, starting at its pit case if it's in one. Pit cases are
 * kept inside the storeroom, but a pack list thinks of them on their own.
 */
function pathFromCase(locationId) {
  const path = locationPath(locationId);
  const at = path.findIndex((l) => pitCaseIds().includes(l.LocationID));
  return at > 0 ? path.slice(at) : path;
}

/** The location `depth` levels down from the top, e.g. "Monolith › Upper hutch". */
function groupKey(locationId, depth) {
  const path = pathFromCase(locationId);
  return path[Math.min(depth, path.length) - 1]?.LocationID || "";
}

function storeroomKey(partId) {
  const first = stockFor(partId)[0];
  return first ? groupKey(first.LocationID, 2) : "";
}

function groupTitle(id) {
  const path = pathFromCase(id);
  return path.map((l) => locationTitle(l) + (l.Nickname ? ` (${l.Nickname})` : "")).join(" › ");
}

function packRow(item, { editable, afterEvent }) {
  const part = partOrMissing(item.PartID);
  const places = stockFor(item.PartID).slice(0, 2);
  const isLevel = getPart(item.PartID) && trackBy(part) === "Level";
  const toggle = (column, label) =>
    h(
      "button",
      {
        type: "button",
        class: "check",
        "aria-pressed": String(item[column] === "Yes"),
        disabled: !editable,
        onclick: async () => {
          const on = item[column] !== "Yes";
          const values = { [column]: on ? "Yes" : "" };
          if (column === "Packed") values["Packed by"] = on ? store.user.name : "";
          Object.assign(item, values);
          await saveQuietly([{ tab: "Pack List", action: "update", id: item.PackID, values }]);
          refresh();
        },
      },
      h("span", { class: "box" }, icon("check")),
      label,
    );

  return h(
    "div",
    { class: "pack-row", "data-done": afterEvent ? item.Returned === "Yes" : item.Packed === "Yes" },
    partPhoto(part, "thumb"),
    h(
      "div",
      { class: "pack-meta" },
      h("a", { class: "pack-name", href: `#/part/${item.PartID}` }, part.Name, item.Quantity && !isLevel ? ` ×${item.Quantity}` : ""),
      h("span", {}, h("b", {}, "Take from "), places.length ? places.map((s) => locationTitle(locationPath(s.LocationID).at(-1))).join(", ") : "not in a location"),
      h("span", {}, h("b", {}, "Pack into "), item["Pack into"] ? groupTitle(item["Pack into"]).split(" › ").slice(-2).join(" › ") : "not decided"),
      item["From pit kit"] === "Yes" ? h("span", {}, "From the pit kit") : null,
      item.Packed === "Yes" && item["Packed by"] ? h("span", {}, `Packed by ${item["Packed by"]}`) : null,
    ),
    h(
      "div",
      { class: "button-row" },
      toggle("Packed", "Packed"),
      afterEvent ? toggle("Returned", "Back") : null,
      editable ? h("button", { type: "button", class: "icon-button", "aria-label": "Edit", title: "Edit", onclick: () => editItem(item) }, icon("edit")) : null,
    ),
  );
}

function addItem(event) {
  let chosen = null;
  const qty = h("input", { type: "number", min: "1", value: "1", inputmode: "numeric" });
  const into = locationChooser({ title: "Where does it go in the pit cases?", roots: pitCaseIds(), emptyText: "Not decided yet" });
  const slot = h("div");
  const draw = () => {
    slot.replaceChildren(
      chosen
        ? h("div", { class: "picked-location" }, partPhoto(chosen, "thumb"), h("strong", { class: "grow" }, chosen.Name), h("button", { type: "button", class: "button button-ghost button-small", onclick: () => ((chosen = null), draw()) }, "Change"))
        : partFinder((p) => ((chosen = p), draw()), { placeholder: "What should be packed?" }),
    );
  };
  draw();
  openModal({
    title: `Add to ${event.Event}`,
    content: h("div", { class: "stack" }, slot, field("How many?", qty), h("div", { class: "field" }, h("span", { class: "label" }, "Pack it into"), into.el)),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Add",
        primary: true,
        run: async (m) => {
          if (!chosen) return toast("Choose a part first.", { error: true });
          if (packItems(event.Event).some((i) => i.PartID === chosen.PartID)) return toast("It's already on this list.", { error: true });
          try {
            await save([{ tab: "Pack List", action: "add", values: { PackID: newId(), Event: event.Event, PartID: chosen.PartID, Quantity: Math.max(1, Number(qty.value) || 1), "Pack into": into.value } }]);
            m.close();
            refresh();
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
}

async function addKit(event, kit) {
  if (!(await confirmDialog("Add the pit kit?", `Adds ${plural(kit.length, "item")} that go to every event. Anything already on this list is skipped.`, "Add them"))) return;
  try {
    await save(kit.map((k) => ({ tab: "Pack List", action: "add", values: { PackID: newId(), Event: event.Event, PartID: k.PartID, Quantity: k.Quantity || 1, "Pack into": k["Pack into"], "From pit kit": "Yes" } })));
    toast(`Added ${plural(kit.length, "item")} from the pit kit.`);
    refresh();
  } catch (error) {
    toast(error.message, { error: true });
  }
}

function editItem(item) {
  const part = partOrMissing(item.PartID);
  const qty = h("input", { type: "number", min: "1", value: String(item.Quantity || 1), inputmode: "numeric" });
  const into = locationChooser({ value: item["Pack into"], title: "Where does it go in the pit cases?", roots: pitCaseIds(), emptyText: "Not decided yet" });
  const notes = h("textarea", { rows: "2" }, item.Notes || "");
  openModal({
    title: part.Name,
    content: h("div", { class: "stack" }, field("How many?", qty), h("div", { class: "field" }, h("span", { class: "label" }, "Pack it into"), into.el), field("Notes", notes)),
    actions: [
      {
        label: "Remove from list",
        danger: true,
        run: async (m) => {
          await saveQuietly([{ tab: "Pack List", action: "delete", id: item.PackID }]);
          m.close();
          refresh();
        },
      },
      {
        label: "Save",
        primary: true,
        run: async (m) => {
          try {
            await save([{ tab: "Pack List", action: "update", id: item.PackID, values: { Quantity: Math.max(1, Number(qty.value) || 1), "Pack into": into.value, Notes: notes.value } }]);
            m.close();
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
/* The pit kit                                                               */
/* ------------------------------------------------------------------------ */

export function pitKitPage(main) {
  const kit = pitKit()
    .slice()
    .sort((a, b) => collator.compare(groupTitle(a["Pack into"] || ""), groupTitle(b["Pack into"] || "")) || collator.compare(partOrMissing(a.PartID).Name, partOrMissing(b.PartID).Name));
  const editable = can("Pit Kit");

  main.append(
    pageBand({
      crumbs: h("ol", { class: "crumbs" }, h("li", {}, h("a", { href: "#/pack" }, "Pack lists"))),
      eyebrow: "Every event",
      title: "Pit kit",
      lede: "The things that go to every competition. Each event's pack list can copy these in with one tap.",
      actions: editable ? [h("button", { type: "button", class: "button button-primary", onclick: addKitItem }, icon("plus"), "Add to the kit")] : null,
    }),
    h(
      "div",
      { class: "shell-wide page" },
      kit.length
        ? h(
            "div",
            {},
            kit.map((k) => {
              const part = partOrMissing(k.PartID);
              return h(
                "div",
                { class: "pack-row" },
                partPhoto(part, "thumb"),
                h(
                  "div",
                  { class: "pack-meta" },
                  h("a", { class: "pack-name", href: `#/part/${k.PartID}` }, part.Name, k.Quantity ? ` ×${k.Quantity}` : ""),
                  h("span", {}, h("b", {}, "Pack into "), k["Pack into"] ? locationCrumbs(k["Pack into"], { link: false }) : "not decided"),
                ),
                editable
                  ? h(
                      "div",
                      { class: "button-row" },
                      h(
                        "button",
                        {
                          type: "button",
                          class: "icon-button",
                          "aria-label": "Remove from the kit",
                          title: "Remove from the kit",
                          onclick: async () => {
                            await saveQuietly([{ tab: "Pit Kit", action: "delete", id: k.PartID }]);
                            refresh();
                          },
                        },
                        icon("trash"),
                      ),
                    )
                  : null,
              );
            }),
          )
        : h("div", { class: "empty" }, h("strong", {}, "The pit kit is empty"), "Add the batteries, tools and spares that go to every event."),
    ),
  );
}

function addKitItem() {
  let chosen = null;
  const qty = h("input", { type: "number", min: "1", value: "1", inputmode: "numeric" });
  const into = locationChooser({ title: "Where does it go in the pit cases?", roots: pitCaseIds(), emptyText: "Not decided yet" });
  const slot = h("div");
  const draw = () =>
    slot.replaceChildren(
      chosen
        ? h("div", { class: "picked-location" }, partPhoto(chosen, "thumb"), h("strong", { class: "grow" }, chosen.Name), h("button", { type: "button", class: "button button-ghost button-small", onclick: () => ((chosen = null), draw()) }, "Change"))
        : partFinder((p) => ((chosen = p), draw()), { placeholder: "What goes to every event?" }),
    );
  draw();
  openModal({
    title: "Add to the pit kit",
    content: h("div", { class: "stack" }, slot, field("How many?", qty), h("div", { class: "field" }, h("span", { class: "label" }, "Pack it into"), into.el)),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Add",
        primary: true,
        run: async (m) => {
          if (!chosen) return toast("Choose a part first.", { error: true });
          if (pitKit().some((k) => k.PartID === chosen.PartID)) return toast("It's already in the kit.", { error: true });
          try {
            await save([{ tab: "Pit Kit", action: "add", values: { PartID: chosen.PartID, Quantity: Math.max(1, Number(qty.value) || 1), "Pack into": into.value } }]);
            m.close();
            refresh();
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
}
