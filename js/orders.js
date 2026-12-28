/**
 * Orders: the parts the team is buying. They live in the team's purchasing
 * tracker, a Google Sheet of its own, which people keep using directly too.
 * Column names here are that sheet's headers, exactly.
 *
 *   loadOrders()      reads the order sheet
 *   openOrderForm()   asks for a part; one from the inventory fills itself in
 *   openOrder()       shows one order, to look at or change
 *   openMark()        marks several ordered or received at once
 *   openHome()        puts a received order away, which finishes it
 *
 * An order goes: requested → ordered (or shipped) → received → homed. Marking
 * it received adds the parts to the Receiving location; homing moves them from
 * there to where they're kept.
 *
 * The page itself is js/pages/orders.js.
 */
import { h, icon, confirmDialog, field, formatDate, formatMoney, openModal, plural, select, suggestInput, toast } from "./ui.js";
import { ORDERS_COPY_KEY, call, newId } from "./api.js";
import { CONFIG } from "./config.js";
import { partFinder, partPhoto, safeLink } from "./components.js";
import { stockChange } from "./bom.js";
import { locationChooser, locationGuide } from "./picker.js";
import { allParts, can, getLocation, getPart, list, locationTitle, receivingId, saveTogether, stockAt, stockFor, store, trackBy, typeFields } from "./store.js";
import { linkKey, lookupVendor, packSize, splitPack, vendorFromHost } from "./vendors.js";
import { currentHash, navigate, refresh } from "./router.js";

/** The two columns with long names. */
export const LINK = "link (URL to specific item required)";
export const PART_LINK = "AIM Link (If Applicable)";

/** What the app knows of the order sheet. orders is null until it's loaded. */
export const orderSheet = { orders: null, url: "", tab: "" };

/* ------------------------------------------------------------------------ */
/* Reading                                                                   */
/* ------------------------------------------------------------------------ */

function use(data) {
  orderSheet.orders = data.orders;
  orderSheet.url = data.url;
  orderSheet.tab = data.tab;
  try {
    localStorage.setItem(ORDERS_COPY_KEY, JSON.stringify({ orders: data.orders, url: data.url, tab: data.tab }));
  } catch {
    // The device is out of room: next time just waits for the sheet.
  }
}

/** Last time's orders, saved on this device, to show while the sheet loads. */
export function useSavedOrders() {
  if (orderSheet.orders) return true;
  try {
    const saved = JSON.parse(localStorage.getItem(ORDERS_COPY_KEY) || "null");
    if (!Array.isArray(saved?.orders)) return false;
    Object.assign(orderSheet, saved);
    return true;
  } catch {
    return false;
  }
}

/** Counts saves, so an answer that was asked for before one isn't used. */
let saves = 0;

/** Read the order sheet again. Resolves to true if anything changed. */
export async function loadOrders() {
  const before = JSON.stringify(orderSheet.orders);
  const savesBefore = saves;
  const data = await call("orders");
  if (saves !== savesBefore) return false; // the save's own answer is newer
  use(data);
  return JSON.stringify(data.orders) !== before;
}

/** inventory: changes to stock that belong with it, saved at the same time. */
async function saveOrders(changes, inventory = []) {
  saves += 1;
  try {
    use(inventory.length ? await saveTogether(inventory, () => call("saveOrders", { changes, inventory })) : await call("saveOrders", { changes }));
  } catch (error) {
    // Someone else got there first: show what the sheet says now.
    if (error.code === "changed") loadOrders().then(refreshOrdersPage, () => {});
    throw error;
  }
}

/** Only the Orders page shows orders, so other pages needn't be redrawn. */
function refreshOrdersPage() {
  if (currentHash().path === "/orders") refresh();
}

const statusOf = (order) => String(order.Status || "").trim().toLowerCase();

/**
 * Where an order is up to: "wait" (not bought yet), "coming", "received" (at
 * the school, not put away yet) or "past". Older orders say "delivered": they
 * came before homing did, so they're finished.
 */
export function orderStage(order) {
  const status = statusOf(order);
  if (status === "received") return "received";
  if (["homed", "delivered"].includes(status)) return "past";
  if (["ordered", "shipped"].includes(status)) return "coming";
  return "wait";
}

