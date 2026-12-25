/**
 * Orders: what the team is buying, straight from the order sheet (the
 * purchasing tracker). Four groups: to order, ordered, received (waiting to be
 * put away) and past orders, each a table that scrolls sideways, with the part
 * staying put.
 * The dialogs and the reading and saving are in js/orders.js.
 */
import { h, icon, formatDate, formatMoney, debounce, plural } from "../ui.js";
import { pageBand, partPhoto, safeLink } from "../components.js";
import { loadOrders, openHome, openMark, openOrder, openOrderForm, orderSheet, orderStage, partForOrder, statusText, useSavedOrders } from "../orders.js";
import { can, getLocation, locationTitle, matches, receivingId } from "../store.js";

let query = ""; // remembered while the app is open
let showAllPast = false;
let loadedAt = 0;

/** How many finished orders to show before "Show all". */
const PAST_AT_FIRST = 20;

export default function ordersPage(main) {
  if (!can("Orders")) {
    main.append(
      pageBand({ title: "Orders" }),
      h("div", { class: "shell-wide page" }, h("div", { class: "empty" }, h("strong", {}, "Orders are not set up"), "See “Orders” in docs/setup.md.")),
    );
    return;
  }

  const body = h("div", { class: "order-stages" });
  const sheetLink = h("a", { class: "button button-ghost", target: "_blank", rel: "noopener noreferrer", hidden: true }, icon("external"), "Open the sheet");
  const search = h("input", { type: "search", placeholder: "Search orders", "aria-label": "Search orders", autocomplete: "off", value: query });
  search.addEventListener(
    "input",
    debounce(() => {
      query = search.value;
      draw();
    }, 120),
  );

  function draw() {
    const url = safeLink(orderSheet.url);
    sheetLink.hidden = !url;
    if (url) sheetLink.href = url;
    if (orderSheet.orders) body.replaceChildren(...groups());
  }

  function groups() {
    const found = orderSheet.orders.filter((order) => matches(haystack(order), query.trim()));
    if (!found.length) {
      return [h("div", { class: "empty" }, h("strong", {}, query.trim() ? "No orders found" : "No orders"))];
    }
    const wait = found.filter((o) => orderStage(o) === "wait");
    const coming = found.filter((o) => orderStage(o) === "coming");
    // Newest first: the sheet adds new ones at the bottom.
    const past = found.filter((o) => orderStage(o) === "past").reverse();
    const shown = showAllPast || query.trim() ? past : past.slice(0, PAST_AT_FIRST);
    const received = found.filter((o) => orderStage(o) === "received");
    const place = getLocation(receivingId());
    return [
      stage("wait", wait.length, byStore(wait).map((orders) => storePile(orders, "ordered"))),
      stage("coming", coming.length, byStore(coming, "Order Number").map((orders) => storePile(orders, "received"))),
      stage("received", received.length, [{ orders: received }], place ? h("div", { class: "order-foot" }, h("a", { class: "button button-ghost button-small", href: `#/locations/${place.LocationID}` }, icon("map"), `View ${locationTitle(place)}`)) : null),
      stage(
        "past",
        past.length,
        [{ orders: shown }],
        shown.length < past.length ? h("div", { class: "order-foot" }, h("button", { type: "button", class: "button button-ghost button-small", onclick: () => ((showAllPast = true), draw()) }, `Show all ${past.length}`)) : null,
      ),
    ].filter(Boolean);
  }

  main.append(
    pageBand({
      title: "Orders",
      actions: [sheetLink, h("button", { type: "button", class: "button button-primary", onclick: () => openOrderForm() }, icon("plus"), "Order a part")],
    }),
    h("div", { class: "shell-wide page" }, h("div", { class: "toolbar" }, h("div", { class: "search" }, icon("search"), search)), body),
  );

  // Show last time's orders at once, then whatever the sheet says now.
  if (!useSavedOrders()) body.append(h("p", { class: "muted" }, h("span", { class: "spinner" }), " Loading orders…"));
  draw();
  if (Date.now() - loadedAt < 5000 && orderSheet.orders) return;
  loadOrders().then(
    (changed) => {
      loadedAt = Date.now();
      // Drawing again would scroll the tables back to the left.
      if (changed) draw();
    },
    (error) => {
      const note = h("div", { class: "notice notice-danger", role: "alert" }, icon("info"), h("div", {}, orderSheet.orders ? "This list may be out of date. " : "", error.message));
      if (orderSheet.orders) body.prepend(note);
      else body.replaceChildren(note);
    },
  );
}

