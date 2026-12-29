/**
 * Labels: which locations have one, what it says, and whether it needs to be
 * printed again.
 *
 * The "Printed label" column on the Locations tab holds what a location's
 * label said when it was last printed, one line for each label it has:
 *
 *   Bin: Hex Hubs | SB-30 | Shelf-B-2
 *   Shelf tag: Hex Hubs | SB-30
 *
 * A label is in the queue when it would say something else now. So a new
 * name, a new code, or a move to another shelf puts it there by itself, no
 * matter where the change was made, and undoing the change takes it out.
 *
 * The page is js/pages/labels.js. The PDF is made in js/label-pdf.js.
 */
import { allLocations, childrenOf, compareLocations, getLocation, locationPath, locationPathText, save } from "./store.js";
import { collator } from "./ui.js";

const COLUMN = "Printed label";

/**
 * Every type of label. Sizes are in inches, on letter paper (8.5 x 11).
 *   mark:   the word its line starts with in the "Printed label" column
 *   says:   what's printed on it, besides the QR code
 *   across, down: how many fit on a page
 * To change a label's size, change it here, and check across and down still
 * fit on the page. Where things go on each label is in js/label-pdf.js.
 */
export const LABEL_TYPES = [
  { id: "bin", name: "Bins", mark: "Bin", says: ["Name", "Label", "Shelf"], width: 3.75, height: 1.7, across: 2, down: 6 },
  { id: "tag", name: "Shelf tags for bins", mark: "Shelf tag", says: ["Name", "Label"], width: 3.75, height: 1, across: 2, down: 10 },
  { id: "spo", name: "SPOs and pit case drawers", mark: "SPO or drawer", says: ["Name"], width: 3.9, height: 0.78, across: 2, down: 13 },
  { id: "shoebox", name: "Shoeboxes", mark: "Shoebox", says: ["Name", "Label"], width: 3.9, height: 0.78, across: 2, down: 13 },
  { id: "shelf", name: "Shelves", mark: "Shelf", says: ["Name"], width: 1, height: 1.25, across: 7, down: 8 },
];

/** The types of label a location has: its Kind and what it's inside decide. */
function typesFor(loc) {
  const parent = getLocation(loc.Parent);
  const above = getLocation(parent?.Parent);
  if (loc.Kind === "Bin") return parent?.Kind === "Shelf" ? ["bin", "tag"] : ["bin"];
  if (loc.Kind === "SPO") return ["spo"];
  // A shelf on a rack. The rows of a pit case are shelves too, without labels.
  if (loc.Kind === "Shelf") return parent?.Kind === "Rack" ? ["shelf"] : [];
  if (loc.Kind === "Box" || loc.Kind === "Drawer") {
    // Right in a pit case, like the Monolith's drawers. A chest that only
    // holds other drawers has no label of its own.
    if (parent?.Kind === "Case") return childrenOf(loc.LocationID).some((l) => l.Kind === "Drawer") ? [] : ["spo"];
    // Husky tool drawers > Drawers, Left > this one.
    if (parent?.Kind === "Drawer" && above?.Kind === "Drawer") return ["spo"];
    // Stereolith > Shoeboxes > this one.
    if (loc.Kind === "Box" && parent?.Kind === "Shelf" && above?.Kind === "Case") return ["shoebox"];
  }
  return [];
}

/** Written in the column where a label has nothing, such as a bin with no code. */
const NOTHING = "-";

/** One thing a label says. "|" separates them in the column, so it can't be in one. */
function wording(loc, what) {
  const text = what === "Shelf" ? getLocation(loc.Parent)?.Name : what === "Name" ? loc.Name || loc.Label : loc[what];
  return String(text ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
}

/** { Bin: "Hex Hubs | SB-30 | Shelf-B-2", "Shelf tag": … } from the column. */
function readPrinted(loc) {
  const printed = {};
  for (const line of String(loc[COLUMN] || "").split("\n")) {
    const at = line.indexOf(": ");
    if (at > 0) printed[line.slice(0, at).trim()] = line.slice(at + 2).trim();
  }
  return printed;
}

/** Every label, in the order the locations are in, a type at a time. */
export function allLabels() {
  const places = allLocations()
    .filter((loc) => !locationPath(loc.LocationID).some((l) => l.Archived === "Yes"))
    .map((loc) => ({ loc, types: typesFor(loc), inside: locationPathText(loc.Parent) }))
    .filter((place) => place.types.length)
    .sort((a, b) => collator.compare(a.inside, b.inside) || compareLocations(a.loc, b.loc));

  return LABEL_TYPES.flatMap((type) =>
    places
      .filter((place) => place.types.includes(type.id))
      .map(({ loc }) => {
        const says = type.says.map((what) => wording(loc, what));
        const text = says.map((words) => words || NOTHING).join(" | ");
        const before = readPrinted(loc)[type.mark];
        return {
          key: `${loc.LocationID} ${type.id}`,
          type,
          id: loc.LocationID,
          name: says[0],
          code: wording(loc, "Label"),
          shelf: wording(loc, "Shelf"),
          text,
          changed: before !== text,
          why: whyChanged(type, before, says),
        };
      }),
  );
}

/** "Shelf: Shelf-B-2 → Shelf-B-3", or "" if nothing on it changed. */
function whyChanged(type, before, says) {
  if (before === undefined) return "Not printed yet";
  const was = before.split(" | ").map((words) => (words === NOTHING ? "" : words));
  return type.says
    .map((what, i) => ((was[i] || "") === says[i] ? "" : `${what}: ${was[i] || "none"} → ${says[i] || "none"}`))
    .filter(Boolean)
    .join(", ");
}

/** Whether the sheet has the column yet. setUp() in Code.gs adds it. */
export function labelsAreTracked() {
  return allLocations({ archived: true }).some((loc) => loc[COLUMN] !== undefined);
}

/** Whether any label has ever been marked as printed. */
export function anyPrinted() {
  return allLocations({ archived: true }).some((loc) => loc[COLUMN]);
}

/**
 * Take labels out of the queue. What's saved is what each one said when it
 * was printed, so a change made since then still puts it back in.
 */
export async function markPrinted(labels) {
  const changes = [];
  for (const id of new Set(labels.map((label) => label.id))) {
    const loc = getLocation(id);
    if (!loc) continue; // deleted since
    const printed = readPrinted(loc);
    for (const label of labels) if (label.id === id) printed[label.type.mark] = label.text;
    const has = typesFor(loc);
    const lines = LABEL_TYPES.filter((type) => has.includes(type.id) && printed[type.mark] !== undefined).map((type) => `${type.mark}: ${printed[type.mark]}`);
    changes.push({ tab: "Locations", action: "update", id, values: { [COLUMN]: lines.join("\n") } });
  }
  // A few at a time, so one save never keeps the sheet busy for long.
  for (let i = 0; i < changes.length; i += 100) await save(changes.slice(i, i + 100));
}
