/**
 * Antares inventory: the server.
 *
 * This file lives inside the inventory Google Sheet (Extensions > Apps
 * Script) and is published as a web app. The website sends it requests;
 * it checks who is asking, then reads or writes the sheet.
 *
 * Every request is JSON: { action, token, ...details }. Actions:
 *   people      the names on the Users tab, for the sign-in screen
 *   load        everything the app shows
 *   save        a list of changes to rows, applied together
 *   uploadPhoto a photo, saved to the Drive folder on the Settings tab
 *   uploadStep  a custom part's STEP file, saved in the same place
 *   fetchPage   a vendor's product page, for filling in a new part
 *
 * js/local-backend.js is a copy of these rules for the local prototype. If
 * you change ROLES, DELETABLE or another rule here, change it there too.
 *
 * After editing this file: Deploy > Manage deployments > edit (pencil) >
 * Version: New version > Deploy. The web app keeps the same address.
 */

/* ---- Rules: keep in step with js/local-backend.js ---------------------- */

const ALL_TABS = ["Parts", "Locations", "Stock", "Fab Queue", "Pack List", "Pit Kit", "Events", "Part Types", "Users", "Subsystems", "BOM"];

/** Which tabs each role can change. Everyone who can sign in can read. */
const ROLES = {
  Member: ["Parts", "Stock", "Fab Queue", "Pack List", "BOM"],
  Lead: ["Parts", "Stock", "Fab Queue", "Pack List", "BOM", "Locations", "Events", "Pit Kit", "Part Types", "Subsystems"],
  Mentor: ALL_TABS,
  Admin: ALL_TABS,
};

/** Tabs where a row can be deleted. Everything else is archived instead. */
const DELETABLE = ["Stock", "Pack List", "Pit Kit", "Parts", "Locations", "Subsystems", "BOM"];

/** Tabs whose IDs are 8-character codes (the rest use a name or email). */
const CODE_ID_TABS = ["Parts", "Locations", "Stock", "Fab Queue", "Pack List", "Subsystems", "BOM"];

const NUMBER_COLUMNS = ["Quantity", "Unit price", "Reorder at", "Teeth", "Layout X", "Layout Y", "Layout W", "Layout H", "Order", "Moved"];
const DATE_COLUMNS = ["Created on", "Updated on", "Requested on", "Done on", "Start date", "End date", "Moved on"];

/** Columns only the server writes. */
const STAMPS = ["Created on", "Created by", "Updated on", "Updated by"];

/**
 * Tabs added after the sheet was first made (the bill of materials). Until
 * setUp() has made them, the app works as before and hides that page.
 * The "(auto)" columns are formulas that show names beside the ID codes.
 */
const NEW_TABS = {
  Subsystems: {
    headers: ["SubsystemID", "Name", "Location", "Notes"],
    text: ["SubsystemID", "Location"],
    auto: { "Location (auto)": ["Location", "Locations"] },
  },
  BOM: {
    headers: ["BOMID", "SubsystemID", "PartID", "Quantity", "Cut to", "Cut done", "Moved", "Moved to", "Moved by", "Moved on", "STEP file", "FabID", "Requested by", "Requested on", "Notes"],
    text: ["BOMID", "SubsystemID", "PartID", "Cut to", "Cut done", "Moved to", "FabID"],
    auto: { "Part name (auto)": ["PartID", "Parts"], "Subsystem (auto)": ["SubsystemID", "Subsystems"] },
  },
};

/**
 * Dropdowns added after the sheet was first made: setUp() puts each on the
 * Lists tab with these to start with. After that, change them on the sheet.
 */
const NEW_LISTS = {
  Thickness: ['1/16"', '0.09"', '1/8"', '3/16"', '1/4"', '3/8"', '1/2"'],
};

/** Stores the app will read product pages from. Keep in step with dev-server.py. */
const VENDOR_SITES = [
  "wcproducts.com",
  "andymark.com",
  "revrobotics.com",
  "ctr-electronics.com",
  "thethriftybot.com",
  "vexrobotics.com",
  "reduxrobotics.com",
  "gobilda.com",
  "swervedrivespecialties.com",
  "playingwithfusion.com",
];

/* ------------------------------------------------------------------------ */
/* Entry points                                                              */
/* ------------------------------------------------------------------------ */

/** Opening the web app's address in a browser shows this: a health check. */
function doGet() {
  return json_({ ok: true, app: "Antares inventory", time: new Date().toISOString() });
}