/** The status in words. A blank one is a request; "delivered" is the old word for received. */
export function statusText(order) {
  const status = statusOf(order) || "requested";
  const word = status === "delivered" ? "received" : status;
  return word[0].toUpperCase() + word.slice(1);
}

/** The inventory part an order is for: by its link to the part, or the same store page or number. */
export function partForOrder(order) {
  const id = /#\/part\/([0-9a-f]{8})/i.exec(String(order[PART_LINK] || ""))?.[1];
  if (id && getPart(id)) return getPart(id);
  const number = String(order["part number"] || "").trim().toLowerCase();
  const byNumber = partIndex().get(`#${number}`);
  if (byNumber) return byNumber;
  const key = linkKey(order[LINK]);
  const byLink = key ? partIndex().get(key) : null;
  // One store page can sell many sizes. A different number is a different part.
  const itsNumber = String(byLink?.["Vendor part number"] || "").trim();
  return byLink && !(itsNumber && number.length > 3) ? byLink : null;
}

/**
 * Store numbers and store links → part. If several parts share a link it
 * can't tell them apart, so it's null. Kept only while one page is drawn, so
 * it never goes out of date.
 */
let indexed = null;
function partIndex() {
  if (indexed) return indexed;
  setTimeout(() => (indexed = null));
  const map = new Map();
  for (const part of allParts()) {
    const number = String(part["Vendor part number"] || "").trim().toLowerCase();
    // Something like "n/a" isn't a number that tells parts apart.
    if (number.length > 3) map.set(`#${number}`, part);
    const key = linkKey(part.Link);
    if (key) map.set(key, map.has(key) ? null : part);
  }
  return (indexed = map);
}

/* ------------------------------------------------------------------------ */
/* Choices                                                                   */
/* ------------------------------------------------------------------------ */

/**
 * The choices for a column: the ones on the Lists tab ("Order vendor" and so
 * on), then any others already used on the order sheet.
 */
function choices(listName, column) {
  const all = list(listName);
  for (const order of orderSheet.orders || []) {
    const value = String(order[column] || "").trim();
    if (value && !all.includes(value)) all.push(value);
  }
  return all;
}

const plain = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** The order sheet's own name for a store: "McMaster-Carr" → "McMaster Carr". */
export function orderVendor(name) {
  const wanted = plain(name);
  if (!wanted) return "";
  const all = choices("Order vendor", "vendor");
  return (
    all.find((v) => plain(v) === wanted) ||
    all.find((v) => plain(v).length > 2 && wanted.length > 2 && (wanted.startsWith(plain(v)) || plain(v).startsWith(wanted))) ||
    String(name).trim()
  );
}

/* ------------------------------------------------------------------------ */
/* Asking for a part                                                         */
/* ------------------------------------------------------------------------ */

/** How a spec reads in a list of them. The others are just their value. */
const SPEC_WORDS = {
  Teeth: (v) => `${v}t`,
  Bore: (v) => `${v} bore`,
  Width: (v) => `${v} wide`,
  Length: (v) => `${v} long`,
  "Inner diameter": (v) => `${v} ID`,
  "Outer diameter": (v) => `${v} OD`,
};

/** A part's specs on one line: '18t, HTD 5mm, 9mm wide, HXL bore'. */
function specText(part) {
  return typeFields(part.Type)
    .map((column) => [column, String(part[column] ?? "").trim()])
    .filter(([, value]) => value)
    .map(([column, value]) => (SPEC_WORDS[column] ? SPEC_WORDS[column](value) : value))
    .join(", ");
}

/** What the order sheet needs to know about a part, from the inventory. */
function orderFromPart(part) {
  const link = safeLink(part.Link) || "";
  return {
    Item: part.Name || "",
    Specs: specText(part),
    // Some parts still say it in their name: "… (50-Pack)".
    "qty/box": Number(part["Pack size"]) || packSize(part.Name),
    "purchase unit price": part["Unit price"] ?? "",
    vendor: orderVendor(part.Vendor || (link ? vendorFromHost(new URL(link).hostname) : "")),
    [LINK]: link,
    [PART_LINK]: `${CONFIG.appUrl}#/part/${part.PartID}`,
    "part number": part["Vendor part number"] || part["Mfr part number"] || "",
  };
}

/**
 * Ask for something to be bought. Without a part, it starts by finding one.
 * quantity and subsystem fill themselves in from a bill of materials.
 */
