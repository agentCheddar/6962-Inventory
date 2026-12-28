/**
 * Starts the app: sign in, load the sheet, draw the header and the page.
 *
 * To add a page: write js/pages/<name>.js exporting a function that draws
 * into the <main> element it's given, then add it to ROUTES below,
 * and to PAGES in js/nav.js so it's in the menus.
 */
import { CONFIG } from "./config.js";
import { BACKEND, SIGN_IN, call, setToken, getToken, passcodeToken } from "./api.js";
import { h, icon, initials, mount, toast } from "./ui.js";
import { can, loadAll, loadSavedCopy, onSaving, refreshInBackground, store } from "./store.js";
import { getBottomBar, myPages } from "./nav.js";
import { startRouter, navigate, refresh } from "./router.js";

import homePage from "./pages/home.js";
import partsPage from "./pages/parts.js";
import partPage from "./pages/part.js";
import partFormPage from "./pages/part-form.js";
import locationsPage from "./pages/locations.js";
import fabPage from "./pages/fab.js";
import packPage, { eventPage, pitKitPage } from "./pages/pack.js";
import bomPage, { subsystemPage } from "./pages/bom.js";
import ordersPage from "./pages/orders.js";
import { loadOrders } from "./orders.js";
import usersPage from "./pages/users.js";
import scanPage from "./pages/scan.js";
import labelsPage from "./pages/labels.js";
import photoPage from "./pages/photo.js";
import settingsPage from "./pages/settings.js";
import { applyTextSizes } from "./text-size.js";
import { VERSION } from "./version.js";

// Text sizes picked on the Settings page, before anything is drawn.
applyTextSizes();

/** Every page: its address pattern, the nav item it belongs to, and its title. */
const ROUTES = [
  { pattern: /^\/$/, page: homePage, nav: "home", title: "Home" },
  { pattern: /^\/parts$/, page: partsPage, nav: "parts", title: "Parts" },
  { pattern: /^\/part\/([^/]+)$/, page: partPage, nav: "parts", title: "Part" },
  { pattern: /^\/part\/([^/]+)\/edit$/, page: partFormPage, nav: "parts", title: "Edit part" },
  { pattern: /^\/add$/, page: partFormPage, nav: "add", title: "Add a part" },
  { pattern: /^\/locations(?:\/([^/]+))?$/, page: locationsPage, nav: "locations", title: "Map" },
  { pattern: /^\/fab$/, page: fabPage, nav: "fab", title: "Fab queue" },
  { pattern: /^\/pack$/, page: packPage, nav: "pack", title: "Pack lists" },
  { pattern: /^\/pack\/kit$/, page: pitKitPage, nav: "pack", title: "Pit kit" },
  { pattern: /^\/pack\/event\/(.+)$/, page: eventPage, nav: "pack", title: "Pack list" },
  { pattern: /^\/bom$/, page: bomPage, nav: "bom", title: "Bill of materials" },
  { pattern: /^\/bom\/([^/]+)$/, page: subsystemPage, nav: "bom", title: "Bill of materials" },
  { pattern: /^\/orders$/, page: ordersPage, nav: "orders", title: "Orders" },
  { pattern: /^\/users$/, page: usersPage, nav: "users", title: "Users" },
  { pattern: /^\/scan$/, page: scanPage, nav: "scan", title: "Scan" },
  { pattern: /^\/photo$/, page: photoPage, nav: "photo", title: "Search by photo" },
  { pattern: /^\/labels$/, page: labelsPage, nav: "labels", title: "Labels" },
  { pattern: /^\/settings$/, page: settingsPage, nav: "settings", title: "Settings" },
];

const app = document.getElementById("app");
window.inventoryStarted = true;

// The "Skip to content" link would change the page address; just move focus.
document.querySelector(".skip")?.addEventListener("click", (event) => {
  event.preventDefault();
  document.getElementById("main")?.focus();
});


async function boot() {
  if (!getToken()) return showSignIn();
  // Open at once with last time's copy, then swap in the sheet's.
  if (loadSavedCopy()) {
    showApp();
    refreshInBackground()
      .then((changed) => {
        if (changed) redrawWhenFree();
      })
      .catch((error) => {
        if (error.code === "signin" || error.code === "not-allowed") {
          setToken("");
          return showSignIn(error);
        }
        toast(`Showing the last saved copy. ${error.message}`, { error: true, timeout: 9000 });
      });
    return;
  }
  mount(app, h("div", { class: "boot", "data-scheme": "dark" }, "Loading the inventory…"));
  try {
    await loadAll();
  } catch (error) {
    if (error.code === "signin" || error.code === "not-allowed") {
      setToken("");
      return showSignIn(error);
    }
    return showFatal(error);
  }
  showApp();
}