function doPost(e) {
  let request;
  try {
    request = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  } catch (error) {
    return json_({ ok: false, code: "error", error: "The request wasn't readable." });
  }
  try {
    const user = authenticate_(request.token, request.action);
    const action = ACTIONS[request.action];
    if (!action) throw fail_("error", "Unknown action “" + request.action + "”.");
    return json_(Object.assign({ ok: true }, action(request, user)));
  } catch (error) {
    if (!error.code) console.error(error && error.stack ? error.stack : error);
    return json_({
      ok: false,
      code: error.code || "error",
      error: error.code ? error.message : "Something went wrong on the server: " + error.message,
    });
  }
}

const ACTIONS = {
  people: people_,
  load: load_,
  save: save_,
  uploadPhoto: uploadPhoto_,
  uploadStep: uploadStep_,
  fetchPage: fetchPage_,
};

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/* ------------------------------------------------------------------------ */
/* Who is asking                                                             */
/* ------------------------------------------------------------------------ */

/**
 * There are two ways in. Which one is used depends on the token:
 *
 *   Team passcode  the token is {"passcode", "person"} (or "guest": a name).
 *                  The passcode is the TEAM_PASSCODE script property. Nobody
 *                  signs in to Google; the person picks their name from the
 *                  Users tab, which sets their role. Names aren't checked, so
 *                  roles are on trust.
 *   Google         the token is a Google sign-in ID token. Google checks it,
 *                  then the email is looked up on the Users tab. Needs the
 *                  GOOGLE_CLIENT_ID script property.
 */
function authenticate_(token, action) {
  if (!token) throw fail_("signin", "Sign in first.");
  if (String(token).charAt(0) === "{") return passcodeUser_(token, action);
  return googleUser_(token);
}

/** Wrong passcodes allowed in 15 minutes before everyone has to wait. */
const PASSCODE_TRIES = 30;

function passcodeUser_(token, action) {
  const expected = String(PropertiesService.getScriptProperties().getProperty("TEAM_PASSCODE") || "").trim();
  if (!expected) throw fail_("setup", "TEAM_PASSCODE isn't set in the Apps Script project settings. See docs/setup.md.");
  let details;
  try {
    details = JSON.parse(token);
  } catch (error) {
    throw fail_("signin", "Sign in again.");
  }

  // Slow down anyone guessing: after too many wrong tries, wait 15 minutes.
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get("passcode-fails") || 0);
  if (fails >= PASSCODE_TRIES) throw fail_("signin", "Too many wrong passcodes. Wait 15 minutes and try again.");
  if (String(details.passcode || "").trim() !== expected) {
    cache.put("passcode-fails", String(fails + 1), 900);
    throw fail_("signin", "That passcode isn't right.");
  }

  // The sign-in screen only needs the passcode, to list the names.
  if (action === "people") return { email: "", name: "", role: "" };

  const guest = String(details.guest || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (guest) return { email: "", name: guest, role: "Member" };

  const email = String(details.person || "").trim().toLowerCase();
  const row = email && readTable_("Users").find((u) => String(u.Email).trim().toLowerCase() === email);
  if (!row) throw fail_("signin", "Pick your name again.");
  if (row.Active !== "Yes") throw fail_("not-allowed", (row.Name || email) + " has been turned off on the Users tab.");
  return { email: email, name: row.Name || email, role: ROLES[row.Role] ? row.Role : "Member" };
}

/** The names to pick from when signing in with the team passcode. */
function people_() {
  return {
    people: readTable_("Users")
      .filter((u) => u.Active === "Yes" && String(u.Email).trim())
      .map((u) => ({ email: String(u.Email).trim().toLowerCase(), name: u.Name || u.Email, role: ROLES[u.Role] ? u.Role : "Member" })),
  };
}

function googleUser_(token) {
  const clientId = PropertiesService.getScriptProperties().getProperty("GOOGLE_CLIENT_ID");
  if (!clientId) throw fail_("setup", "GOOGLE_CLIENT_ID isn't set in the Apps Script project settings. See docs/setup.md.");

  const cache = CacheService.getScriptCache();
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(token));
  const cacheKey = "token:" + Utilities.base64EncodeWebSafe(digest);
  let identity = cache.get(cacheKey);

  if (!identity) {
    const response = UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(token), {
      muteHttpExceptions: true,
    });
    if (response.getResponseCode() !== 200) throw fail_("signin", "Your sign-in has expired. Sign in again.");
    const info = JSON.parse(response.getContentText());
    if (info.aud !== clientId) throw fail_("signin", "That sign-in was for a different app. Sign in again.");
    if (info.iss !== "accounts.google.com" && info.iss !== "https://accounts.google.com") throw fail_("signin", "That sign-in didn't come from Google.");
    if (String(info.email_verified) !== "true") throw fail_("signin", "Google hasn't verified that email address.");
    const secondsLeft = Number(info.exp) - Math.floor(Date.now() / 1000);
    if (!(secondsLeft > 0)) throw fail_("signin", "Your sign-in has expired. Sign in again.");
    identity = JSON.stringify({ email: String(info.email).toLowerCase(), name: info.name || "" });
    cache.put(cacheKey, identity, Math.min(secondsLeft, 21600));
  }

  const { email, name } = JSON.parse(identity);
  const row = readTable_("Users").find((u) => String(u.Email).trim().toLowerCase() === email);
  if (row) {
    if (row.Active !== "Yes") throw fail_("not-allowed", email + " has been turned off on the Users tab.");
    return { email: email, name: row.Name || name || email, role: ROLES[row.Role] ? row.Role : "Member" };
  }
  const domain = setting_("Allowed email domain").toLowerCase().replace(/^@/, "");
  if (domain && email.endsWith("@" + domain)) return { email: email, name: name || email, role: "Member" };
  throw fail_("not-allowed", email + " isn't on the Users tab yet.");
}