export function openOrderForm({ part = null, quantity = 1, subsystem = "" } = {}) {
  if (part) return askFor(part, { quantity, subsystem });
  const finder = partFinder((picked) => {
    modal.close();
    askFor(picked, { quantity, subsystem });
  }, { placeholder: "Name, part number or ID" });
  const modal = openModal({
    title: "Order a part",
    content: h(
      "div",
      { class: "stack" },
      finder,
      h("button", { type: "button", class: "button button-ghost button-small", style: { "justify-self": "start" }, onclick: () => (modal.close(), askFor(null, { quantity, subsystem })) }, icon("plus"), "Part not in inventory"),
    ),
  });
  finder.focus();
}

function askFor(part, { quantity, subsystem }) {
  const start = { ...(part ? orderFromPart(part) : { "qty/box": 1 }), qty: quantity, Subsystem: subsystem };
  const form = orderForm(start, { part });
  openModal({
    title: "Order a part",
    content: h(
      "div",
      { class: "stack" },
      part
        ? h(
            "div",
            { class: "picked-location", style: { "flex-wrap": "nowrap" } },
            partPhoto(part, "thumb"),
            h("div", { class: "grow" }, h("strong", {}, part.Name), h("div", { class: "small muted" }, [start.vendor, start["part number"]].filter(Boolean).join(" · "))),
          )
        : null,
      part ? alreadyAsked(part) : null,
      form.element,
    ),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Submit request",
        primary: true,
        run: (m) =>
          saveFrom(m, async () => {
            await saveOrders([{ action: "add", values: form.read() }]);
            toast("Request submitted.", currentHash().path === "/orders" ? {} : { action: { label: "View orders", run: () => (location.hash = "#/orders") } });
          }),
      },
    ],
  });
}

/** A note if this part is already on its way, so nobody buys it twice. */
function alreadyAsked(part) {
  const note = h("div");
  const draw = () => {
    const open = (orderSheet.orders || []).filter((order) => ["wait", "coming"].includes(orderStage(order)) && partForOrder(order)?.PartID === part.PartID);
    note.replaceChildren(
      open.length
        ? h(
            "div",
            { class: "notice" },
            icon("info"),
            h("div", {}, h("strong", {}, "Existing orders: "), open.map((order) => `${order.qty} ${statusOf(order) || "requested"}${order["Request Person"] ? ` by ${order["Request Person"]}` : ""}`).join(", ")),
          )
        : "",
    );
    note.hidden = !open.length;
  };
  draw();
  if (!orderSheet.orders) {
    useSavedOrders();
    draw();
    loadOrders().then(draw, () => {});
  }
  return note;
}

/** Run a save from a dialog: its buttons wait, and it stays open if it fails. */
async function saveFrom(modal, work) {
  const buttons = [...modal.foot.querySelectorAll("button")];
  const main = modal.foot.querySelector(".button-primary");
  const label = main?.textContent;
  buttons.forEach((b) => (b.disabled = true));
  if (main) main.textContent = "Saving…";
  try {
    await work();
    modal.close();
    refreshOrdersPage();
  } catch (error) {
    toast(error.message, { error: true });
    buttons.forEach((b) => (b.disabled = false));
    if (main) main.textContent = label;
  }
}

/**
 * The boxes for a request. A part from the inventory brings most of them
 * filled in, so those wait under "More details" unless one is missing.
 * existing is for changing an order: read() then gives only the boxes the
 * person changed, so nothing else on that row can be altered by accident.
 */
