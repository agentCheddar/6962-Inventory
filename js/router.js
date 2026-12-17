/**
 * Pages are addressed by the part of the URL after "#", like
 * team6962.com/inventory/#/part/7f05d36a. Hash addresses work on GitHub Pages
 * with no server setup, and a link to a part can be shared or bookmarked.
 */

let routes = [];
let mountPage = null;
let cleanup = null;
let listening = false;

export function startRouter(routeList, mount) {
  routes = routeList;
  mountPage = mount;
  if (!listening) {
    window.addEventListener("hashchange", () => show());
    listening = true;
  }
  show();
}

export function currentHash() {
  const raw = location.hash.replace(/^#/, "") || "/";
  const [path, queryString = ""] = raw.split("?");
  return { path, query: new URLSearchParams(queryString) };
}

/** Go to a page: navigate("/part/7f05d36a"). */
export function navigate(path) {
  if (location.hash === `#${path}`) show();
  else location.hash = path;
}

/** Draw the current page again after data changed, keeping the scroll. */
export function refresh() {
  show({ keepScroll: true });
}

function show({ keepScroll = false } = {}) {
  const { path, query } = currentHash();
  for (const route of routes) {
    const match = route.pattern.exec(path);
    if (!match) continue;
    if (cleanup) cleanup();
    const scroll = window.scrollY;
    const params = match.slice(1).map((p) => (p === undefined ? undefined : decodeURIComponent(p)));
    cleanup = mountPage(route, { params, query, path }) || null;
    window.scrollTo(0, keepScroll ? scroll : 0);
    return;
  }
  navigate("/");
}
