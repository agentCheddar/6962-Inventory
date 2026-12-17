/**
 * The fab queue: parts the team needs to make. A request moves
 * Needs files → Ready → In progress → Done. When it's done, the app asks
 * where the finished parts went, so they land in the inventory.
 */
import { h, icon, field, select, suggestInput, openModal, toast, formatDate, todayText } from "../ui.js";
import { pageBand, partFinder, partOrMissing, partPhoto, photoField, safeLink } from "../components.js";
import { can, fabQueue, getPart, list, save, stockFor, store } from "../store.js";
import { locationChooser } from "../picker.js";
import { photoToLink } from "../photos.js";
import { newId } from "../api.js";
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
      eyebrow: "Shop",
      title: "Fab queue",
      lede: "Parts the team needs to make, most urgent first.",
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
            status === "Done" && total > items.length ? h("p", { class: "small muted", style: { margin: "4px" } }, `Showing the latest ${items.length}. The rest are on the sheet.`) : null,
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
  const files = safeLink(row["Files link"]);
  const next = NEXT[row.Status];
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
      row.Material ? h("span", { class: "chip" }, row.Material) : null,
    ),
    h(
      "div",
      { class: "small muted" },
      row["Assigned to"] ? h("div", {}, `Assigned to ${row["Assigned to"]}`) : null,
      h("div", {}, `Asked for by ${row["Requested by"] || "someone"}${row["Requested on"] ? ` · ${formatDate(row["Requested on"])}` : ""}`),
      row.Notes ? h("div", {}, row.Notes) : null,
    ),
    onshape || files
      ? h(
          "div",
          { class: "button-row" },
          onshape ? h("a", { class: "button button-quiet button-small", href: onshape, target: "_blank", rel: "noopener noreferrer" }, "Onshape ", icon("external")) : null,
          files ? h("a", { class: "button button-quiet button-small", href: files, target: "_blank", rel: "noopener noreferrer" }, "Files ", icon("external")) : null,
        )
      : null,
    can("Fab Queue")
      ? h(
          "div",
          { class: "button-row" },
          next ? h("button", { type: "button", class: "button button-primary button-small", onclick: () => advance(row, next.to) }, next.label) : null,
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

/** Finished parts go somewhere: record it so they show up in the inventory. */
function putAway(row) {
  const part = getPart(row.PartID);
  if (!part || !can("Stock")) return;
  const start = part["Home location"] || stockFor(part.PartID)[0]?.LocationID || "";
  const place = locationChooser({ value: start, title: "Where did the finished parts go?" });
  const qty = h("input", { type: "number", min: "0", value: String(row.Quantity || 1), inputmode: "numeric" });
  openModal({
    title: "Put the finished parts away",
    content: h("div", { class: "stack" }, h("p", { class: "muted", style: { margin: 0 } }, part.Name), h("div", { class: "field" }, h("span", { class: "label" }, "Where are they?"), place.el), field("How many?", qty)),
    actions: [
      { label: "Skip", run: (m) => m.close() },
      {
        label: "Add to inventory",
        primary: true,
        run: async (m) => {
          if (!place.value) return toast("Choose where they went.", { error: true });
          const count = Math.max(0, Math.round(Number(qty.value) || 0));
          const existing = stockFor(part.PartID).find((s) => s.LocationID === place.value);
          const changes = existing
            ? [{ tab: "Stock", action: "update", id: existing.StockID, values: { Quantity: (Number(existing.Quantity) || 0) + count } }]
            : [{ tab: "Stock", action: "add", values: { StockID: newId(), PartID: part.PartID, LocationID: place.value, Quantity: count } }];
          if (!part["Home location"] && can("Parts")) changes.push({ tab: "Parts", action: "update", id: part.PartID, values: { "Home location": place.value } });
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

function requestFields(row = {}, part = null) {
  const inputs = {
    Quantity: h("input", { type: "number", min: "1", value: String(row.Quantity || 1), inputmode: "numeric" }),
    Process: select(["", ...list("Fab process")], row.Process || ""),
    Material: suggestInput(list("Material"), row.Material || part?.Material || ""),
    Priority: select(list("Priority"), row.Priority || list("Priority").find((p) => p.startsWith("P2")) || ""),
    Subsystem: h("input", { type: "text", value: row.Subsystem || "", placeholder: "Intake, drivetrain…" }),
    "Assigned to": h("input", { type: "text", value: row["Assigned to"] || "" }),
    "Onshape link": h("input", { type: "url", value: row["Onshape link"] || part?.["Onshape link"] || "", placeholder: "https://cad.onshape.com/…" }),
    "Files link": h("input", { type: "url", value: row["Files link"] || "", placeholder: "DXF, STL or drawing" }),
    Notes: h("textarea", { rows: "2" }, row.Notes || ""),
  };
  const grid = h(
    "div",
    { class: "form-grid" },
    field("How many?", inputs.Quantity),
    field("Process", inputs.Process),
    h("div", { class: "field" }, h("label", { for: "fab-material" }, "Material"), Object.assign(inputs.Material.input, { id: "fab-material" }), inputs.Material.querySelector("datalist")),
    field("Priority", inputs.Priority),
    field("Subsystem", inputs.Subsystem),
    field("Assigned to", inputs["Assigned to"]),
    field("Onshape link", inputs["Onshape link"], { wide: true }),
    field("Files link", inputs["Files link"], { wide: true, hint: "Leave blank if the files aren't ready yet." }),
    field("Notes", inputs.Notes, { wide: true }),
  );
  const read = () => {
    const values = {};
    for (const [column, el] of Object.entries(inputs)) values[column] = (el.input || el).value;
    values.Quantity = Math.max(1, Math.round(Number(values.Quantity) || 1));
    for (const column of ["Onshape link", "Files link"]) {
      if (values[column] && !safeLink(values[column])) throw new Error(`The ${column.toLowerCase()} has to start with https://`);
    }
    return values;
  };
  return { grid, read };
}

/**
 * Ask the shop to make something. Pick an existing part, or describe a new
 * custom part (with a photo or CAD screenshot, like every part).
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
          field("Name of the new part", newName, { required: true }),
          h("div", { class: "field" }, h("span", { class: "label" }, "Picture", h("span", { class: "req" }, " *")), newPhoto.element, h("span", { class: "hint" }, "A screenshot of the CAD is fine.")),
          h("button", { type: "button", class: "button button-quiet button-small", style: { "justify-self": "start" }, onclick: () => ((makingNew = false), drawPart()) }, "Pick an existing part instead"),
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
          { placeholder: "Which part? Search by name" },
        ),
        h("button", { type: "button", class: "button button-ghost button-small", style: { "justify-self": "start" }, onclick: () => ((makingNew = true), drawPart()) }, icon("plus"), "It's a new custom part"),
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
        label: "Add to the queue",
        primary: true,
        run: async (m) => {
          try {
            const values = fields.read();
            const changes = [];
            let partId = chosen?.PartID;
            if (!partId) {
              if (!makingNew) throw new Error("Choose a part, or describe a new one.");
              if (!newName.value.trim()) throw new Error("Give the new part a name.");
              if (!newPhoto.value) throw new Error("Add a picture of the new part. A CAD screenshot is fine.");
              partId = newId();
              const photo = await photoToLink(newPhoto.value, newName.value);
              changes.push({
                tab: "Parts",
                action: "add",
                values: { PartID: partId, Name: newName.value, Type: "Custom part", Photo: photo, Material: values.Material, "Onshape link": values["Onshape link"], "Track by": "Count" },
              });
            }
            values.Status = values["Files link"] ? "Ready" : "Needs files";
            changes.push({ tab: "Fab Queue", action: "add", values: { FabID: newId(), PartID: partId, ...values } });
            await save(changes);
            m.close();
            toast("Added to the fab queue.", { action: { label: "Open queue", run: () => (location.hash = "#/fab") } });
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
  const fields = requestFields(row, part);
  const status = select(list("Fab status"), row.Status || "");
  openModal({
    title: `Edit request: ${part.Name}`,
    content: h("div", { class: "stack" }, field("Status", status), fields.grid),
    actions: [
      { label: "Cancel", run: (m) => m.close() },
      {
        label: "Save",
        primary: true,
        run: async (m) => {
          try {
            const values = { ...fields.read(), Status: status.value };
            if (status.value === "Done" && !row["Done on"]) values["Done on"] = todayText();
            await save([{ tab: "Fab Queue", action: "update", id: row.FabID, values }]);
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
