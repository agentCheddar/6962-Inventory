/**
 * The fab queue: parts the team needs to make. A request moves
 * Needs files → Ready → In progress → Done. When it's done, the app asks
 * where the finished parts went, so they land in the inventory.
 */
import { h, icon, field, select, openModal, toast, todayText } from "../ui.js";
import { makingFields, pageBand, partFinder, partOrMissing, partPhoto, photoField, safeFile, safeLink } from "../components.js";
import { bomForFab, bomPlace, can, fabQueue, getLocation, getPart, getSubsystem, isCustom, list, save, stillToMove, stockFor, store } from "../store.js";
import { locationChooser } from "../picker.js";
import { photoToLink } from "../photos.js";
import { newId } from "../api.js";
import { addStepFile, movedChange, needsStep } from "../bom.js";
import { refresh } from "../router.js";

/** What each status's main button does. */
const NEXT = {
  "Needs files": { to: "Ready", label: "Files are ready" },
  Ready: { to: "In progress", label: "Start it" },
  "In progress": { to: "Done", label: "Done" },
};

export default function fabPage(main) {
  const statuses = list("Fab status").filter((s) => s !== "Cancelled");
  const columns = statuses.length ? statuses : ["Needs files", "Ready", "In progress", "Done"];
  const rows = fabQueue();

  main.append(
    pageBand({
      title: "Fab queue",
      lede: "Parts we need to make.",
      actions: can("Fab Queue") ? [h("button", { type: "button", class: "button button-primary", onclick: () => openFabRequest() }, icon("plus"), "New request")] : null,
    }),
    h(
      "div",
      { class: "shell-wide page" },
      h(
        "div",
        { class: "board" },
        columns.map((status) => {
          let items = rows.filter((r) => r.Status === status).sort(byPriority);
          const total = items.length;
          if (status === "Done") items = items.sort((a, b) => String(b["Done on"]).localeCompare(String(a["Done on"]))).slice(0, 8);
          return h(
            "section",
            { class: "board-col", "aria-label": status },
            h("h2", {}, status, h("span", { class: "chip chip-tint" }, String(total))),
            items.length ? items.map(fabCard) : h("p", { class: "small muted", style: { margin: "4px" } }, "Nothing here."),
            status === "Done" && total > items.length ? h("p", { class: "small muted", style: { margin: "4px" } }, `Showing the latest ${items.length}.`) : null,
          );
        }),
      ),
    ),
  );
}

function byPriority(a, b) {
  return String(a.Priority || "P9").localeCompare(String(b.Priority || "P9")) || String(a["Requested on"]).localeCompare(String(b["Requested on"]));
}

function fabCard(row) {
  const part = partOrMissing(row.PartID);
  const onshape = safeLink(row["Onshape link"] || part["Onshape link"]);
  const files = safeFile(row["Files link"]);
  const bom = bomForFab(row.FabID); // asked for from a bill of materials
  const next = NEXT[row.Status];
  // A custom part can't leave "Needs files" without its STEP file.
  const wantsStep = row.Status === "Needs files" && bom && needsStep(bom) && can("BOM");
  const priority = String(row.Priority || "").slice(0, 2);
  return h(
    "article",
    { class: "fab-card" },
    h(
      "div",
      { class: "fab-card-top" },
      partPhoto(part, "thumb"),
      h(
        "div",
        { class: "grow" },
        h("a", { class: "fab-card-name", href: `#/part/${row.PartID}` }, part.Name),
        h("span", { class: "small muted" }, `×${row.Quantity || 1}${row.Subsystem ? ` · ${row.Subsystem}` : ""}`),
      ),
    ),
    h(
      "div",
      { class: "chip-row" },
      row.Priority ? h("span", { class: `chip priority-${priority}` }, row.Priority) : null,
      row.Process ? h("span", { class: "chip chip-tint" }, row.Process) : null,
      row.Material || part["Cross section"] ? h("span", { class: "chip" }, [part["Cross section"], row.Material].filter(Boolean).join(" ")) : null,
    ),
    h(
      "div",
      { class: "small muted" },
      row["Assigned to"] ? h("div", {}, `${row["Assigned to"]} is making it`) : null,
      row["Requested by"] ? h("div", {}, `Asked for by ${row["Requested by"]}`) : null,
      row.Notes ? h("div", {}, row.Notes) : null,
    ),
    onshape || files
      ? h(
          "div",
          { class: "button-row" },
          onshape ? h("a", { class: "button button-quiet button-small", href: onshape, target: "_blank", rel: "noopener noreferrer" }, "Onshape ", icon("external")) : null,
          files ? h("a", { class: "button button-quiet button-small", href: files, ...(files.startsWith("data:") ? { download: "part.step" } : { target: "_blank", rel: "noopener noreferrer" }) }, files === bom?.["STEP file"] ? "STEP file " : "Files ", icon("external")) : null,
        )
      : null,
    can("Fab Queue")
      ? h(
          "div",
          { class: "button-row" },
          wantsStep
            ? h("button", { type: "button", class: "button button-primary button-small", onclick: () => addStepFile(bom) }, "Add the STEP file")
            : next
              ? h("button", { type: "button", class: "button button-primary button-small", onclick: () => advance(row, next.to) }, next.label)
              : null,
          h("button", { type: "button", class: "button button-ghost button-small", onclick: () => editRequest(row) }, "Edit"),
        )
      : null,
  );
}

