/**
 * Draws labels and puts them in a PDF, ready to print on letter paper.
 *
 * Each page is drawn on a <canvas> as one sharp picture (300 dots per inch,
 * like a printer), then the pictures are put in a PDF file. Every page has
 * only one type of label, with faint gray lines to cut along.
 *
 * Label sizes are in LABEL_TYPES in js/labels.js.
 */
import { LABEL_TYPES } from "./labels.js";
import { qrSquares } from "./qr.js";

const DPI = 300;
const PAGE = { width: 8.5, height: 11 };

const NAVY = "#1d2335"; // Antares Dark Blue
const YELLOW = "#f2de8b"; // Antares Yellow
const GRAY = "#5b6275";
const CUT_LINE = "#c3c8d4";

const TITLE_FONT = '"Josefin Sans", "Century Gothic", sans-serif';
const TEXT_FONT = '"Libre Franklin", "Franklin Gothic Book", sans-serif';

/** The pages these labels take: [{ type, labels }], one type on each. */
export function planPages(labels) {
  const pages = [];
  for (const type of LABEL_TYPES) {
    const mine = labels.filter((label) => label.type === type);
    const fit = type.across * type.down;
    for (let i = 0; i < mine.length; i += fit) pages.push({ type, labels: mine.slice(i, i + fit) });
  }
  return pages;
}

/** Make the PDF. onPage(3, 12) is called as each page is started. */
export async function makeLabelPdf(labels, onPage = () => {}) {
  // The fonts load when first used, and a canvas doesn't wait for them.
  await Promise.all(["700 40px " + TITLE_FONT, "600 40px " + TITLE_FONT, "500 40px " + TEXT_FONT].map((font) => document.fonts.load(font, "Aa1"))).catch(() => {});

  const canvas = document.createElement("canvas");
  canvas.width = PAGE.width * DPI;
  canvas.height = PAGE.height * DPI;
  const ctx = canvas.getContext("2d", { alpha: false });
  const pages = planPages(labels);
  const pictures = [];
  for (const [i, page] of pages.entries()) {
    onPage(i + 1, pages.length);
    drawPage(ctx, page);
    pictures.push(jpegFrom(canvas));
    await new Promise((resolve) => setTimeout(resolve)); // let the page number show
  }
  canvas.width = canvas.height = 0; // gives the memory back on iPhones
  return pdfFile(pictures);
}

/**
 * What's on the canvas, as the bytes of a JPEG. (canvas.toBlob does this too,
 * but some browsers make it wait a second for every page.)
 */
function jpegFrom(canvas) {
  const [, data] = canvas.toDataURL("image/jpeg", 0.93).split(",");
  if (!data) throw new Error("This device could not draw the labels. Select fewer labels, or use a computer.");
  return Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
}

function drawPage(ctx, { type, labels }) {
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, PAGE.width * DPI, PAGE.height * DPI);
  const left = (PAGE.width - type.across * type.width) / 2;
  const top = (PAGE.height - type.down * type.height) / 2;
  labels.forEach((label, i) => {
    const x = left + (i % type.across) * type.width;
    const y = top + Math.floor(i / type.across) * type.height;
    DRAW[type.id](pen(ctx, x, y), label, type);
    ctx.strokeStyle = CUT_LINE;
    ctx.lineWidth = 2;
    ctx.strokeRect(Math.round(x * DPI), Math.round(y * DPI), Math.round(type.width * DPI), Math.round(type.height * DPI));
  });
  pen(ctx, 0, 0).text(`${type.name}. Print at actual size (100%).`, { x: 1, y: PAGE.height - 0.33, w: PAGE.width - 2, h: 0.15, size: 0.1, color: GRAY, font: TEXT_FONT, weight: 500 });
}

/* ------------------------------------------------------------------------ */
/* What each type of label looks like. Everything is in inches, from the     */
/* label's top left corner: x across, y down, w wide, h high.                */
/* ------------------------------------------------------------------------ */

