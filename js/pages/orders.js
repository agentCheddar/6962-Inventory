/**
 * Orders: what the team is buying, straight from the order sheet (the
 * purchasing tracker). Three groups: to order, ordered, and delivered, each a
 * table that scrolls sideways, with the part staying put.
 * The dialogs and the reading and saving are in js/orders.js.
 */
import { h, icon, formatDate, formatMoney, debounce, plural } from "../ui.js";
import { pageBand, partPhoto, safeLink } from "../components.js";
import { LINK, loadOrders, openMark, openOrder, openOrderForm, orderSheet, orderStage, partForOrder, useSavedOrders } from "../orders.js";
import { can, matches } from "../store.js";

let query = ""; // remembered while the app is open
let showAllHere = false;
let loadedAt = 0;

/** How many finished orders to show before "Show all". */
const HERE_AT_FIRST = 20;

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
    const here = found.filter((o) => orderStage(o) === "here").reverse();
    const shown = showAllHere || query.trim() ? here : here.slice(0, HERE_AT_FIRST);
    return [
      stage("wait", wait.length, byStore(wait).map((orders) => storePile(orders, "ordered"))),
      stage("coming", coming.length, byStore(coming, "Order Number").map((orders) => storePile(orders, "delivered"))),
      stage(
        "here",
        here.length,
        [{ orders: shown }],
        shown.length < here.length ? h("div", { class: "order-foot" }, h("button", { type: "button", class: "button button-ghost button-small", onclick: () => ((showAllHere = true), draw()) }, `Show all ${here.length}`)) : null,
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
 * (order-col-…). The first ones are the same in all three groups, so they line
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
  here: [...START, { head: "Delivered on", show: day("Status Date"), look: "medium" }, TOTAL, { head: "Store", show: cell("vendor"), look: "medium" }, ORDER_NUMBER, ...END],
};

/** "100", and under it "2 packs of 50" when it comes in packs. */
function howMany(order) {
  const packs = Number(order["qty/box"]) > 1 && Number(order["box order"]);
  return [String(order.qty ?? ""), packs ? h("span", { class: "order-packs" }, `${plural(packs, "pack")} of ${order["qty/box"]}`) : null];
}

/** The team leaves Status blank until something is ordered. */
function statusChip(order) {
  const status = cell("Status")(order).toLowerCase() || "requested";
  const look = { "out of stock": "chip-out", requested: "", ordered: "chip-tint", shipped: "chip-tint" }[status] ?? "";
  return h("span", { class: `chip ${look}` }, status[0].toUpperCase() + status.slice(1));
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
  here: { title: "Delivered", icon: "check" },
};

/**
 * One of the three groups: a coloured bar with its name, then a table.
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

/** One store's name and total, with a button to mark it all ordered, or delivered. */
function storePile(orders, next) {
  const total = orders.reduce((sum, order) => sum + (Number(order["Estimated Total"]) || 0), 0);
  const number = next === "delivered" ? cell("Order Number")(orders[0]) : "";
  return {
    orders,
    heading: [
      h("strong", {}, cell("vendor")(orders[0]) || "No store"),
      number ? h("span", { class: "small muted" }, `Order ${number}`) : null,
      total && next === "ordered" ? h("span", { class: "small muted", title: "With tax and shipping, from the sheet" }, `Estimated total ${formatMoney(total)}`) : null,
      can("Order status")
        ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => openMark(orders, next) }, icon("check"), next === "ordered" ? "Mark as ordered" : "Mark as delivered")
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
