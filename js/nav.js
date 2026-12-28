/**
 * The pages in the app's menus, and which ones are in the bottom bar on
 * phones. The bar has four buttons that each person can choose on the
 * Settings page, then a Menu button that opens everything else. The choice is
 * remembered on this device only (in the browser's localStorage).
 *
 * A page added to PAGES shows up in the phone's Menu by itself.
 */
import { can } from "./store.js";

/**
 * short: the name under its bottom bar button, if the full one is too long.
 * needs: only shown to people who can change that tab (and only once the
 *        sheet has it: see NEW_TABS in Code.gs).
 * phoneOnly: not one of the links along the top on a computer.
 */
const PAGES = [
  { id: "parts", href: "#/parts", label: "Parts", icon: "box" },
  { id: "locations", href: "#/locations", label: "Map", icon: "map" },
  { id: "add", href: "#/add", label: "Add a part", short: "Add", icon: "plus", phoneOnly: true },
  { id: "bom", href: "#/bom", label: "BOM", icon: "list", needs: "BOM" },
  { id: "fab", href: "#/fab", label: "Fab queue", short: "Fab", icon: "wrench" },
  { id: "orders", href: "#/orders", label: "Orders", icon: "cart", needs: "Orders" },
  { id: "pack", href: "#/pack", label: "Pack", icon: "case" },
  { id: "labels", href: "#/labels", label: "Labels", icon: "tag", needs: "Locations" },
  { id: "scan", href: "#/scan", label: "Scan a label", short: "Scan", icon: "scan", phoneOnly: true },
  { id: "photo", href: "#/photo", label: "Search by photo", short: "Photo", icon: "camera", needs: "Photo search", phoneOnly: true },
  { id: "users", href: "#/users", label: "Users", icon: "users", needs: "Users" },
];

const KEY = "inventory-bottom-bar";

/** Add is third of the bar's five buttons, so it sits in the center. */
const DEFAULT_BAR = ["parts", "locations", "add", "bom"];

/** The pages this person can open. */
export function myPages() {
  return PAGES.filter((page) => !page.needs || can(page.needs));
}

/**
 * The IDs of the four pages in the bar, in order. A page this person can't
 * open is swapped for one they can, so there are always four.
 */
export function getBottomBar() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || "null");
  } catch {
    saved = null;
  }
  const mine = myPages().map((page) => page.id);
  const chosen = (Array.isArray(saved) ? saved : DEFAULT_BAR).slice(0, DEFAULT_BAR.length);
  const spare = [...DEFAULT_BAR, ...mine].filter((id) => mine.includes(id) && !chosen.includes(id));
  const bar = [];
  for (const id of chosen) bar.push(mine.includes(id) && !bar.includes(id) ? id : nextSpare());
  while (bar.length < DEFAULT_BAR.length) bar.push(nextSpare());
  return bar;

  function nextSpare() {
    return spare.find((id) => !bar.includes(id));
  }
}

/** Remember the bar on this device. main.js hears the event and redraws it. */
export function saveBottomBar(ids) {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    // Private browsing can refuse; the bar then keeps its last choice.
  }
  window.dispatchEvent(new Event("inventory:bottom-bar"));
}
