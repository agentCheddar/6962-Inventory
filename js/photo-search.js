/**
 * Search by photo: take a photo of a part, and an AI service picks out the
 * parts it could be. This file has the camera button and does the searching;
 * js/pages/photo.js shows what was found. The AI is asked by the server
 * (searchPhoto_ in apps-script/Code.gs), which has the key.
 */
import { h, icon, openModal } from "./ui.js";
import { call } from "./api.js";
import { can } from "./store.js";
import { currentHash, navigate, refresh } from "./router.js";
import { shrinkPhoto } from "./photos.js";

/** Big enough to read the print on a part, small enough to send quickly. */
const PHOTO_SIZE = 800;

/** Set once this device has shown the note about where photos go. */
const NOTE_KEY = "inventory-photo-note";

/**
 * The latest search. It's kept while the app is open, so going back from a
 * part shows the same results again without another search.
 *   status  "" (none yet), "searching", "done" or "failed"
 *   sizes   the specs picked under "Narrow by size", and sizeType their type
 */
export const latest = { status: "", photo: "", ids: [], sample: false, error: "", sizes: {}, sizeType: "" };

/** Goes up by one for each search, so a slow old answer can't replace a new one. */
let searches = 0;

/** The camera button for the end of a search box. Null until the server has a key. */
export function photoButton() {
  if (!can("Photo search")) return null;
  return h("button", { type: "button", class: "search-action search-photo", "aria-label": "Search by photo", title: "Search by photo", onclick: takePhoto }, icon("camera"));
}

/** Open the camera (or, on a computer, the file window) and search with the photo. */
export function takePhoto() {
  let seen = false;
  try {
    seen = Boolean(localStorage.getItem(NOTE_KEY));
  } catch {
    // Private browsing can refuse; the note then shows each time.
  }
  if (seen) return openCamera();
  openModal({
    title: "Search by photo",
    content: h("p", { style: { margin: 0 } }, "Photograph one part, close up, with no people in the photo. The photo is sent to an AI service to find matching parts. The inventory does not save it."),
    actions: [
      {
        label: "Take photo",
        primary: true,
        run: (modal) => {
          try {
            localStorage.setItem(NOTE_KEY, "1");
          } catch {
            // As above.
          }
          modal.close();
          // Straight from the tap: phones only open the camera then.
          openCamera();
        },
      },
    ],
  });
}

function openCamera() {
  // "capture" opens the back camera at once instead of asking where from.
  const input = h("input", { type: "file", accept: "image/*", capture: "environment", class: "visually-hidden", "aria-hidden": "true", tabindex: "-1" });
  const done = () => input.remove();
  input.addEventListener("cancel", done);
  input.addEventListener("change", () => {
    const file = input.files[0];
    done();
    if (file) searchWith(file);
  });
  // iPhones ignore a file box that isn't on the page.
  document.body.append(input);
  input.click();
}

async function searchWith(file) {
  const mine = ++searches;
  Object.assign(latest, { status: "searching", photo: "", ids: [], sample: false, error: "", sizes: {}, sizeType: "" });
  navigate("/photo");
  try {
    const photo = await shrinkPhoto(file, PHOTO_SIZE, 0.8);
    if (mine !== searches) return;
    latest.photo = photo;
    redraw();
    const found = await call("searchPhoto", { dataUrl: photo });
    if (mine !== searches) return;
    Object.assign(latest, { status: "done", ids: found.ids || [], sample: Boolean(found.sample) });
  } catch (error) {
    if (mine !== searches) return;
    Object.assign(latest, { status: "failed", error: error.message });
  }
  redraw();
}

/** Draw the results, unless the person has gone to another page meanwhile. */
function redraw() {
  if (currentHash().path === "/photo") refresh();
}
