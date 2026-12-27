/**
 * The four steps a fab request goes through, and the files each one needs.
 * apps-script/Code.gs has the same list and the same rules: change both.
 */
export const CAD_IN_PROGRESS = "CAD in progress";
export const CAD_DONE = "CAD done";
export const CAM_DONE = "CAM done";
export const FABRICATED = "Fabricated";

/** In order: these are the columns of the fab queue. */
export const FAB_STATUSES = [CAD_IN_PROGRESS, CAD_DONE, CAM_DONE, FABRICATED];

/** A request taken off the queue. It stays on the sheet but isn't shown. */
export const CANCELLED = "Cancelled";

/** From "CAD done" on, a request has its STEP file. */
export function needsStepFile(status) {
  return [CAD_DONE, CAM_DONE, FABRICATED].includes(status);
}

/**
 * Only "CAM done" asks for the CAM file. "Fabricated" doesn't, because a part
 * made with hand tools never has one.
 */
export function needsCamFile(status) {
  return status === CAM_DONE;
}

/** What's missing for this status, in words, or "" if nothing is. */
export function missingFile(status, step, cam) {
  if (needsStepFile(status) && !step) return `A STEP file is required for “${status}”.`;
  if (needsCamFile(status) && !cam) return `An .SBP or .GCODE file is required for “${status}”.`;
  return "";
}
