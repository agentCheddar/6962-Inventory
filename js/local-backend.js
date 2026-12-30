/**
 * The prototype backend. It answers exactly like apps-script/Code.gs, but
 * keeps the data in this browser's localStorage, starting from the sample
 * data in js/sample-data.js. Nothing leaves the browser.
 *
 * If you change a rule in Code.gs (who can edit what, which columns the
 * server fills in), change it here too so the prototype keeps telling the
 * truth.
 */
import { SAMPLE } from "./sample-data.js";
import { CANCELLED, FAB_STATUSES, missingFile } from "./fab-status.js";

const STORAGE_KEY = "antares-inventory-prototype-v1";

/* ---- Rules: keep in step with Code.gs ---------------------------------- */

const ALL_TABS = ["Parts", "Locations", "Stock", "Fab Queue", "Pack List", "Pit Kit", "Events", "Part Types", "Users", "Subsystems", "BOM"];

/** Which tabs each role can change. */
const ROLES = {
  Member: ["Parts", "Stock", "Fab Queue", "Pack List", "BOM", "Locations"],
  Lead: ["Parts", "Stock", "Fab Queue", "Pack List", "BOM", "Locations", "Events", "Pit Kit", "Part Types", "Subsystems"],
  Mentor: ALL_TABS,
  Admin: ALL_TABS,
};

/** What a Member can't change on a location: see LOCATION_LEAD_COLUMNS in Code.gs. */
const LOCATION_LEAD_COLUMNS = ["Archived", "Layout W", "Layout H", "Vertical label"];

/** Tabs where a row can be deleted. Everything else is archived instead. */
const DELETABLE = ["Stock", "Pack List", "Pit Kit", "Parts", "Locations", "Subsystems", "BOM"];

/** Tabs whose IDs are 8-character codes (the rest use a name or email). */
const CODE_ID_TABS = ["Parts", "Locations", "Stock", "Fab Queue", "Pack List", "Subsystems", "BOM"];

const NUMBER_COLUMNS = ["Quantity", "Unit price", "Pack size", "Reorder at", "Teeth", "Layout X", "Layout Y", "Layout W", "Layout H", "Order", "Moved"];

/** What each role can do with orders: see ORDER_ROLES in Code.gs. */
const ORDER_ROLES = {
  Member: ["Orders"],
  Lead: ["Orders", "Order status"],
  Mentor: ["Orders", "Order status"],
  Admin: ["Orders", "Order status"],
};

/** The order sheet's columns, the same lists as in Code.gs. */
const ORDER_REQUEST_COLUMNS = ["Item", "Specs", "qty", "qty/box", "purchase unit price", "vendor", "link (URL to specific item required)", "AIM Link (If Applicable)", "part number", "Notes", "Subsystem", "Desired Delivery Date", "Priority"];
const ORDER_STATUS_COLUMNS = ["Status", "Order Note", "Order Number", "Expected Delivery", "Tracking"];
const ORDER_NUMBERS = ["qty", "qty/box", "purchase unit price"];
const ORDER_IDENTITY = ["Item", "Specs", "part number", "link (URL to specific item required)", "Request Person", "Request Date"];

/** Columns only the server writes. */
const STAMPS = ["Created on", "Created by", "Updated on", "Updated by"];

/* ------------------------------------------------------------------------ */

let db = readDb();

// Another tab changed the sample data. Two tabs act like two people.
window.addEventListener("storage", (event) => {
  if (event.key === STORAGE_KEY || event.key === null) db = readDb();
});

function readDb() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return withNewTabs(JSON.parse(raw));
  } catch {
    // Unreadable storage: start again from the sample.
  }
  return structuredClone(SAMPLE);
}