function canEdit_(user, tab) {
  return (ROLES[user.role] || []).indexOf(tab) >= 0;
}

/* ------------------------------------------------------------------------ */
/* Reading                                                                   */
/* ------------------------------------------------------------------------ */

function load_(request, user) {
  const tables = {};
  ALL_TABS.forEach((tab) => {
    if (tab === "Users" && !canEdit_(user, "Users")) return;
    if (!hasTab_(tab)) return;
    tables[tab] = readTable_(tab);
  });
  return {
    user: { email: user.email, name: user.name, role: user.role, canEdit: (ROLES[user.role] || []).filter(hasTab_) },
    tables: tables,
    lists: readLists_(),
    settings: readSettings_(),
  };
}

/** False only for a tab in NEW_TABS that setUp() hasn't made yet. */
function hasTab_(tab) {
  return !NEW_TABS[tab] || Boolean(SpreadsheetApp.getActive().getSheetByName(tab));
}

function sheet_(tab) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(tab);
  if (!sheet) throw fail_("setup", "The sheet has no tab called “" + tab + "”.");
  return sheet;
}

function timeZone_() {
  return SpreadsheetApp.getActive().getSpreadsheetTimeZone();
}

/** Columns the sheet fills in with formulas, like "Total qty (auto)". */
function isAuto_(header) {
  return /\(auto\)\s*$/.test(header);
}

/** A tab's headers and rows, as they are on the sheet. */
function readGrid_(tab) {
  const sheet = sheet_(tab);
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  if (!lastRow || !lastColumn) return { sheet: sheet, headers: [], rows: [] };
  const values = sheet.getRange(1, 1, lastRow, lastColumn).getValues();
  return { sheet: sheet, headers: values[0].map((h) => String(h).trim()), rows: values.slice(1) };
}

/** A tab as a list of { header: value } objects, skipping blank rows. */
function readTable_(tab) {
  const grid = readGrid_(tab);
  const tz = timeZone_();
  const keep = grid.headers.map((h, i) => (h && !isAuto_(h) ? i : -1)).filter((i) => i >= 0);
  return grid.rows
    .filter((row) => String(row[0]).trim() !== "")
    .map((row) => {
      const record = {};
      keep.forEach((i) => (record[grid.headers[i]] = toClient_(row[i], tz)));
      return record;
    });
}

function isDate_(value) {
  return Object.prototype.toString.call(value) === "[object Date]";
}

/** Dates go to the website as text: "2027-03-05", or a full time. */
function toClient_(value, tz) {
  if (isDate_(value)) {
    if (isNaN(value.getTime())) return "";
    if (Utilities.formatDate(value, tz, "HH:mm:ss") === "00:00:00") return Utilities.formatDate(value, tz, "yyyy-MM-dd");
    return value.toISOString();
  }
  return value;
}

/** The Lists tab: each column is one list of choices. */
function readLists_() {
  const grid = readGrid_("Lists");
  const lists = {};
  grid.headers.forEach((header, i) => {
    if (!header) return;
    lists[header] = grid.rows.map((row) => String(row[i]).trim()).filter(Boolean);
  });
  return lists;
}

function readSettings_() {
  const grid = readGrid_("Settings");
  const settings = {};
  grid.rows.forEach((row) => {
    const name = String(row[0]).trim();
    if (name) settings[name] = String(row[1]).trim();
  });
  return settings;
}

function setting_(name) {
  return String(readSettings_()[name] || "").trim();
}

/* ------------------------------------------------------------------------ */
/* Saving                                                                    */
/* ------------------------------------------------------------------------ */