/**
 * Draw the page again with the fresh copy. Not under someone busy, though:
 *   - a box or a window is open: wait until they leave it, then draw;
 *   - they've typed anything on this page (a half-filled form): don't
 *     redraw it at all, or their typing would be lost. The next page they
 *     open uses the fresh copy anyway.
 */
let typedOnPage = false;
document.addEventListener("input", () => (typedOnPage = true));
window.addEventListener("hashchange", () => (typedOnPage = false));

function redrawWhenFree() {
  const inBox = () =>
    document.activeElement?.matches?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]");
  const stop = () => {
    document.removeEventListener("focusout", retry);
    document.removeEventListener("close", retry, true);
    window.removeEventListener("hashchange", stop);
  };
  const retry = () =>
    setTimeout(() => {
      if (typedOnPage) return stop();
      if (inBox()) return;
      stop();
      refresh();
    }, 300);
  if (typedOnPage) return;
  if (!inBox()) return refresh();
  document.addEventListener("focusout", retry);
  document.addEventListener("close", retry, true); // a <dialog> closing
  window.addEventListener("hashchange", stop); // a new page draws fresh anyway
}

/* ------------------------------------------------------------------------ */
/* Signing in                                                                */
/* ------------------------------------------------------------------------ */

async function showSignIn(error = null) {
  const slot = h("div", { class: "sign-in-users" });
  const message = error
    ? h(
        "div",
        { class: "notice", style: { "text-align": "left" } },
        icon(error.code === "not-allowed" ? "info" : "alert"),
        h(
          "div",
          {},
          error.message,
          error.code === "not-allowed" ? " Contact a mentor for access." : "",
        ),
      )
    : null;

  mount(
    app,
    h(
      "main",
      { class: "sign-in", "data-scheme": "dark", id: "main" },
      h(
        "div",
        { class: "sign-in-card" },
        h("img", { class: "logo", src: "assets/brand/logo-yellow.png", alt: "Antares 6962" }),
        h("h1", {}, "Inventory"),
        h(
          "p",
          { class: "sign-in-lede" },
          SIGN_IN === "passcode"
            ? "Enter the team passcode."
            : "Sign in with your school Google account.",
        ),
        message,
        slot,
      ),
    ),
  );

  if (SIGN_IN === "passcode") return passcodeSignIn(slot);

  if (!CONFIG.googleClientId) {
    slot.replaceChildren(h("p", { class: "small" }, "Sign-in is not set up. Add googleClientId to js/config.js. See docs/setup.md."));
    return;
  }
  try {
    await loadGoogleSignIn();
  } catch (loadError) {
    slot.replaceChildren(h("p", {}, loadError.message));
    return;
  }
  google.accounts.id.initialize({
    client_id: CONFIG.googleClientId,
    callback: ({ credential }) => {
      setToken(credential);
      boot();
    },
    auto_select: true,
    use_fedcm_for_prompt: true,
  });
  const button = h("div", { style: { display: "flex", "justify-content": "center" } });
  slot.replaceChildren(button);
  google.accounts.id.renderButton(button, { theme: "outline", size: "large", shape: "pill", text: "signin_with" });
  if (!error) google.accounts.id.prompt();
}

/**
 * Step 1: the team passcode. Step 2: pick your name from the Users tab (that
 * sets what you can change), or type it if you aren't on the list yet.
 */
async function passcodeSignIn(slot) {
  const input = h("input", {
    type: "password",
    inputmode: "numeric",
    autocomplete: "current-password",
    placeholder: "Team passcode",
    "aria-label": "Team passcode",
  });
  const status = h("p", { class: "small", role: "status" });
  const form = h(
    "form",
    {
      class: "sign-in-form",
      onsubmit: async (event) => {
        event.preventDefault();
        const passcode = input.value.trim();
        if (!passcode) return input.focus();
        status.textContent = "Checking…";
        try {
          setToken(passcodeToken(passcode));
          const { people } = await call("people");
          pickName(slot, passcode, people);
        } catch (error) {
          setToken("");
          status.textContent = error.message;
          input.select();
        }
      },
    },
    input,
    h("button", { type: "submit", class: "button button-primary" }, "Continue"),
  );
  // mount(), not replaceChildren(): it skips a null instead of printing "null".
  mount(
    slot,
    form,
    status,
    BACKEND === "local" ? h("p", { class: "small" }, "Local prototype: the passcode is “sample”.") : null,
  );
  input.focus();
}

