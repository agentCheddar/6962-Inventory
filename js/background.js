/**
 * "Remove background" on the photo picker: keeps the part and makes everything
 * behind it white, like a store photo. The work is done on this device by
 * js/background-worker.js; the photo isn't sent anywhere.
 */
import { MAX_SIDE } from "./photos.js";
import { readableLink } from "./photo-zoom.js";

/** Give up after this long. The first time also downloads the AI model. */
const LONGEST = 120000;

/** The photo with a white background, as a data: URL. */
export async function removeBackground(src) {
  const picture = await readPhoto(src);
  const done = await new Promise((resolve) => {
    const worker = new Worker(new URL("./background-worker.js", import.meta.url), { type: "module" });
    const finish = (result) => {
      clearTimeout(timer);
      worker.terminate(); // frees the memory the model used
      resolve(result);
    };
    const timer = setTimeout(() => finish({ error: "It took too long." }), LONGEST);
    worker.onmessage = (event) => finish(event.data);
    worker.onerror = (event) => finish({ error: event.message || "The worker did not start." });
    worker.postMessage({ pixels: picture.data, width: picture.width, height: picture.height }, [picture.data.buffer]);
  });
  if (done.empty) throw new Error("No part was found in this photo. Take another photo closer to the part.");
  if (!done.pixels) {
    console.warn("Removing the background failed:", done.error); // the exact reason, for whoever is fixing it
    throw new Error("The background could not be removed. Check the connection and try again.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext("2d").putImageData(new ImageData(done.pixels, picture.width, picture.height), 0, 0);
  return canvas.toDataURL("image/jpeg", 0.88);
}

/** The photo's pixels. Some stores only let their photos be shown, not read. */
async function readPhoto(src) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.referrerPolicy = "no-referrer";
  img.src = readableLink(src, MAX_SIDE);
  try {
    await img.decode();
  } catch {
    throw new Error("This photo cannot be edited. Take or select a photo instead.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#ffffff"; // behind see-through PNGs
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(img, 0, 0, canvas.width, canvas.height);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}
