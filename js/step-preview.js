/**
 * A picture of a custom part, made from its STEP file. It's made once, on the
 * device of whoever picks the file, and saved as the part's photo. After that
 * it's an ordinary picture, so nobody else has to load the STEP reader.
 */

/** Give up on a file that takes longer than this (a whole robot, say). */
const LONGEST = 45000;

/** On the end of a photo's link when it's one of these pictures. Browsers
 *  ignore what comes after "#", so the link still works everywhere. */
const MARK = "#step";

/** The picture as a data: URL, or "" if the file can't be drawn. */
export async function stepPicture(file) {
  const bytes = await file.arrayBuffer();
  const drawn = await new Promise((resolve) => {
    let timer = null;
    const worker = new Worker(new URL("./step-worker.js", import.meta.url));
    const finish = (result) => {
      clearTimeout(timer);
      worker.terminate(); // frees the memory the reader used
      resolve(result);
    };
    timer = setTimeout(() => finish({ error: "It took too long." }), LONGEST);
    worker.onmessage = (event) => finish(event.data);
    worker.onerror = (event) => finish({ error: event.message });
    worker.postMessage(bytes, [bytes]);
  });
  if (!drawn.pixels) {
    console.warn("No picture of the STEP file:", drawn.error);
    return "";
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = drawn.size;
  canvas.getContext("2d").putImageData(new ImageData(drawn.pixels, drawn.size, drawn.size), 0, 0);
  return canvas.toDataURL("image/jpeg", 0.88);
}

/** Mark a saved picture's link as made from the STEP file. */
export function markPicture(link) {
  return link ? link + MARK : "";
}

/** May a new STEP file replace this photo? Not if someone chose it by hand. */
export function canReplacePhoto(photo) {
  return !photo || String(photo).includes(MARK);
}