function pickName(slot, passcode, people) {
  const choose = (who) => {
    setToken(passcodeToken(passcode, who));
    boot();
  };
  const guestName = h("input", { type: "text", autocomplete: "name", placeholder: "Your name", "aria-label": "Your name" });
  const guestForm = h(
    "form",
    {
      class: "sign-in-form",
      onsubmit: (event) => {
        event.preventDefault();
        if (guestName.value.trim()) choose({ guest: guestName.value.trim() });
        else guestName.focus();
      },
    },
    guestName,
    h("button", { type: "submit", class: "button button-ghost" }, "Continue"),
  );
  const lede = slot.parentElement?.querySelector(".sign-in-lede");
  if (lede) lede.textContent = "";
  mount(
    slot,
    h("h2", { class: "sign-in-step" }, "Select your name"),
    ...people
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((person) =>
        h(
          "button",
          { type: "button", class: "button button-ghost", onclick: () => choose({ person: person.email }) },
          person.name,
        ),
      ),
    h(
      "details",
      { class: "sign-in-guest", open: !people.length },
      h("summary", {}, people.length ? "Name not listed" : "Enter your name"),
      h("p", { class: "small" }, "You can search for and add parts."),
      guestForm,
    ),
  );
}

function loadGoogleSignIn() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve();
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Google sign-in could not be loaded. Check the internet connection."));
    document.head.appendChild(script);
  });
}

function signOut() {
  setToken("");
  if (window.google?.accounts?.id) google.accounts.id.disableAutoSelect();
  location.hash = "#/";
  showSignIn();
}

function showFatal(error) {
  mount(
    app,
    h(
      "main",
      { class: "sign-in", "data-scheme": "dark", id: "main" },
      h(
        "div",
        { class: "sign-in-card" },
        h("h1", {}, "The inventory could not be loaded"),
        h("p", {}, error.message),
        h("button", { type: "button", class: "button button-primary", onclick: () => boot() }, "Try again"),
      ),
    ),
  );
}

/* ------------------------------------------------------------------------ */
/* The app shell                                                             */
/* ------------------------------------------------------------------------ */

// A save the sheet turned down: the store reloaded from the sheet, so draw
// the page again with what's really there.
window.addEventListener("inventory:reloaded", () => refresh());

let mainEl;
let navLinks = [];
let currentNav = ""; // the nav item the open page belongs to
let drawBottomNav = () => {};

// Someone chose different bottom bar buttons on the Settings page.
window.addEventListener("inventory:bottom-bar", () => drawBottomNav());