/**
 * Apply a list of changes:
 *   { tab: "Stock", action: "update", id: "1a2b3c4d", values: { Quantity: 4 } }
 * A change can also say what it expects to find: expect: { Quantity: 6 }. If
 * someone else changed that first, nothing is saved, so two people moving the
 * same part don't count it twice.
 *
 * Every change is checked before anything is written, so a bad change means
 * nothing is saved. Only the cells that changed are written, and every
 * change is recorded on the Log tab.
 */
function save_(request, user) {
  const changes = request.changes || [];
  if (!Array.isArray(changes)) throw fail_("error", "Changes must be a list.");
  if (changes.length > 500) throw fail_("error", "That's too many changes at once.");
  if (!changes.length) return { records: [] };

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw fail_("busy", "The inventory is busy saving someone else's change. Try again in a moment.");
  try {
    const now = new Date();
    const tz = timeZone_();
    const tabs = {};
    const records = [];
    const log = [];

    const open = (tab) => {
      if (tabs[tab]) return tabs[tab];
      if (ALL_TABS.indexOf(tab) < 0) throw fail_("error", "There is no tab called “" + tab + "”.");
      const grid = readGrid_(tab);
      const keyIndex = 0;
      const byKey = {};
      let lastKeyRow = 0;
      grid.rows.forEach((row, i) => {
        const key = String(row[keyIndex]).trim().toLowerCase();
        if (!key) return;
        byKey[key] = i;
        lastKeyRow = i + 1;
      });
      tabs[tab] = { tab: tab, sheet: grid.sheet, headers: grid.headers, rows: grid.rows, byKey: byKey, lastKeyRow: lastKeyRow, changed: {}, added: [], deleted: [] };
      return tabs[tab];
    };

    // 1. Check every change and apply it to the copy in memory.
    changes.forEach((change) => {
      const tab = change.tab;
      if (!canEdit_(user, tab)) throw fail_("forbidden", "A " + user.role + " can't change " + tab + ". Ask a lead or mentor.");
      const t = open(tab);
      const keyColumn = t.headers[0];
      const values = change.values || {};

      if (change.action === "add") {
        let key = normaliseKey_(tab, values[keyColumn] !== undefined ? values[keyColumn] : change.id);
        if (!key) key = uniqueId_(t);
        if (CODE_ID_TABS.indexOf(tab) >= 0 && !/^[0-9a-f]{8}$/.test(key)) throw fail_("error", "“" + key + "” isn't an 8-character ID.");
        if (t.byKey[key.toLowerCase()] !== undefined) throw fail_("exists", tab + " already has “" + key + "”.");
        checkRules_(tab, null, values, user);
        const row = t.headers.map(() => "");
        row[0] = key;
        assign_(t, row, values, null, tz);
        stamp_(t, row, user, now, true);
        t.rows.push(row);
        const index = t.rows.length - 1;
        t.byKey[key.toLowerCase()] = index;
        t.added.push(index);
        records.push({ tab: tab, index: index });
        log.push([now, user.email || user.name, "add", tab, key, "(new)", "", summary_(t.headers, row, tz)]);
      } else if (change.action === "update") {
        const index = t.byKey[String(change.id || "").trim().toLowerCase()];
        if (index === undefined || t.deleted.indexOf(index) >= 0) {
          throw fail_("missing", tab + " has no row “" + change.id + "”. Someone may have removed it; reload the page.");
        }
        const row = t.rows[index];
        checkExpected_(t, row, change.expect, tz);
        checkRules_(tab, row, values, user);
        const changedColumns = {};
        assign_(t, row, values, changedColumns, tz, (column, before, after) =>
          log.push([now, user.email || user.name, "update", tab, row[0], column, text_(before, tz), text_(after, tz)]),
        );
        if (Object.keys(changedColumns).length) stamp_(t, row, user, now, false, changedColumns);
        t.changed[index] = Object.assign(t.changed[index] || {}, changedColumns);
        records.push({ tab: tab, index: index });
      } else if (change.action === "delete") {
        if (DELETABLE.indexOf(tab) < 0) throw fail_("forbidden", "Rows on " + tab + " are archived, not deleted.");
        const stillUsed = stillUsed_(open, tab, change.id);
        if (stillUsed) throw fail_("in-use", stillUsed);
        const index = t.byKey[String(change.id || "").trim().toLowerCase()];
        if (index !== undefined && t.deleted.indexOf(index) < 0) {
          checkExpected_(t, t.rows[index], change.expect, tz);
          t.deleted.push(index);
          log.push([now, user.email || user.name, "delete", tab, t.rows[index][0], "(deleted)", summary_(t.headers, t.rows[index], tz), ""]);
        }
        records.push({ tab: tab, deleted: change.id });
      } else {
        throw fail_("error", "Unknown change “" + change.action + "”.");
      }
    });

    // 2. Write: changed cells, then new rows, then deletions (bottom up).
    Object.keys(tabs).forEach((name) => writeTab_(tabs[name]));
    writeLog_(log);
    SpreadsheetApp.flush();

    return {
      records: records.map((r) => {
        if (r.deleted !== undefined) return { tab: r.tab, deleted: r.deleted };
        const t = tabs[r.tab];
        if (t.deleted.indexOf(r.index) >= 0) return { tab: r.tab, deleted: t.rows[r.index][0] };
        return { tab: r.tab, record: toRecord_(t.headers, t.rows[r.index], tz) };
      }),
    };
  } finally {
    lock.releaseLock();
  }
}