async function advance(row, status) {
  const values = { Status: status };
  if (status === "In progress" && !row["Assigned to"]) values["Assigned to"] = store.user.name;
  if (status === "Done") values["Done on"] = todayText();
  try {
    await save([{ tab: "Fab Queue", action: "update", id: row.FabID, values }]);
    if (status === "Done") putAway(row);
    else toast(`Moved to ${status}.`);
    refresh();
  } catch (error) {
    toast(error.message, { error: true });
  }
}

/**
 * Finished parts go somewhere: record it so they show up in the inventory.
 * Parts made for a subsystem start on its place; put there, they're ticked
 * off its bill of materials too.
 */
function putAway(row) {
  const part = getPart(row.PartID);
  if (!part || !can("Stock")) return;
  const bom = bomForFab(row.FabID);
  const bomSpot = bom && stillToMove(bom) && getLocation(bomPlace(bom)) ? bomPlace(bom) : "";
  const start = bomSpot || part["Home location"] || stockFor(part.PartID)[0]?.LocationID || "";
  const place = locationChooser({ value: start, title: "Where did they go?" });
  const qty = h("input", { type: "number", min: "0", value: String(row.Quantity || 1), inputmode: "numeric" });
  openModal({
    title: "Where did they go?",
    content: h("div", { class: "stack" }, h("p", { class: "muted", style: { margin: 0 } }, bomSpot ? `${part.Name}, for ${getSubsystem(bom.SubsystemID).Name}` : part.Name), place.el, field("How many?", qty)),
    actions: [
      { label: "Skip", run: (m) => m.close() },
      {
        label: "Save",
        primary: true,
        run: async (m) => {
          if (!place.value) return toast("Choose where they went.", { error: true });
          const count = Math.max(0, Math.round(Number(qty.value) || 0));
          const existing = stockFor(part.PartID).find((s) => s.LocationID === place.value);
          const changes = existing
            ? [{ tab: "Stock", action: "update", id: existing.StockID, values: { Quantity: (Number(existing.Quantity) || 0) + count } }]
            : [{ tab: "Stock", action: "add", values: { StockID: newId(), PartID: part.PartID, LocationID: place.value, Quantity: count } }];
          const forBom = bomSpot && place.value === bomSpot ? Math.min(count, stillToMove(bom)) : 0;
          if (forBom) changes.push(movedChange(bom, forBom, bomSpot));
          if (!forBom && !part["Home location"] && can("Parts")) changes.push({ tab: "Parts", action: "update", id: part.PartID, values: { "Home location": place.value } });
          try {
            await save(changes);
            m.close();
            toast(`Added ${count} to the inventory.`);
            refresh();
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
}

/* ------------------------------------------------------------------------ */
/* Requests                                                                  */
/* ------------------------------------------------------------------------ */

function requestFields(row = {}, part = null, { showAll = false } = {}) {
  const inputs = {
    Quantity: h("input", { type: "number", min: "1", value: String(row.Quantity || 1), inputmode: "numeric" }),
    Priority: select(list("Priority"), row.Priority || list("Priority").find((p) => p.startsWith("P2")) || ""),
    Subsystem: h("input", { type: "text", value: row.Subsystem || "", placeholder: "Intake, drivetrain…" }),
    "Assigned to": h("input", { type: "text", value: row["Assigned to"] || "" }),
    "Onshape link": h("input", { type: "url", value: row["Onshape link"] || part?.["Onshape link"] || "", placeholder: "https://cad.onshape.com/…" }),
    "Files link": h("input", { type: "text", inputmode: "url", value: row["Files link"] || "", placeholder: "DXF, STL or drawing" }),
    Notes: h("textarea", { rows: "2" }, row.Notes || ""),
  };
  const making = makingFields({ process: row.Process, material: row.Material || part?.Material, thickness: part?.["Cross section"], askThickness: !part || isCustom(part) });
  // The few things every request needs; the rest can wait or be left blank.
  const grid = h(
    "div",
    { class: "stack" },
    h(
      "div",
      { class: "form-grid" },
      field("How many?", inputs.Quantity),
      field("Priority", inputs.Priority),
      field("Onshape link", inputs["Onshape link"], { wide: true }),
      field("Notes", inputs.Notes, { wide: true }),
    ),
    h(
      "details",
      { open: showAll },
      h("summary", { class: "small" }, "More details"),
      h(
        "div",
        { class: "form-grid", style: { "margin-top": "12px" } },
        making.fields,
        field("Subsystem", inputs.Subsystem),
        field("Who's making it?", inputs["Assigned to"]),
        field("Files link", inputs["Files link"], { wide: true }),
      ),
    ),
  );
  const read = () => {
    const values = {};
    for (const [column, el] of Object.entries(inputs)) values[column] = el.value;
    const { thickness, ...made } = making.read();
    Object.assign(values, made);
    values.Quantity = Math.max(1, Math.round(Number(values.Quantity) || 1));
    for (const column of ["Onshape link", "Files link"]) {
      if (values[column] && !safeFile(values[column])) throw new Error(`The ${column.toLowerCase()} has to start with https://`);
    }
    return { values, thickness };
  };
  return { grid, read };
}

/** Thickness belongs to the part, not the request. */
function thicknessChange(part, thickness) {
  if (!thickness || !part?.PartID || thickness === part["Cross section"] || !can("Parts")) return [];
  return [{ tab: "Parts", action: "update", id: part.PartID, values: { "Cross section": thickness } }];
}

/**
 * Ask the shop to make something. Pick an existing part, or describe a new
 * custom part (a photo or CAD screenshot helps, but isn't required).
 */
export function openFabRequest({ part = null } = {}) {
  let chosen = part;
  let fields = requestFields({}, chosen);
  const partSlot = h("div");
  const fieldsSlot = h("div", {}, fields.grid);

  const newName = h("input", { type: "text", placeholder: "Intake side plate" });
  const newPhoto = photoField();
  let makingNew = false;

  function drawPart() {
    if (chosen) {
      partSlot.replaceChildren(
        h(
          "div",
          { class: "picked-location" },
          partPhoto(chosen, "thumb"),
          h("strong", { class: "grow" }, chosen.Name),
          part ? null : h("button", { type: "button", class: "button button-ghost button-small", onclick: () => ((chosen = null), drawPart()) }, "Change"),
        ),
      );
      return;
    }
    if (makingNew) {
      partSlot.replaceChildren(
        h(
          "div",
          { class: "stack" },
          field("Name", newName, { required: true }),
          h("div", { class: "field" }, h("span", { class: "label" }, "Picture"), newPhoto.element),
          h("button", { type: "button", class: "button button-quiet button-small", style: { "justify-self": "start" }, onclick: () => ((makingNew = false), drawPart()) }, "Pick a part we have"),
        ),
      );
      return;
    }
    partSlot.replaceChildren(
      h(
        "div",
        { class: "stack", style: { gap: "8px" } },
        partFinder(
          (p) => {
            chosen = p;
            fields = requestFields({}, chosen);
            fieldsSlot.replaceChildren(fields.grid);
            drawPart();
          },
          { placeholder: "Which part?" },
        ),
        h("button", { type: "button", class: "button button-ghost button-small", style: { "justify-self": "start" }, onclick: () => ((makingNew = true), drawPart()) }, icon("plus"), "It's a new part"),
      ),
    );
  }
  drawPart();

  openModal({
    title: "New fab request",
    content: h("div", { class: "stack" }, partSlot, fieldsSlot),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Add it",
        primary: true,
        run: async (m) => {
          try {
            const { values, thickness } = fields.read();
            const changes = thicknessChange(chosen, thickness);
            let partId = chosen?.PartID;
            if (!partId) {
              if (!makingNew) throw new Error("Pick a part first.");
              if (!newName.value.trim()) throw new Error("Give the new part a name.");
              partId = newId();
              const photo = await photoToLink(newPhoto.value, newName.value);
              changes.push({
                tab: "Parts",
                action: "add",
                values: { PartID: partId, Name: newName.value, Type: "Custom part", Photo: photo, Material: values.Material, "Cross section": thickness, "Onshape link": values["Onshape link"], "Track by": "Count" },
              });
            }
            values.Status = values["Files link"] ? "Ready" : "Needs files";
            changes.push({ tab: "Fab Queue", action: "add", values: { FabID: newId(), PartID: partId, ...values } });
            await save(changes);
            m.close();
            toast("Added to the fab queue.");
            refresh();
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
}

function editRequest(row) {
  const part = partOrMissing(row.PartID);
  const fields = requestFields(row, part, { showAll: true });
  const status = select(list("Fab status"), row.Status || "");
  openModal({
    title: part.Name,
    content: h("div", { class: "stack" }, field("Status", status), fields.grid),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Save",
        primary: true,
        run: async (m) => {
          try {
            const { values: typed, thickness } = fields.read();
            const values = { ...typed, Status: status.value };
            const bom = bomForFab(row.FabID);
            if (bom && needsStep(bom) && !["Needs files", "Cancelled"].includes(status.value)) throw new Error("It needs its STEP file first. Use “Add the STEP file”.");
            if (status.value === "Done" && !row["Done on"]) values["Done on"] = todayText();
            await save([...thicknessChange(getPart(row.PartID), thickness), { tab: "Fab Queue", action: "update", id: row.FabID, values }]);
            m.close();
            if (status.value === "Done" && row.Status !== "Done") putAway(row);
            refresh();
          } catch (error) {
            toast(error.message, { error: true });
          }
        },
      },
    ],
  });
}