function haystack(order) {
  return [order.Item, order.Specs, order.vendor, order["part number"], order["Request Person"], order.Subsystem, order["Order Number"], order.Status, order.Notes, partForOrder(order)?.PartID].join(" ").toLowerCase();
}

/** Orders in piles by store (and by a second column, if given). */
function byStore(orders, also = "") {
  const piles = new Map();
  for (const order of orders) {
    const key = `${String(order.vendor || "").trim().toLowerCase()}|${also ? String(order[also] ?? "").trim() : ""}`;
    if (!piles.has(key)) piles.set(key, []);
    piles.get(key).push(order);
  }
  return [...piles.values()].sort((a, b) => urgency(a) - urgency(b) || String(a[0].vendor).localeCompare(String(b[0].vendor)));
}

/** 0 for a pile with something urgent in it, 1 for the rest. */
const urgency = (orders) => (orders.some(isUrgent) ? 0 : 1);
const isUrgent = (order) => /^P[O01]\b/i.test(String(order.Priority || "").trim());

const cell = (column) => (order) => String(order[column] ?? "").trim();
const day = (column) => (order) => formatDate(order[column]);
const money = (column) => (order) => formatMoney(order[column]);

/**
 * The columns. Each is a heading, what goes in it, and its look in css/app.css
 * (order-col-…). The first ones are the same in every group, so they line
 * up down the page; the rest are what matters for that group.
 */
const START = [
  { head: "Quantity", show: howMany, look: "number" },
  { head: "Status", show: statusChip, look: "medium" },
  { head: "Subsystem", show: cell("Subsystem"), look: "medium" },
  { head: "Requested by", show: cell("Request Person"), look: "person" },
  { head: "Requested on", show: day("Request Date"), look: "medium" },
];
const TOTAL = { head: "Total", show: money("Estimated Total"), look: "number", title: "With tax and shipping" };
const ORDER_NUMBER = { head: "Order number", show: cell("Order Number"), look: "person" };
const END = [
  { head: "Price", show: money("purchase unit price"), look: "number" },
  { head: "Part number", show: cell("part number"), look: "person" },
  { head: "Specs", show: cell("Specs"), look: "long" },
  { head: "Notes", show: cell("Notes"), look: "long" },
];
const COLUMNS = {
  wait: [...START, { head: "Priority", show: howSoon, look: "medium" }, TOTAL, { head: "Needed by", show: day("Desired Delivery Date"), look: "medium" }, ...END],
  coming: [...START, { head: "Expected delivery", show: day("Expected Delivery"), look: "medium" }, TOTAL, ORDER_NUMBER, { head: "Tracking", show: cell("Tracking"), look: "person" }, ...END],
  // Everything in this group has the same status, so a button takes its place.
  received: [...START.map((c) => (c.head === "Status" ? { head: "Action", show: homeButton, look: "medium" } : c)), { head: "Received on", show: day("Status Date"), look: "medium" }, TOTAL, { head: "Store", show: cell("vendor"), look: "medium" }, ORDER_NUMBER, ...END],
  past: [...START, { head: "Completed on", show: day("Status Date"), look: "medium" }, TOTAL, { head: "Store", show: cell("vendor"), look: "medium" }, ORDER_NUMBER, ...END],
};