/** Data saved in this browser before a tab, column or dropdown was added gets it too. */
function withNewTabs(saved) {
  for (const tab of ALL_TABS) {
    if (saved.headers[tab]) {
      for (const header of SAMPLE.headers[tab]) if (!saved.headers[tab].includes(header)) saved.headers[tab].push(header);
      continue;
    }
    saved.headers[tab] = structuredClone(SAMPLE.headers[tab]);
    saved.tables[tab] = structuredClone(SAMPLE.tables[tab]);
  }
  // Added with the Labels page: what each location's label last said.
  for (const row of saved.tables.Locations) row["Printed label"] ??= SAMPLE.tables.Locations.find((l) => l.LocationID === row.LocationID)?.["Printed label"] ?? "";
  saved.orders ||= structuredClone(SAMPLE.orders);
  saved.lists = { ...structuredClone(SAMPLE.lists), ...saved.lists };
  // The fab statuses used before "CAD in progress" and the rest.
  if (saved.lists["Fab status"].includes("Needs files")) {
    saved.lists["Fab status"] = structuredClone(SAMPLE.lists["Fab status"]);
    const now = { "Needs files": "CAD in progress", Ready: "CAD done", "In progress": "CAD done", Done: "Fabricated" };
    for (const row of saved.tables["Fab Queue"]) row.Status = now[row.Status] || row.Status;
  }
  // Added with receiving. Its location comes with it.
  const receiving = "Receiving location ID";
  if (saved.settings[receiving] === undefined) {
    saved.settings[receiving] = SAMPLE.settings[receiving];
    saved.lists["Order status"] = structuredClone(SAMPLE.lists["Order status"]);
    saved.tables.Locations.push(structuredClone(SAMPLE.tables.Locations.find((l) => l.LocationID === SAMPLE.settings[receiving])));
  }
  return saved;
}

function writeDb(next) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    throw fail("storage", "This browser's storage is full. Use “Reset sample data” at the top of the page.");
  }
  db = next;
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export async function handle(request) {
  // A short pause, so the prototype shows the app's loading states.
  await new Promise((resolve) => setTimeout(resolve, 150));
  try {
    if (request.action === "reset") {
      localStorage.removeItem(STORAGE_KEY);
      db = structuredClone(SAMPLE);
      return { ok: true };
    }
    const user = authenticate(request.token, request.action);
    const action = ACTIONS[request.action];
    if (!action) throw fail("error", `Unknown action “${request.action}”.`);
    return { ok: true, ...(await action(request, user)) };
  } catch (error) {
    return { ok: false, code: error.code || "error", error: error.message };
  }
}

/**
 * The prototype's passcode. It isn't a secret: the sign-in screen shows it.
 * The real one is the TEAM_PASSCODE setting in Apps Script, never in this repo.
 */
export const PROTOTYPE_PASSCODE = "sample";

/**
 * Same as Code.gs: the token is {"passcode", "person"} (an email on the
 * Users tab) or {"passcode", "guest"} (a typed name, who gets Member).
 * A plain email is also accepted, as a stand-in for Google sign-in.
 */
