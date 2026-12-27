/**
 * CAM files: the cutting or printing instructions for a machine. The CNC
 * router uses .SBP files and the 3D printers use .GCODE files.
 */
import { h, icon } from "./ui.js";
import { call } from "./api.js";
import { toBase64 } from "./step-file.js";

const MAX_BYTES = 25 * 1024 * 1024; // keep in step with FILE_MAX_BYTES in Code.gs

/** Check the chosen file before uploading, so mistakes show straight away. */
function checkCam(file) {
  if (!/\.(sbp|gcode)$/i.test(file.name)) throw new Error("This is not a CAM file. The name must end in .sbp or .gcode.");
  if (!file.size) throw new Error("The file is empty. Export it again.");
  if (file.size > MAX_BYTES) throw new Error("The file is too large. The limit is 25 MB.");
}

/**
 * A "Select CAM file" button that shows the file's name once picked.
 * alreadyHave: the request already has one. upload() sends the file to the
 * team's Drive and gives back its link, or "" if none was picked.
 */
export function camField({ alreadyHave = false } = {}) {
  let file = null;
  let sent = ""; // kept, so trying again after a problem doesn't upload twice
  // No "accept" list: iPhones don't know these file types and would grey them out.
  const input = h("input", { type: "file", class: "visually-hidden", "aria-label": "CAM file" });
  const buttonText = h("span", {});
  const note = h("span", { class: "small muted" });
  const problem = h("span", { class: "error-text", role: "alert" });

  const draw = () => {
    buttonText.textContent = file || alreadyHave ? "Change file" : "Select CAM file";
    note.textContent = file ? file.name : alreadyHave ? "Uploaded" : ".SBP or .GCODE";
  };
  input.addEventListener("change", () => {
    const chosen = input.files?.[0];
    input.value = "";
    if (!chosen) return;
    problem.textContent = "";
    try {
      checkCam(chosen);
      file = chosen;
      sent = "";
      draw();
    } catch (error) {
      problem.textContent = error.message;
    }
  });
  draw();

  return {
    el: h(
      "div",
      { class: "step-field" },
      h("label", { class: "button button-ghost button-small", role: "button", tabindex: "0", onkeydown: (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), input.click()) }, icon("wrench"), buttonText, input),
      note,
      problem,
    ),
    get chosen() {
      return Boolean(file);
    },
    async upload() {
      if (file && !sent) sent = (await call("uploadCam", { name: file.name, data: await toBase64(file) })).url;
      return sent;
    },
  };
}
