/**
 * Talks to the backend. Every request is one "action" plus its details:
 *
 *   load        → everything the app shows: parts, locations, stock, ...
 *   save        → a list of changes to rows, applied together
 *   uploadPhoto → a photo, saved to the team's Drive folder
 *   uploadStep  → a custom part's STEP file, saved in the same place
 *   uploadCam   → a fab request's .SBP or .GCODE file, saved there too
 *   orders      → the order sheet (the team's purchasing tracker)
 *   saveOrders  → adding, changing or removing orders on it
 *   fetchPage   → a vendor's product page, for filling in a new part
 *   searchPhoto → a photo of a part, answered with the parts it looks like
 *
 * In "sheet" mode those go to Apps Script (apps-script/Code.gs). In "local"
 * mode they go to js/local-backend.js, which answers the same way from
 * sample data kept in this browser.
 */
import { CONFIG } from "./config.js";

export class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// ?backend=local or ?backend=sheet overrides config.js for this tab.
const override = new URLSearchParams(location.search).get("backend");
if (override === "local" || override === "sheet") sessionStorage.setItem("inventory-backend", override);

export const BACKEND = sessionStorage.getItem("inventory-backend") || CONFIG.backend;

export const SIGN_IN = CONFIG.signIn === "google" ? "google" : "passcode";

// Separate sign-ins for the prototype and the real sheet. A passcode
// sign-in is remembered on this device until "Sign out"; a Google one lasts
// until the tab closes (Google signs people back in by itself).
const TOKEN_KEY = `inventory-token-${BACKEND}`;
const tokenStore = SIGN_IN === "passcode" ? localStorage : sessionStorage;

export function getToken() {
  return tokenStore.getItem(TOKEN_KEY) || "";
}

/**
 * Where the last loaded inventory is kept on this device, so the app can
 * show it at once next time (see loadAll in store.js). It belongs to whoever
 * was signed in, so it's thrown away whenever the sign-in changes.
 */
export const COPY_KEY = `inventory-copy-${BACKEND}`;

/** The same, for the last loaded orders (js/orders.js). */
export const ORDERS_COPY_KEY = `inventory-orders-${BACKEND}`;

export function setToken(token) {
  if ((token || "") !== getToken()) {
    localStorage.removeItem(COPY_KEY);
    localStorage.removeItem(ORDERS_COPY_KEY);
  }
  if (token) tokenStore.setItem(TOKEN_KEY, token);
  else tokenStore.removeItem(TOKEN_KEY);
}

/** The token for a passcode sign-in: the passcode plus who you are. */
export function passcodeToken(passcode, who = {}) {
  return JSON.stringify({ passcode, ...who });
}

let localBackend = null;

export async function call(action, payload = {}) {
  const request = { action, token: getToken(), ...payload };
  let data;

  if (BACKEND === "local") {
    localBackend ||= await import("./local-backend.js");
    data = await localBackend.handle(request);
  } else {
    if (!CONFIG.appsScriptUrl) {
      throw new ApiError("setup", "The app is not connected to the sheet. Set appsScriptUrl in js/config.js.");
    }
    let response;
    try {
      // text/plain keeps this a "simple" request, so the browser doesn't
      // send a preflight that Apps Script can't answer.
      response = await fetch(CONFIG.appsScriptUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(request),
      });
    } catch {
      throw new ApiError("network", "The inventory server could not be reached. Check the internet connection and try again.");
    }
    if (!response.ok) throw new ApiError("network", `The inventory server returned error ${response.status}.`);
    try {
      data = await response.json();
    } catch {
      throw new ApiError("network", "The inventory server returned an invalid response.");
    }
  }

  if (!data.ok) throw new ApiError(data.code || "error", data.error || "An error occurred.");
  return data;
}

/** A new 8-character ID, the same shape as the IDs on the printed QR labels. */
export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