function orderForm(start, { part = null, existing = false } = {}) {
  const text = (column, attrs = {}) => h("input", { type: "text", autocomplete: "off", value: String(start[column] ?? ""), ...attrs });
  const number = (column, attrs = {}) => h("input", { type: "number", min: "0", step: "any", inputmode: "decimal", value: String(start[column] ?? ""), ...attrs });
  const priorities = choices("Order priority", "Priority");
  const vendorBox = suggestInput(choices("Order vendor", "vendor"), start.vendor || "");
  const boxes = {
    Item: text("Item"),
    Specs: text("Specs", { placeholder: 'Size, material, 1/2" hex bore…' }),
    qty: number("qty", { min: "1", inputmode: "numeric" }),
    "qty/box": number("qty/box", { min: "1", inputmode: "numeric" }),
    "purchase unit price": number("purchase unit price", {}),
    vendor: vendorBox.input,
    [LINK]: h("input", { type: "url", value: start[LINK] || "", placeholder: "https://" }),
    "part number": text("part number"),
    Subsystem: subsystemBox(start.Subsystem),
    Priority: select(existing && !start.Priority ? ["", ...priorities] : priorities, start.Priority || (existing ? "" : priorities.find((p) => p.startsWith("P2"))) || ""),
    "Desired Delivery Date": dayBox(start["Desired Delivery Date"]),
    Notes: h("textarea", { rows: "2" }, start.Notes || ""),
  };
  const before = existing ? valuesOf(boxes) : {};
  const vendorField = field("Store", vendorBox.input, { required: true });
  vendorField.append(vendorBox.querySelector("datalist"));

  // "3 packs × $4.49 = $13.47", so a price per pack isn't read as one each.
  const sum = h("p", { class: "small muted", style: { margin: 0 }, "aria-live": "polite" });
  const lookup = h("p", { class: "small muted", style: { margin: 0 }, "aria-live": "polite", hidden: true });
  const drawSum = () => {
    const pack = Number(boxes["qty/box"].value) || 1;
    const packs = Math.ceil((Number(boxes.qty.value) || 0) / pack);
    const price = Number(boxes["purchase unit price"].value) || 0;
    sum.textContent = packs && price ? `${pack > 1 ? `${plural(packs, "pack")} of ${pack}` : packs} × ${formatMoney(price)} = ${formatMoney(packs * price)}, before tax and shipping` : "";
  };
  for (const column of ["qty", "qty/box", "purchase unit price"]) boxes[column].addEventListener("input", drawSum);
  drawSum();

  /** Ask the store for whatever is still blank, like the price. */
  async function fillFromStore() {
    const link = boxes[LINK].value.trim();
    if (!safeLink(link) || (boxes["purchase unit price"].value && boxes.Item.value)) return;
    lookup.hidden = false;
    lookup.textContent = "Loading price from the store…";
    try {
      const found = await lookupVendor(link);
      const fill = (column, value) => {
        if (!boxes[column].value.trim() && value !== "" && value !== undefined) boxes[column].value = String(value);
      };
      fill("Item", found.name);
      fill("part number", found.vendorPartNumber);
      fill("vendor", orderVendor(found.vendor));
      fill("purchase unit price", found.price);
      if (Number(boxes["qty/box"].value) === 1) boxes["qty/box"].value = String(found.packSize || packSize(boxes.Item.value));
      lookup.textContent = found.unpickedVersions > 1 ? "This product has several versions. Check the price." : "Details loaded from the store.";
      drawSum();
    } catch {
      lookup.textContent = "Price not available from the store. Enter it manually.";
      if (!boxes["purchase unit price"].value) more.open = true;
    }
  }
  boxes[LINK].addEventListener("change", fillFromStore);

  const main = [field("Quantity", boxes.qty, { required: true }), field("Subsystem", boxes.Subsystem, { required: true }), field("Priority", boxes.Priority)];
  const detail = [
    field("Name", boxes.Item, { required: true, wide: true }),
    field("Store link", boxes[LINK], { required: true, wide: true }),
    vendorField,
    field("Part number", boxes["part number"]),
    field("Price", boxes["purchase unit price"]),
    field("Quantity per pack", boxes["qty/box"]),
    field("Specs", boxes.Specs, { wide: true }),
    field("Needed by", boxes["Desired Delivery Date"]),
  ];
  const notes = field("Notes", boxes.Notes, { wide: true });
  const missing = !start.Item || !start.vendor || !start[LINK];
  const more = h("details", { open: existing || missing }, h("summary", { class: "small" }, "More details"), h("div", { class: "form-grid", style: { "margin-top": "12px" } }, detail));
  const element = part || existing
    ? h("div", { class: "stack" }, h("div", { class: "form-grid" }, main, notes), sum, lookup, more)
    // Something new: the link comes first, because it fills in the rest.
    : h("div", { class: "stack" }, h("div", { class: "form-grid" }, detail[1], detail[0], main), lookup, h("div", { class: "form-grid" }, detail.slice(2), notes), sum);
  if (!existing && start[LINK] && (start["purchase unit price"] === "" || start["purchase unit price"] === undefined)) fillFromStore();

  const read = () => {
    const values = valuesOf(boxes);
    const need = (ok, message, box) => {
      // An old order can be missing something without stopping other changes.
      const untouched = existing && Object.keys(boxes).some((column) => boxes[column] === box && values[column] === before[column]);
      if (ok || untouched) return;
      if (more.contains(box)) more.open = true;
      box.focus();
      throw new Error(message);
    };
    need(Number(values.qty) > 0, "Enter a quantity.", boxes.qty);
    need(values.Subsystem, "Select a subsystem.", boxes.Subsystem);
    need(values.Item, "Enter a name.", boxes.Item);
    need(safeLink(values[LINK]), "Enter the store link. It must start with https://", boxes[LINK]);
    need(values.vendor, "Enter a store.", boxes.vendor);
    if (existing) return onlyChanged(values, before);
    values["qty/box"] ||= "1"; // the sheet divides by it
    values.vendor = orderVendor(values.vendor);
    if (start[PART_LINK]) values[PART_LINK] = start[PART_LINK];
    return values;
  };
  return { element, read };
}

