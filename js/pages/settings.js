/**
 * Settings for this device: how big each kind of text is. Nothing here goes
 * to the sheet, so it only changes this phone or computer.
 */
import { h } from "../ui.js";
import { pageBand } from "../components.js";
import { SIZE_MAX, SIZE_MIN, TEXT_KINDS, getTextSizes, saveTextSizes } from "../text-size.js";
import { ROUND_MAX, ROUND_NORMAL, getRounding, saveRounding } from "../rounding.js"; // temporary: rounding

/** What each kind of text looks like, drawn with the app's own styles. */
function sample(id) {
  if (id === "titles") return h("h2", { style: { margin: 0 } }, "Location");
  if (id === "small") return h("span", { class: "small muted" }, "Added Mar 5 · 3 parts");
  if (id === "map") {
    return h(
      "div",
      { class: "settings-map-sample" },
      h("div", { class: "cell" }, h("strong", {}, "Hex Hubs"), h("span", {}, "SB-30")),
      h("div", { class: "row-label" }, h("strong", {}, "Shelf-B-3"), h("span", {}, "Shelf")),
    );
  }
  return h("div", { class: "button-row" }, h("span", {}, "60t x 9mm Wide Plastic Pulley"), h("span", { class: "button button-ghost button-small" }, "Edit"));
}

/** Temporary: rounding. A slider for trying out how round the buttons are. */
function roundingCard() {
  const value = h("output", { class: "settings-value" });
  const slider = h("input", {
    type: "range",
    min: "0",
    max: String(ROUND_MAX),
    step: "1",
    value: String(getRounding()),
    "aria-label": "Corner rounding",
    oninput: () => {
      saveRounding(Number(slider.value));
      show();
    },
  });
  const show = () => (value.textContent = `${slider.value}px`);
  show();
  const reset = h(
    "button",
    {
      type: "button",
      class: "button button-ghost",
      onclick: () => {
        slider.value = String(ROUND_NORMAL);
        saveRounding(ROUND_NORMAL);
        show();
      },
    },
    `Reset to ${ROUND_NORMAL}px`,
  );
  return h(
    "section",
    { class: "card stack", style: { "margin-top": "20px" } },
    h("h2", {}, "Corner rounding"),
    h(
      "div",
      { class: "settings-row" },
      h(
        "div",
        { class: "settings-row-head" },
        h("div", {}, h("strong", {}, "Buttons, search boxes and chips"), h("span", { class: "small muted" }, "Temporary, for picking a look. 0 is square; all the way up is fully round.")),
        value,
      ),
      slider,
      h(
        "div",
        { class: "settings-sample" },
        h(
          "div",
          { class: "button-row" },
          h("span", { class: "button button-primary" }, "Add a part"),
          h("span", { class: "button button-ghost button-small" }, "Edit"),
          h("span", { class: "chip" }, "Pulley"),
        ),
      ),
    ),
    h("div", { class: "button-row" }, reset),
  );
}

const percent = (n) => `${Math.round(n * 100)}%`;

export default function settingsPage(main) {
  const sizes = getTextSizes();

  const rows = TEXT_KINDS.map(({ id, label, hint }) => {
    const value = h("output", { class: "settings-value" }, percent(sizes[id]));
    const slider = h("input", {
      type: "range",
      min: String(SIZE_MIN),
      max: String(SIZE_MAX),
      step: "0.05",
      value: String(sizes[id]),
      "aria-label": `${label} size`,
      oninput: () => {
        sizes[id] = Number(slider.value);
        value.textContent = percent(sizes[id]);
        saveTextSizes(sizes);
      },
    });
    const row = h(
      "div",
      { class: "settings-row" },
      h("div", { class: "settings-row-head" }, h("div", {}, h("strong", {}, label), h("span", { class: "small muted" }, hint)), value),
      slider,
      h("div", { class: "settings-sample" }, sample(id)),
    );
    row.sync = () => {
      slider.value = String(sizes[id]);
      value.textContent = percent(sizes[id]);
    };
    return row;
  });

  const reset = h(
    "button",
    {
      type: "button",
      class: "button button-ghost",
      onclick: () => {
        for (const { id } of TEXT_KINDS) sizes[id] = 1;
        saveTextSizes(sizes);
        rows.forEach((row) => row.sync());
      },
    },
    "Reset to normal",
  );

  main.append(
    pageBand({ eyebrow: "This device", title: "Settings", lede: "Text sizes are saved on this phone or computer only." }),
    h(
      "div",
      { class: "shell page", style: { "max-width": "720px" } },
      h("section", { class: "card stack" }, h("h2", {}, "Text size"), ...rows, h("div", { class: "button-row" }, reset)),
      roundingCard(), // temporary: rounding
    ),
  );
}
