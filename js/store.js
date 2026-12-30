/**
 * The app's copy of the sheet, plus quick lookups ("which bins are on this
 * shelf", "where is this part") so pages don't search every row each time.
 *
 * Column names here match the headers on the sheet exactly. If a header is
 * renamed on the sheet, search this folder for the old name.
 */
import { call, COPY_KEY, getToken } from "./api.js";
import { collator, toast } from "./ui.js";

export const store = {
  user: null,
  tables: {},
  lists: {},
  settings: {},
};

/** The ID column of each tab: always its first column. */
export const KEYS = {
  Parts: "PartID",
  Locations: "LocationID",
  Stock: "StockID",
  "Fab Queue": "FabID",
  "Pack List": "PackID",
  "Pit Kit": "PartID",
  Events: "Event",
  "Part Types": "Type",
  Users: "Email",
  Subsystems: "SubsystemID",
  BOM: "BOMID",
};

/** The spec columns on Parts. Part Types says which ones each type uses. */
export const SPEC_FIELDS = [
  "Style",
  "Teeth",
  "Pitch / profile",
  "Bore",
  "Thread",
  "Inner diameter",
  "Outer diameter",
  "Width",
  "Length",
  "Cross section",
  "Gauge",
  "Hardness",
  "Material",
];

/** Spec columns whose choices live on the Lists tab. */
export const SPEC_LISTS = ["Pitch / profile", "Bore", "Thread", "Material", "Gauge", "Hardness"];

export const LEVELS = ["Plenty", "Low", "Out"];

const index = {
  parts: new Map(),
  locations: new Map(),
  children: new Map(),
  stockByPart: new Map(),
  stockByLocation: new Map(),
  types: new Map(),
  subsystems: new Map(),
  bomByPart: new Map(),
};

export async function loadAll() {
  const data = await call("load");
  use(data);
  keepCopy(data);
  savesStarted += 1; // a copy fetched before this one is out of date now
  return data;
}

/**
 * Show the copy saved on this device last time, if there is one, so the app
 * opens at once instead of waiting a few seconds for the sheet. Returns
 * true if it did. Call updateAtStart() (js/updates.js) straight after.
 */
export function loadSavedCopy() {
  let data;
  try {
    data = JSON.parse(localStorage.getItem(COPY_KEY) || "null");
  } catch {
    data = null;
  }
  if (!data?.user || !data?.tables) return false;
  use(data);
  return true;
}

/**
 * Get the sheet's copy without showing it yet. isNew says whether it differs
 * from what the app has. A copy asked for before a save was finished may be
 * missing that save, so it waits for the saves and asks again if there was
 * another (three times in all, then it gives up and answers null).
 */
export async function fetchLatest() {
  const token = getToken();
  for (let attempt = 0; attempt < 3; attempt++) {
    await savesDone();
    const savesBefore = savesStarted;
    const data = await call("load");
    if (getToken() !== token) return null; // someone else has signed in
    if (savesStarted !== savesBefore) continue;
    keepCopy(data);
    return { data, savesBefore, isNew: contents(data) !== contents(store) };
  }
  return null;
}

/**
 * Swap in a copy from fetchLatest(). Answers false, and changes nothing, if
 * something was saved since: that copy doesn't have it.
 */
export function showLatest({ data, savesBefore }) {
  if (savesStarted !== savesBefore) return false;
  use(data);
  return true;
}

/**
 * Everything in a copy as one piece of text, to tell if two are the same.
 * The order of the rows, blank cells, and who changed a row and when don't
 * count, because those can differ when nothing really has. Times are compared
 * to the minute: the sheet can give one back a moment off.
 */
const TO_THE_MINUTE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d):[\d.]+Z$/;

function contents({ user, tables, lists, settings }) {
  const rowText = (row) =>
    JSON.stringify(
      Object.keys(row)
        .filter((column) => !STAMPS.includes(column) && String(row[column] ?? "") !== "")
        .sort()
        .map((column) => [column, String(row[column]).replace(TO_THE_MINUTE, "$1")]),
    );
  const tabs = Object.keys(tables)
    .filter((tab) => tables[tab].length)
    .sort()
    .map((tab) => [tab, tables[tab].map(rowText).sort()]);
  return JSON.stringify([user, tabs, lists, settings]);
}