const DRAW = {
  /** The front of a clear bin: a very large name, with the rest below it. */
  bin(pen, label) {
    pen.text(label.name, { x: 0.2, y: 0.17, w: 3.35, h: 0.62, size: 0.5, lines: 2 });
    pen.qr(label.id, 0.22, 0.95, 0.48);
    pen.text(label.id, { x: 0.11, y: 1.45, w: 0.7, h: 0.1, size: 0.09, color: GRAY, font: TEXT_FONT, weight: 500 });
    pen.text(label.shelf, { x: 1, y: 0.95, w: 1.2, h: 0.52, size: 0.17, lines: 2, color: GRAY, font: TEXT_FONT, weight: 500 });
    pen.text(label.code, { x: 2.3, y: 0.95, w: 1.23, h: 0.52, size: 0.34, align: "right" });
  },

  /** On the shelf's edge, below its bin. */
  tag(pen, label) {
    pen.text(label.name, { x: 0.2, y: 0.13, w: 3.35, h: label.code ? 0.48 : 0.74, size: 0.36, lines: 2 });
    if (label.code) pen.text(label.code, { x: 0.2, y: 0.71, w: 3.35, h: 0.16, size: 0.15, color: GRAY, font: TEXT_FONT, weight: 500 });
  },

  /** The handle of a small parts organizer, or the front of a tool drawer. */
  spo(pen, label) {
    pen.qr(label.id, 0.14, 0.12, 0.54);
    pen.text(label.name, { x: 0.84, y: 0.14, w: 2.9, h: 0.5, size: 0.4, lines: 2 });
  },

  /** A shoebox in the pit case: the same, with the star and its code. */
  shoebox(pen, label) {
    pen.qr(label.id, 0.14, 0.12, 0.54);
    pen.text(label.name, { x: 0.82, y: 0.14, w: 2.2, h: 0.5, size: 0.34, lines: 2 });
    pen.star(3.42, label.code ? 0.28 : 0.39, 0.25, 0.33);
    pen.text(label.code, { x: 3.08, y: 0.49, w: 0.68, h: 0.19, size: 0.2, weight: 600 });
  },

  /** A rack shelf: small, to fit on the post. */
  shelf(pen, label) {
    pen.qr(label.id, 0.15, 0.14, 0.7);
    pen.text(label.name, { x: 0.07, y: 0.9, w: 0.86, h: 0.25, size: 0.17, lines: 2 });
  },
};

/** The drawing tools above, measured from one label's corner. */
function pen(ctx, left, top) {
  const px = (inches) => Math.round(inches * DPI);
  return {
    qr(id, x, y, size) {
      const squares = qrSquares(id);
      // Whole dots only, so every square prints the same size with sharp edges.
      const dot = Math.floor((size * DPI) / squares.length);
      const extra = (size * DPI - dot * squares.length) / 2;
      const startX = Math.round((left + x) * DPI + extra);
      const startY = Math.round((top + y) * DPI + extra);
      ctx.fillStyle = NAVY;
      squares.forEach((row, r) => row.forEach((dark, c) => dark && ctx.fillRect(startX + c * dot, startY + r * dot, dot, dot)));
    },

    /**
     * Text in a box, as large as fits, up to `size` (inches). It goes on more
     * lines, up to `lines`, when that lets it be larger. Never cut off.
     */
    text(value, { x, y, w, h, size, lines = 1, align = "center", color = NAVY, font = TITLE_FONT, weight = 700 }) {
      if (!value) return;
      const width = px(w);
      const words = measureWords(ctx, value, `${weight} 100px ${font}`);
      let dots = px(size);
      let rows;
      for (; dots > 8; dots -= 1) {
        rows = wrap(words, width / dots);
        if (rows && rows.length <= lines && rows.length * dots <= px(h) * 1.1) break;
      }
      rows ||= [value];
      if (rows.length > 1) rows = evenRows(words, width / dots, rows.length);

      ctx.font = `${weight} ${dots}px ${font}`;
      const capital = ctx.measureText("H").actualBoundingBoxAscent;
      const spacing = dots * 1.02;
      const middle = (top + y + h / 2) * DPI;
      const first = middle - ((rows.length - 1) * spacing) / 2 + capital / 2;
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.textBaseline = "alphabetic";
      const at = (left + x) * DPI + (align === "center" ? width / 2 : align === "right" ? width : 0);
      rows.forEach((row, i) => ctx.fillText(row, at, first + i * spacing));
    },

    /** The Antares star, yellow with a thin navy edge, around a middle point. */
    star(x, y, w, h) {
      const cx = (left + x) * DPI;
      const cy = (top + y) * DPI;
      const rx = (w * DPI) / 2;
      const ry = (h * DPI) / 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - ry);
      for (const [sx, sy, upright] of [[1, -1, true], [1, 1, false], [-1, 1, true], [-1, -1, false]]) {
        // From a tall point to a wide one, or back, curving in to the middle.
        const near = [cx + sx * rx * 0.1, cy + sy * ry * 0.34];
        const far = [cx + sx * rx * 0.3, cy + sy * ry * 0.13];
        const end = upright ? [cx + sx * rx, cy] : [cx, cy + sy * ry];
        ctx.bezierCurveTo(...(upright ? [...near, ...far] : [...far, ...near]), ...end);
      }
      ctx.closePath();
      ctx.fillStyle = YELLOW;
      ctx.fill();
      ctx.strokeStyle = NAVY;
      ctx.lineWidth = 2.5;
      ctx.lineJoin = "round";
      ctx.stroke();
    },
  };
}

