/**
 * Settings for this device: the buttons in the phone's bottom bar, and how
 * big each kind of text is. Nothing here goes to the sheet, so it only
 * changes this phone or computer.
 */
import { h } from "../ui.js";
import { pageBand } from "../components.js";
import { getBottomBar, myPages, saveBottomBar } from "../nav.js";
import { SIZE_MAX, SIZE_MIN, TEXT_KINDS, getTextSizes, saveTextSizes } from "../text-size.js";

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

const percent = (n) => `${Math.round(n * 100)}%`;

/** Four dropdowns, one for each button. The bar itself shows the change. */
function bottomBarCard() {
  const bar = getBottomBar();
  const pickers = bar.map((_, i) =>
    h(
      "select",
      {
        id: `bar-button-${i + 1}`,
        onchange: (event) => {
          // Choosing a page that's already in the bar swaps the two.
          const other = bar.indexOf(event.target.value);
          if (other >= 0) bar[other] = bar[i];
          bar[i] = event.target.value;
          save();
        },
      },
      myPages().map((page) => h("option", { value: page.id }, page.label)),
    ),
  );
  const sync = () => pickers.forEach((picker, i) => (picker.value = bar[i]));
  const save = () => {
    saveBottomBar(bar);
    sync();
  };
  sync();
  return h(
    "section",
    { class: "card stack settings-bar" },
    h("h2", { style: { margin: 0 } }, "Bottom bar"),
    h("p", { class: "small muted", style: { margin: 0 } }, "Select the four buttons, from left to right. All other pages are under Menu."),
    h("div", { class: "form-grid" }, pickers.map((picker, i) => h("div", { class: "field" }, h("label", { for: picker.id }, `Button ${i + 1}`), picker))),
    h(
      "div",
      { class: "button-row" },
      h(
        "button",
        {
          type: "button",
          class: "button button-ghost",
          onclick: () => {
            saveBottomBar(null);
            bar.splice(0, bar.length, ...getBottomBar());
            sync();
          },
        },
        "Reset to default",
      ),
    ),
  );
}

export default function settingsPage(main) {
  const sizes = getTextSizes();

  const rows = TEXT_KINDS.map(({ id, label }) => {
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
      h("div", { class: "settings-row-head" }, h("strong", {}, label), value),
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
    "Reset to default",
  );

  main.append(
    pageBand({ title: "Settings" }),
    h(
      "div",
      { class: "shell page stack", style: { "max-width": "720px" } },
      bottomBarCard(),
      // "All text" is all most people need; the others are there if they want them.
      h("section", { class: "card stack" }, h("h2", { style: { margin: 0 } }, "Text size"), rows[0], h("details", {}, h("summary", { class: "small" }, "More sizes"), h("div", { class: "stack" }, rows.slice(1))), h("div", { class: "button-row" }, reset)),
    ),
  );
}
