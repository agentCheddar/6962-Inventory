/**
 * Scan a QR label or a vendor barcode with the phone camera, or type the code.
 * The team's QR labels hold the 8-character ID of a part or a location.
 *
 * Scanning uses the browser's built-in BarcodeDetector (Chrome and Edge on
 * Android, and recent Chrome on desktop). Where it isn't available, such as
 * Safari on iPhone, the page offers the typed box instead.
 */
import { h, icon, toast } from "../ui.js";
import { pageBand } from "../components.js";
import { allLocations, allParts } from "../store.js";
import { navigate } from "../router.js";

/** Find what a code points to: a part or a location, by any of its numbers. */
export function resolveCode(raw) {
  const code = String(raw || "").trim();
  if (!code) return null;
  // A label might hold a full app link; keep just the ID from it.
  const fromLink = /#\/(?:part|locations)\/([0-9a-f]{8})/i.exec(code);
  const value = (fromLink ? fromLink[1] : code).toLowerCase();

  const part = allParts({ archived: true }).find((p) =>
    [p.PartID, p.Barcode, p["Vendor part number"], p["Team part number"]].some((v) => v && String(v).toLowerCase() === value),
  );
  if (part) return { kind: "part", id: part.PartID };
  const loc = allLocations({ archived: true }).find((l) => [l.LocationID, l.Label].some((v) => v && String(v).toLowerCase() === value));
  if (loc) return { kind: "location", id: loc.LocationID };
  return null;
}

function go(result) {
  navigate(result.kind === "part" ? `/part/${result.id}` : `/locations/${result.id}`);
}

export default function scanPage(main) {
  const status = h("p", { class: "muted", role: "status" });
  const video = h("video", { playsinline: true, muted: true, autoplay: true });
  const scanner = h("div", { class: "scanner", hidden: true }, video, h("div", { class: "scanner-frame" }));
  const input = h("input", { type: "text", placeholder: "7f05d36a, SB-30 or a barcode", autocomplete: "off", autocapitalize: "off", "aria-label": "Code" });
  const typed = h(
    "form",
    {
      class: "inline-input",
      onsubmit: (event) => {
        event.preventDefault();
        const result = resolveCode(input.value);
        if (result) go(result);
        else toast(`Nothing has the code “${input.value.trim()}”.`, { error: true });
      },
    },
    input,
    h("button", { type: "submit", class: "button button-primary" }, "Find"),
  );

  main.append(
    pageBand({ eyebrow: "Labels", title: "Scan a label", lede: "Point the camera at a QR label or a barcode on the package." }),
    h("div", { class: "shell page stack", style: { "max-width": "640px" } }, scanner, status, h("div", { class: "card stack" }, h("h2", {}, "Or type the code"), typed)),
  );

  let stream = null;
  let stopped = false;
  let timer = null;

  async function start() {
    if (!("BarcodeDetector" in window)) {
      status.textContent = "This browser can't scan codes. Type the code instead, or use Chrome on Android.";
      return;
    }
    let detector;
    try {
      detector = new window.BarcodeDetector({ formats: ["qr_code", "code_128", "ean_13", "upc_a", "code_39"] });
    } catch {
      detector = new window.BarcodeDetector();
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    } catch {
      status.textContent = "The camera isn't available. Allow camera access, or type the code below.";
      return;
    }
    if (stopped) return stop();
    video.srcObject = stream;
    scanner.hidden = false;
    status.textContent = "Looking for a code…";
    const tick = async () => {
      if (stopped) return;
      try {
        const codes = await detector.detect(video);
        for (const code of codes) {
          const result = resolveCode(code.rawValue);
          if (result) {
            stop();
            go(result);
            return;
          }
          status.textContent = `Saw “${code.rawValue}”, but nothing in the inventory has that code.`;
        }
      } catch {
        // The video isn't ready yet; try again on the next tick.
      }
      timer = setTimeout(tick, 250);
    };
    tick();
  }

  function stop() {
    stopped = true;
    clearTimeout(timer);
    if (stream) for (const track of stream.getTracks()) track.stop();
    stream = null;
  }

  start();
  // Turn the camera off when leaving the page.
  return stop;
}

export { icon };