/**
 * How wide each word is, for text one dot tall. Text twice as tall is twice
 * as wide, so measuring once is enough to try every size.
 */
function measureWords(ctx, text, font) {
  ctx.font = font;
  const wide = (words) => ctx.measureText(words).width / 100;
  return { space: wide(" "), list: text.split(" ").map((word) => ({ word, width: wide(word) })) };
}

/** Put words into rows that fit the width, or null if one word is too long. */
function wrap({ space, list }, width) {
  const rows = [];
  let used = Infinity;
  for (const { word, width: wide } of list) {
    if (wide > width) return null;
    if (used + space + wide <= width) {
      rows[rows.length - 1] += ` ${word}`;
      used += space + wide;
    } else {
      rows.push(word);
      used = wide;
    }
  }
  return rows;
}

/** The same number of rows, but close to the same length. */
function evenRows(words, width, count) {
  let rows = wrap(words, width);
  for (let narrower = width * 0.97; narrower > width * 0.3; narrower *= 0.97) {
    const next = wrap(words, narrower);
    if (!next || next.length > count) break;
    rows = next;
  }
  return rows;
}

/* ------------------------------------------------------------------------ */
/* The PDF file                                                              */
/* ------------------------------------------------------------------------ */

/**
 * A PDF with one JPEG picture on each page. A PDF is a list of numbered
 * objects, then a table of where in the file each one starts.
 */
function pdfFile(pictures) {
  const parts = [];
  const starts = [];
  let length = 0;
  const add = (part) => {
    const bytes = typeof part === "string" ? new TextEncoder().encode(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (number, ...content) => {
    starts[number] = length;
    add(`${number} 0 obj\n`);
    content.forEach(add);
    add("\nendobj\n");
  };

  // PDFs measure in points: 72 to an inch.
  const width = PAGE.width * 72;
  const height = PAGE.height * 72;
  add("%PDF-1.6\n");
  // PrintScaling None asks the print window for actual size, not "fit to page".
  object(1, "<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>");
  object(2, `<< /Type /Pages /Count ${pictures.length} /Kids [${pictures.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`);
  pictures.forEach((picture, i) => {
    const page = 3 + i * 3;
    const place = `q ${width} 0 0 ${height} 0 0 cm /P Do Q`;
    object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /P ${page + 2} 0 R >> >> /Contents ${page + 1} 0 R >>`);
    object(page + 1, `<< /Length ${place.length} >>\nstream\n${place}\nendstream`);
    object(
      page + 2,
      `<< /Type /XObject /Subtype /Image /Width ${PAGE.width * DPI} /Height ${PAGE.height * DPI} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${picture.length} >>\nstream\n`,
      picture,
      "\nendstream",
    );
  });
  const table = length;
  const count = starts.length;
  add(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let i = 1; i < count; i++) add(`${String(starts[i]).padStart(10, "0")} 00000 n \n`);
  add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}
