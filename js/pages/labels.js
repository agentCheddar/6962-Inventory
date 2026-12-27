/**
 * Labels: print the ones that changed. Everything in the queue is selected
 * already, so most of the time it's "Create PDF", print it, then "Mark as
 * printed". "Show unchanged labels" is for a label that was lost or damaged.
 *
 * What a label says, and when it's in the queue, is in js/labels.js.
 */
import { h, icon, debounce, confirmDialog, openModal, plural, toast, todayText } from "../ui.js";
import { countChip, pageBand } from "../components.js";
import { allLabels, anyPrinted, labelsAreTracked, LABEL_TYPES, markPrinted } from "../labels.js";
import { makeLabelPdf, planPages } from "../label-pdf.js";
import { can, matches } from "../store.js";

/** How many labels of one type to list before "Show all". */
const AT_FIRST = 24;

// Remembered while the app is open.
let query = "";
let showUnchanged = false;
const picked = new Map(); // label key -> true or false, once someone taps it
const showAll = new Set(); // types listed in full

export default function labelsPage(main) {
  if (!can("Locations")) {
    main.append(pageBand({ title: "Labels" }), h("div", { class: "shell page" }, h("div", { class: "empty" }, h("strong", {}, "You do not have access to labels"), "Contact a lead or mentor.")));
    return;
  }

  const tracked = labelsAreTracked();
  const body = h("div", { class: "stack" });
  const bar = h("div", { class: "select-bar", role: "region", "aria-label": "Selected labels" });

  const search = h("input", { type: "search", placeholder: "Search labels", "aria-label": "Search labels", autocomplete: "off", value: query });
  search.addEventListener(
    "input",
    debounce(() => {
      query = search.value;
      draw();
    }, 120),
  );
  const unchanged = h("input", {
    type: "checkbox",
    onchange: () => {
      showUnchanged = unchanged.checked;
      draw();
    },
  });
  unchanged.checked = showUnchanged;

  // Until the sheet has the column there is no queue, so list every label.
  const listed = () => allLabels().filter((label) => (tracked && label.changed) || showUnchanged || !tracked);
  const inQueue = (label) => tracked && label.changed;
  const isPicked = (label) => picked.get(label.key) ?? inQueue(label);

  function draw() {
    const labels = listed();
    const found = labels.filter((label) => matches(`${label.name} ${label.code} ${label.shelf} ${label.id}`.toLowerCase(), query.trim()));
    body.replaceChildren(
      notice(tracked) || "",
      ...LABEL_TYPES.map((type) => typeCard(type, found.filter((label) => label.type === type))).filter(Boolean),
      found.length ? "" : h("div", { class: "empty" }, h("strong", {}, query.trim() ? "No labels found" : "No labels to print"), query.trim() ? "" : "All labels are up to date."),
    );
    drawBar(labels);
  }

  /** One type of label: a box to select them all, then each one. */
  function typeCard(type, labels) {
    if (!labels.length) return null;
    const on = labels.filter(isPicked).length;
    const all = h("input", {
      type: "checkbox",
      onchange: () => {
        labels.forEach((label) => picked.set(label.key, all.checked));
        draw();
      },
    });
    all.checked = on === labels.length;
    all.indeterminate = on > 0 && on < labels.length;
    const short = labels.length > AT_FIRST && !showAll.has(type.id);
    return h(
      "section",
      { class: "card label-type" },
      h("label", { class: "label-type-head" }, all, h("h2", {}, type.name), countChip(on, `of ${labels.length} selected`)),
      h("div", { class: "label-list" }, (short ? labels.slice(0, AT_FIRST) : labels).map(labelRow)),
      short
        ? h("button", { type: "button", class: "button button-ghost button-small", onclick: () => (showAll.add(type.id), draw()) }, `Show all ${labels.length}`)
        : null,
    );
  }

  function labelRow(label) {
    const box = h("input", {
      type: "checkbox",
      onchange: () => {
        picked.set(label.key, box.checked);
        draw();
      },
    });
    box.checked = isPicked(label);
    const showCode = label.code && label.code !== label.name;
    return h(
      "label",
      { class: "label-row" },
      box,
      h(
        "span",
        {},
        h("strong", {}, label.name || "No name"),
        showCode ? h("span", { class: "muted" }, ` ${label.code}`) : null,
        h("span", { class: "small muted label-why" }, inQueue(label) ? label.why : label.shelf),
      ),
    );
  }

  function drawBar(labels) {
    const chosen = labels.filter(isPicked);
    const pages = planPages(chosen).length;
    bar.hidden = !labels.length;
    bar.replaceChildren(
      h("strong", { class: "grow" }, chosen.length ? `${plural(chosen.length, "label")} selected, ${plural(pages, "page")}` : "Select labels"),
      tracked ? h("button", { type: "button", class: "button button-ghost button-small", disabled: !chosen.length, onclick: () => askMark(chosen) }, icon("check"), "Mark as printed") : "",
      h("button", { type: "button", class: "button button-primary button-small", disabled: !chosen.length, onclick: (event) => create(event.currentTarget, chosen) }, icon("print"), "Create PDF"),
    );
  }

  async function create(button, chosen) {
    button.disabled = true;
    const words = button.lastChild;
    try {
      const pdf = await makeLabelPdf(chosen, (page, pages) => (words.textContent = `Page ${page} of ${pages}`));
      showPdf(pdf, chosen);
    } catch (error) {
      toast(error.message, { error: true, timeout: 9000 });
    }
    if (main.isConnected) draw();
  }

  /** The finished PDF: open it, print it, then clear the queue. */
  function showPdf(pdf, chosen) {
    const url = URL.createObjectURL(pdf);
    const pages = planPages(chosen);
    openModal({
      title: "Labels ready to print",
      content: h(
        "div",
        { class: "stack" },
        h(
          "ul",
          { class: "label-summary" },
          LABEL_TYPES.map((type) => ({ type, mine: pages.filter((page) => page.type === type) }))
            .filter(({ mine }) => mine.length)
            .map(({ type, mine }) => h("li", {}, h("strong", {}, type.name), `: ${plural(mine.reduce((n, page) => n + page.labels.length, 0), "label")}, ${plural(mine.length, "page")}`)),
        ),
        h(
          "div",
          { class: "button-row" },
          h("a", { class: "button button-primary", href: url, target: "_blank", rel: "noopener" }, icon("print"), "Open PDF"),
          h("a", { class: "button button-ghost", href: url, download: `labels-${todayText()}.pdf` }, "Download"),
        ),
        h("p", { class: "small", style: { margin: 0 } }, "Print at actual size (100%). Cut along the gray lines."),
        tracked ? h("p", { class: "small", style: { margin: 0 } }, "After printing, select “Mark as printed” to remove these labels from the queue.") : null,
      ),
      actions: tracked
        ? [
            {
              label: "Mark as printed",
              run: (modal) => {
                modal.close();
                mark(chosen);
              },
            },
          ]
        : [],
      // Give a tab that's still opening the PDF time to read it.
      onClose: () => setTimeout(() => URL.revokeObjectURL(url), 60000),
    });
  }

  async function askMark(chosen) {
    if (await confirmDialog("Mark as printed", `${plural(chosen.length, "label")} will be removed from the queue until something on ${chosen.length === 1 ? "it" : "them"} changes.`, "Mark as printed")) mark(chosen);
  }

  async function mark(chosen) {
    try {
      await markPrinted(chosen);
      chosen.forEach((label) => picked.delete(label.key));
      toast(`${plural(chosen.length, "label")} marked as printed.`);
    } catch (error) {
      toast(error.message, { error: true });
    }
    if (main.isConnected) draw();
  }

  main.append(
    pageBand({ title: "Labels" }),
    h(
      "div",
      { class: "shell-wide page stack" },
      h(
        "div",
        { class: "toolbar" },
        h("div", { class: "search" }, icon("search"), search),
        tracked ? h("label", { class: "label-toggle" }, unchanged, "Show unchanged labels") : null,
      ),
      body,
    ),
    bar,
  );
  draw();
}

function notice(tracked) {
  if (!tracked) return h("div", { class: "notice" }, icon("info"), h("div", {}, "The label queue is not set up, so all labels are listed. See “Labels” in docs/setup.md."));
  if (!anyPrinted()) {
    return h("div", { class: "notice" }, icon("info"), h("div", {}, "No labels are marked as printed yet. If the labels already in use are correct, select “Mark as printed” below. After that, only changed labels are listed."));
  }
  return null;
}
