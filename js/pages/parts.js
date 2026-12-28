/**
 * All parts: search, filter by group, and a grid of photo cards. "Select"
 * picks several parts at once, to reserve them for a subsystem, move them all
 * to one place, or delete them.
 */
import { h, icon, plural, collator, debounce, confirmDialog, mount, toast } from "../ui.js";
import { focusOnComputer, pageBand, partCard, placeResults } from "../components.js";
import {
  allParts,
  allTypes,
  can,
  getLocation,
  getPart,
  isLow,
  locationTitle,
  matches,
  partHaystack,
  partType,
  save,
  setAside,
  stockFor,
  trackBy,
} from "../store.js";
import { pickLocation } from "../picker.js";
import { reserveParts } from "../bom.js";
import { newId } from "../api.js";
import { photoButton } from "../photo-search.js";

const PAGE_SIZE = 120;

export default function partsPage(main, { query }) {
  const state = {
    q: query.get("q") || "",
    group: query.get("group") || "",
    low: query.get("low") === "1",
    archived: query.get("archived") === "1",
    limit: PAGE_SIZE,
    selecting: false,
    selected: new Set(), // PartIDs
  };
  let shown = []; // the parts the grid shows now, for "Select all"

  const groups = [...new Set(allTypes().map((t) => t.Group).filter(Boolean))];
  const input = h("input", { type: "search", value: state.q, placeholder: "Search parts", "aria-label": "Search parts", enterkeyhint: "search" });
  const chips = h("div", { class: "chip-row", role: "group", "aria-label": "Filter" });
  const count = h("p", { class: "small muted", style: { margin: 0 } });
  const canSelect = can("Parts") || can("Stock");
  const selectButton = canSelect ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => setSelecting(!state.selecting) }, icon("check"), "Select") : null;
  // The bar along the bottom while selecting: how many, and what to do.
  const selectBar = h("div", { class: "select-bar", role: "region", "aria-label": "Selected parts", hidden: true });
  const grid = h("div", { class: "part-grid" });
  const more = h("div", { style: { "margin-top": "20px", "text-align": "center" } });
  // Places whose name, label or nickname match the search. They come after
  // all the parts, so a search for "SB-30" still shows the parts in it first.
  const places = h("div");

  main.append(
    pageBand({ title: "Parts" }),
    h(
      "div",
      { class: "shell-wide page" },
      h("div", { class: "toolbar" }, h("div", { class: "search" }, icon("search"), input, photoButton(), h("a", { class: "search-action", href: "#/scan", "aria-label": "Scan a label", title: "Scan a label" }, icon("scan"))), chips, h("div", { class: "toolbar-row" }, h("span", { class: "grow" }, count), selectButton)),
      grid,
      more,
      places,
    ),
    selectBar,
  );

  input.addEventListener("input", debounce(() => {
    state.q = input.value;
    state.limit = PAGE_SIZE;
    draw();
  }, 150));

  function drawChips() {
    const chip = (label, pressed, onclick) => h("button", { type: "button", class: "chip", "aria-pressed": String(pressed), onclick }, label);
    chips.replaceChildren(
      chip("All", !state.group, () => setGroup("")),
      ...groups.map((g) => chip(g, state.group === g, () => setGroup(state.group === g ? "" : g))),
      h("span", { style: { width: "12px" } }),
      chip("Low stock", state.low, () => {
        state.low = !state.low;
        draw();
      }),
      // Only once there's something hidden to find.
      state.archived || allParts({ archived: true }).some((p) => p.Archived === "Yes")
        ? chip("Hidden", state.archived, () => {
            state.archived = !state.archived;
            draw();
          })
        : "",
    );
  }

  function setGroup(group) {
    state.group = group;
    state.limit = PAGE_SIZE;
    draw();
  }

  function draw() {
    drawChips();
    const found = allParts({ archived: state.archived })
      .filter((p) => (state.archived ? p.Archived === "Yes" : true))
      .filter((p) => !state.group || partType(p)?.Group === state.group)
      .filter((p) => !state.low || isLow(p))
      .filter((p) => !state.q.trim() || matches(partHaystack(p), state.q))
      .sort((a, b) => collator.compare(a.Name || "", b.Name || ""));

    count.textContent = `${plural(found.length, "part")}`;
    shown = found.slice(0, state.limit);
    grid.replaceChildren(...shown.map(card));
    drawSelectBar();
    if (!found.length) {
      grid.replaceChildren(
        h(
          "div",
          { class: "empty", style: { "grid-column": "1 / -1" } },
          h("strong", {}, "No parts found"),
          state.q.trim() ? "Use fewer words. " : "",
          h("a", { href: `#/add` }, "Add a part"),
        ),
      );
    }
    places.replaceChildren(placeResults(state.q) || "");
    more.replaceChildren(
      found.length > state.limit
        ? h("button", { type: "button", class: "button button-ghost", onclick: () => ((state.limit += PAGE_SIZE), draw()) }, `Show more (${found.length - state.limit} left)`)
        : "",
    );

    // Keep the address in step so the back button and shared links work.
    const params = new URLSearchParams();
    if (state.q.trim()) params.set("q", state.q.trim());
    if (state.group) params.set("group", state.group);
    if (state.low) params.set("low", "1");
    if (state.archived) params.set("archived", "1");
    const hash = `#/parts${params.toString() ? `?${params}` : ""}`;
    if (location.hash !== hash) history.replaceState(null, "", hash);
  }

  /* ---- Selecting several parts ---------------------------------------- */

  /** A part card. While selecting, a tap picks it instead of opening it. */
  function card(part) {
    const el = partCard(part);
    if (!state.selecting) return el;
    const picked = state.selected.has(part.PartID);
    el.classList.add("part-card-pickable");
    el.setAttribute("role", "checkbox");
    el.setAttribute("aria-checked", String(picked));
    el.toggleAttribute("data-selected", picked);
    el.prepend(h("span", { class: "part-card-check", "aria-hidden": "true" }, picked ? icon("check") : null));
    el.addEventListener("click", (event) => {
      event.preventDefault();
      if (state.selected.has(part.PartID)) state.selected.delete(part.PartID);
      else state.selected.add(part.PartID);
      el.replaceWith(card(part));
      drawSelectBar();
    });
    return el;
  }

  function setSelecting(on) {
    state.selecting = on;
    state.selected.clear();
    selectButton?.setAttribute("aria-pressed", String(on));
    if (selectButton) selectButton.lastChild.textContent = on ? "Done" : "Select";
    draw();
  }

  function drawSelectBar() {
    selectBar.hidden = !state.selecting;
    if (!state.selecting) return;
    const n = state.selected.size;
    const allShown = shown.length > 0 && shown.every((p) => state.selected.has(p.PartID));
    // mount() skips the buttons this person can't use.
    mount(
      selectBar,
      h("strong", { class: "grow" }, n ? `${plural(n, "part")} selected` : "Select parts"),
      h(
        "button",
        {
          type: "button",
          class: "button button-ghost button-small",
          onclick: () => {
            for (const p of shown) allShown ? state.selected.delete(p.PartID) : state.selected.add(p.PartID);
            draw();
          },
        },
        allShown ? "Clear selection" : `Select all ${shown.length}`,
      ),
      can("BOM") ? h("button", { type: "button", class: "button button-primary button-small", disabled: !n, onclick: () => reserveParts([...state.selected].map(getPart).filter(Boolean), { onDone: () => setSelecting(false) }) }, icon("list"), "Reserve") : null,
      can("Stock") ? h("button", { type: "button", class: "button button-ghost button-small", disabled: !n, onclick: moveSelected }, icon("move"), "Move") : null,
      can("Parts") ? h("button", { type: "button", class: "button button-danger button-small", disabled: !n, onclick: deleteSelected }, icon("trash"), "Delete") : null,
      h("button", { type: "button", class: "button button-quiet button-small", onclick: () => setSelecting(false) }, "Done"),
    );
  }

  /**
   * Move every selected part to one place. All of a part's stock goes
   * there: if the part is already in that place, the amounts are added
   * together (or the better level kept). The place becomes its home too.
   * Parts already moved to a subsystem stay with it.
   */
  async function moveSelected() {
    const parts = [...state.selected].map(getPart).filter(Boolean);
    const to = await pickLocation({ title: `Move ${plural(parts.length, "part")} to`, confirmLabel: "Move here" });
    if (!to) return;
    const rank = (level) => ({ Out: 0, Low: 1, Plenty: 2 })[level] ?? -1;
    const changes = [];
    for (const part of parts) {
      const rows = stockFor(part.PartID);
      const staying = rows.find((r) => r.LocationID === to);
      const moving = rows.filter((r) => r !== staying && !setAside(r));
      if (moving.length) {
        // One row ends up in the new place: the one already there, or the
        // first moving row. The others are folded into it.
        const keep = staying || moving[0];
        const all = staying ? [staying, ...moving] : moving;
        const values = { LocationID: to };
        if (trackBy(part) === "Level") values.Level = all.map((r) => r.Level || "Plenty").sort((a, b) => rank(b) - rank(a))[0];
        else values.Quantity = all.reduce((sum, r) => sum + (Number(r.Quantity) || 0), 0);
        changes.push({ tab: "Stock", action: "update", id: keep.StockID, values });
        for (const r of all) if (r !== keep) changes.push({ tab: "Stock", action: "delete", id: r.StockID });
      } else if (!rows.length) {
        // Not anywhere yet: list it there with nothing counted.
        changes.push({ tab: "Stock", action: "add", values: { StockID: newId(), PartID: part.PartID, LocationID: to, ...(trackBy(part) === "Level" ? { Level: "Out" } : { Quantity: 0 }) } });
      }
      if (can("Parts") && part["Home location"] !== to) changes.push({ tab: "Parts", action: "update", id: part.PartID, values: { "Home location": to } });
    }
    try {
      await save(changes);
      toast(`Moved ${plural(parts.length, "part")} to ${locationTitle(getLocation(to))}.`);
      setSelecting(false);
    } catch (error) {
      toast(error.message, { error: true });
    }
  }

  /** Delete every selected part, and where each one is listed, for good. */
  async function deleteSelected() {
    const parts = [...state.selected].map(getPart).filter(Boolean);
    const rows = parts.flatMap((p) => stockFor(p.PartID));
    const names = parts.slice(0, 5).map((p) => p.Name || "Unnamed part").join(", ") + (parts.length > 5 ? `, and ${parts.length - 5} more` : "");
    const ok = await confirmDialog(
      `Delete ${plural(parts.length, "part")}?`,
      `${names}. This cannot be undone.`,
      "Delete",
      { danger: true },
    );
    if (!ok) return;
    try {
      await save([
        ...rows.map((row) => ({ tab: "Stock", action: "delete", id: row.StockID })),
        ...parts.map((p) => ({ tab: "Parts", action: "delete", id: p.PartID })),
      ]);
      toast(`Deleted ${plural(parts.length, "part")}.`);
      setSelecting(false);
    } catch (error) {
      toast(error.message, { error: true });
    }
  }

  draw();
  if (!state.q) focusOnComputer(input);
}
