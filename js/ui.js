/**
 * Small helpers for building the page. Everything on screen is made with h(),
 * which sets text with textContent, so a part name typed into the sheet can
 * never inject HTML into the app.
 */

/**
 * Make an element. h("a", { href: "#/parts", class: "nav-link" }, "Parts")
 * - Attributes starting with "on" become event listeners (onclick, oninput).
 * - true adds a bare attribute, false/null/undefined leaves it off.
 * - Children can be strings, numbers, elements, arrays, or null (skipped).
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === false || value === null || value === undefined) continue;
    if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "style" && typeof value === "object") {
      for (const [prop, v] of Object.entries(value)) el.style.setProperty(prop, v);
    } else if (key === "value" && "value" in el) {
      el.value = value;
    } else if (value === true) {
      el.setAttribute(key, "");
    } else {
      el.setAttribute(key, String(value));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(el, child);
    else if (child instanceof Node) el.appendChild(child);
    else el.appendChild(document.createTextNode(String(child)));
  }
}

/** Replace everything inside an element. */
export function mount(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

/* ------------------------------------------------------------------------ */
/* Icons: simple line drawings, 24×24.                                       */
/* ------------------------------------------------------------------------ */

const ICONS = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm9 16-4.2-4.2",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  box: "M3 7.5 12 3l9 4.5v9L12 21l-9-4.5v-9Zm0 0L12 12l9-4.5M12 12v9",
  map: "M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5L9 4Zm0 0v13.5m6-11v13.5",
  wrench:
    "M14.7 6.3a4 4 0 0 0-5.4 5.1L3.5 17.2a1.8 1.8 0 0 0 2.5 2.5l5.8-5.8a4 4 0 0 0 5.1-5.4l-2.6 2.6-2.3-.4-.4-2.3 3.1-2.1Z",
  cart: "M3 4h2.5l2.2 11h10.6L20.5 7H6.2M9 19.5v.01M17 19.5v.01",
  truck: "M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a1.8 1.8 0 1 0 0-3.6A1.8 1.8 0 0 0 7 19ZM17.5 19a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6Z",
  case: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9.5a1 1 0 1 0 0-.01",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM3 20a6 6 0 0 1 12 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14a5 5 0 0 1 3 6",
  logout: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
  home: "M4 11 12 4l8 7v9h-5v-6H9v6H4z",
  tag: "M4 4h8l8.5 8.5-8 8L4 12zM8.2 8.2v.01",
  print: "M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z",
  check: "M5 12.5 10 17l9-10",
  x: "M6 6l12 12M18 6 6 18",
  edit: "M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4",
  refresh: "M20 5v5h-5M4 19v-5h5M19.4 10A8 8 0 0 0 5.6 7.6L4 9.5M4.6 14a8 8 0 0 0 13.8 2.4l1.6-1.9",
  swap: "M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7",
  move: "M12 3v18M3 12h18M12 3 9 6M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11v6M12 7.5v.01",
  alert: "M12 4 2.5 20h19L12 4ZM12 10v5M12 17.5v.01",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  star: "M12 2c.6 5.2 4.8 9.4 10 10-5.2.6-9.4 4.8-10 10-.6-5.2-4.8-9.4-10-10 5.2-.6 9.4-4.8 10-10Z",
  menu: "M4 6h16M4 12h16M4 18h16",
  list: "M8 6h12M8 12h12M8 18h12M4 6v.01M4 12v.01M4 18v.01",
  back: "M15 5l-7 7 7 7",
  sliders: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  archive: "M3 5h18v4H3zM5 9v10h14V9M10 13h4",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z",
};

/** An inline icon. Purely decorative: give the button around it a label. */
export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", name === "star" ? "currentColor" : "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", name === "star" ? "0" : "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icon");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[name] || ICONS.box);
  svg.appendChild(path);
  return svg;
}

/* ------------------------------------------------------------------------ */
/* Toasts                                                                    */
/* ------------------------------------------------------------------------ */

/** A short message at the bottom of the screen. */
export function toast(message, { error = false, action = null, timeout = 4200 } = {}) {
  const host = document.getElementById("toasts");
  const el = h(
    "div",
    { class: error ? "toast toast-error" : "toast", role: error ? "alert" : "status" },
    h("span", {}, message),
    action ? h("button", { type: "button", onclick: () => { action.run(); el.remove(); } }, action.label) : null,
  );
  host.appendChild(el);
  // An open dialog covers the whole page, messages included. Showing the
  // messages again as a "popover" puts them back on top of it. Only then:
  // browsers give popovers a size of their own, which can fill a phone.
  if (host.showPopover) {
    if (host.matches(":popover-open")) host.hidePopover();
    host.popover = document.querySelector("dialog[open]") ? "manual" : null;
    if (host.popover) host.showPopover();
  }
  setTimeout(() => el.remove(), error ? timeout * 2 : timeout);
}

