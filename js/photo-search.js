/**
 * Search by photo: take a photo of a part, and an AI service picks out the
 * parts it could be. The photo is taken on the Scan page (js/pages/scan.js),
 * this file does the searching, and js/pages/photo.js shows what was found.
 * The AI is asked by the server (searchPhoto_ in apps-script/Code.gs), which
 * has the key.
 */
import { h, icon } from "./ui.js";
import { call } from "./api.js";
import { can } from "./store.js";
import { currentHash, navigate, refresh } from "./router.js";
import { shrinkPhoto } from "./photos.js";

/** Big enough to read the print on a part, small enough to send quickly. */
const PHOTO_SIZE = 800;

/**
 * The latest search. It's kept while the app is open, so going back from a
 * part shows the same results again without another search.
 *   status  "" (none yet), "searching", "done" or "failed"
 *   sizes   the specs picked under "Narrow by size", and sizeType their type
 */
export const latest = { status: "", photo: "", ids: [], sample: false, error: "", sizes: {}, sizeType: "" };

/** Goes up by one for each search, so a slow old answer can't replace a new one. */
let searches = 0;

/** The camera button for the end of a search box. It opens the Scan page. */
export function cameraLink() {
  const label = can("Photo search") ? "Scan a label or take a photo" : "Scan a label";
  return h("a", { class: "search-action", href: "#/scan", "aria-label": label, title: label }, icon("camera"));
}

/** Search with what the camera shows right now. */
export function searchWithVideo(video) {
  // Copied at once: the camera turns off when the page changes.
  const photo = grabFrame(video);
  search(() => photo);
}

/** Search with a photo that's already on the device, for when the camera can't be used. */
export function choosePhoto() {
  const input = h("input", { type: "file", accept: "image/*", class: "visually-hidden", "aria-hidden": "true", tabindex: "-1" });
  const done = () => input.remove();
  input.addEventListener("cancel", done);
  input.addEventListener("change", () => {
    const file = input.files[0];
    done();
    if (file) search(() => shrinkPhoto(file, PHOTO_SIZE, 0.8));
  });
  // iPhones ignore a file box that isn't on the page.
  document.body.append(input);
  input.click();
}

/**
 * The part of the video that's on screen, as a small JPEG. The video is wider
 * or taller than its box, and the edges that are cut off aren't sent.
 */
function grabFrame(video) {
  const box = video.getBoundingClientRect();
  const zoom = Math.max(box.width / video.videoWidth, box.height / video.videoHeight);
  const width = box.width / zoom;
  const height = box.height / zoom;
  const scale = Math.min(1, PHOTO_SIZE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d").drawImage(video, (video.videoWidth - width) / 2, (video.videoHeight - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

async function search(getPhoto) {
  const mine = ++searches;
  Object.assign(latest, { status: "searching", photo: "", ids: [], sample: false, error: "", sizes: {}, sizeType: "" });
  navigate("/photo");
  try {
    const photo = await getPhoto();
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
