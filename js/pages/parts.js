/** All parts: search, filter by group, and a grid of photo cards. */
import { h, icon, plural, collator, debounce } from "../ui.js";
import { pageBand, partCard } from "../components.js";
import { allParts, allTypes, isLow, matches, partHaystack, partType } from "../store.js";

const PAGE_SIZE = 120;

export default function partsPage(main, { query }) {
  const state = {
    q: query.get("q") || "",
    group: query.get("group") || "",
    low: query.get("low") === "1",
    archived: query.get("archived") === "1",
    limit: PAGE_SIZE,
  };

  const groups = [...new Set(allTypes().map((t) => t.Group).filter(Boolean))];
  const input = h("input", { type: "search", value: state.q, placeholder: "Name, number, spec or bin label", "aria-label": "Search parts", enterkeyhint: "search" });
  const chips = h("div", { class: "chip-row", role: "group", "aria-label": "Filter" });
  const count = h("p", { class: "small muted", style: { margin: 0 } });
  const grid = h("div", { class: "part-grid" });
  const more = h("div", { style: { "margin-top": "20px", "text-align": "center" } });

  main.append(
    pageBand({
      eyebrow: "Inventory",
      title: "Parts",
      actions: [
        h("a", { class: "button button-ghost", href: "#/scan" }, icon("scan"), "Scan"),
        h("a", { class: "button button-primary", href: "#/add" }, icon("plus"), "Add a part"),
      ],
    }),
    h(
      "div",
      { class: "shell-wide page" },
      h("div", { class: "toolbar" }, h("div", { class: "search" }, icon("search"), input), chips, count),
      grid,
      more,
    ),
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
      chip("Running low", state.low, () => {
        state.low = !state.low;
        draw();
      }),
      chip("Archived", state.archived, () => {
        state.archived = !state.archived;
        draw();
      }),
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

    count.textContent = `${plural(found.length, "part")}${state.q.trim() ? ` matching “${state.q.trim()}”` : ""}`;
    grid.replaceChildren(...found.slice(0, state.limit).map(partCard));
    if (!found.length) {
      grid.replaceChildren(
        h(
          "div",
          { class: "empty", style: { "grid-column": "1 / -1" } },
          h("strong", {}, "No parts found"),
          state.q.trim() ? "Try fewer words, or a bin label like SB-30. " : "",
          h("a", { href: `#/add` }, "Add a part"),
        ),
      );
    }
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

  draw();
  if (!state.q) input.focus({ preventScroll: true });
}
