/**
 * The home page: what's running low, the next event and what's new. Search is
 * in the top bar, and everything else is one tap away in the menu, so they
 * aren't repeated here.
 */
import { h, plural, formatDate } from "../ui.js";
import { pageBand, partListItem, stockBadge, whereText } from "../components.js";
import { allParts, events, isLow, packItems } from "../store.js";
import { focusSearchBar } from "../search-bar.js";

export default function homePage(main) {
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
    pageBand({ title: "Inventory" }),
    h("div", { class: "shell-wide page" }, dash),
  );
  dash.append(
    ...[
        h(
          "section",
          { class: "card" },
          h("div", { class: "card-head" }, h("h2", {}, "Low stock"), h("a", { href: "#/parts?low=1", class: "small" }, "View all")),
          low.length
            ? h("ul", { class: "list" }, low.map((part) => partListItem(part, part.Type, stockBadge(part))))
            : h("p", { class: "muted" }, "No parts are low."),
        ),
        upcoming ? eventCard(upcoming) : null,
        h(
          "section",
          { class: "card" },
          h("h2", {}, "Recently added"),
          recent.length
            ? h("ul", { class: "list" }, recent.map((part) => partListItem(part, whereText(part), stockBadge(part))))
            : h("p", { class: "muted" }, "No parts."),
        ),
    ].filter(Boolean),
  );
  focusSearchBar();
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