/** Stop if a row isn't how the person saw it when they pressed the button. */
function checkExpected_(t, row, expect, tz) {
  Object.keys(expect || {}).forEach((column) => {
    const i = t.headers.indexOf(column);
    if (i < 0) return;
    if (text_(row[i], tz) !== text_(coerce_(column, expect[column], tz), tz)) throw fail_("changed", "Someone else just changed this part. Look again, then retry.");
  });
}

/** Extra rules beyond "which tabs can this role change". */
function checkRules_(tab, row, values, user) {
  if (tab !== "Users") return;
  if (values.Role !== undefined && !ROLES[values.Role]) throw fail_("error", "“" + values.Role + "” isn't a role.");
  const email = String(row ? row[0] : values.Email || "").trim().toLowerCase();
  if (email === user.email) {
    const losesAccess = (values.Active !== undefined && values.Active !== "Yes") || (values.Role !== undefined && ROLES[values.Role].indexOf("Users") < 0);
    if (losesAccess) throw fail_("forbidden", "You can't take away your own access. Ask another mentor.");
  }
}

function normaliseKey_(tab, key) {
  const text = String(key === undefined || key === null ? "" : key).trim();
  return tab === "Users" ? text.toLowerCase() : text;
}

function uniqueId_(t) {
  let id;
  do {
    id = Utilities.getUuid().replace(/-/g, "").slice(0, 8);
  } while (t.byKey[id] !== undefined);
  return id;
}

/** Copy allowed values into a row. Calls onChange(column, before, after). */
function assign_(t, row, values, changedColumns, tz, onChange) {
  Object.keys(values).forEach((column) => {
    const i = t.headers.indexOf(column);
    if (i <= 0 || isAuto_(column) || STAMPS.indexOf(column) >= 0) return;
    const next = coerce_(column, values[column], tz);
    const before = row[i];
    if (text_(before, tz) === text_(next, tz)) return;
    row[i] = next;
    if (changedColumns) changedColumns[i] = true;
    if (onChange) onChange(column, before, next);
  });
}

/**
 * Why a part or location can't be deleted yet, or "" if it can. A part still
 * in a location, or a location with parts or other locations inside, would
 * leave rows pointing at nothing. Rows deleted earlier in the same save
 * don't count (the app deletes a part's Stock rows along with it), and
 * archived rows don't either.
 */
function stillUsed_(open, tab, id) {
  const key = String(id || "").trim().toLowerCase();
  const uses = (other, column) => {
    if (!hasTab_(other)) return false;
    const t = open(other);
    const c = t.headers.indexOf(column);
    const a = t.headers.indexOf("Archived");
    if (c < 0) return false;
    return t.rows.some((row, i) => t.deleted.indexOf(i) < 0 && String(row[c]).trim().toLowerCase() === key && (a < 0 || row[a] !== "Yes"));
  };
  if (tab === "Parts" && uses("BOM", "PartID")) return "This part is reserved for a subsystem. Take it off the bill of materials first.";
  if (tab === "Locations" && uses("Subsystems", "Location")) return "A subsystem's parts go here. Give the subsystem another place first.";
  if (tab === "Subsystems" && uses("BOM", "SubsystemID")) return "Take the parts off this subsystem's list first.";
  if (tab === "Parts" && uses("Stock", "PartID")) return "Take this part out of its locations first.";
  if (tab === "Locations" && uses("Locations", "Parent")) return "Empty this location first: there are other locations inside it.";
  if (tab === "Locations" && uses("Stock", "LocationID")) return "Move the parts out of this location first.";
  return "";
}

function stamp_(t, row, user, now, isNew, changedColumns) {
  const set = (column, value, onlyIfBlank) => {
    const i = t.headers.indexOf(column);
    if (i < 0) return;
    if (onlyIfBlank && row[i] !== "") return;
    row[i] = value;
    if (changedColumns) changedColumns[i] = true;
  };
  if (isNew) {
    set("Created on", now);
    set("Created by", user.name);
    set("Requested on", now, true);
    set("Requested by", user.name, true);
  }
  set("Updated on", now);
  set("Updated by", user.name);
}

