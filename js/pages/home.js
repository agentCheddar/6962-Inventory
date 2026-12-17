/** The home page: a big search box, quick actions, and what needs attention. */
import { h, icon, plural, formatDate } from "../ui.js";
import { pageBand, partListItem, stockBadge } from "../components.js";
import { allParts, events, fabQueue, isLow, list, packItems, store } from "../store.js";
import { navigate } from "../router.js";

export default function homePage(main) {
  const firstName = String(store.user.name || "").split(/\s+/)[0];
  const input = h("input", { type: "search", placeholder: "Search parts: “60t pulley”, “SB-30”, “WCP-2044”", "aria-label": "Search parts", enterkeyhint: "search" });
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

  const parts = allParts();
  const low = parts.filter(isLow).slice(0, 6);
  const recent = parts
    .filter((p) => p["Created on"])
    .sort((a, b) => String(b["Created on"]).localeCompare(String(a["Created on"])))
    .slice(0, 5);

  const statuses = list("Fab status").filter((s) => s !== "Cancelled" && s !== "Done");
  const queue = fabQueue();
  const upcoming = events()
    .filter((e) => e.Status !== "Done")
    .sort((a, b) => String(a["Start date"]).localeCompare(String(b["Start date"])))[0];

  main.append(
    pageBand({
      home: true,
      eyebrow: "Antares inventory",
      title: firstName ? `What are you looking for, ${firstName}?` : "What are you looking for?",
      children: h(
        "div",
        { style: { "margin-top": "20px", "max-width": "760px" } },
        form,
        h(
          "div",
          { class: "quick" },
          h("a", { class: "quick-primary", href: "#/add" }, icon("plus"), "Add a part"),
          h("a", { href: "#/locations" }, icon("map"), "Storeroom map"),
          h("a", { href: "#/fab" }, icon("wrench"), "Fab queue"),
          h("a", { href: "#/pack" }, icon("case"), "Pack for an event"),
        ),
      ),
    }),
    h(
      "div",
      { class: "shell-wide page" },
      h(
        "div",
        { class: "dash" },
        h(
          "section",
          { class: "card" },
          h("div", { class: "card-head" }, h("h2", {}, "Running low"), h("a", { href: "#/parts?low=1", class: "small" }, "See all")),
          low.length
            ? h("ul", { class: "list" }, low.map((part) => partListItem(part, part.Type, stockBadge(part))))
            : h("p", { class: "muted" }, "Nothing is running low. Parts show up here when they reach their “Reorder at” number or are marked Low."),
        ),
        h(
          "section",
          { class: "card" },
          h("div", { class: "card-head" }, h("h2", {}, "Fab queue"), h("a", { href: "#/fab", class: "small" }, "Open")),
          h(
            "ul",
            { class: "list" },
            statuses.map((status) => {
              const count = queue.filter((f) => f.Status === status).length;
              return h("li", {}, h("a", { class: "list-item", href: "#/fab" }, h("span", { class: "grow" }, status), h("span", { class: "qty" }, String(count))));
            }),
          ),
        ),
        upcoming ? eventCard(upcoming) : null,
        h(
          "section",
          { class: "card" },
          h("div", { class: "card-head" }, h("h2", {}, "Recently added"), h("a", { href: "#/parts", class: "small" }, "All parts")),
          recent.length
            ? h("ul", { class: "list" }, recent.map((part) => partListItem(part, `Added ${formatDate(part["Created on"])}${part["Created by"] ? ` by ${part["Created by"]}` : ""}`)))
            : h("p", { class: "muted" }, "No parts yet."),
        ),
      ),
    ),
  );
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
