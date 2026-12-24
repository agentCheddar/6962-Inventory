/**
 * The home page: a big search box that shows what it finds as you type, and
 * under it what's running low, the next event and what's new. Everything else
 * is one tap away in the menu, so it isn't repeated here.
 */
import { collator, h, icon, plural, formatDate } from "../ui.js";
import { focusOnComputer, pageBand, partListItem, placeResults, stockBadge, whereText } from "../components.js";
import { allParts, events, isLow, matches, packItems, partHaystack, store } from "../store.js";
import { navigate } from "../router.js";

export default function homePage(main, { query }) {
  const firstName = String(store.user.name || "").split(/\s+/)[0];
  const input = h("input", { type: "search", value: query.get("q") || "", autocomplete: "off", placeholder: "Search parts", "aria-label": "Search parts", enterkeyhint: "search" });
  const form = h(
    "form",
    {
      class: "search search-large",
      role: "search",
      onsubmit: (event) => {
        event.preventDefault();
        navigate(`/parts?q=${encodeURIComponent(input.value.trim())}`);
      },
    },
    icon("search"),
    input,
    h("a", { class: "search-action", href: "#/scan", "aria-label": "Scan a label", title: "Scan a label" }, icon("scan")),
  );

  const results = h("div", { "aria-live": "polite" });
  const dash = h("div", { class: "dash" });

  const parts = allParts();
  const low = parts.filter(isLow).slice(0, 6);
  const recent = parts
    .filter((p) => p["Created on"])
    .sort((a, b) => String(b["Created on"]).localeCompare(String(a["Created on"])))
    .slice(0, 5);

  const upcoming = events()
    .filter((e) => e.Status !== "Done")
    .sort((a, b) => String(a["Start date"]).localeCompare(String(b["Start date"])))[0];

  main.append(
    pageBand({
      home: true,
      title: firstName ? `What are you looking for, ${firstName}?` : "What are you looking for?",
      children: h(
        "div",
        { style: { "margin-top": "20px", "max-width": "760px" } },
        form,
      ),
    }),
    h(
      "div",
      { class: "shell-wide page" },
      results,
      dash,
    ),
  );
  dash.append(
    ...[
        h(
          "section",
          { class: "card" },
          h("div", { class: "card-head" }, h("h2", {}, "Running low"), h("a", { href: "#/parts?low=1", class: "small" }, "See all")),
          low.length
            ? h("ul", { class: "list" }, low.map((part) => partListItem(part, part.Type, stockBadge(part))))
            : h("p", { class: "muted" }, "Nothing is running low."),
        ),
        upcoming ? eventCard(upcoming) : null,
        h(
          "section",
          { class: "card" },
          h("h2", {}, "Recently added"),
          recent.length
            ? h("ul", { class: "list" }, recent.map((part) => partListItem(part, whereText(part), stockBadge(part))))
            : h("p", { class: "muted" }, "No parts yet."),
        ),
    ].filter(Boolean),
  );

  input.addEventListener("input", () => {
    search();
    // Kept in the address, so Back from a part returns to these results.
    const q = input.value.trim();
    history.replaceState(null, "", q ? `#/?q=${encodeURIComponent(q)}` : "#/");
  });
  search();
  focusOnComputer(input);

  /** Show what matches in place of the cards, or the cards for an empty box. */
  function search() {
    const q = input.value.trim();
    dash.hidden = Boolean(q);
    if (!q) return results.replaceChildren();
    const found = parts.filter((p) => matches(partHaystack(p), q)).sort((a, b) => collator.compare(a.Name || "", b.Name || ""));
    const places = placeResults(q);
    results.replaceChildren(
      ...[
        found.length ? h("ul", { class: "list card" }, found.slice(0, 20).map((part) => partListItem(part, whereText(part), stockBadge(part)))) : null,
        found.length > 20 ? h("a", { class: "button button-ghost", style: { "margin-top": "14px" }, href: `#/parts?q=${encodeURIComponent(q)}` }, `See all ${found.length}`) : null,
        found.length || places ? null : h("div", { class: "empty" }, h("strong", {}, "Nothing found"), "Try fewer words."),
        places,
      ].filter(Boolean),
    );
  }
}

function eventCard(event) {
  const items = packItems(event.Event);
  const packed = items.filter((i) => i.Packed === "Yes").length;
  const percent = items.length ? Math.round((packed / items.length) * 100) : 0;
  return h(
    "section",
    { class: "card" },
    h("div", { class: "card-head" }, h("h2", {}, "Next event"), h("a", { href: `#/pack/event/${encodeURIComponent(event.Event)}`, class: "small" }, "Pack list")),
    h("p", { style: { "margin-bottom": "6px" } }, h("strong", {}, event.Event)),
    h("p", { class: "small muted" }, [formatDate(event["Start date"]), event.Status].filter(Boolean).join(" · ")),
    h("div", { class: "progress", role: "progressbar", "aria-valuenow": String(percent), "aria-valuemin": "0", "aria-valuemax": "100", "aria-label": "Packed" }, h("span", { style: { width: `${percent}%` } })),
    h("p", { class: "small muted", style: { margin: "8px 0 0" } }, `${packed} of ${plural(items.length, "item")} packed`),
  );
}