/* ------------------------------------------------------------------------ */
/* Dialogs                                                                   */
/* ------------------------------------------------------------------------ */

/**
 * Open a dialog. Returns { close, body, dialog }. `content` is an element or
 * a function that receives the controls. `actions` are buttons for the footer.
 * Resolves `closed` with whatever value close() was given.
 */
export function openModal({ title, content, actions = [], wide = false, onClose = null }) {
  let result;
  let resolveClosed;
  const closed = new Promise((resolve) => (resolveClosed = resolve));
  const body = h("div", { class: "modal-body" });
  const foot = h("div", { class: "modal-foot" });
  const dialog = h(
    "dialog",
    { class: wide ? "modal modal-wide" : "modal", "aria-label": title },
    h(
      "div",
      { class: "modal-inner" },
      h(
        "div",
        { class: "modal-head" },
        h("h2", {}, title),
        h("button", { class: "icon-button", type: "button", "aria-label": "Close", onclick: () => close() }, icon("x")),
      ),
      body,
      foot,
    ),
  );

  function close(value) {
    result = value;
    if (dialog.open) dialog.close();
  }

  dialog.addEventListener("close", () => {
    dialog.remove();
    if (onClose) onClose(result);
    resolveClosed(result);
  });
  // Clicking the dimmed backdrop closes the dialog.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });

  const controls = { close, body, foot, dialog, closed };
  append(body, [typeof content === "function" ? content(controls) : content]);
  setFooter(foot, actions, controls);
  if (!foot.childNodes.length) foot.hidden = true;

  document.body.appendChild(dialog);
  dialog.showModal();
  return controls;
}

function setFooter(foot, actions, controls) {
  for (const action of actions) {
    foot.appendChild(
      h(
        "button",
        {
          type: "button",
          class: `button ${action.primary ? "button-primary" : action.danger ? "button-danger" : "button-ghost"}`,
          onclick: () => action.run(controls),
        },
        action.label,
      ),
    );
  }
}

/** Ask a yes/no question. Resolves true or false. */
export async function confirmDialog(title, message, yesLabel = "Yes", { danger = false } = {}) {
  const modal = openModal({
    title,
    content: h("p", {}, message),
    actions: [
      { label: "Cancel", run: (m) => m.close(false) },
      { label: yesLabel, primary: !danger, danger, run: (m) => m.close(true) },
    ],
  });
  return Boolean(await modal.closed);
}

/* ------------------------------------------------------------------------ */
/* Form fields                                                               */
/* ------------------------------------------------------------------------ */

let fieldCount = 0;

/**
 * A labelled field. `control` is an input/select/textarea element; it gets an
 * id so the label is tied to it.
 */
export function field(label, control, { hint = "", required = false, wide = false } = {}) {
  const id = control.id || `f${++fieldCount}`;
  control.id = id;
  return h(
    "div",
    { class: wide ? "field field-wide" : "field" },
    h("label", { for: id }, label, required ? h("span", { class: "req", "aria-hidden": "true" }, " *") : null),
    control,
    hint ? h("span", { class: "hint" }, hint) : null,
  );
}

/** A <select> with the given options. Options can be strings or {value,label}. */
export function select(options, value = "", attrs = {}) {
  const el = h("select", attrs);
  for (const option of options) {
    const opt = typeof option === "string" ? { value: option, label: option || "—" } : option;
    el.appendChild(h("option", { value: opt.value }, opt.label));
  }
  el.value = value ?? "";
  return el;
}

/** A text input with a list of suggestions that still accepts anything. */
export function suggestInput(suggestions, value = "", attrs = {}) {
  const listId = `l${++fieldCount}`;
  const input = h("input", { type: "text", list: listId, autocomplete: "off", ...attrs, value });
  const list = h("datalist", { id: listId }, suggestions.map((s) => h("option", { value: s })));
  // The datalist has to be in the document; keep it next to the input.
  const wrap = h("span", { style: { display: "contents" } }, input, list);
  wrap.input = input;
  return wrap;
}

/* ------------------------------------------------------------------------ */
/* Formatting                                                                */
/* ------------------------------------------------------------------------ */

export function initials(name) {
  return (
    String(name || "?")
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0].toUpperCase())
      .join("") || "?"
  );
}

export function formatDate(value) {
  if (!value) return "";
  // "2027-03-05" is a calendar day, not midnight in London.
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  const date = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** Today as "2026-12-17", in this computer's time zone. */
export function todayText() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function formatMoney(value) {
  const n = Number(value);
  if (!value && value !== 0) return "";
  if (Number.isNaN(n)) return String(value);
  return n.toLocaleString(undefined, { style: "currency", currency: "USD" });
}

/** "a", "a and b", "a, b and c" */
export function listJoin(items) {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function plural(n, word, pluralWord = `${word}s`) {
  return `${n} ${n === 1 ? word : pluralWord}`;
}

/** Natural sort: "SB-2" before "SB-10". */
export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function debounce(fn, wait = 250) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}
