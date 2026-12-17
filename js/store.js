/**
 * The app's copy of the sheet, plus quick lookups ("which bins are on this
 * shelf", "where is this part") so pages don't search every row each time.
 *
 * Column names here match the headers on the sheet exactly. If a header is
 * renamed on the sheet, search this folder for the old name.
 */
import { call } from "./api.js";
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
};

export async function loadAll() {
  const data = await call("load");
  store.user = data.user;
  store.tables = data.tables;
  store.lists = data.lists || {};
  store.settings = data.settings || {};
  reindex();
  return data;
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
    const at = list.findIndex((r) => String(r[key]).toLowerCase() === String(id).toLowerCase());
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

/* ------------------------------------------------------------------------ */
/* Saving                                                                    */
/* ------------------------------------------------------------------------ */

let queue = Promise.resolve();
const listeners = new Set();
let pending = 0;

/** Called with true/false as saves start and finish. */
export function onSaving(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function setPending(delta) {
  pending += delta;
  for (const fn of listeners) fn(pending > 0);
}

/**
 * Save a list of changes, one at a time in the order they were made:
 *   { tab: "Stock", action: "update", id: "1a2b3c4d", values: { Quantity: 4 } }
 * Changes in one call succeed or fail together.
 */
export function save(changes) {
  setPending(1);
  const result = queue.then(async () => {
    const response = await call("save", { changes });
    applyRecords(response.records);
    return response.records;
  });
  queue = result.catch(() => {});
  return result.finally(() => setPending(-1));
}

/**
 * Change the app's copy straight away, then save. If the save fails, reload
 * everything from the sheet so the screen never shows something that isn't
 * true, and say what went wrong.
 */
export async function saveQuietly(changes, { onFail } = {}) {
  try {
    return await save(changes);
  } catch (error) {
    toast(error.message, { error: true });
    try {
      await loadAll();
    } catch {
      // The toast above already explains the problem.
    }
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

/** { kind: "count", total } or { kind: "level", level } for one part. */
export function stockSummary(part) {
  const list = index.stockByPart.get(part.PartID) || [];
  if (trackBy(part) === "Level") {
    // The best level anywhere: if one bin has plenty, the team has plenty.
    let best = list.length ? "Out" : "";
    for (const s of list) if (levelRank(s.Level) > levelRank(best)) best = s.Level;
    return { kind: "level", level: best };
  }
  const total = list.reduce((sum, s) => sum + (Number(s.Quantity) || 0), 0);
  return { kind: "count", total, places: list.length };
}

function levelRank(level) {
  return { Out: 0, Low: 1, Plenty: 2 }[level] ?? -1;
}

/** Running low: at or under "Reorder at", or a level of Low or Out. */
export function isLow(part) {
  const summary = stockSummary(part);
  if (summary.kind === "level") return summary.level === "Low" || summary.level === "Out";
  const reorder = Number(part["Reorder at"]);
  if (part["Reorder at"] === "" || part["Reorder at"] === undefined || Number.isNaN(reorder)) return false;
  return summary.total <= reorder;
}

/** Text to search a part by: names, numbers, specs and where it is. */
export function partHaystack(part) {
  const places = (index.stockByPart.get(part.PartID) || []).map((s) => locationPathText(s.LocationID));
  return [
    part.PartID,
    part.Name,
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