/** Turn a value from the website into what goes in the cell. */
function coerce_(column, value, tz) {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "";
  if (NUMBER_COLUMNS.indexOf(column) >= 0) {
    if (value === "") return "";
    const n = Number(value);
    return isFinite(n) ? n : String(value).trim();
  }
  if (DATE_COLUMNS.indexOf(column) >= 0) {
    const text = String(value).trim();
    if (!text) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return Utilities.parseDate(text, tz, "yyyy-MM-dd");
    const date = new Date(text);
    return isNaN(date.getTime()) ? text : date;
  }
  const text = String(value).trim();
  if (text.length > 45000) throw fail_("error", "The " + column + " is too long.");
  return text;
}

/**
 * Text that Sheets would turn into a number, date or formula is stored
 * exactly as typed ("0100" stays "0100", "=A1" stays text).
 */
function toCell_(value) {
  if (typeof value !== "string") return value;
  if (/^[=+\-@']/.test(value) || /^[\d\s.,/:%$-]+$/.test(value) || /^(true|false)$/i.test(value)) {
    return value === "" ? "" : "'" + value;
  }
  return value;
}

function text_(value, tz) {
  if (isDate_(value)) return toClient_(value, tz);
  return value === null || value === undefined ? "" : String(value);
}

function toRecord_(headers, row, tz) {
  const record = {};
  headers.forEach((h, i) => {
    if (h && !isAuto_(h)) record[h] = toClient_(row[i], tz);
  });
  return record;
}

/** A short "Name: value; Name: value" for the Log tab. */
function summary_(headers, row, tz) {
  const parts = [];
  headers.forEach((h, i) => {
    if (!h || isAuto_(h)) return;
    const v = text_(row[i], tz);
    if (v !== "") parts.push(h + ": " + v);
  });
  return parts.join("; ").slice(0, 5000);
}

function writeTab_(t) {
  const sheet = t.sheet;
  const writable = t.headers.map((h) => Boolean(h) && !isAuto_(h));

  // Changed cells in rows that were already there, in runs of side-by-side cells.
  Object.keys(t.changed).forEach((key) => {
    const index = Number(key);
    if (t.deleted.indexOf(index) >= 0 || t.added.indexOf(index) >= 0) return;
    const columns = Object.keys(t.changed[index]).map(Number).sort((a, b) => a - b);
    runs_(columns).forEach(([start, end]) => {
      const cells = t.rows[index].slice(start, end + 1).map(toCell_);
      sheet.getRange(index + 2, start + 1, 1, cells.length).setValues([cells]);
    });
  });

  // New rows go right after the last row that has an ID, so formulas that
  // fill whole columns don't push them to the bottom of the sheet.
  const added = t.added.filter((i) => t.deleted.indexOf(i) < 0);
  if (added.length) {
    const firstRow = t.lastKeyRow + 2;
    const needed = firstRow + added.length - 1;
    if (needed > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), needed - sheet.getMaxRows() + 50);
    const columns = writable.map((w, i) => (w ? i : -1)).filter((i) => i >= 0);
    runs_(columns).forEach(([start, end]) => {
      const block = added.map((i) => t.rows[i].slice(start, end + 1).map(toCell_));
      sheet.getRange(firstRow, start + 1, block.length, end - start + 1).setValues(block);
    });
  }

  // Deletions last, from the bottom up, so row numbers above stay right.
  t.deleted
    .filter((i) => t.added.indexOf(i) < 0)
    .sort((a, b) => b - a)
    .forEach((i) => sheet.deleteRow(i + 2));
}

/** [1,2,3,7,8] → [[1,3],[7,8]] */
function runs_(columns) {
  const result = [];
  columns.forEach((c) => {
    const last = result[result.length - 1];
    if (last && last[1] === c - 1) last[1] = c;
    else result.push([c, c]);
  });
  return result;
}

function writeLog_(rows) {
  if (!rows.length) return;
  const sheet = SpreadsheetApp.getActive().getSheetByName("Log");
  if (!sheet) return;
  const cells = rows.map((r) => r.map((v, i) => (i === 0 ? v : toCell_(String(v).slice(0, 5000)))));
  const firstRow = sheet.getLastRow() + 1;
  const needed = firstRow + cells.length - 1;
  if (needed > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), needed - sheet.getMaxRows() + 500);
  sheet.getRange(firstRow, 1, cells.length, cells[0].length).setValues(cells);
}

/* ------------------------------------------------------------------------ */
/* Photos                                                                    */
/* ------------------------------------------------------------------------ */

/**
 * Save a photo (already shrunk by the website) to the Drive folder named on
 * the Settings tab. Anyone with the link can view it, so it shows in the app.
 */