/** "100", and under it "2 packs of 50" when it comes in packs. */
function howMany(order) {
  const packs = Number(order["qty/box"]) > 1 && Number(order["box order"]);
  return [String(order.qty ?? ""), packs ? h("span", { class: "order-packs" }, `${plural(packs, "pack")} of ${order["qty/box"]}`) : null];
}

/** The team leaves Status blank until something is ordered. */
function statusChip(order) {
  const text = statusText(order);
  const look = { "Out of stock": "chip-out", Ordered: "chip-tint", Shipped: "chip-tint" }[text] ?? "";
  return h("span", { class: `chip ${look}` }, text);
}

/** Pressing the row itself opens the order, so the button keeps its press. */
function homeButton(order) {
  return h("button", { type: "button", class: "button button-primary button-small", onclick: (event) => (event.stopPropagation(), openHome(order)), "aria-label": "Home part" }, h("span", {}, "Home", h("span", { class: "wide-only" }, " part")));
}

/** "P2 - Standard (Within 1-2 weeks)" is just "Standard" here. */
function howSoon(order) {
  const full = cell("Priority")(order);
  const short = full.replace(/^P\w\s*-\s*/i, "").replace(/\s*\(.*\)\s*$/, "");
  return h("span", { class: isUrgent(order) ? "chip chip-fill" : "", title: full }, short);
}

const STAGES = {
  wait: { title: "To order", icon: "cart" },
  coming: { title: "Ordered", icon: "truck" },
  received: { title: "Received", icon: "box" },
  past: { title: "Past orders", icon: "archive" },
};

/**
 * One of the groups: a coloured bar with its name, then a table.
 * piles is a list of { orders, heading }: rows under a store's name, if any.
 */
function stage(name, count, piles, foot = null) {
  if (!count) return null;
  const columns = COLUMNS[name];
  return h(
    "section",
    { class: "order-stage", "data-stage": name },
    h("h2", {}, icon(STAGES[name].icon), STAGES[name].title, h("span", { class: "order-count" }, String(count))),
    h(
      "div",
      { class: "order-scroll" },
      h(
        "table",
        { class: "order-table" },
        h("thead", {}, h("tr", {}, h("th", { class: "order-col-part" }, "Part"), columns.map((c) => h("th", { class: `order-col-${c.look}`, title: c.title }, c.head)))),
        piles.map(({ orders, heading }) =>
          h("tbody", {}, heading ? h("tr", { class: "order-store" }, h("th", { colspan: String(columns.length + 1), scope: "rowgroup" }, h("div", {}, heading))) : null, orders.map((order) => orderRow(order, columns))),
        ),
      ),
    ),
    foot,
  );
}

/** One store's name and total, with a button to mark it all ordered, or received. */
function storePile(orders, next) {
  const total = orders.reduce((sum, order) => sum + (Number(order["Estimated Total"]) || 0), 0);
  const number = next === "received" ? cell("Order Number")(orders[0]) : "";
  return {
    orders,
    heading: [
      h("strong", {}, cell("vendor")(orders[0]) || "No store"),
      number ? h("span", { class: "small muted" }, `Order ${number}`) : null,
      total && next === "ordered" ? h("span", { class: "small muted", title: "With tax and shipping, from the sheet" }, `Estimated total ${formatMoney(total)}`) : null,
      can("Order status")
        ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => openMark(orders, next) }, icon("check"), `Mark as ${next}`)
        : null,
    ],
  };
}

/** Tapping anywhere on the row opens the order. The name is a real button, so
 *  the keyboard can open it too. */
function orderRow(order, columns) {
  return h(
    "tr",
    { onclick: () => openOrder(order) },
    h("td", { class: "order-col-part" }, h("div", {}, partPhoto(partForOrder(order) || {}, "thumb"), h("button", { type: "button", class: "pack-name" }, order.Item))),
    columns.map((c) => h("td", { class: `order-col-${c.look}` }, c.look === "long" ? h("span", { title: c.show(order) }, c.show(order)) : c.show(order))),
  );
}
