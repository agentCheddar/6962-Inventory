/**
 * The part search box in the top bar, on every page.
 *
 * On the Parts page it filters the list as you type. On any other page the
 * best matches drop down under the box, so nobody loses the page they're on
 * by searching. Enter opens the full list on the Parts page.
 */
import { collator, h, icon } from "./ui.js";
import { focusOnComputer, partListItem, placeResults, stockBadge, whereText } from "./components.js";
import { allParts, matches, partHaystack } from "./store.js";
import { cameraLink } from "./photo-search.js";
import { navigate } from "./router.js";

/** How many parts and places the drop-down shows before "View all". */
const MAX_PARTS = 8;
const MAX_PLACES = 4;

let bar = null;
let input = null;
let results = null;
/** Set by the Parts page while it's open: called with the words typed. */
let filterPage = null;
/** True just after a result is picked, so its words stay in the box. */
let picked = false;

/** Draw the search box. main.js puts it in the top bar. */
export function searchBar() {
  input = h("input", { type: "search", placeholder: "Search parts", "aria-label": "Search parts", autocomplete: "off", enterkeyhint: "search", oninput: search, onfocus: search, onclick: search });
  results = h("div", { class: "search-results", hidden: true, role: "region", "aria-label": "Search results", onclick: (event) => (picked = Boolean(event.target.closest("a"))) });
  const form = h(
    "form",
    {
      class: "search",
      role: "search",
      onsubmit: (event) => {
        event.preventDefault();
        const words = input.value.trim();
        input.blur(); // puts a phone's keyboard away
        close();
        if (!filterPage) navigate(words ? `/parts?q=${encodeURIComponent(words)}` : "/parts");
      },
    },
    icon("search"),
    input,
    cameraLink(),
  );
  bar = h("div", { class: "top-search" }, form, results);
  return bar;
}

/**
 * For a page that shows what's found itself. The box starts with `words`, and
 * onType is called with what's typed. The page returns the answer to the
 * router, which calls it when the page is left.
 */
export function filterWithSearchBar(words, onType) {
  filterPage = onType;
  if (!input.value) input.value = words;
  // The page was drawn again while someone was typing: keep what they typed.
  else if (input.value.trim() !== words) onType(input.value);
  close();
  if (!words) focusOnComputer(input);
  return () => (filterPage = null);
}

/** Put the typing cursor in the box, on computers only. */
export function focusSearchBar() {
  focusOnComputer(input);
}

/** Someone typed, or came back to the box. */
function search(event) {
  if (filterPage) {
    if (event.type === "input") filterPage(input.value);
    return;
  }
  showResults();
}

/** The page was drawn again, maybe with newer data: do the same here. */
export function redrawResults() {
  if (results && !results.hidden) showResults();
}

function showResults() {
  const words = input.value.trim();
  if (!words) return close();
  const found = allParts()
    .filter((part) => matches(partHaystack(part), words))
    .sort((a, b) => collator.compare(a.Name || "", b.Name || ""));
  const places = placeResults(words, MAX_PLACES);
  results.replaceChildren(
    ...[
      found.length ? h("ul", { class: "list" }, found.slice(0, MAX_PARTS).map((part) => partListItem(part, whereText(part), stockBadge(part)))) : null,
      found.length > MAX_PARTS ? h("a", { class: "button button-ghost button-small", href: `#/parts?q=${encodeURIComponent(words)}` }, `View all ${found.length} parts`) : null,
      found.length || places ? null : h("div", { class: "empty" }, h("strong", {}, "No results"), "Use fewer words."),
      places,
    ].filter(Boolean),
  );
  results.hidden = false;
  fitScreen();
}

function close() {
  if (results) results.hidden = true;
}

/** Keep the results above a phone's keyboard and bottom bar, so all of them can be reached. */
function fitScreen() {
  if (!results || results.hidden) return;
  const screen = window.visualViewport;
  const barTop = document.querySelector(".bottom-nav")?.getBoundingClientRect().top || Infinity; // 0 when it's hidden
  const bottom = Math.min(screen ? screen.offsetTop + screen.height : window.innerHeight, barTop);
  results.style.maxHeight = `${Math.max(160, bottom - results.getBoundingClientRect().top - 12)}px`;
}
window.visualViewport?.addEventListener("resize", fitScreen);

// Clicking anywhere else, tabbing away or Escape closes the results.
document.addEventListener("pointerdown", (event) => {
  if (!bar?.contains(event.target)) close();
});
document.addEventListener("focusin", (event) => {
  if (!bar?.contains(event.target)) close();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") close();
});

// Another page opened. The words stay if it was picked from the results, so
// it's easy to go back to them and pick again. The Parts page then puts its
// own words in the box. This runs before the router draws the page: main.js
// imports this file before it starts the router.
window.addEventListener("hashchange", () => {
  close();
  if (!picked && input) input.value = "";
  picked = false;
});