function use(data) {
  store.user = data.user;
  store.tables = data.tables;
  store.lists = data.lists || {};
  store.settings = data.settings || {};
  reindex();
}

function copyText({ user, tables, lists, settings }) {
  return JSON.stringify({ user, tables, lists, settings });
}

function keepCopy(data) {
  try {
    localStorage.setItem(COPY_KEY, copyText(data));
  } catch {
    // The device is out of room: next time just waits for the sheet.
  }
}

function rows(tab) {
  return store.tables[tab] || (store.tables[tab] = []);
}

function reindex() {
  index.parts = new Map(rows("Parts").map((p) => [p.PartID, p]));
  index.locations = new Map(rows("Locations").map((l) => [l.LocationID, l]));
  index.types = new Map(rows("Part Types").map((t) => [t.Type, t]));

  index.children = new Map();
  for (const loc of rows("Locations")) {
    if (loc.Archived === "Yes") continue;
    const parent = loc.Parent || "";
    if (!index.children.has(parent)) index.children.set(parent, []);
    index.children.get(parent).push(loc);
  }
  for (const list of index.children.values()) list.sort(compareLocations);

  index.stockByPart = new Map();
  index.stockByLocation = new Map();
  for (const s of rows("Stock")) {
    push(index.stockByPart, s.PartID, s);
    push(index.stockByLocation, s.LocationID, s);
  }

  // Not rows(): an older server doesn't send these two tabs.
  index.subsystems = new Map((store.tables.Subsystems || []).map((s) => [s.SubsystemID, s]));
  index.bomByPart = new Map();
  for (const b of store.tables.BOM || []) push(index.bomByPart, b.PartID, b);
}