const valuesOf = (boxes) => Object.fromEntries(Object.entries(boxes).map(([column, box]) => [column, box.value.trim()]));
const onlyChanged = (values, before) => Object.fromEntries(Object.entries(values).filter(([column, value]) => value !== before[column]));

/** A date box, or a text box if someone typed words there, like "when available". */
function dayBox(value) {
  const text = String(value ?? "").trim();
  return h("input", { type: !text || /^\d{4}-\d{2}-\d{2}$/.test(text) ? "date" : "text", value: text });
}

/** The order sheet's own list of subsystems, starting on the one that matches. */
function subsystemBox(name = "") {
  const all = choices("Order subsystem", "Subsystem");
  const wanted = plain(name);
  const match = all.find((s) => plain(s) === wanted) || (wanted && all.find((s) => wanted.includes(plain(s)))) || "";
  return select([{ value: "", label: "Select" }, ...all.map((s) => ({ value: s, label: s }))], match);
}

/* ------------------------------------------------------------------------ */
/* One order                                                                 */
/* ------------------------------------------------------------------------ */

/** Everything about one order. People who can change it get boxes to type in. */
export function openOrder(order) {
  const stage = orderStage(order);
  const buys = can("Order status");
  const editable = buys || (stage === "wait" && can("Orders"));
  const part = partForOrder(order);
  const storePage = safeLink(order[LINK]);
  const form = editable ? orderForm(order, { part, existing: true }) : null;
  const status = buys ? statusForm(order) : null;

  // Members can take back their own requests, not other people's.
  const mine = plain(order["Request Person"]) === plain(store.user.name);
  const links = h(
    "div",
    { class: "button-row" },
    storePage ? h("a", { class: "button button-ghost button-small", href: storePage, target: "_blank", rel: "noopener noreferrer" }, icon("external"), "Store page") : null,
    part ? h("a", { class: "button button-ghost button-small", href: `#/part/${part.PartID}`, onclick: () => modal.close() }, icon("box"), "View part") : null,
    stage === "received" ? h("button", { type: "button", class: "button button-primary button-small", onclick: () => (modal.close(), openHome(order)) }, icon("home"), "Home part") : null,
    stage === "wait" && (buys || (editable && mine)) ? h("button", { type: "button", class: "button button-quiet button-small button-delete", onclick: () => removeOrder(order, modal) }, icon("trash"), "Remove") : null,
  );
  const asked = [order["Request Person"] ? `Requested by ${order["Request Person"]}` : "", formatDate(order["Request Date"])].filter(Boolean).join(", ");

  const modal = openModal({
    title: order.Item,
    content: h(
      "div",
      { class: "stack" },
      asked ? h("p", { class: "small muted", style: { margin: 0 } }, asked) : null,
      links,
      status?.element,
      form ? form.element : orderDetails(order),
    ),
    actions: editable
      ? [
          { label: "Cancel", run: (m) => m.close() },
          {
            label: "Save",
            primary: true,
            run: (m) =>
              saveFrom(m, async () => {
                const values = { ...form.read(), ...(status ? status.read() : {}) };
                if (Object.keys(values).length) await saveOrders([{ action: "update", row: order.row, expect: order, values }], movesFor(order, values));
              }),
          },
        ]
      : [{ label: "Close", run: (m) => m.close() }],
  });
}

