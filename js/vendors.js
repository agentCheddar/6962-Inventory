/**
 * Turn a vendor link into a part: name, part number, price and photo.
 *
 * This is the file to fix when a vendor changes their website. Two kinds of
 * store are handled:
 *
 *  1. Shopify stores (WCP, AndyMark, CTRE, ThriftyBot and others). Every
 *     product page at /products/<name> has a JSON twin at
 *     /products/<name>.json with clean data.
 *  2. Everything else (REV and most other stores). The page's schema.org
 *     "Product" data, which stores publish for Google Shopping, then its
 *     Open Graph tags (og:title, og:image) as a last resort.
 *
 * The backend only fetches the page (see fetchPage in apps-script/Code.gs);
 * all the reading happens here, so a vendor fix never needs Apps Script to
 * be redeployed.
 */
import { call } from "./api.js";

/** Friendly vendor names by web address. Unknown sites use their domain. */
const VENDOR_NAMES = {
  "wcproducts.com": "WCP",
  "andymark.com": "AndyMark",
  "revrobotics.com": "REV",
  "ctr-electronics.com": "CTRE",
  "thethriftybot.com": "ThriftyBot",
  "vexrobotics.com": "VEX",
  "reduxrobotics.com": "Redux",
  "gobilda.com": "goBILDA",
  "swervedrivespecialties.com": "SDS",
  "mcmaster.com": "McMaster-Carr",
  "amazon.com": "Amazon",
};

export function vendorFromHost(hostname) {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  for (const [domain, name] of Object.entries(VENDOR_NAMES)) {
    if (host === domain || host.endsWith(`.${domain}`)) return name;
  }
  return host;
}