function push(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

/** Merge rows the backend sent back after a save. */
export function applyRecords(records) {
  for (const { tab, record, deleted } of records) {
    const key = KEYS[tab];
    const list = rows(tab);
    const id = deleted ?? record[key];
    const at = findRow(tab, id);
    if (deleted !== undefined) {
      if (at >= 0) list.splice(at, 1);
    } else if (at >= 0) {
      list[at] = record;
    } else {
      list.push(record);
    }
  }
  reindex();
}

function findRow(tab, id) {
  const key = KEYS[tab];
  const wanted = String(id ?? "").trim().toLowerCase();
  return rows(tab).findIndex((r) => String(r[key]).trim().toLowerCase() === wanted);
}

/* ------------------------------------------------------------------------ */
/* Saving                                                                    */
/* ------------------------------------------------------------------------ */

/*
 * Saving to the sheet takes a few seconds (Google's servers are slow), so the
 * app doesn't wait for it. save() changes the app's copy straight away and
 * returns; the change goes to the sheet in the background, one save at a
 * time, in the order they were made. The "Saving" badge shows while any are
 * on their way.
 *
 * If the sheet turns a save down, the app says why and reloads everything
 * from the sheet, so the screen never keeps showing something that isn't
 * true.
 */

let queue = Promise.resolve();
const listeners = new Set();
let pending = 0;
/** How many saves have started, so fetchLatest() can tell it missed one. */
let savesStarted = 0;
let failed = false;

/** Rows with a save still on its way: "Tab|id" → how many saves. */
const inFlight = new Map();

/** Called with true/false as saves start and finish. */
export function onSaving(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Resolves once every save has reached the sheet. */
function savesDone() {
  return new Promise((resolve) => {
    if (!pending) return resolve();
    const stop = onSaving((busy) => {
      if (busy) return;
      stop();
      resolve();
    });
  });
}

function setPending(delta) {
  pending += delta;
  for (const fn of listeners) fn(pending > 0);
  if (pending === 0 && failed) reloadAfterFailure();
}

// Closing the tab while a change is still on its way would lose it.
window.addEventListener("beforeunload", (event) => {
  if (pending > 0) {
    event.preventDefault();
    event.returnValue = "";
  }
});

/** Numbers stay numbers, ticks become "Yes", the rest is trimmed text. */
const NUMBER_COLUMNS = ["Quantity", "Unit price", "Pack size", "Reorder at", "Teeth", "Layout X", "Layout Y", "Layout W", "Layout H", "Order", "Moved"];
const STAMPS = ["Created on", "Created by", "Updated on", "Updated by"];

function localValue(column, value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "";
  if (NUMBER_COLUMNS.includes(column)) {
    if (value === "") return "";
    const n = Number(value);
    return Number.isFinite(n) ? n : String(value).trim();
  }
  return String(value).trim();
}

function copyValues(row, values) {
  for (const [column, value] of Object.entries(values || {})) {
    if (STAMPS.includes(column) || /\(auto\)\s*$/.test(column)) continue;
    row[column] = localValue(column, value);
  }
}

/**
 * Check what the app can check itself, so a mistake shows straight away
 * (the server checks again; this is only to answer quickly).
 */
function checkLocally(changes) {
  const adding = new Set();
  const offTheList = new Set(changes.filter((c) => c.tab === "BOM" && c.action === "delete").map((c) => c.id));
  for (const change of changes) {
    const { tab } = change;
    if (!can(tab)) throw new Error(`A ${store.user?.role || "Member"} cannot change ${tab}. Contact a lead or mentor.`);
    if (change.action === "add") {
      const id = String(change.values?.[KEYS[tab]] ?? change.id ?? "").trim();
      if (!id) throw new Error(`Saving to ${tab} needs its ${KEYS[tab]}.`);
      const lower = `${tab}|${id.toLowerCase()}`;
      if (findRow(tab, id) >= 0 || adding.has(lower)) throw new Error(`${tab} already has “${id}”.`);
      adding.add(lower);
    } else if (change.action === "update") {
      if (findRow(tab, change.id) < 0) throw new Error(`${tab} has no row “${change.id}”. It may have been deleted. Reload the page.`);
    } else if (change.action === "delete") {
      // The same rules as stillUsed_ in Code.gs, for the bill of materials.
      const bom = (store.tables.BOM || []).filter((b) => !offTheList.has(b.BOMID));
      if (tab === "Parts" && bom.some((b) => b.PartID === change.id)) throw new Error(`${getPart(change.id)?.Name || "A part"} is reserved for a subsystem. Remove it from the bill of materials first.`);
      if (tab === "Subsystems" && bom.some((b) => b.SubsystemID === change.id)) throw new Error("Remove the parts from this subsystem's list first.");
      if (tab === "Locations" && subsystems().some((s) => s.Location === change.id)) throw new Error("A subsystem uses this location. Change the subsystem location first.");
    }
  }
}

/** Make the changes to the app's copy. Returns the rows they touched. */
function applyLocally(changes) {
  const now = new Date().toISOString();
  const who = store.user?.name || store.user?.email || "";
  const records = [];
  for (const change of changes) {
    const { tab } = change;
    const key = KEYS[tab];
    const list = rows(tab);
    if (change.action === "add") {
      const id = String(change.values?.[key] ?? change.id).trim();
      const row = { [key]: tab === "Users" ? id.toLowerCase() : id };
      copyValues(row, change.values);
      Object.assign(row, { "Created on": now, "Created by": who, "Updated on": now, "Updated by": who });
      list.push(row);
      records.push({ tab, record: row });
    } else if (change.action === "update") {
      const at = findRow(tab, change.id);
      const row = { ...list[at] };
      copyValues(row, change.values);
      Object.assign(row, { "Updated on": now, "Updated by": who });
      list[at] = row;
      records.push({ tab, record: row });
    } else if (change.action === "delete") {
      const at = findRow(tab, change.id);
      if (at >= 0) list.splice(at, 1);
      records.push({ tab, deleted: change.id });
    }
  }
  reindex();
  return records;
}

function rowKeys(changes) {
  return changes.map((c) => `${c.tab}|${String(c.action === "add" ? c.values?.[KEYS[c.tab]] ?? c.id : c.id).trim().toLowerCase()}`);
}

function track(keys, delta) {
  for (const k of keys) {
    const n = (inFlight.get(k) || 0) + delta;
    if (n > 0) inFlight.set(k, n);
    else inFlight.delete(k);
  }
}

/**
 * Save a list of changes, in the order they were made:
 *   { tab: "Stock", action: "update", id: "1a2b3c4d", values: { Quantity: 4 } }
 * Add expect: { Quantity: 6 } to have the sheet turn it down if someone else
 * changed that number first.
 * Changes in one call succeed or fail together.
 *
 * The app's copy changes at once and this returns without waiting for the
 * sheet. It still throws straight away for mistakes the app can spot itself
 * (no permission, an ID that's already taken).
 */
export async function save(changes) {
  if (!changes.length) return [];
  checkLocally(changes);
  savesStarted += 1;
  const records = applyLocally(changes);
  const keys = rowKeys(changes);
  track(keys, 1);
  setPending(1);
  queue = queue.then(() => send(changes, keys)).finally(() => setPending(-1));
  return records;
}

async function send(changes, keys) {
  try {
    let response;
    try {
      response = await call("save", { changes });
    } catch (error) {
      // Someone else was saving at that moment: wait a little, try once more.
      if (error.code !== "busy") throw error;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      response = await call("save", { changes });
    }
    track(keys, -1);
    // Take the sheet's copy (it adds who and when), except for rows changed
    // again since: their newer save is still on its way.
    const fresh = response.records.filter(({ tab, record, deleted }) => !inFlight.has(`${tab}|${String(deleted ?? record[KEYS[tab]]).trim().toLowerCase()}`));
    if (fresh.length) applyRecords(fresh);
    // So a reload shows this change straight away, not last visit's copy.
    keepCopy(store);
  } catch (error) {
    track(keys, -1);
    failed = true;
    toast(`The change was not saved: ${error.message}`, { error: true, timeout: 9000 });
  }
}

/**
 * Save changes that go to the sheet along with something else (an order, say),
 * so both happen or neither does. sendIt() does the asking; the answer's
 * records are the rows that changed. Unlike save(), this waits for the sheet.
 */
export async function saveTogether(changes, sendIt) {
  checkLocally(changes);
  await queue; // anything still on its way goes first
  savesStarted += 1;
  setPending(1);
  try {
    const response = await sendIt();
    applyRecords(response.records || []);
    keepCopy(store);
    return response;
  } catch (error) {
    // Someone else changed something first: get the sheet's copy.
    if (error.code === "changed") failed = true;
    throw error;
  } finally {
    setPending(-1);
  }
}

/** After a save was turned down: show what the sheet really has. */
async function reloadAfterFailure() {
  failed = false;
  try {
    await loadAll();
    window.dispatchEvent(new Event("inventory:reloaded"));
  } catch {
    // The toast already explains the problem.
  }
}

/**
 * The same as save(): kept so pages that used to wait quietly still work.
 * Problems the app spots itself show as a message instead of an error.
 */
export async function saveQuietly(changes, { onFail } = {}) {
  try {
    return await save(changes);
  } catch (error) {
    toast(error.message, { error: true });
    if (onFail) onFail(error);
    return null;
  }
}

/* ------------------------------------------------------------------------ */
/* Permissions                                                               */
/* ------------------------------------------------------------------------ */

export function can(tab) {
  return Boolean(store.user?.canEdit?.includes(tab));
}

/**
 * Members can add, edit, move and swap locations. Deleting or hiding one, and
 * changing the floor plan, is for leads and mentors. The server checks too.
 */
export function canManageLocations() {
  return can("Locations") && store.user?.role !== "Member";
}

/* ------------------------------------------------------------------------ */
/* Parts                                                                     */
/* ------------------------------------------------------------------------ */

export function getPart(id) {
  return index.parts.get(id);
}

export function allParts({ archived = false } = {}) {
  return rows("Parts").filter((p) => archived || p.Archived !== "Yes");
}

export function partType(part) {
  return index.types.get(part?.Type) || null;
}

export function allTypes() {
  return rows("Part Types");
}

export function getType(name) {
  return index.types.get(name) || null;
}

/** The spec columns a type uses, in the order Part Types lists them. */
export function typeFields(typeName) {
  const type = index.types.get(typeName);
  if (!type) return [];
  return String(type.Fields || "")
    .split(",")
    .map((f) => f.trim())
    .filter((f) => SPEC_FIELDS.includes(f));
}

/** "Count" or "Level". Falls back to the type's default, then Count. */
export function trackBy(part) {
  return part["Track by"] || partType(part)?.["Track by default"] || "Count";
}

export function stockFor(partId) {
  const list = (index.stockByPart.get(partId) || []).filter((s) => s.LocationID);
  const part = getPart(partId);
  const home = part?.["Home location"];
  return list.slice().sort((a, b) => (b.LocationID === home) - (a.LocationID === home) || compareByPath(a.LocationID, b.LocationID));
}

/**
 * How much of a part there is:
 *   { kind: "count", total, free, reserved } or { kind: "level", level, reserved }
 * "reserved" is spoken for by subsystems, whether or not it has been moved to
 * them yet; "free" is what's left for anyone.
 */
export function stockSummary(part) {
  const list = index.stockByPart.get(part.PartID) || [];
  const reserved = bomForPart(part.PartID).reduce((sum, b) => sum + (Number(b.Quantity) || 0), 0);
  if (trackBy(part) === "Level") {
    // The best level anywhere: if one bin has plenty, the team has plenty.
    // What's already with a subsystem doesn't count.
    let best = list.length ? "Out" : "";
    for (const s of list) if (!setAside(s) && levelRank(s.Level) > levelRank(best)) best = s.Level;
    return { kind: "level", level: best, reserved };
  }
  const total = list.reduce((sum, s) => sum + (Number(s.Quantity) || 0), 0);
  const free = Math.max(0, looseCount(part.PartID) - bomForPart(part.PartID).reduce((sum, b) => sum + stillToMove(b), 0));
  return { kind: "count", total, free, reserved, places: list.length };
}

function levelRank(level) {
  return { Out: 0, Low: 1, Plenty: 2 }[level] ?? -1;
}

/** Running low: what's free is at or under "Reorder at", or a level of Low or Out. */
export function isLow(part) {
  const summary = stockSummary(part);
  if (summary.kind === "level") return summary.level === "Low" || summary.level === "Out";
  const reorder = Number(part["Reorder at"]);
  if (part["Reorder at"] === "" || part["Reorder at"] === undefined || Number.isNaN(reorder)) return false;
  return summary.free <= reorder;
}

/** Text to search a part by: names, numbers, specs and where it is. */
export function partHaystack(part) {
  const places = (index.stockByPart.get(part.PartID) || []).map((s) => locationPathText(s.LocationID));
  return [
    part.PartID,
    part.Name,
    part.Nickname,
    part.Type,
    partType(part)?.Group,
    part.Vendor,
    part["Vendor part number"],
    part["Mfr part number"],
    part["Team part number"],
    part.Barcode,
    part.Notes,
    ...SPEC_FIELDS.map((f) => part[f]),
    ...places,
  ]
    .filter((v) => v !== "" && v !== undefined && v !== null)
    .join(" ")
    .toLowerCase();
}

/** Every word in the query has to appear somewhere. */
export function matches(haystack, query) {
  const words = String(query || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  return words.every((word) => haystack.includes(word));
}

/* ------------------------------------------------------------------------ */
/* Locations                                                                 */
/* ------------------------------------------------------------------------ */

export function getLocation(id) {
  return index.locations.get(id);
}

export function allLocations({ archived = false } = {}) {
  return rows("Locations").filter((l) => archived || l.Archived !== "Yes");
}

export function childrenOf(id) {
  return index.children.get(id || "") || [];
}

export function hasChildren(id) {
  return childrenOf(id).length > 0;
}

/** Top level to this one: [Storeroom, Rack-B, Shelf-B-3, SB-30]. */
export function locationPath(id) {
  const path = [];
  const seen = new Set();
  let loc = index.locations.get(id);
  while (loc && !seen.has(loc.LocationID)) {
    seen.add(loc.LocationID);
    path.unshift(loc);
    loc = index.locations.get(loc.Parent);
  }
  return path;
}

/** "SB-30 Hex Hubs", "Rack-B", "Shelf-B-3". */
export function locationTitle(loc) {
  if (!loc) return "Unknown location";
  const label = String(loc.Label || "").trim();
  const name = String(loc.Name || "").trim();
  if (label && name && !name.toLowerCase().includes(label.toLowerCase())) return `${label} ${name}`;
  return name || label || loc.LocationID;
}

/** The short name drawn on a map: the label if it has one. */
export function locationShort(loc) {
  return String(loc?.Label || loc?.Name || "").trim();
}

export function locationPathText(id, separator = " › ") {
  return locationPath(id)
    .map((l) => locationTitle(l) + (l.Nickname ? ` (${l.Nickname})` : ""))
    .join(separator);
}

/** How a location shows what's inside it. */
export function childView(loc) {
  if (!loc) return "List";
  if (loc["Child view"]) return loc["Child view"];
  const byKind = {
    Room: "Floor plan",
    Area: "Floor plan",
    Rack: "Front view",
    Cart: "Front view",
    Case: "Front view",
    Bay: "Front view",
    Drawer: "Front view",
    Shelf: "Front view",
    Wall: "Front view",
    SPO: "Front view",
  };
  return byKind[loc.Kind] || "List";
}

export function stockAt(locationId) {
  return index.stockByLocation.get(locationId) || [];
}

/** Stock rows in a location and everything inside it. */
export function stockWithin(locationId) {
  const result = [...stockAt(locationId)];
  for (const child of childrenOf(locationId)) result.push(...stockWithin(child.LocationID));
  return result;
}

/** The storeroom map's top location. */
export function storeroomId() {
  const set = String(store.settings["Storeroom location ID"] || "").trim();
  if (set && index.locations.has(set)) return set;
  return allLocations().find((l) => l.Kind === "Room")?.LocationID || childrenOf("")[0]?.LocationID || "";
}

/** Where received parts wait to be homed, or "" if it isn't set up. */
export function receivingId() {
  const id = String(store.settings["Receiving location ID"] || "").trim();
  return index.locations.has(id) ? id : "";
}

/** The pit cases' top locations. */
export function pitCaseIds() {
  const set = String(store.settings["Pit case location IDs"] || "")
    .split(",")
    .map((s) => s.trim())
    .filter((id) => index.locations.has(id));
  if (set.length) return set;
  return allLocations()
    .filter((l) => l.Kind === "Case")
    .map((l) => l.LocationID);
}

export function isInside(id, ancestorId) {
  return locationPath(id).some((l) => l.LocationID === ancestorId);
}

export function compareLocations(a, b) {
  // Order: the place someone dragged it to on its shelf (Locations page).
  const ao = Number(a.Order);
  const bo = Number(b.Order);
  if (a.Order !== "" && b.Order !== "" && a.Order !== undefined && b.Order !== undefined && ao !== bo && !Number.isNaN(ao) && !Number.isNaN(bo)) return ao - bo;
  const ay = Number(a["Layout Y"]);
  const by = Number(b["Layout Y"]);
  const hasY = a["Layout Y"] !== "" && b["Layout Y"] !== "" && !Number.isNaN(ay) && !Number.isNaN(by);
  if (hasY && ay !== by) return ay - by;
  const ax = Number(a["Layout X"]);
  const bx = Number(b["Layout X"]);
  const hasX = a["Layout X"] !== "" && b["Layout X"] !== "" && !Number.isNaN(ax) && !Number.isNaN(bx);
  if (hasX && ax !== bx) return ax - bx;
  return collator.compare(locationShort(a) || "", locationShort(b) || "");
}

function compareByPath(a, b) {
  return collator.compare(locationPathText(a), locationPathText(b));
}

/* ------------------------------------------------------------------------ */
/* Bill of materials                                                         */
/* ------------------------------------------------------------------------ */

/*
 * A row on the BOM tab reserves some of a part for a subsystem. Nothing on
 * the Stock tab changes until a builder moves the parts to the subsystem's
 * place; "Moved" counts how many have been, and "Moved to" says where.
 */

export function subsystems() {
  return [...index.subsystems.values()].sort((a, b) => collator.compare(a.Name || "", b.Name || ""));
}

export function getSubsystem(id) {
  return index.subsystems.get(id);
}

export function bomFor(subsystemId) {
  return (store.tables.BOM || []).filter((b) => b.SubsystemID === subsystemId);
}

export function bomForPart(partId) {
  return index.bomByPart.get(partId) || [];
}

export function getBom(id) {
  return (store.tables.BOM || []).find((b) => b.BOMID === id);
}

/** The bill-of-materials row a fab request was made for, if there is one. */
export function bomForFab(fabId) {
  return fabId ? (store.tables.BOM || []).find((b) => b.FabID === fabId) : undefined;
}

export function getFab(id) {
  return id ? fabQueue().find((f) => f.FabID === id) : undefined;
}

/** Parts the team makes, which need a STEP file. */
export function isCustom(part) {
  return part?.Type === "Custom part";
}

export function stillToMove(bom) {
  return Math.max(0, (Number(bom.Quantity) || 0) - (Number(bom.Moved) || 0));
}

/** Where a BOM row's parts go. Once some have moved, the rest follow them. */
export function bomPlace(bom) {
  if (Number(bom.Moved) > 0 && getLocation(bom["Moved to"])) return bom["Moved to"];
  return getSubsystem(bom.SubsystemID)?.Location || "";
}

/** How many of a Stock row have already been moved there for a subsystem. */
export function setAside(stock) {
  const moved = bomForPart(stock.PartID)
    .filter((b) => b["Moved to"] === stock.LocationID)
    .reduce((sum, b) => sum + (Number(b.Moved) || 0), 0);
  // Level parts have no count: the whole entry belongs to the subsystem.
  const part = getPart(stock.PartID);
  if (part && trackBy(part) === "Level") return moved;
  return Math.min(moved, Number(stock.Quantity) || 0);
}

/** How many of a part haven't been moved to any subsystem. */
function looseCount(partId) {
  return (index.stockByPart.get(partId) || []).reduce((sum, s) => sum + (Number(s.Quantity) || 0) - setAside(s), 0);
}

/**
 * Where to get the parts a BOM row still needs:
 *   { take: [{ stock, count }], ready, short }
 * Whoever reserved first is first in line, so a row only gets what earlier
 * rows for the same part haven't asked for.
 */
export function pickPlan(bom) {
  const part = getPart(bom.PartID);
  const need = stillToMove(bom);
  if (!part || !need) return { take: [], ready: 0, short: need };
  const place = bomPlace(bom);
  // Any already sitting in the subsystem's place come first: no trip needed.
  const rowsHere = stockFor(part.PartID).sort((a, b) => (b.LocationID === place) - (a.LocationID === place));

  if (trackBy(part) === "Level") {
    const stock = rowsHere.find((s) => !setAside(s) && s.Level !== "Out");
    return stock ? { take: [{ stock, count: need }], ready: need, short: 0 } : { take: [], ready: 0, short: need };
  }

  const line = bomForPart(part.PartID);
  const ahead = line.slice(0, line.indexOf(bom)).reduce((sum, b) => sum + stillToMove(b), 0);
  let left = Math.min(need, Math.max(0, looseCount(part.PartID) - ahead));
  const ready = left;
  const take = [];
  for (const stock of rowsHere) {
    const count = Math.min(left, (Number(stock.Quantity) || 0) - setAside(stock));
    if (count > 0) take.push({ stock, count });
    left -= Math.max(0, count);
  }
  return { take, ready, short: need - ready };
}

/* ------------------------------------------------------------------------ */
/* Events, fab queue, users                                                  */
/* ------------------------------------------------------------------------ */

export function list(name) {
  return (store.lists[name] || []).filter(Boolean);
}

export function events() {
  return rows("Events");
}

export function packItems(eventName) {
  return rows("Pack List").filter((p) => p.Event === eventName);
}

export function pitKit() {
  return rows("Pit Kit");
}

export function fabQueue() {
  return rows("Fab Queue");
}

export function users() {
  return rows("Users");
}

export function settingsValue(name) {
  return String(store.settings[name] ?? "").trim();
}