function orderDetails(order) {
  const row = (label, value) => (value === "" || value === undefined || value === null ? null : [h("dt", {}, label), h("dd", {}, String(value))]);
  return h(
    "dl",
    { class: "specs" },
    row("Status", statusText(order)),
    row("Quantity", order.qty),
    row("Packs", Number(order["qty/box"]) > 1 ? `${order["box order"]} of ${order["qty/box"]}` : ""),
    row("Price", formatMoney(order["purchase unit price"])),
    row("Total with tax and shipping", formatMoney(order["Estimated Total"])),
    row("Store", order.vendor),
    row("Part number", order["part number"]),
    row("Specs", order.Specs),
    row("Subsystem", order.Subsystem),
    row("Priority", order.Priority),
    row("Needed by", formatDate(order["Desired Delivery Date"])),
    row("Order number", order["Order Number"]),
    row("Expected delivery", formatDate(order["Expected Delivery"])),
    row("Tracking", order.Tracking),
    row("Notes", order.Notes),
    row("Order note", order["Order Note"]),
  );
}

/** The boxes for whoever does the buying. */
function statusForm(order) {
  // The sheet's blank status means the same as "requested".
  const now = String(order.Status || "").trim();
  // "homed" isn't here, because homing also asks where the parts went.
  const known = choices("Order status", "Status").filter((s) => s === now || !["homed", "delivered"].includes(s));
  const boxes = {
    Status: select([{ value: "", label: now ? "—" : "requested" }, ...known.filter((s) => now || s !== "requested").map((s) => ({ value: s, label: s }))], now),
    "Order Number": h("input", { type: "text", autocomplete: "off", value: String(order["Order Number"] ?? "") }),
    "Expected Delivery": dayBox(order["Expected Delivery"]),
    Tracking: h("input", { type: "text", autocomplete: "off", value: String(order.Tracking ?? "") }),
    "Order Note": h("input", { type: "text", autocomplete: "off", value: order["Order Note"] || "" }),
  };
  const before = valuesOf(boxes);
  const element = h(
    "div",
    { class: "card order-status" },
    h("div", { class: "form-grid" }, field("Status", boxes.Status), field("Order number", boxes["Order Number"]), field("Expected delivery", boxes["Expected Delivery"]), field("Tracking", boxes.Tracking), field("Order note", boxes["Order Note"], { wide: true })),
  );
  return { element, read: () => onlyChanged(valuesOf(boxes), before) };
}

async function removeOrder(order, modal) {
  if (!(await confirmDialog("Remove this request?", `“${order.Item}” will be deleted from the order sheet.`, "Remove", { danger: true }))) return;
  await saveFrom(modal, async () => {
    await saveOrders([{ action: "delete", row: order.row, expect: order }]);
    toast("Request removed.");
  });
}

/* ------------------------------------------------------------------------ */
/* Several at once                                                           */
/* ------------------------------------------------------------------------ */

/**
 * Mark a group of orders from one store. to is "ordered" or "received".
 * Everything starts ticked; untick what wasn't in this order.
 */
export function openMark(orders, to) {
  const ordering = to === "ordered";
  const ticks = orders.map((order) => {
    // Something out of stock probably wasn't bought.
    const box = h("input", { type: "checkbox", checked: statusOf(order) !== "out of stock" });
    return { order, box, row: h("label", { class: "check-line" }, box, h("span", {}, order.Item, ` ×${order.qty}`)) };
  });
  const orderNumber = h("input", { type: "text", autocomplete: "off" });
  const arrives = h("input", { type: "date" });
  openModal({
    title: `Mark as ${to}`,
    content: h(
      "div",
      { class: "stack" },
      h("div", { class: "check-lines" }, ticks.map((t) => t.row)),
      ordering ? h("div", { class: "form-grid" }, field("Order number", orderNumber), field("Expected delivery", arrives)) : null,
      ordering
        ? null
        : receivingId()
          ? h("p", { class: "small muted", style: { margin: 0 } }, `Parts are added to ${locationTitle(getLocation(receivingId()))}.`)
          : h("div", { class: "notice" }, icon("info"), h("span", {}, "No receiving location is set. See “Orders” in docs/setup.md.")),
    ),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: `Mark as ${to}`,
        primary: true,
        run: (m) =>
          saveFrom(m, async () => {
            const picked = ticks.filter((t) => t.box.checked).map((t) => t.order);
            if (!picked.length) throw new Error("Select at least one item.");
            const values = { Status: to };
            if (ordering && orderNumber.value.trim()) values["Order Number"] = orderNumber.value.trim();
            if (ordering && arrives.value) values["Expected Delivery"] = arrives.value;
            await saveOrders(picked.map((order) => ({ action: "update", row: order.row, expect: order, values })), ordering ? [] : receiveChanges(picked));
            toast(`Marked ${plural(picked.length, "order")} as ${to}.`);
          }),
      },
    ],
  });
}