function authenticate(token, action) {
  if (!token) throw fail("signin", "Sign in to continue.");
  if (String(token).startsWith("{")) {
    let details;
    try {
      details = JSON.parse(token);
    } catch {
      throw fail("signin", "Sign in again.");
    }
    if (String(details.passcode || "").trim() !== PROTOTYPE_PASSCODE) throw fail("signin", "Incorrect passcode.");
    if (action === "people") return { email: "", name: "", role: "" };
    const guest = String(details.guest || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (guest) return { email: "", name: guest, role: "Member" };
    return userFromUsersTab(String(details.person || ""), "Select your name again.");
  }
  return userFromUsersTab(String(token), "This user is not on the Users tab.");
}

function userFromUsersTab(emailText, missing) {
  const email = emailText.trim().toLowerCase();
  const row = email && db.tables.Users.find((u) => u.Email.toLowerCase() === email);
  if (!row) throw fail("signin", missing);
  if (row.Active !== "Yes") throw fail("not-allowed", `${row.Name || email} is inactive on the Users tab.`);
  return { email, name: row.Name || email, role: ROLES[row.Role] ? row.Role : "Member" };
}

function canEdit(user, tab) {
  return (ROLES[user.role] || []).includes(tab);
}

const ACTIONS = {
  /** The names to pick from when signing in with the team passcode. */
  people() {
    return {
      people: db.tables.Users.filter((u) => u.Active === "Yes" && u.Email).map((u) => ({
        email: u.Email.toLowerCase(),
        name: u.Name || u.Email,
        role: ROLES[u.Role] ? u.Role : "Member",
      })),
    };
  },

  load(request, user) {
    const tables = {};
    for (const tab of ALL_TABS) {
      if (tab === "Users" && !canEdit(user, "Users")) continue;
      // A copy, like the real server's answer: the app changes its own rows
      // before a save is answered, and that mustn't touch the saved data.
      tables[tab] = structuredClone(db.tables[tab]);
    }
    return {
      user: { ...user, canEdit: [...(ROLES[user.role] || []), ...(ORDER_ROLES[user.role] || []), "Photo search"] },
      tables,
      lists: db.lists,
      settings: db.settings,
    };
  },

  save(request, user) {
    // Work on a copy so a failed change leaves nothing half-done.
    const next = structuredClone(db);
    const records = saveInto(next, request.changes || [], user);
    writeDb(next);
    return structuredClone({ records });
  },

  orders() {
    // The row numbers match a sheet with its headers in row 1. There's no
    // real sheet to open, so url is blank.
    return { orders: db.orders.map((order, i) => withTotals({ ...order, row: i + 2 })), url: "", tab: "Sample orders" };
  },

  /** Add, change or remove orders: saveOrders_ in Code.gs has the same rules. */
  saveOrders(request, user) {
    const changes = request.changes || [];
    if (!changes.length) throw fail("error", "No changes to save.");
    const next = structuredClone(db);
    const buys = ORDER_ROLES[user.role].includes("Order status");
    const today = todayText();
    const added = [];
    const removed = new Set();
    for (const change of changes) {
      if (change.action === "add") {
        const values = orderValues(change.values, {}, buys);
        if (!values.Item) throw fail("error", "The order needs a name.");
        if (!(values.qty > 0)) throw fail("error", "Enter a quantity.");
        added.push({ ...values, "Request Person": user.name, "Request Date": today });
        continue;
      }
      const order = findOrder(db.orders, change);
      const target = next.orders[db.orders.indexOf(order)];
      if (change.action === "delete") {
        if (!isWaiting(order.Status)) throw fail("in-use", `“${order.Item}” has been ordered and cannot be removed.`);
        if (!buys && sameKey(order["Request Person"], user.name) === false) throw fail("forbidden", "Only the requester, a lead or a mentor can remove this request.");
        removed.add(target);
      } else {
        const values = orderValues(change.values, order, buys);
        Object.assign(target, values, "Status" in values ? { "Status Date": today } : {});
      }
    }
    next.orders = [...next.orders.filter((order) => !removed.has(order)), ...added];
    // Parts that move at the same time: into Receiving, or out of it.
    const records = saveInto(next, request.inventory || [], user);
    writeDb(next);
    return structuredClone({ ...ACTIONS.orders(), records });
  },

  uploadPhoto(request) {
    const dataUrl = String(request.dataUrl || "");
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl)) throw fail("error", "This file is not a photo.");
    // The prototype keeps the (already shrunk) photo itself in place of a
    // Drive link.
    return { url: dataUrl };
  },

  /**
   * The prototype has no AI service to ask, so it answers with a few sample
   * parts, whatever the photo shows. `sample` makes the page say so.
   */
  async searchPhoto(request) {
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(String(request.dataUrl || ""))) throw fail("error", "This file is not a photo.");
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const parts = db.tables.Parts.filter((p) => p.Archived !== "Yes" && p.Photo);
    const type = parts.find((p) => parts.filter((other) => other.Type === p.Type).length > 1)?.Type;
    const ids = [...parts.filter((p) => p.Type === type), ...parts.filter((p) => p.Type !== type)].map((p) => p.PartID);
    return { ids: ids.slice(0, 6), sample: true };
  },

  uploadStep(request) {
    if (!/\.(step|stp)$/i.test(String(request.name || ""))) throw fail("error", "This is not a STEP file. The name must end in .step or .stp.");
    const data = String(request.data || "");
    if (!atob(data.slice(0, 268)).includes("ISO-10303-21")) throw fail("error", "This is not a valid STEP file. Export it again as STEP.");
    // The prototype keeps the file itself in place of a Drive link, and a
    // browser only has room for small ones.
    if (data.length > 700000) throw fail("storage", "The prototype accepts STEP files up to 500 KB. The live app accepts up to 25 MB.");
    return { url: `data:application/step;base64,${data}` };
  },

  uploadCam(request) {
    const name = String(request.name || "");
    if (!/\.(sbp|gcode)$/i.test(name)) throw fail("error", "This is not a CAM file. The name must end in .sbp or .gcode.");
    const data = String(request.data || "");
    if (!data) throw fail("error", "The file is empty. Export it again.");
    if (data.length > 700000) throw fail("storage", "The prototype accepts CAM files up to 500 KB. The live app accepts up to 25 MB.");
    return { url: `data:text/plain;name=${encodeURIComponent(name.replace(/[^\w .()-]+/g, " ").trim())};base64,${data}` };
  },

  async fetchPage(request) {
    const devServerMissing = fail(
      "vendor",
      "Looking up vendor links needs the dev server. Start the prototype with: python3 dev-server.py",
    );
    let response;
    try {
      response = await fetch(`api/fetch?url=${encodeURIComponent(request.url || "")}`);
    } catch {
      throw devServerMissing;
    }
    if (!response.ok && response.status !== 400) throw devServerMissing;
    let data;
    try {
      data = await response.json();
    } catch {
      throw devServerMissing;
    }
    if (data.error) throw fail("vendor", data.error);
    return { status: data.status, text: data.text };
  },
};