/** Tidy a pasted link: add https://, drop tracking junk. */
export function cleanLink(raw) {
  let text = String(raw || "").trim();
  if (!text) return "";
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  try {
    const url = new URL(text);
    for (const key of [...url.searchParams.keys()]) {
      if (key !== "variant" && !/^(id|sku|product|p)$/i.test(key)) url.searchParams.delete(key);
    }
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}

/** The same link written the same way, for spotting duplicates. */
export function linkKey(link) {
  try {
    const url = new URL(cleanLink(link));
    return `${url.hostname.replace(/^www\./, "")}${url.pathname.replace(/\/$/, "")}${url.searchParams.get("variant") ? `?v=${url.searchParams.get("variant")}` : ""}`.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Look a product up. Resolves to
 *   { name, vendor, vendorPartNumber, price, photo, link, barcode }
 * with "" for anything the page didn't say. Throws with a readable message.
 */
export async function lookupVendor(rawLink) {
  const link = cleanLink(rawLink);
  if (!link) throw new Error("This is not a valid web address.");
  const url = new URL(link);
  const vendor = vendorFromHost(url.hostname);

  if (/(^|\.)(mcmaster\.com|amazon\.com)$/i.test(url.hostname.replace(/^www\./, ""))) {
    throw new Error(`${vendor} does not support lookup. Enter the name manually and add a photo.`);
  }

  // 1. Shopify's JSON twin.
  const handle = /\/products\/([^/?#]+)/.exec(url.pathname)?.[1];
  if (handle) {
    const jsonUrl = `${url.origin}/products/${handle}.json`;
    const page = await call("fetchPage", { url: jsonUrl });
    if (page.status === 200) {
      try {
        const product = JSON.parse(page.text).product;
        if (product) return fromShopify(product, url, vendor);
      } catch {
        // Not Shopify after all: read the page itself below.
      }
    }
  }

  // 2. The page itself.
  const page = await call("fetchPage", { url: link });
  if (page.status === 404) throw new Error(`${vendor} has no page at this link. Check the link.`);
  if (page.status === 429 || page.status === 403) {
    throw new Error(`${vendor} is not responding. Try again in a minute, or enter the details manually.`);
  }
  if (page.status >= 400) throw new Error(`${vendor} returned error ${page.status}. Try again, or enter the details manually.`);
  const result = fromHtml(page.text, url, vendor);
  if (!result.name && !result.photo) {
    throw new Error(`No product details were found on this ${vendor} page. Enter the details manually.`);
  }
  return result;
}

/**
 * Stores you can look a part up at by its part number, for "Pick the store
 * and type the part number". How each one is searched:
 *   "shopify" – the store's own search (/search/suggest.json), then the
 *               product whose SKU matches the number.
 *   "path"    – the product page's address is the number itself, like
 *               revrobotics.com/rev-21-1650/.
 * To add a store: add a row here, and its domain to VENDOR_SITES in
 * apps-script/Code.gs and dev-server.py.
 */
export const PART_NUMBER_STORES = [
  // WCP names each product page after its part number (/products/wcp-0706),
  // so "0706" or "WCP-0706" goes straight to that page. A version like
  // WCP-0800-B tries its own page, then the WCP-0800 page.
  { vendor: "WCP", origin: "https://wcproducts.com", search: "shopify", example: "WCP-0123", tidy: tidyWcp, handles: (n) => (/^WCP-\d{4}/.test(n) ? [...new Set([n, n.slice(0, 8)])] : []).map((h) => h.toLowerCase()) },
  { vendor: "AndyMark", origin: "https://www.andymark.com", search: "shopify", example: "am-1234" },
  { vendor: "REV", origin: "https://www.revrobotics.com", search: "path", example: "REV-21-1650" },
  { vendor: "CTRE", origin: "https://store.ctr-electronics.com", search: "shopify", example: "" },
  { vendor: "ThriftyBot", origin: "https://www.thethriftybot.com", search: "shopify", example: "" },
  { vendor: "SDS", origin: "https://www.swervedrivespecialties.com", search: "shopify", example: "" },
];

/**
 * What someone put in the "link or part number" box: a link, or a number and
 * the store it's from. Most numbers start with the store's own letters
 * (WCP-0354, am-4124, REV-21-2146); for others the store is "", and the form
 * asks which one.
 */
export function readLinkOrNumber(raw) {
  const text = String(raw || "").trim();
  if (/:\/\//.test(text) || /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(\/|$)/i.test(text)) return { link: cleanLink(text) };
  const store = [[/^wcp/i, "WCP"], [/^am-/i, "AndyMark"], [/^rev-/i, "REV"], [/^ttb-/i, "ThriftyBot"]].find(([start]) => start.test(text));
  return { number: text, store: store ? store[1] : "" };
}

/** "706", "0706", "wcp0706" or "WCP-0706" → "WCP-0706". */
function tidyWcp(number) {
  const m = /^(?:wcp)?[\s-]*(\d{1,4})((?:-\w+)*)$/i.exec(number.trim());
  return m ? `WCP-${m[1].padStart(4, "0")}${m[2].toUpperCase()}` : number.trim();
}

const sameNumber = (a, b) => String(a || "").replace(/\s+/g, "").toLowerCase() === String(b || "").replace(/\s+/g, "").toLowerCase();

/**
 * Look a product up by store and part number. Resolves like lookupVendor,
 * plus `notExact: true` when no product's number matched exactly and the
 * store's best match was used instead.
 */
export async function lookupByNumber(vendorName, rawNumber) {
  const store = PART_NUMBER_STORES.find((s) => s.vendor === vendorName);
  if (!store) throw new Error("Select a store.");
  const typed = String(rawNumber || "").trim();
  if (!typed) throw new Error("Enter the store part number.");
  const number = store.tidy ? store.tidy(typed) : typed;

  if (store.search === "path") {
    try {
      return await lookupVendor(`${store.origin}/${encodeURIComponent(number.toLowerCase())}/`);
    } catch (error) {
      if (!/has no page at this link/.test(error.message)) throw error;
    }
    // No page of its own: many REV parts are one choice on a shared page
    // ("20DP Gears - 1/2in Hex" sells every tooth count). Search the store.
    const found = await findOnSharedPage(store, number);
    if (found) return found;
    throw new Error(`${store.vendor} has no part ${number}. Check the number, or paste the link instead.`);
  }

  // Stores that name the page after the part number: try that page first.
  for (const handle of store.handles ? store.handles(number) : []) {
    const json = await call("fetchPage", { url: `${store.origin}/products/${encodeURIComponent(handle)}.json` });
    let product = null;
    try {
      product = json.status === 200 ? JSON.parse(json.text).product : null;
    } catch {
      product = null;
    }
    if (product) {
      const variants = product.variants || [];
      const variant = variants.find((v) => sameNumber(v.sku, number));
      const url = new URL(`${store.origin}/products/${product.handle}`);
      if (variant && variants.length > 1) url.searchParams.set("variant", String(variant.id));
      return { ...fromShopify(product, url, store.vendor), vendorPartNumber: variant?.sku || number, ...(variant || variants.length === 1 ? { unpickedVersions: 0 } : {}) };
    }
  }

  // Shopify: ask the store's search, then read the top few products.
  const search = new URL(`${store.origin}/search/suggest.json`);
  search.searchParams.set("q", number);
  search.searchParams.set("resources[type]", "product");
  search.searchParams.set("resources[limit]", "5");
  const page = await call("fetchPage", { url: search.toString() });
  if (page.status === 429 || page.status === 403) {
    throw new Error(`${store.vendor} is not responding. Try again in a minute, or paste the link instead.`);
  }
  let found = [];
  try {
    found = JSON.parse(page.text)?.resources?.results?.products || [];
  } catch {
    found = [];
  }
  const handles = found
    .map((p) => p.handle || /\/products\/([^/?#]+)/.exec(p.url || "")?.[1])
    .filter(Boolean)
    .slice(0, 3);
  if (page.status >= 400 || !handles.length) {
    throw new Error(`${number} was not found at ${store.vendor}. Check the number, or paste the link instead.`);
  }

  let first = null;
  for (const handle of handles) {
    const json = await call("fetchPage", { url: `${store.origin}/products/${handle}.json` });
    if (json.status !== 200) continue;
    let product;
    try {
      product = JSON.parse(json.text).product;
    } catch {
      continue;
    }
    if (!product) continue;
    first ||= product;
    const variant = (product.variants || []).find((v) => sameNumber(v.sku, number));
    if (variant) {
      const url = new URL(`${store.origin}/products/${product.handle}`);
      if ((product.variants || []).length > 1) url.searchParams.set("variant", String(variant.id));
      return { ...fromShopify(product, url, store.vendor), unpickedVersions: 0 };
    }
  }
  if (!first) throw new Error(`The ${store.vendor} product page could not be read. Paste the link instead.`);
  return { ...fromShopify(first, new URL(`${store.origin}/products/${first.handle}`), store.vendor), notExact: true };
}

/**
 * For REV: find the shared product page that sells this part number as one
 * of its choices. The store's search, with the number in quotes, lists the
 * few pages that mention it; the right one has a choice labelled
 * "16T - 1/2in Rounded Hex - 20DP Gear (REV-21-2196)". Resolves to null if
 * no page has it.
 */
async function findOnSharedPage(store, number) {
  const search = new URL(`${store.origin}/search.php`);
  search.searchParams.set("search_query", `"${number}"`);
  search.searchParams.set("section", "product");
  const page = await call("fetchPage", { url: search.toString() });
  if (page.status === 429 || page.status === 403) {
    throw new Error(`${store.vendor} is not responding. Try again in a minute, or paste the link instead.`);
  }
  if (page.status >= 400) return null;

  // The product cards' title links, in the store's order, at most three.
  const results = new DOMParser().parseFromString(page.text, "text/html");
  const links = [...results.querySelectorAll(".card-title a[href]")]
    .map((a) => absolute(a.getAttribute("href"), store.origin))
    .filter((href) => href.startsWith(store.origin))
    .map((href) => {
      const url = new URL(href);
      url.search = ""; // drop the search's tracking bits
      return url.toString();
    });
  const wanted = number.toLowerCase();
  for (const link of [...new Set(links)].slice(0, 3)) {
    const product = await call("fetchPage", { url: link });
    if (product.status !== 200) continue;
    const doc = new DOMParser().parseFromString(product.text, "text/html");
    const choice = [...doc.querySelectorAll("label")].find((label) =>
      label.textContent.toLowerCase().includes(`(${wanted})`),
    );
    if (!choice) continue;
    const result = fromHtml(product.text, new URL(link), store.vendor);
    // The choice's own words name the part better than the shared page's title.
    const choiceName = choice.textContent.replace(/\s*\([^)]*\)\s*$/, "").replace(/\s+/g, " ").trim();
    return {
      ...result,
      ...(choiceName ? splitPack(choiceName) : {}),
      vendorPartNumber: number.toUpperCase(),
      price: "", // the page's price is for its first choice, not this one
      unpickedVersions: 0,
      sharedPage: true,
    };
  }
  return null;
}

function fromShopify(product, url, vendor) {
  const variants = product.variants || [];
  const wanted = url.searchParams.get("variant");
  const variant = variants.find((v) => String(v.id) === wanted) || variants[0] || {};
  const images = product.images || [];
  const image =
    images.find((img) => (img.variant_ids || []).includes(variant.id)) || product.image || images[0] || null;
  const variantTitle = variant.title && variant.title !== "Default Title" ? ` (${variant.title})` : "";
  const link = new URL(`${url.origin}/products/${product.handle}`);
  if (wanted) link.searchParams.set("variant", wanted);
  return {
    ...splitPack(cleanTitle(`${product.title}${variantTitle}`, vendor)),
    vendor,
    vendorPartNumber: variant.sku || "",
    price: variant.price ? Number(variant.price) : "",
    photo: image?.src ? sizedShopifyImage(image.src) : "",
    link: link.toString(),
    barcode: variant.barcode || "",
    // How many sizes/versions the page sells, when the link didn't pick one.
    unpickedVersions: !wanted || !variants.some((v) => String(v.id) === wanted) ? variants.length : 0,
  };
}

/** Shopify can resize on its CDN; 800px is plenty and much lighter. */
function sizedShopifyImage(src) {
  try {
    const url = new URL(src, "https://cdn.shopify.com");
    if (url.hostname.endsWith("shopify.com") || url.pathname.includes("/cdn/shop/")) url.searchParams.set("width", "800");
    return url.toString();
  } catch {
    return src;
  }
}

function fromHtml(html, url, vendor) {
  // DOMParser builds a document without running its scripts or loading its
  // images, so reading a vendor page this way is safe.
  const doc = new DOMParser().parseFromString(html, "text/html");
  const meta = (name) =>
    doc.querySelector(`meta[property="${name}"], meta[name="${name}"], meta[itemprop="${name}"]`)?.getAttribute("content") || "";

  const product = findProduct(doc);
  const offers = [product?.offers].flat().filter(Boolean);
  const offer = offers[0] || {};
  const image = [product?.image].flat().filter(Boolean)[0];

  const name = product?.name || meta("og:title") || doc.title || "";
  const photo = absolute(typeof image === "object" ? image.url || image.contentUrl : image, url) || absolute(meta("og:image"), url);
  const price = offer.price ?? offer.lowPrice ?? meta("product:price:amount") ?? meta("price");
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute("href");

  return {
    ...splitPack(cleanTitle(decode(name), vendor)),
    vendor: decode(product?.brand?.name || "") === "REV Robotics" ? "REV" : vendor,
    vendorPartNumber: decode(product?.sku || product?.mpn || ""),
    price: price !== "" && price !== undefined && !Number.isNaN(Number(price)) ? Number(price) : "",
    photo,
    link: absolute(canonical, url) || url.toString(),
    barcode: decode(product?.gtin13 || product?.gtin12 || product?.gtin || ""),
  };
}

/** The first schema.org Product on the page, wherever the store put it. */
function findProduct(doc) {
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data;
    try {
      data = JSON.parse(script.textContent);
    } catch {
      continue;
    }
    const found = searchProduct(data);
    if (found) return found;
  }
  return null;
}

function searchProduct(node) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = searchProduct(item);
      if (found) return found;
    }
    return null;
  }
  const type = [node["@type"]].flat();
  if (type.includes("Product")) return node;
  if (type.includes("ProductGroup") && node.hasVariant) return searchProduct(node.hasVariant) || node;
  return searchProduct(node["@graph"]) || searchProduct(node.mainEntity);
}

function absolute(href, base) {
  if (!href) return "";
  try {
    return new URL(href, base).toString();
  } catch {
    return "";
  }
}

function decode(text) {
  const el = document.createElement("textarea");
  el.innerHTML = String(text || "");
  return el.value;
}

/** Drop " | REV Robotics" and similar store suffixes. */
function cleanTitle(title, vendor) {
  return String(title || "")
    .replace(/\s*[|–—-]\s*(REV Robotics|WCP|West Coast Products|AndyMark.*|CTR Electronics.*|The ThriftyBot)\s*$/i, "")
    .replace(new RegExp(`\\s*[|]\\s*${vendor}\\s*$`, "i"), "")
    .replace(/\s+/g, " ")
    .trim();
}

/** "100-Pack", "10 pack", "1,000 pcs" or "Pack of 10" */
const PACK = String.raw`(?:\b([\d,]+)\s*-?\s*(?:pack|pk|pcs|count)\b|\bpack of (\d+)\b)`;

/** How many come in one pack, going by a product's name. 1 if it doesn't say. */
export function packSize(name) {
  const found = new RegExp(PACK, "i").exec(String(name || ""));
  return Number((found?.[1] || found?.[2] || "").replace(/,/g, "")) || 1;
}

/**
 * Stores put the pack size in the name. Here it has a column of its own:
 * "Hex Bolt (50-Pack)" → { name: "Hex Bolt", packSize: 50 }.
 * It's only taken out of the name when it's in brackets or at the end.
 */
export function splitPack(name) {
  const short = String(name || "")
    .replace(new RegExp(String.raw`\s*[(\[]\s*${PACK}\s*[)\]]`, "gi"), "")
    .replace(new RegExp(String.raw`[\s,–—-]+${PACK}\s*$`, "i"), "")
    .trim();
  const size = packSize(name);
  return { name: short || String(name || ""), packSize: size > 1 ? size : "" };
}

/* ------------------------------------------------------------------------ */
/* Guessing the type and specs from a product name                           */
/* ------------------------------------------------------------------------ */

/** Checked in order; the first match wins. Only types on Part Types count. */
const TYPE_WORDS = [
  [/\bpulley\b/i, "Pulley"],
  [/\bsprocket\b/i, "Sprocket"],
  [/gearbox|planetary|maxplanetary|versaplanetary/i, "Gearbox"],
  [/\bgear\b/i, "Gear"],
  [/\bbelt\b/i, "Belt"],
  [/\bchain\b/i, "Chain"],
  [/bearing/i, "Bearing"],
  [/shaft collar|\bcollar\b/i, "Shaft collar"],
  [/snap ?ring/i, "Snap ring"],
  [/nut ?strip/i, "Nutstrip"],
  [/\bhub\b/i, "Hub"],
  [/\bwheel\b/i, "Wheel"],
  [/\b(shcs|bhcs|fhcs|bolt|screw)\b/i, "Bolt"],
  [/\b(nylock|lock ?nut|nut)\b/i, "Nut"],
  [/washer/i, "Washer"],
  [/rivet/i, "Rivet"],
  [/\bspacer\b|\bsleeve\b/i, "Spacer"],
  [/spark (max|flex)|talon|victor|motor controller/i, "Motor controller"],
  [/\b(kraken|falcon|neo|vortex|minion|cim|motor)\b/i, "Motor"],
  [/battery/i, "Battery"],
  [/encoder|cancoder|pigeon|gyro|sensor|limelight|canandmag|canandcolor/i, "Sensor"],
  [/\bawg\b|\bwire\b/i, "Wire"],
  [/connector|anderson|wago|ferrule|terminal/i, "Connector"],
  [/cable/i, "Cable"],
  [/pneumatic.*tub|tubing/i, "Pneumatic tubing"],
  [/solenoid|cylinder|compressor|pneumatic/i, "Pneumatic component"],
  [/hex shaft|round shaft|shaft stock/i, "Shaft stock"],
  [/\btube\b/i, "Tube"],
  [/gusset/i, "Gusset"],
  [/bracket/i, "Bracket"],
  [/\bplate\b|\bsheet\b/i, "Plate"],
  [/\btape\b/i, "Tape"],
  [/grease|lubricant/i, "Grease"],
  [/glue|epoxy|loctite|threadlocker/i, "Glue"],
];

/**
 * Best guesses from a product name like
 * "60t x 9mm Wide Plastic Pulley (HTD 5mm, HXL Bore)". Always shown to the
 * person adding the part, who can change any of them.
 */
export function guessFromTitle(title, knownTypes) {
  const t = String(title || "");
  const out = {};
  for (const [pattern, type] of TYPE_WORDS) {
    if (pattern.test(t) && knownTypes.includes(type)) {
      out.Type = type;
      break;
    }
  }

  const teeth = /\b(\d{1,3})\s*-?\s*(?:t|tooth|teeth)\b/i.exec(t);
  if (teeth) out.Teeth = Number(teeth[1]);

  const dp = /\b(\d{1,2})\s*DP\b/i.exec(t);
  if (dp) out["Pitch / profile"] = `${dp[1]} DP`;
  else if (/HTD\s*5\s*mm|5\s*mm\s*HTD/i.test(t)) out["Pitch / profile"] = "HTD 5 mm";
  else if (/GT2\s*3\s*mm|3\s*mm\s*GT2/i.test(t)) out["Pitch / profile"] = "GT2 3 mm";
  else if (/GT2\s*2\s*mm|2\s*mm\s*GT2/i.test(t)) out["Pitch / profile"] = "GT2 2 mm";
  else if (/#\s*25\b/.test(t)) out["Pitch / profile"] = "#25 chain";
  else if (/#\s*35\b/.test(t)) out["Pitch / profile"] = "#35 chain";

  const hex = /\b(1\/2|3\/8)"?\s*(rounded\s+)?hex\b/i.exec(t);
  if (hex) out.Bore = `${hex[1]}" ${hex[2] ? "rounded hex" : "hex"}`;
  else if (/splinexs/i.test(t)) out.Bore = "SplineXS";
  else if (/maxspline/i.test(t)) out.Bore = "MAXSpline";
  else if (/\bHXL\b/.test(t)) out.Bore = "HXL";

  const mmWide = /(\d+(?:\.\d+)?)\s*mm\s*(?:wide|wd)\b/i.exec(t);
  const inWide = /(\d+\/\d+|\d*\.\d+|\d+)"\s*(?:wide|wd)\b/i.exec(t);
  if (mmWide) out.Width = `${mmWide[1]} mm`;
  else if (inWide) out.Width = `${inWide[1]}"`;

  const thread = /#\d{1,2}-\d{2}|\b(?:1\/4|5\/16|3\/8)-\d{2}\b|\bM[3-8]\b/.exec(t);
  if (thread) out.Thread = thread[0];

  const length = /x\s*(\d*\.?\d+)"\s*L\b/i.exec(t);
  if (length) out.Length = `${length[1]}"`;
  else if (out.Type === "Spacer" && inWide) out.Length = `${inWide[1]}"`;

  const od = /(\d+(?:-\d+\/\d+)?(?:\/\d+)?"|\d+\s*mm)\s*(?:hex\s*)?OD\b/i.exec(t);
  if (od) out["Outer diameter"] = od[1].replace(/\s+/g, " ");
  const id = /(\d*\.?\d+"|\d+(?:\.\d+)?\s*mm)\s*ID\b/i.exec(t);
  if (id) out["Inner diameter"] = id[1].replace(/\s+/g, " ");

  if (/stainless/i.test(t)) out.Material = "Stainless steel";
  else if (/\bsteel\b/i.test(t)) out.Material = "Steel";
  else if (/aluminum|aluminium/i.test(t)) out.Material = "Aluminum";
  else if (/polycarb/i.test(t)) out.Material = "Polycarbonate";
  else if (/carbon fiber/i.test(t)) out.Material = "Carbon fiber";
  else if (/delrin|acetal/i.test(t)) out.Material = "Delrin";
  else if (/nylon/i.test(t)) out.Material = "Nylon";

  const style = /\b(SHCS|BHCS|FHCS)\b/.exec(t) || /\b(spur|bevel|flanged|clamping|split|motionx|nylock)\b/i.exec(t);
  if (style) out.Style = style[1].length <= 4 ? style[1].toUpperCase() : style[1].toLowerCase();

  return out;
}

/**
 * The automatic name for a part, from its type's row on the Part Types tab
 * and its specs. The first of these that gives something:
 *   1. the type's name template, with at least two specs filled in;
 *   2. the store's name for it, if it was just looked up;
 *   3. the template with whatever is filled in;
 *   4. the style and the type, for types with no template: "Kraken X60 motor".
 * "" when there's nothing to go on yet.
 */
export function automaticName(type, values, storeName = "") {
  const template = type?.["Name template"];
  return (
    fillTemplate(template, values, type?.Type) ||
    String(storeName || "").trim() ||
    fillTemplate(template, values, type?.Type, 1) ||
    (template ? "" : styleAndType(type?.Type, values.Style))
  );
}

/** Types too general to be part of a name: "Tool", "Other electronics". */
const GENERAL = /\b(other|misc|tool|supply|component)\b/i;

function styleAndType(type, style) {
  const kind = String(style ?? "").trim();
  if (!kind) return "";
  return capital(dropRepeats(GENERAL.test(type || "") || saysType(kind, type) ? kind : `${kind} ${String(type || "").toLowerCase()}`));
}

const saysType = (name, type) => name.toLowerCase().includes(String(type || "").toLowerCase());
const capital = (name) => name.charAt(0).toUpperCase() + name.slice(1);
/** "Flanged bearing bearing" → "Flanged bearing" */
const dropRepeats = (name) => name.replace(/(^|\s)([a-z]+)(?: \2)+(?=[\s,]|$)/gi, "$1$2");

/** Marks where a blank spec was, while a name is put together. */
const BLANK = "\u0000";

/**
 * Fill a Part Types name template: "{Teeth}T x {Width} {Pitch / profile} pulley".
 * Blank specs drop out cleanly, but the word for what it is always stays.
 * Returns "" when fewer than `least` specs are filled in.
 */
export function fillTemplate(template, values, type = "", least = 2) {
  if (!template) return "";
  let total = 0;
  let filled = 0;
  let named = false; // does the template itself say what the part is?
  // Work one comma-separated piece at a time, so ", {Bore} bore" disappears
  // whole when the bore is blank.
  const pieces = template.split(",").map((piece) => {
    // Text stuck to a placeholder belongs to it: the "T" in "{Teeth}T". So
    // does a label right after it: the "ID" in "{Inner diameter} ID".
    const slot = /\{([^}]+)\}(\S*(?: (?:bore|ID|OD)\b)?)/g;
    if (/[a-z]{2}/i.test(piece.replace(slot, ""))) named = true;
    const text = piece.replace(slot, (_, name, stuck) => {
      total += 1;
      const value = String(values[name] ?? "").trim();
      if (!value) return BLANK;
      filled += 1;
      // Someone may have typed the label too: "60T", "1/2 hex bore".
      return stuck && value.toLowerCase().endsWith(stuck.trim().toLowerCase()) ? value : value + stuck;
    });
    // An "x" goes between two sizes, so it drops out when one is blank.
    const words = text.split(/\s+/).filter(Boolean);
    return words
      .filter((word, i) => word !== BLANK && (word !== "x" || (words[i - 1] !== BLANK && words[i + 1] !== BLANK)))
      .join(" ");
  });
  if (!total) return template.trim();
  if (filled < Math.min(least, total)) return "";
  const name = pieces.filter(Boolean);
  // "#10-32 x 1/2\"" could be anything: add "bolt". Not when there's a style,
  // which already says it (SHCS).
  if (!named && type && !String(values.Style ?? "").trim() && !saysType(name.join(", "), type)) name[0] += ` ${type.toLowerCase()}`;
  return capital(dropRepeats(name.join(", ")));
}
