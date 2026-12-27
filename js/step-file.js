/**
 * STEP files: the 3D file the shop needs to make a custom part. In Onshape,
 * right-click the part > Export > STEP.
 */
import { h, icon } from "./ui.js";
import { call } from "./api.js";
import { markPicture, stepPicture } from "./step-preview.js";

const MAX_BYTES = 25 * 1024 * 1024; // keep in step with FILE_MAX_BYTES in Code.gs

/** Check a chosen file really is STEP, so mistakes show before uploading. */
async function checkStep(file) {
  if (!/\.(step|stp)$/i.test(file.name)) throw new Error("This is not a STEP file. The name must end in .step or .stp.");
  if (file.size > MAX_BYTES) throw new Error("The file is too large. The limit is 25 MB.");
  // Every STEP file starts with this line, whatever program made it.
  const start = await file.slice(0, 200).text();
  if (!start.includes("ISO-10303-21")) throw new Error("This is not a valid STEP file. Export it again as STEP.");
}

/**
 * A "Choose the STEP file" button that shows the file's name once picked.
 * alreadyHave: the part's STEP file was uploaded before.
 * A wrong file shows a message here, and a right one shows a picture of the
 * part, so people can see they picked the right file. upload() sends both to
 * the team's Drive and gives back { step, photo }: their links ("" for none).
 */
export function stepField({ alreadyHave = false, onChange = null } = {}) {
  let file = null;
  let sent = null; // kept, so trying again after a problem doesn't upload twice
  let picture = null; // a promise: big parts take a few seconds to draw
  const input = h("input", { type: "file", class: "visually-hidden", accept: ".step,.stp", "aria-label": "STEP file" });
  const buttonText = h("span", {});
  const note = h("span", { class: "small muted" });
  const preview = h("div", { class: "step-preview", hidden: true });
  const problem = h("span", { class: "error-text", role: "alert" });

  const draw = () => {
    buttonText.textContent = file || alreadyHave ? "Change file" : "Select STEP file";
    note.textContent = file ? file.name : alreadyHave ? "Uploaded" : "";
  };

  input.addEventListener("change", async () => {
    const chosen = input.files?.[0];
    input.value = "";
    if (!chosen) return;
    problem.textContent = "";
    try {
      await checkStep(chosen);
      file = chosen;
      sent = null;
      draw();
      showPicture();
      if (onChange) onChange();
    } catch (error) {
      problem.textContent = error.message;
    }
  });
  draw();

  async function showPicture() {
    const mine = (picture = stepPicture(file).catch(() => ""));
    preview.hidden = false;
    preview.replaceChildren(h("span", { class: "small muted" }, "Loading preview…"));
    const src = await mine;
    if (mine !== picture) return; // they picked another file meanwhile
    if (src) preview.replaceChildren(h("img", { src, alt: "The part in this file" }));
    else preview.replaceChildren(h("span", { class: "small muted" }, "No preview available. The file can still be uploaded."));
  }

  return {
    el: h(
      "div",
      { class: "step-field" },
      h("label", { class: "button button-ghost button-small", role: "button", tabindex: "0", onkeydown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), input.click()) }, icon("box"), buttonText, input),
      note,
      problem,
      preview,
    ),
    get chosen() {
      return Boolean(file);
    },
    async upload() {
      if (!file) return { step: "", photo: "" };
      if (!sent) {
        const step = (await call("uploadStep", { name: file.name, data: await toBase64(file) })).url;
        sent = { step, photo: null };
      }
      if (sent.photo === null) {
        const src = await picture;
        const name = file.name.replace(/\.(step|stp)$/i, "");
        sent.photo = src ? markPicture((await call("uploadPhoto", { dataUrl: src, name })).url) : "";
      }
      return sent;
    },
  };
}

/** A file as base64 text, the way it's sent to the server. */
export function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error("The file could not be read. Try again."));
    reader.readAsDataURL(file);
  });
}