/** Make a list of changes to a copy of the data. Returns the rows they touched. */
function saveInto(next, changes, user) {
  const now = new Date().toISOString();
  const records = [];

  for (const change of changes) {
    const { tab } = change;
    const headers = next.headers[tab];
    if (!headers) throw fail("error", `There is no tab called “${tab}”.`);
    if (!canEdit(user, tab)) throw fail("forbidden", `A ${user.role} cannot change ${tab}. Contact a lead or mentor.`);
    const keyColumn = headers[0];
    const rows = next.tables[tab];
    const values = change.values || {};

    if (change.action === "add") {
      let key = normaliseKey(tab, values[keyColumn] ?? change.id ?? "");
      if (!key) key = uniqueId(rows, keyColumn);
      if (CODE_ID_TABS.includes(tab) && !/^[0-9a-f]{8}$/.test(key)) throw fail("error", `“${key}” is not an 8-character ID.`);
      if (rows.some((r) => sameKey(r[keyColumn], key))) throw fail("exists", `${tab} already has “${key}”.`);
      checkRules(tab, null, values, user);
      const row = Object.fromEntries(headers.map((h) => [h, ""]));
      assign(row, values, headers, keyColumn);
      row[keyColumn] = key;
      stamp(row, headers, user, now, true);
      rows.push(row);
      records.push({ tab, record: row });
    } else if (change.action === "update") {
      const row = rows.find((r) => sameKey(r[keyColumn], change.id));
      if (!row) throw fail("missing", `${tab} has no row “${change.id}”. It may have been deleted. Reload the page.`);
      checkExpected(row, change.expect);
      checkRules(tab, row, values, user);
      assign(row, values, headers, keyColumn);
      stamp(row, headers, user, now, false);
      records.push({ tab, record: row });
    } else if (change.action === "delete") {
      if (!DELETABLE.includes(tab)) throw fail("forbidden", `Rows on ${tab} are archived, not deleted.`);
      if (tab === "Locations" && user.role === "Member") throw fail("forbidden", "Only a lead or mentor can delete a location.");
      const inUse = stillUsed(next, tab, change.id);
      if (inUse) throw fail("in-use", inUse);
      const index = rows.findIndex((r) => sameKey(r[keyColumn], change.id));
      if (index >= 0) {
        checkExpected(rows[index], change.expect);
        rows.splice(index, 1);
      }
      records.push({ tab, deleted: change.id });
    } else {
      throw fail("error", `Unknown change “${change.action}”.`);
    }
  }
  return records;
}

