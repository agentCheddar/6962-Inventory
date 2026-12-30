/**
 * Keeps the inventory on screen up to date when several people are working.
 *
 * The app shows its own copy of the sheet. While it's open, this looks at the
 * sheet once a minute, and whenever someone comes back to the app. If another
 * person has changed something, the yellow update button appears at the top.
 * Clicking it shows the new copy.
 *
 * The page never changes by itself while someone is reading it, except just
 * after it opens, and the next page they open always uses the newest copy.
 */
import { h, icon, toast } from "./ui.js";
import { fetchLatest, showLatest } from "./store.js";
import { refresh } from "./router.js";

const CHECK_EVERY = 60 * 1000;
/** Coming back to the app checks straight away, but not more often than this. */
const CHECK_AGAIN_AFTER = 10 * 1000;

/** The sheet's copy, when it's different from what the app is showing. */
let latest = null;
let button = null;
let checking = false;
let lastCheck = 0;

/** The button for the top bar. It's hidden while everything is up to date. */
export function updateButton() {
  latest = null;
  button = h("button", { type: "button", class: "update-button", hidden: true, onclick: updateNow }, icon("refresh"));
  return button;
}

/** "current" hides the button, "checking" spins it, "old" asks for a click. */
function setState(state) {
  button.hidden = state === "current";
  button.disabled = state === "checking";
  button.dataset.state = state;
  const label = state === "checking" ? "Checking for changes" : "Update inventory";
  button.title = label;
  button.setAttribute("aria-label", label);
}

/** Ask the sheet, and show the button if it has something new. */
async function check() {
  checking = true;
  lastCheck = Date.now();
  try {
    const answer = await fetchLatest();
    if (!answer) return; // a save got in the way: the next check will do
    latest = answer.isNew ? answer : null;
    if (!button.disabled) setState(latest ? "old" : "current");
  } finally {
    checking = false;
  }
}

/**
 * Just after the app opens with the copy saved on this device: get the
 * sheet's, and show it unless that would interrupt someone. Throws if the
 * sheet can't be reached.
 */
export async function updateAtStart() {
  setState("checking");
  try {
    await check();
  } catch (error) {
    setState("old"); // what's showing may be old: let them try again
    throw error;
  }
  if (latest && !isBusy() && showLatest(latest)) {
    latest = null;
    refresh();
  }
  setState(latest ? "old" : "current");
}

/** The button was clicked. */
async function updateNow() {
  // Swapping the copy while a map's layout is being edited would mix the two.
  if (editingLayout()) return toast("Save or cancel the layout first.");
  if (!latest || !showLatest(latest)) {
    // Nothing fetched yet, or it's older than a save made here. Ask again.
    setState("checking");
    try {
      latest = await fetchLatest();
    } catch (error) {
      setState("old");
      return toast(error.message, { error: true });
    }
    if (!latest || editingLayout() || !showLatest(latest)) return setState("old");
  }
  latest = null;
  setState("current");
  // A part that's being filled in stays as it is, or the typing would be lost.
  if (!document.querySelector("#main form.form")) refreshKeepingSearch();
  toast("Inventory updated.");
}

/** Draw the page again with the same words in its own search box, if it has one. */
function refreshKeepingSearch() {
  const searchBox = () => document.querySelector("#main input[type=search]");
  const words = searchBox()?.value || "";
  refresh();
  const box = searchBox();
  if (!words || !box || box.value === words) return;
  box.value = words;
  box.dispatchEvent(new Event("input", { bubbles: true }));
}

/* ---- Is someone in the middle of something? ----------------------------- */

const editingLayout = () => Boolean(document.querySelector(".plan[data-editing]"));

/** The search box in the top bar isn't part of the page, so it's never redrawn. */
const inTopBar = (box) => Boolean(box.closest?.(".app-header"));

let typedOnPage = false;
document.addEventListener("input", (event) => {
  if (!inTopBar(event.target)) typedOnPage = true;
});

/**
 * True if drawing the page again would interrupt: they've typed something, or
 * have a box or a window open.
 */
function isBusy() {
  const box = document.activeElement;
  const inBox = box?.matches?.("input, textarea, select, [contenteditable]") && !inTopBar(box);
  return typedOnPage || inBox || editingLayout() || Boolean(document.querySelector("dialog[open]"));
}

/* ---- When to check ------------------------------------------------------ */

// Opening another page draws it from scratch, so it may as well be with the
// newest copy. This has to run before the router draws the page: main.js
// imports this file before it starts the router.
window.addEventListener("hashchange", () => {
  typedOnPage = false;
  if (latest && showLatest(latest)) {
    latest = null;
    setState("current");
  }
});

/** Only while the app is on screen and someone is signed in. */
function checkIfDue(wait) {
  if (checking || document.hidden || !button?.isConnected || Date.now() - lastCheck < wait) return;
  check().catch(() => {}); // no connection, say: try again next time
}

setInterval(() => checkIfDue(CHECK_EVERY - 1000), CHECK_EVERY);
document.addEventListener("visibilitychange", () => checkIfDue(CHECK_AGAIN_AFTER));
window.addEventListener("online", () => checkIfDue(CHECK_AGAIN_AFTER));