/** Highlight the open page in the menus. */
function markCurrent() {
  for (const link of navLinks) {
    if (link.dataset.nav.split(" ").includes(currentNav)) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

/** The phone's bottom bar: the four chosen pages, then a menu of the rest. */
function bottomBar() {
  const pages = myPages();
  const chosen = getBottomBar();
  const inBar = chosen.map((id) => pages.find((page) => page.id === id));
  const rest = pages.filter((page) => !chosen.includes(page.id));

  const menu = h(
    "div",
    { class: "menu bottom-menu", id: "bottom-menu", hidden: true },
    rest.map((page) => h("a", { href: page.href, "data-nav": page.id }, icon(page.icon), page.label)),
    h("a", { class: "bottom-menu-settings", href: "#/settings", "data-nav": "settings" }, icon("sliders"), "Settings"),
  );
  const show = (open) => {
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) {
      document.addEventListener("click", outside);
      document.addEventListener("keydown", escape);
    } else {
      document.removeEventListener("click", outside);
      document.removeEventListener("keydown", escape);
    }
  };
  // Tapping a page in the menu, or anywhere else, closes it.
  const outside = (event) => {
    if (!button.contains(event.target)) show(false);
  };
  const escape = (event) => {
    if (event.key !== "Escape") return;
    show(false);
    button.focus();
  };
  const button = h(
    "button",
    {
      type: "button",
      // Highlighted when the open page is one of the pages in the menu.
      "data-nav": [...rest.map((page) => page.id), "settings"].join(" "),
      "aria-expanded": "false",
      "aria-controls": "bottom-menu",
      onclick: () => show(menu.hidden),
    },
    icon("menu"),
    "Menu",
  );

  return [
    ...inBar.map((page) =>
      h(
        "a",
        { href: page.href, "data-nav": page.id, class: page.id === "add" ? "bottom-add" : "" },
        page.id === "add" ? h("span", { class: "add-dot" }, icon(page.icon)) : icon(page.icon),
        page.short || page.label,
      ),
    ),
    button,
    menu,
  ];
}

function showApp() {
  const user = store.user;
  const saving = h("span", { class: "saving", hidden: true, "aria-live": "polite" }, h("span", { class: "spinner" }), "Saving");
  onSaving((busy) => (saving.hidden = !busy));

  const menu = h(
    "div",
    { class: "menu", hidden: true, role: "menu" },
    h("div", { class: "menu-head" }, h("strong", {}, user.name), h("span", { class: "small muted" }, user.role || "")),
    h("a", { href: "#/scan", role: "menuitem" }, icon("scan"), "Scan a label"),
    can("Users") ? h("a", { href: "#/users", role: "menuitem" }, icon("users"), "Users") : null,
    h("a", { href: "#/settings", role: "menuitem" }, icon("sliders"), "Settings"),
    h("button", { type: "button", role: "menuitem", onclick: signOut }, icon("logout"), "Sign out"),
  );
  const userButton = h(
    "button",
    {
      type: "button",
      class: "user-button",
      "aria-haspopup": "menu",
      "aria-expanded": "false",
      "aria-label": `Signed in as ${user.name}`,
      onclick: (event) => {
        event.stopPropagation();
        menu.hidden = !menu.hidden;
        userButton.setAttribute("aria-expanded", String(!menu.hidden));
      },
    },
    h("span", { class: "avatar", "aria-hidden": "true" }, initials(user.name)),
  );
  document.addEventListener("click", (event) => {
    if (!menu.hidden && !menu.contains(event.target)) {
      menu.hidden = true;
      userButton.setAttribute("aria-expanded", "false");
    }
  });
  menu.addEventListener("click", (event) => {
    if (event.target.closest("a")) menu.hidden = true;
  });

  const desktopLinks = myPages().filter((item) => !item.phoneOnly).map((item) => h("a", { class: "nav-link", href: item.href, "data-nav": item.id }, item.label));
  const bottomNav = h("nav", { class: "bottom-nav", "aria-label": "Inventory" });
  drawBottomNav = () => {
    const bar = bottomBar();
    mount(bottomNav, bar);
    navLinks = [...desktopLinks, ...bottomNav.querySelectorAll("[data-nav]")];
    markCurrent();
  };
  drawBottomNav();

  mainEl = h("main", { id: "main", tabindex: "-1" });

  mount(
    app,
    h(
      "header",
      { class: "app-header" },
      h(
        "div",
        { class: "app-header-inner" },
        h(
          "a",
          { class: "brand", href: "#/", "aria-label": "Antares inventory home" },
          h("img", { src: "assets/brand/star-blue.png", alt: "", width: "19", height: "24" }),
          h("span", { class: "brand-text" }, "Antares", h("span", { class: "brand-number" }, "6962")),
          h("span", { class: "brand-app" }, "Inventory"),
        ),
        h("nav", { class: "nav", "aria-label": "Inventory" }, desktopLinks, h("a", { class: "button button-primary button-small", href: "#/add", "data-nav": "add" }, icon("plus"), "Add a part")),
        saving,
        userButton,
      ),
      menu,
    ),
    BACKEND === "local"
      ? h(
          "div",
          { class: "proto-bar" },
          h(
            "div",
            { class: "shell-wide" },
            h("strong", {}, "Local prototype."),
            h("span", {}, "Sample data, saved only in this browser. The real sheet is not affected."),
            h(
              "button",
              {
                type: "button",
                onclick: async () => {
                  await call("reset");
                  await loadAll();
                  if (can("Orders")) await loadOrders();
                  toast("Sample data reset.");
                  navigate("/");
                },
              },
              "Reset sample data",
            ),
          ),
        )
      : null,
    mainEl,
    h(
      "footer",
      { class: "app-footer" },
      h(
        "div",
        { class: "shell-wide" },
        h("span", {}, "Antares · FRC Team 6962 · Inventory"),
        h("span", {}, h("a", { href: CONFIG.websiteUrl }, "team6962.com"), h("span", { class: "app-version", title: "App version" }, ` · v${VERSION}`)),
      ),
    ),
    bottomNav,
  );

  startRouter(ROUTES, (route, context) => {
    currentNav = route.nav;
    markCurrent();
    document.title = `${route.title} | Antares Inventory`;
    mainEl.replaceChildren();
    try {
      return route.page(mainEl, context);
    } catch (error) {
      console.error(error);
      mount(mainEl, h("div", { class: "shell page" }, h("div", { class: "empty" }, h("strong", {}, "This page could not be displayed"), error.message)));
      return null;
    }
  });
}

// Start last, once everything above is defined: with a saved copy the app
// draws straight away, before any waiting.
boot();