/* ---- Orders: keep in step with Code.gs ---------------------------------- */

function todayText() {
  const now = new Date();
  return new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** The order sheet works these out with formulas. */
function withTotals(order) {
  const boxes = order.qty && order["qty/box"] ? Math.ceil(order.qty / order["qty/box"]) : "";
  const subtotal = boxes && order["purchase unit price"] ? boxes * order["purchase unit price"] : "";
  const extra = subtotal === "" ? "" : subtotal * 0.25;
  return { ...order, "box order": boxes, subtotal, "Tax & shipping Estimate": extra, "Estimated Total": subtotal === "" ? "" : subtotal + extra };
}

function isWaiting(status) {
  return ["", "requested", "out of stock"].includes(String(status || "").trim().toLowerCase());
}

function findOrder(orders, { row, action, expect = {}, values = {} }) {
  const same = (order, header) => String(order[header] ?? "") === String(expect[header] ?? "");
  const matches = (order) => order && ORDER_IDENTITY.every((header) => same(order, header));
  const changed = fail("changed", "This order was changed by someone else. Review it and try again.");
  let order = orders[Number(row) - 2];
  if (!matches(order)) {
    const found = orders.filter(matches);
    if (!expect.Item || found.length !== 1) throw changed;
    order = found[0];
  }
  const columns = action === "delete" ? ["Status"] : [...Object.keys(values), "Status"];
  if (!columns.every((header) => same(order, header))) throw changed;
  return order;
}

/** The values that really change, checked and tidied. */
function orderValues(values = {}, order, buys) {
  const out = {};
  for (const [header, raw] of Object.entries(values)) {
    const isRequest = ORDER_REQUEST_COLUMNS.includes(header);
    if (!isRequest && !ORDER_STATUS_COLUMNS.includes(header)) throw fail("error", `The app cannot change “${header}” on the order sheet.`);
    let value = String(raw ?? "").trim();
    if (value && ORDER_NUMBERS.includes(header)) {
      if (!(Number(value) >= 0)) throw fail("error", `“${value}” is not a number.`);
      value = Number(value);
    } else if (value && /link/i.test(header) && !/^https?:\/\/\S+$/i.test(value)) {
      throw fail("error", "The link must start with https://");
    }
    if (String(order[header] ?? "") === String(value)) continue;
    const homing = header === "Status" && value === "homed" && String(order.Status || "").trim().toLowerCase() === "received";
    if (homing) {
      out[header] = value;
      continue;
    }
    if (!buys && !isRequest) throw fail("forbidden", "Only a lead or mentor can change this field.");
    if (!buys && !isWaiting(order.Status)) throw fail("forbidden", "This item has been ordered. Only a lead or mentor can change it.");
    out[header] = value;
  }
  return out;
}

/** Stop if a row isn't how the person saw it (checkExpected_ in Code.gs). */
function checkExpected(row, expect) {
  for (const [column, value] of Object.entries(expect || {})) {
    if (String(row[column] ?? "") !== String(coerce(column, value))) throw fail("changed", "This part was changed by someone else. Review it and try again.");
  }
}

/** Extra rules beyond "which tabs can this role change". */
function checkRules(tab, row, values, user) {
  if (tab === "Fab Queue") checkFab(row, values);
  if (tab === "Locations" && row && user.role === "Member") {
    for (const column of LOCATION_LEAD_COLUMNS) {
      if (values[column] === undefined) continue;
      // Moving a location somewhere else also resets the size it's drawn at.
      if (column !== "Archived" && values.Parent !== undefined) continue;
      if (String(row[column] ?? "") !== String(values[column])) throw fail("forbidden", "Only a lead or mentor can hide a location or change the floor plan.");
    }
  }
  if (tab !== "Users") return;
  if (values.Role !== undefined && !ROLES[values.Role]) throw fail("error", `“${values.Role}” is not a role.`);
  const email = String(row ? row.Email : values.Email || "").trim().toLowerCase();
  if (email === user.email) {
    const losesAccess = (values.Active !== undefined && values.Active !== "Yes") || (values.Role !== undefined && !ROLES[values.Role].includes("Users"));
    if (losesAccess) throw fail("forbidden", "You cannot remove your own access. Contact another mentor.");
  }
}

/** From "CAD done" on, a fab request needs its STEP file (checkFab_ in Code.gs). */
function checkFab(row, values) {
  const now = { ...row, ...values };
  if (values.Status !== undefined && ![...FAB_STATUSES, CANCELLED].includes(values.Status)) throw fail("error", `“${values.Status}” is not a fab status.`);
  if (values.Status === undefined && values["Files link"] === undefined) return;
  const missing = missingFile(now.Status, now["Files link"]);
  if (missing) throw fail("error", missing);
}

function normaliseKey(tab, key) {
  const text = String(key || "").trim();
  return tab === "Users" ? text.toLowerCase() : text;
}

function sameKey(a, b) {
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

function uniqueId(rows, keyColumn) {
  const taken = new Set(rows.map((r) => r[keyColumn]));
  let id;
  do {
    id = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("");
  } while (taken.has(id));
  return id;
}

/** Why a part or location can't be deleted yet, or "" (stillUsed_ in Code.gs). */
function stillUsed(db, tab, id) {
  const uses = (other, column) => db.tables[other].some((row) => sameKey(row[column], id) && row.Archived !== "Yes");
  if (tab === "Parts" && uses("BOM", "PartID")) return "This part is reserved for a subsystem. Remove it from the bill of materials first.";
  if (tab === "Locations" && uses("Subsystems", "Location")) return "A subsystem uses this location. Change the subsystem location first.";
  if (tab === "Subsystems" && uses("BOM", "SubsystemID")) return "Remove the parts from this subsystem's list first.";
  if (tab === "Parts" && uses("Stock", "PartID")) return "Remove this part from its locations first.";
  if (tab === "Locations" && uses("Locations", "Parent")) return "This location contains other locations. Move them first.";
  if (tab === "Locations" && uses("Stock", "LocationID")) return "Move the parts to another location first.";
  return "";
}

function assign(row, values, headers, keyColumn) {
  for (const [column, value] of Object.entries(values)) {
    if (column === keyColumn || !headers.includes(column) || STAMPS.includes(column)) continue;
    row[column] = coerce(column, value);
  }
}

function coerce(column, value) {
  if (value === null || value === undefined) return "";
  if (NUMBER_COLUMNS.includes(column)) {
    if (value === "") return "";
    const n = Number(value);
    return Number.isFinite(n) ? n : String(value).trim();
  }
  return typeof value === "string" ? value.trim() : value;
}

function stamp(row, headers, user, now, isNew) {
  const set = (column, value) => {
    if (headers.includes(column)) row[column] = value;
  };
  if (isNew) {
    set("Created on", now);
    set("Created by", user.name);
    if (headers.includes("Requested on") && !row["Requested on"]) row["Requested on"] = now;
    if (headers.includes("Requested by") && !row["Requested by"]) row["Requested by"] = user.name;
  }
  set("Updated on", now);
  set("Updated by", user.name);
}
