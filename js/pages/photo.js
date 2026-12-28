/**
 * Search by photo: the photo just taken, and the parts it could be. The
 * person picks the right one, because many parts look alike and someone
 * holding the part can tell faster than a computer. "Narrow by size" is for
 * parts that differ only in size, like belts.
 *
 * Taking the photo and searching are in js/photo-search.js.
 */
import { collator, field, h, icon, plural, select } from "../ui.js";
import { pageBand, partCard, specLabel } from "../components.js";
import { allParts, can, getLocation, getPart, stockFor, typeFields } from "../store.js";
import { latest, takePhoto } from "../photo-search.js";

export default function photoPage(main) {
  const body = h("div", { class: "shell-wide page stack" });
  main.append(pageBand({ title: "Search by photo" }), body);

  if (!can("Photo search")) {
    body.append(h("div", { class: "empty" }, h("strong", {}, "Search by photo is not set up"), "See “Search by photo” in docs/setup.md."));
    return;
  }
  if (!latest.status) {
    body.append(h("div", { class: "empty" }, h("strong", {}, "Take a photo of one part"), h("div", { style: { "margin-top": "12px" } }, cameraButton("Take photo", true))));
    return;
  }

  // Parts deleted or hidden since the search are left out.
  const found = latest.ids.map(getPart).filter((part) => part && part.Archived !== "Yes");
  body.append(photoTaken(found));
  if (latest.status !== "done") return;

  if (latest.sample) body.append(h("div", { class: "notice" }, icon("info"), h("div", {}, "The prototype does not read photos. These are sample results.")));
  if (found.length) body.append(h("div", { class: "part-grid" }, found.map(match)));
  const sizes = sizePicker(found);
  if (sizes) body.append(sizes);
  body.append(
    h(
      "div",
      { class: "card stack" },
      h("h2", { class: "h3", style: { margin: 0 } }, "Part not listed"),
      h("div", { class: "button-row" }, h("a", { class: "button button-ghost", href: "#/parts" }, icon("search"), "Search by name"), can("Parts") ? h("a", { class: "button button-ghost", href: "#/add" }, icon("plus"), "Add a part") : null),
    ),
  );
}

function cameraButton(label, primary = false) {
  return h("button", { type: "button", class: `button ${primary ? "button-primary" : "button-ghost"}`, onclick: takePhoto }, icon("camera"), label);
}

/** The photo, and how the search is going. */
function photoTaken(found) {
  const searching = latest.status === "searching";
  let title = "Select the matching part";
  let detail = "";
  if (searching) title = "Searching";
  else if (latest.status === "failed") {
    title = "Search failed";
    detail = latest.error;
  } else if (!found.length) {
    title = "No matching part found";
    detail = "Take another photo, closer to the part.";
  }
  return h(
    "div",
    { class: "card photo-taken" },
    latest.photo ? h("img", { src: latest.photo, alt: "Your photo" }) : null,
    h(
      "div",
      { role: "status" },
      h("h2", { class: "h3" }, searching ? h("span", { class: "saving" }, h("span", { class: "spinner" }), title) : title),
      detail ? h("p", { class: "muted" }, detail) : null,
      searching ? null : cameraButton("Retake photo", !found.length),
    ),
  );
}

/** A part's card, and a button to where it's kept: its home, or where it is now. */
function match(part) {
  const place = getLocation(part["Home location"]) ? part["Home location"] : stockFor(part.PartID)[0]?.LocationID;
  return h(
    "div",
    { class: "photo-match" },
    partCard(part),
    place ? h("a", { class: "button button-ghost button-small", href: `#/locations/${place}`, "aria-label": `Show where ${part.Name || "this part"} is kept` }, icon("map"), "Show on map") : null,
  );
}

/**
 * Dropdowns for the specs that tell one type's parts apart (a belt's teeth
 * and width). "Type" picks between the types that were found. Null when none
 * of them has anything similar to choose from.
 */
function sizePicker(found) {
  const types = [...new Set(found.map((part) => part.Type).filter(Boolean))].filter((type) => sizesOf(type).length);
  if (!types.length) return null;
  if (!types.includes(latest.sizeType)) latest.sizeType = types[0];

  const boxes = h("div", { class: "photo-sizes" });
  const results = h("div", { class: "stack" });

  const drawResults = () => {
    const picked = Object.entries(latest.sizes).filter(([, value]) => value);
    if (!picked.length) return results.replaceChildren();
    const parts = partsOf(latest.sizeType)
      .filter((part) => picked.every(([column, value]) => specOf(part, column) === value))
      .sort((a, b) => collator.compare(a.Name || "", b.Name || ""));
    results.replaceChildren(h("p", { class: "small muted", style: { margin: 0 } }, plural(parts.length, "part")), h("div", { class: "part-grid" }, parts.map(match)));
  };

  const drawBoxes = () => {
    const typeBox = select(types, latest.sizeType);
    typeBox.addEventListener("change", () => {
      latest.sizeType = typeBox.value;
      latest.sizes = {};
      drawBoxes();
      drawResults();
    });
    boxes.replaceChildren(
      field("Type", typeBox),
      ...sizesOf(latest.sizeType).map(({ column, values }) => {
        const box = select([{ value: "", label: "Any" }, ...values], latest.sizes[column] || "");
        box.addEventListener("change", () => {
          latest.sizes[column] = box.value;
          drawResults();
        });
        return field(specLabel(latest.sizeType, column), box);
      }),
    );
  };

  drawBoxes();
  drawResults();
  return h("section", { class: "card stack" }, h("h2", { class: "h3", style: { margin: 0 } }, "Narrow by size"), boxes, results);
}

function partsOf(type) {
  return allParts().filter((part) => part.Type === type);
}

function specOf(part, column) {
  return String(part[column] ?? "").trim();
}

/** The specs that differ between a type's parts, each with its values in order. */
function sizesOf(type) {
  const parts = partsOf(type);
  return typeFields(type)
    .map((column) => ({ column, values: [...new Set(parts.map((part) => specOf(part, column)).filter(Boolean))].sort(collator.compare) }))
    .filter((spec) => spec.values.length > 1);
}