function uploadPhoto_(request, user) {
  if (!canEdit_(user, "Parts") && !canEdit_(user, "Locations")) throw fail_("forbidden", "Your role can't add photos.");
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(request.dataUrl || ""));
  if (!match) throw fail_("error", "That file isn't a photo.");
  const bytes = Utilities.base64Decode(match[2]);
  if (bytes.length > 5 * 1024 * 1024) throw fail_("error", "That photo is too big. Try a smaller one.");

  const folder = photoFolder_();
  const tz = timeZone_();
  const base = String(request.name || "photo").replace(/[^\w .()#-]+/g, " ").trim().slice(0, 80) || "photo";
  const extension = match[1] === "jpeg" ? "jpg" : match[1];
  const fileName = base + " " + Utilities.formatDate(new Date(), tz, "yyyy-MM-dd HHmmss") + "." + extension;
  const file = folder.createFile(Utilities.newBlob(bytes, "image/" + match[1], fileName));
  file.setDescription("Added by " + (user.email || user.name) + " in the inventory app.");
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (error) {
    throw fail_("setup", "Drive won't let photos be shared by link from this account. See docs/setup.md, “Photos”.");
  }
  return { url: "https://drive.google.com/thumbnail?id=" + file.getId() + "&sz=w1200" };
}

function photoFolder_() {
  const folderId = setting_("Photo folder ID");
  if (!folderId) throw fail_("setup", "Photos and files need a Drive folder. Put its ID in “Photo folder ID” on the Settings tab.");
  try {
    return DriveApp.getFolderById(folderId);
  } catch (error) {
    throw fail_("setup", "The Drive folder on the Settings tab can't be opened. Check “Photo folder ID”.");
  }
}

/* ------------------------------------------------------------------------ */
/* STEP files                                                                */
/* ------------------------------------------------------------------------ */

const STEP_MAX_BYTES = 25 * 1024 * 1024; // keep in step with js/step-file.js

/**
 * Save a custom part's 3D file in a "STEP files" folder inside the photo
 * folder. Anyone with the link can download it, like the photos, because the
 * people making parts don't sign in to Google.
 */
function uploadStep_(request, user) {
  if (!canEdit_(user, "BOM")) throw fail_("forbidden", "Your role can't add files.");
  const name = String(request.name || "").replace(/[^\w .()#-]+/g, " ").trim().slice(-100);
  if (!/\.(step|stp)$/i.test(name)) throw fail_("error", "That isn't a STEP file. Its name should end in .step or .stp.");
  let bytes;
  try {
    bytes = Utilities.base64Decode(String(request.data || ""));
  } catch (error) {
    throw fail_("error", "That file didn't arrive in one piece. Try again.");
  }
  if (bytes.length > STEP_MAX_BYTES) throw fail_("error", "That file is too big (25 MB at most).");
  // Every STEP file starts with this line, whatever program made it.
  const start = Utilities.newBlob(bytes.slice(0, 200)).getDataAsString();
  if (start.indexOf("ISO-10303-21") < 0) throw fail_("error", "That isn't a STEP file. Export it again as STEP.");

  const parent = photoFolder_();
  const found = parent.getFoldersByName("STEP files");
  const folder = found.hasNext() ? found.next() : parent.createFolder("STEP files");
  const file = folder.createFile(Utilities.newBlob(bytes, "application/step", name));
  file.setDescription("Added by " + (user.email || user.name) + " in the inventory app.");
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (error) {
    throw fail_("setup", "Drive won't let files be shared by link from this account. See docs/setup.md, “Photos”.");
  }
  return { url: "https://drive.google.com/uc?export=download&id=" + file.getId() };
}

/* ------------------------------------------------------------------------ */
/* Vendor pages                                                              */
/* ------------------------------------------------------------------------ */

function vendorAllowed_(url) {
  const match = /^https:\/\/([^\/?#:@\s]+)(?::\d+)?(?:[\/?#]|$)/i.exec(String(url || ""));
  if (!match) return false;
  const host = match[1].toLowerCase();
  return VENDOR_SITES.some((site) => host === site || host.endsWith("." + site));
}

/**
 * Fetch a product page for "Paste the vendor link". Only the stores in
 * VENDOR_SITES, and redirects are followed only within them.
 */
function fetchPage_(request) {
  let url = String(request.url || "");
  for (let hop = 0; hop < 5; hop++) {
    if (!vendorAllowed_(url)) {
      throw fail_("vendor", "The app only reads links from these stores: " + VENDOR_SITES.join(", ") + ".");
    }
    const response = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      followRedirects: false,
      headers: { Accept: "text/html,application/json;q=0.9,*/*;q=0.5" },
    });
    const status = response.getResponseCode();
    if (status >= 300 && status < 400) {
      const headers = response.getAllHeaders();
      const location = headers.Location || headers.location;
      if (!location) return { status: status, text: "" };
      url = /^https?:\/\//i.test(location) ? location : url.replace(/^(https:\/\/[^\/]+).*$/, "$1") + (location.charAt(0) === "/" ? "" : "/") + location;
      continue;
    }
    return { status: status, text: status < 400 ? response.getContentText().slice(0, 3000000) : "" };
  }
  throw fail_("vendor", "That link redirected too many times.");
}

/* ------------------------------------------------------------------------ */
/* For the editor: run these from the Apps Script toolbar                    */
/* ------------------------------------------------------------------------ */

/**
 * Run after pasting this file: it approves the permissions the app needs and
 * adds any tab in NEW_TABS and any dropdown in NEW_LISTS the sheet doesn't
 * have, or any column missing from a new tab. Safe to run again: it never
 * changes what's already there.
 */
function setUp() {
  addNewTabs_();
  addNewLists_();
  const sheet = SpreadsheetApp.getActive();
  ALL_TABS.concat(["Lists", "Settings", "Log"]).forEach((tab) => sheet_(tab));
  DriveApp.getRootFolder();
  UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo", { muteHttpExceptions: true });
  console.log("All tabs found. Next: set TEAM_PASSCODE (or GOOGLE_CLIENT_ID) in Project Settings > Script properties, then Deploy > New deployment.");
}

function addNewTabs_() {
  const book = SpreadsheetApp.getActive();
  Object.keys(NEW_TABS).forEach((name) => {
    if (book.getSheetByName(name)) return addNewColumns_(name);
    const headers = NEW_TABS[name].headers;
    const auto = NEW_TABS[name].auto;
    const sheet = book.insertSheet(name, book.getNumSheets());
    const letter = (header) => String.fromCharCode(65 + headers.indexOf(header));

    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold").setBackground("#d9e1f3");
    // IDs are kept as text, or a code like 1234e567 would turn into a number.
    NEW_TABS[name].text.forEach((header) => sheet.getRange(letter(header) + "2:" + letter(header)).setNumberFormat("@"));
    headers.filter((header) => DATE_COLUMNS.indexOf(header) >= 0).forEach((header) => sheet.getRange(letter(header) + "2:" + letter(header)).setNumberFormat("yyyy-mm-dd hh:mm"));

    Object.keys(auto).forEach((header, i) => {
      const cells = letter(auto[header][0]) + "2:" + letter(auto[header][0]);
      sheet
        .getRange(1, headers.length + 1 + i)
        .setFormula('={"' + header + '"; ARRAYFORMULA(IF(' + cells + '="",, IFERROR(VLOOKUP(' + cells + ", '" + auto[header][1] + "'!A2:B, 2, FALSE), \"Unknown\")))}")
        .setFontWeight("bold")
        .setFontStyle("italic")
        .setBackground("#eeeeee");
    });
    sheet.setFrozenRows(1);
    console.log("Added the " + name + " tab.");
  });
}

/** Columns added to NEW_TABS after the tab was made go on its right-hand end. */
function addNewColumns_(name) {
  const grid = readGrid_(name);
  NEW_TABS[name].headers.filter((header) => grid.headers.indexOf(header) < 0).forEach((header, i) => {
    const column = grid.headers.length + 1 + i;
    if (column > grid.sheet.getMaxColumns()) grid.sheet.insertColumnAfter(column - 1);
    grid.sheet.getRange(1, column).setValues([[header]]).setFontWeight("bold").setBackground("#d9e1f3");
    if (NEW_TABS[name].text.indexOf(header) >= 0) grid.sheet.getRange(2, column, grid.sheet.getMaxRows() - 1, 1).setNumberFormat("@");
    console.log("Added the " + header + " column to " + name + ".");
  });
}

/** Each dropdown is a column on the Lists tab: its name, then its choices. */
function addNewLists_() {
  Object.keys(NEW_LISTS).forEach((name) => {
    const grid = readGrid_("Lists");
    if (grid.headers.indexOf(name) >= 0) return;
    const column = grid.headers.length + 1;
    if (column > grid.sheet.getMaxColumns()) grid.sheet.insertColumnAfter(column - 1);
    const cells = [name].concat(NEW_LISTS[name]).map((value) => [value]);
    // Kept as text, or a choice like 1/8 would turn into a date.
    grid.sheet.getRange(1, column, cells.length, 1).setNumberFormat("@").setValues(cells);
    grid.sheet.getRange(1, column).setFontWeight("bold").setBackground("#d9e1f3");
    console.log("Added " + name + " to the Lists tab.");
  });
}
