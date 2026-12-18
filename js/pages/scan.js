/**
 * Scan a QR label or a vendor barcode with the phone camera, or type the code.
 * The team's QR labels hold the 8-character ID of a part or a location.
 *
 * Scanning uses the browser's built-in BarcodeDetector where there is one
 * (Chrome on Android), which reads QR labels and package barcodes. iPhones
 * have none, in Safari or Chrome, so there the page reads QR labels itself
 * with jsQR (js/vendor/jsQR.js). Package barcodes on an iPhone: type them.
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

/** Load jsQR the first time it's needed. It sets window.jsQR. */
let jsQRLoading = null;
function loadJsQR() {
  jsQRLoading ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = new URL("../vendor/jsQR.js", import.meta.url).href;
    script.onload = () => (window.jsQR ? resolve(window.jsQR) : reject(new Error("jsQR didn't load")));
    script.onerror = () => {
      jsQRLoading = null;
      reject(new Error("jsQR didn't load"));
    };
    document.head.append(script);
  });
  return jsQRLoading;
}

/**
 * Something with detect(video) that resolves to [{ rawValue }], like the
 * browser's BarcodeDetector.
 */
async function makeDetector() {
  if ("BarcodeDetector" in window) {
    try {
      const wanted = ["qr_code", "code_128", "ean_13", "upc_a", "code_39"];
      const supported = window.BarcodeDetector.getSupportedFormats ? await window.BarcodeDetector.getSupportedFormats() : wanted;
      const formats = wanted.filter((f) => supported.includes(f));
      if (formats.includes("qr_code")) return { reader: new window.BarcodeDetector({ formats }), barcodes: true };
    } catch {
      // Fall through to jsQR.
    }
  }
  const jsQR = await loadJsQR();
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return {
    barcodes: false,
    reader: {
      async detect(video) {
        if (!video.videoWidth) return [];
        // A smaller copy of the frame is plenty for a label and much faster.
        const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const image = context.getImageData(0, 0, canvas.width, canvas.height);
        const found = jsQR(image.data, image.width, image.height, { inversionAttempts: "attemptBoth" });
        return found && found.data ? [{ rawValue: found.data }] : [];
      },
    },
  };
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
    h("div", { class: "shell page stack", style: { "max-width": "640px" } }, scanner, status, h("div", { class: "card stack" }, h("h2", {}, "Type code"), typed)),
  );

  let stream = null;
  let stopped = false;
  let timer = null;

  async function start() {
    if (!window.isSecureContext) {
      // Phones only allow the camera on https:// pages, like the live site.
      // The dev server opened over Wi-Fi is plain http://.
      status.textContent = "The camera only works on the live site (https). Type the code below.";
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      status.textContent = "This browser can't use the camera here. Type the code below.";
      return;
    }
    let detector;
    let barcodes = false;
    try {
      ({ reader: detector, barcodes } = await makeDetector());
    } catch {
      status.textContent = "The scanner didn't load. Check the connection and reload, or type the code below.";
      return;
    }
    if (stopped) return;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    } catch {
      status.textContent = "The camera isn't available. Allow camera access, or type the code below.";
      return;
    }
    if (stopped) return stop();
    video.srcObject = stream;
    scanner.hidden = false;
    video.play().catch(() => {});
    status.textContent = barcodes ? "Looking for a code…" : "Looking for a QR label… (for a package barcode, type its number below)";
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
      timer = setTimeout(tick, barcodes ? 250 : 150);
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