/* ------------------------------------------------------------------------ */
/* Receiving and homing                                                      */
/* ------------------------------------------------------------------------ */

const orderCount = (order) => Math.round(Number(order.qty) || 0);
const receivedOf = (part) => stockAt(receivingId()).find((s) => s.PartID === part.PartID);

/** Put orders' parts in Receiving. Items the inventory doesn't have are left out. */
function receiveChanges(orders) {
  const place = receivingId();
  if (!place) return [];
  // Two orders of the same part are one change to its stock.
  const totals = new Map();
  for (const order of orders) {
    const part = partForOrder(order);
    if (part) totals.set(part, (totals.get(part) || 0) + orderCount(order));
  }
  return [...totals].flatMap(([part, count]) => {
    if (trackBy(part) !== "Level") return stockChange(part.PartID, place, count);
    return receivedOf(part) ? [] : [{ tab: "Stock", action: "add", values: { StockID: newId(), PartID: part.PartID, LocationID: place, Level: "Plenty" } }];
  });
}

/** Take an order's parts out of Receiving, as many as are still there. */
function leaveReceiving(order, part) {
  const row = receivingId() && receivedOf(part);
  if (!row) return [];
  if (trackBy(part) !== "Level") return stockChange(part.PartID, receivingId(), -Math.min(orderCount(order), Number(row.Quantity) || 0));
  const another = (orderSheet.orders || []).some((o) => o.row !== order.row && orderStage(o) === "received" && partForOrder(o)?.PartID === part.PartID);
  return another ? [] : [{ tab: "Stock", action: "delete", id: row.StockID }];
}

/** The stock to move when someone changes an order's status in its dialog. */
function movesFor(order, values) {
  if (values.Status === undefined) return [];
  const from = orderStage(order);
  const to = orderStage(values);
  if (to === "received" && ["wait", "coming"].includes(from)) return receiveChanges([{ ...order, ...values }]);
  const part = partForOrder(order);
  return from === "received" && ["wait", "coming"].includes(to) && part ? leaveReceiving(order, part) : [];
}

/**
 * Mark an order as homed, along with the changes to stock that go with it.
 * The add-a-part form uses this too, for something new to the inventory.
 */
export function saveHomed(order, inventory) {
  return saveOrders([{ action: "update", row: order.row, expect: order, values: { Status: "homed" } }], inventory);
}

/** An order by its row, if it's still the one with that name. */
export function findOrder(row, item) {
  useSavedOrders();
  return (orderSheet.orders || []).find((order) => String(order.row) === String(row) && order.Item === item) || null;
}

