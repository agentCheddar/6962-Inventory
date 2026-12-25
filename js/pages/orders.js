/**
 * Orders: what the team is buying, straight from the order sheet (the
 * purchasing tracker). Three groups: to order, on the way, and here.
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
      h("div", { class: "shell-wide page" }, h("div", { class: "empty" }, h("strong", {}, "Orders aren't set up yet"), "A mentor can turn them on: see “Orders” in docs/setup.md.")),
    );
    return;
  }

  const body = h("div", { class: "stack" });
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
      return [h("div", { class: "empty" }, h("strong", {}, query.trim() ? "No orders found" : "Nothing ordered yet"))];
    }
    const wait = found.filter((o) => orderStage(o) === "wait");
    const coming = found.filter((o) => orderStage(o) === "coming");
    // Newest first: the sheet adds new ones at the bottom.
    const here = found.filter((o) => orderStage(o) === "here").reverse();
    const shown = showAllHere || query.trim() ? here : here.slice(0, HERE_AT_FIRST);
    return [
      stage("To order", wait, byStore(wait).map((orders) => storeGroup(orders, "ordered"))),
      stage("On the way", coming, byStore(coming, "Order Number").map((orders) => storeGroup(orders, "delivered"))),
      stage("Here", here, [
        h("div", {}, shown.map(orderRow)),
        shown.length < here.length
          ? h("button", { type: "button", class: "button button-ghost button-small", style: { "justify-self": "start" }, onclick: () => ((showAllHere = true), draw()) }, `Show all ${here.length}`)
          : null,
      ]),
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
  if (!useSavedOrders()) body.append(h("p", { class: "muted" }, h("span", { class: "spinner" }), " Reading the order sheet…"));
  draw();
  if (Date.now() - loadedAt < 5000 && orderSheet.orders) return;
  loadOrders().then(
    () => {
      loadedAt = Date.now();
      draw();
    },
    (error) => {
      const note = h("div", { class: "notice notice-danger", role: "alert" }, icon("info"), h("div", {}, orderSheet.orders ? "These may be out of date. " : "", error.message));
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

function stage(title, orders, content) {
  if (!orders.length) return null;
  return h("section", { class: "order-stage" }, h("h2", {}, title, " ", h("span", { class: "chip chip-tint" }, String(orders.length))), content);
}

/** One store's pile, with a button to mark it all ordered, or here. */
function storeGroup(orders, next) {
  const total = orders.reduce((sum, order) => sum + (Number(order["Estimated Total"]) || 0), 0);
  const number = next === "delivered" ? String(orders[0]["Order Number"] ?? "").trim() : "";
  return h(
    "section",
    { class: "pack-group" },
    h(
      "h3",
      {},
      String(orders[0].vendor || "").trim() || "No store",
      number ? h("span", { class: "small muted" }, `Order ${number}`) : null,
      total && next === "ordered" ? h("span", { class: "small muted", title: "With tax and shipping, from the sheet" }, `about ${formatMoney(total)}`) : null,
      can("Order status")
        ? h("button", { type: "button", class: "button button-ghost button-small group-action", onclick: () => openMark(orders, next) }, icon("check"), next === "ordered" ? "I ordered these" : "It's here")
        : null,
    ),
    orders.map(orderRow),
  );
}

function orderRow(order) {
  const part = partForOrder(order);
  const stageNow = orderStage(order);
  const status = String(order.Status || "").trim().toLowerCase();
  const packs = Number(order["qty/box"]) > 1 && order["box order"] ? `${plural(Number(order["box order"]), "pack")} of ${order["qty/box"]}` : "";
  const arrives = stageNow === "coming" && order["Expected Delivery"] ? `Should arrive ${formatDate(order["Expected Delivery"])}` : "";
  return h(
    "button",
    { type: "button", class: "pack-row order-row", onclick: () => openOrder(order) },
    partPhoto(part || {}, "thumb"),
    h(
      "span",
      { class: "pack-meta" },
      h("span", { class: "pack-name" }, order.Item, ` ×${order.qty}`),
      h("span", {}, [order.Subsystem, order["Request Person"], packs].filter(Boolean).join(" · ")),
      arrives ? h("span", {}, arrives) : null,
    ),
    h(
      "span",
      { class: "order-chips" },
      stageNow === "wait" && isUrgent(order) ? h("span", { class: "chip chip-fill" }, "Urgent") : null,
      ["out of stock", "shipped"].includes(status) ? h("span", { class: "chip" }, status === "shipped" ? "Shipped" : "Out of stock") : null,
    ),
  );
}
