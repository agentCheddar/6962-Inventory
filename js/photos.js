/**
 * Photos. A phone photo is 3–5 MB; the app shrinks it to about 150 KB before
 * sending it, so adding a part works on the shop's wifi.
 */
import { BACKEND, call } from "./api.js";
import { joinZoom, splitZoom } from "./photo-zoom.js";

/** The longest side of a saved photo, in pixels. The prototype keeps photos in
 *  the browser, which has less room. */
export const MAX_SIDE = BACKEND === "local" ? 640 : 1200;

/** Read an image file and return a smaller JPEG as a data: URL. */
export async function shrinkPhoto(file, maxSide = MAX_SIDE, quality = 0.82) {
  if (!file || !file.type.startsWith("image/")) throw new Error("This file is not a photo.");
  const bitmap = await loadBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  // White behind transparent PNGs, like the vendor photos.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  if (bitmap.close) bitmap.close();
  return canvas.toDataURL("image/jpeg", quality);
}

async function loadBitmap(file) {
  if ("createImageBitmap" in window) {
    try {
      // Respect the phone's rotation flag so photos aren't sideways.
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      // Some browsers can't decode every format this way; fall through.
    }
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The photo could not be opened. Use a JPEG or PNG."));
    img.src = URL.createObjectURL(file);
  });
}

/**
 * Turn a photo choice into a link to store on the sheet. Vendor photos are
 * already links; a new photo is uploaded first. A zoom set by hand stays on
 * the end of the link.
 */
export async function photoToLink(photo, name) {
  if (!photo) return "";
  if (!photo.startsWith("data:")) return photo;
  const { src, fit } = splitZoom(photo);
  const result = await call("uploadPhoto", { dataUrl: src, name: String(name || "photo").slice(0, 80) });
  return joinZoom(result.url, fit);
}