/** Ask where a received order was put, then move it there. */
export function openHome(order, part = partForOrder(order)) {
  if (!part) return homeUnknown(order);
  const receiving = receivingId();
  const isLevel = trackBy(part) === "Level";
  const count = orderCount(order);
  // Start on where the part is already kept.
  const usual = [part["Home location"], ...stockFor(part.PartID).map((s) => s.LocationID)].find((id) => id && id !== receiving && getLocation(id)) || "";
  const place = locationChooser({ title: "Select location", value: usual, onChange: () => showMap() });
  // The way there on the map, so it's easy to find. It follows the location
  // when that changes. Two pictures side by side need a wider dialog.
  const mapArea = h("div", {});
  const showMap = () => {
    const guide = locationGuide(place.value);
    mapArea.hidden = !guide;
    mapArea.replaceChildren(...(guide ? [guide] : []));
    modal.dialog.classList.toggle("modal-wide", guide?.childElementCount > 1);
  };

  // Someone may have moved them already, or typed "received" on the order
  // sheet itself, which adds nothing to stock.
  const here = isLevel ? count : Math.min(count, Number((receiving && receivedOf(part)?.Quantity) || 0));
  const missing = count - here;
  const addMissing = h("input", { type: "checkbox", checked: true });

  const modal = openModal({
    title: "Home part",
    content: h(
      "div",
      { class: "stack" },
      h(
        "div",
        { class: "picked-location", style: { "flex-wrap": "nowrap" } },
        partPhoto(part, "thumb"),
        h("div", { class: "grow" }, h("strong", {}, part.Name), h("div", { class: "small muted" }, `Quantity: ${count}`)),
      ),
      h("div", { class: "field" }, h("span", { class: "label" }, "Location"), place.el),
      mapArea,
      missing
        ? h(
            "div",
            { class: "stack" },
            h("p", { class: "small muted", style: { margin: 0 } }, `${here} of ${count} are listed in the receiving location.`),
            h("label", { class: "check-line" }, addMissing, h("span", {}, `Add the other ${missing} to stock. Clear this if they were already added.`)),
          )
        : null,
    ),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Mark as homed",
        primary: true,
        run: (m) =>
          saveFrom(m, async () => {
            const adding = here + (missing && addMissing.checked ? missing : 0);
            const to = place.value;
            if (adding && !to) throw new Error("Select a location.");
            if (adding && to === receiving) throw new Error("Select a location other than the receiving location.");
            await saveHomed(order, adding ? homeChanges(order, part, to, adding) : []);
            toast(adding ? `Moved to ${locationTitle(getLocation(to))}.` : "Order marked as homed.");
          }),
      },
    ],
  });
  showMap();
}

function homeChanges(order, part, to, count) {
  const changes = leaveReceiving(order, part);
  if (trackBy(part) === "Level") {
    const row = stockAt(to).find((s) => s.PartID === part.PartID);
    if (!row) changes.push({ tab: "Stock", action: "add", values: { StockID: newId(), PartID: part.PartID, LocationID: to, Level: "Plenty" } });
    else if (row.Level !== "Plenty") changes.push({ tab: "Stock", action: "update", id: row.StockID, values: { Level: "Plenty" } });
  } else {
    changes.push(...stockChange(part.PartID, to, count));
  }
  if (!getLocation(part["Home location"]) && can("Parts")) changes.push({ tab: "Parts", action: "update", id: part.PartID, values: { "Home location": to } });
  return changes;
}

/** Homing something the inventory doesn't have yet. Not everything belongs in it. */
function homeUnknown(order) {
  const finder = partFinder(
    (part) => {
      modal.close();
      openHome(order, part);
    },
    { placeholder: "Name, part number or ID" },
  );
  const modal = openModal({
    title: "Home part",
    content: h(
      "div",
      { class: "stack" },
      h("div", {}, h("strong", {}, order.Item), h("div", { class: "small muted" }, `Quantity: ${orderCount(order)}`)),
      h("p", { style: { margin: 0 } }, "This item is not linked to a part in the inventory. Select the part, or add it."),
      finder,
      h(
        "button",
        {
          type: "button",
          class: "button button-primary button-small",
          style: { "justify-self": "start" },
          onclick: () => (modal.close(), navigate(`/add?${new URLSearchParams({ order: order.row, item: order.Item })}`)),
        },
        icon("plus"),
        "Add to inventory",
      ),
    ),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Mark as homed only",
        run: (m) =>
          saveFrom(m, async () => {
            await saveHomed(order, []);
            toast("Order marked as homed.");
          }),
      },
    ],
  });
}

/** What the add-a-part form can start with, from an order. */
export function partFromOrder(order) {
  const { name, packSize: size } = splitPack(order.Item);
  return {
    Name: name,
    "Pack size": Number(order["qty/box"]) > 1 ? Number(order["qty/box"]) : size,
    Link: safeLink(order[LINK]) || "",
    Vendor: order.vendor || "",
    "Vendor part number": String(order["part number"] || "").length > 3 ? String(order["part number"]) : "",
    "Unit price": order["purchase unit price"] ?? "",
  };
}
