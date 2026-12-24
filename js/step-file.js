/**
 * STEP files: the 3D file the shop needs to make a custom part. In Onshape,
 * right-click the part > Export > STEP.
 */
import { h, icon } from "./ui.js";
import { call } from "./api.js";

const MAX_BYTES = 25 * 1024 * 1024; // keep in step with STEP_MAX_BYTES in Code.gs

/** Check a chosen file really is STEP, so mistakes show before uploading. */
async function checkStep(file) {
  if (!/\.(step|stp)$/i.test(file.name)) throw new Error("That isn't a STEP file. Its name should end in .step or .stp.");
  if (file.size > MAX_BYTES) throw new Error("That file is too big (25 MB at most).");
  // Every STEP file starts with this line, whatever program made it.
  const start = await file.slice(0, 200).text();
  if (!start.includes("ISO-10303-21")) throw new Error("That isn't a STEP file. Export it again as STEP.");
}

/**
 * A "Choose the STEP file" button that shows the file's name once picked.
 * alreadyHave: the part's STEP file was uploaded before.
 * A wrong file shows a message here. upload() sends the chosen one to the
 * team's Drive and gives back its link ("" if none was chosen).
 */
export function stepField({ alreadyHave = false, onChange = null } = {}) {
  let file = null;
  let link = ""; // kept, so trying again after a problem doesn't upload twice
  const input = h("input", { type: "file", class: "visually-hidden", accept: ".step,.stp", "aria-label": "STEP file" });
  const buttonText = h("span", {});
  const note = h("span", { class: "small muted" });
  const problem = h("span", { class: "error-text", role: "alert" });

  const draw = () => {
    buttonText.textContent = file || alreadyHave ? "Change it" : "Choose the STEP file";
    note.textContent = file ? file.name : alreadyHave ? "Already uploaded" : "";
  };

  input.addEventListener("change", async () => {
    const chosen = input.files?.[0];
    input.value = "";
    if (!chosen) return;
    problem.textContent = "";
    try {
      await checkStep(chosen);
      file = chosen;
      link = "";
      draw();
      if (onChange) onChange();
    } catch (error) {
      problem.textContent = error.message;
    }
  });
  draw();

  return {
    el: h(
      "div",
      { class: "step-field" },
      h("label", { class: "button button-ghost button-small", role: "button", tabindex: "0", onkeydown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), input.click()) }, icon("box"), buttonText, input),
      note,
      problem,
    ),
    get chosen() {
      return Boolean(file);
    },
    async upload() {
      if (!file) return "";
      if (!link) link = (await call("uploadStep", { name: file.name, data: await toBase64(file) })).url;
      return link;
    },
  };
}

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error("Couldn't read that file. Try again."));
    reader.readAsDataURL(file);
  });
}
