/**
 * The four steps a fab request goes through, and the file they need.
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

/** The app offers to add a CAM file at "CAM done". It's never required. */
export function offersCamFile(status) {
  return status === CAM_DONE;
}

/** What's missing for this status, in words, or "" if nothing is. */
export function missingFile(status, step) {
  return needsStepFile(status) && !step ? `A STEP file is required for “${status}”.` : "";
}
