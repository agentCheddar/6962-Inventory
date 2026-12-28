/**
 * Cuts the part out of a photo and puts white behind it. Runs in the
 * background (a "worker"), so the page doesn't freeze while it works.
 * js/background.js starts it, sends it the photo's pixels, and gets them back
 * with the background white. The photo never leaves the device.
 *
 *   1. U²-Net (js/vendor/u2netp.onnx) is a small AI model that looks at a
 *      320 x 320 copy of the photo and says how likely each spot is to be the
 *      main thing in it. ONNX Runtime (also in js/vendor/) is what runs it.
 *   2. It looks a second time, closer, at just the area around the part. A
 *      small part in a big photo comes out much sharper that way.
 *   3. The model often leaves the table showing through a gear or a wheel.
 *      openHoles() finds those spots by their colour.
 *   4. sharpen() lines the rough answer up with the real edges in the
 *      full-size photo.
 *
 * It can get a photo wrong: clear plastic, or a thin part on a printed mat.
 * The photo picker has "Restore background" for that.
 */
import * as ort from "./vendor/ort.wasm.min.mjs";

ort.env.wasm.wasmPaths = new URL("./vendor/", import.meta.url).href;
ort.env.wasm.numThreads = 1; // more need a web server setting GitHub Pages doesn't have

const SIDE = 320; // the size of picture the model was trained on
/** The colours the model expects: each channel's usual middle and spread. */
const MIDDLE = [0.485, 0.456, 0.406];
const SPREAD = [0.229, 0.224, 0.225];

self.onmessage = async (event) => {
  try {
    const { pixels, width, height } = event.data;
    const model = await ort.InferenceSession.create(new URL("./vendor/u2netp.onnx", import.meta.url).href);
    const photo = { data: pixels, width, height };

    const whole = { left: 0, top: 0, width, height };
    let area = whole;
    let found = await look(model, photo, whole);
    const closer = areaAround(found, photo);
    if (!closer) return self.postMessage({ empty: true });
    if (closer.width * closer.height < width * height * 0.8) {
      area = closer;
      found = await look(model, photo, closer);
    }
    const rough = dropBits(openHoles(photo, stretch(found, area, photo), area), width);
    whiten(photo, sharpen(photo, rough, area));
    self.postMessage({ pixels }, [pixels.buffer]);
  } catch (error) {
    self.postMessage({ error: String(error?.message || error) });
  }
};

/** Ask the model about one area of the photo: 320 x 320 numbers from 0 (background) to 1 (part). */
async function look(model, photo, area) {
  const small = shrink(photo, area);
  let brightest = 1;
  for (const value of small) brightest = Math.max(brightest, value);
  const input = new Float32Array(3 * SIDE * SIDE);
  for (let i = 0; i < SIDE * SIDE; i++) {
    for (let c = 0; c < 3; c++) input[c * SIDE * SIDE + i] = (small[i * 3 + c] / brightest - MIDDLE[c]) / SPREAD[c];
  }
  const answer = await model.run({ [model.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIDE, SIDE]) });
  const map = Float32Array.from(answer[model.outputNames[0]].data);
  let low = 1;
  let high = 0;
  for (const value of map) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  if (high < 0.3) return map.fill(0); // nothing stands out
  return map.map((value) => (value - low) / (high - low));
}

/** A 320 x 320 copy of an area, each spot the average of the pixels it covers. */
function shrink({ data, width }, area) {
  const out = new Float32Array(SIDE * SIDE * 3);
  for (let y = 0; y < SIDE; y++) {
    const y0 = area.top + Math.floor((y * area.height) / SIDE);
    const y1 = Math.max(y0 + 1, area.top + Math.floor(((y + 1) * area.height) / SIDE));
    for (let x = 0; x < SIDE; x++) {
      const x0 = area.left + Math.floor((x * area.width) / SIDE);
      const x1 = Math.max(x0 + 1, area.left + Math.floor(((x + 1) * area.width) / SIDE));
      let r = 0;
      let g = 0;
      let b = 0;
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const i = (py * width + px) * 4;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
        }
      }
      const count = (y1 - y0) * (x1 - x0);
      out.set([r / count, g / count, b / count], (y * SIDE + x) * 3);
    }
  }
  return out;
}

/** The area around what was found, with some room on every side. Null if nothing was. */
function areaAround(map, { width, height }) {
  let left = SIDE;
  let right = -1;
  let top = SIDE;
  let bottom = -1;
  for (let i = 0; i < map.length; i++) {
    if (map[i] < 0.4) continue;
    const x = i % SIDE;
    const y = (i - x) / SIDE;
    left = Math.min(left, x);
    right = Math.max(right, x + 1);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + 1);
  }
  if (right < 0) return null;
  const roomX = Math.max(8, (right - left) * 0.2);
  const roomY = Math.max(8, (bottom - top) * 0.2);
  const x0 = Math.floor((Math.max(0, left - roomX) / SIDE) * width);
  const x1 = Math.ceil((Math.min(SIDE, right + roomX) / SIDE) * width);
  const y0 = Math.floor((Math.max(0, top - roomY) / SIDE) * height);
  const y1 = Math.ceil((Math.min(SIDE, bottom + roomY) / SIDE) * height);
  return { left: x0, top: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Leave out the small bits that aren't joined to the part, such as a piece of
 * the shelf behind it. Several parts of about the same size all stay.
 */
function dropBits(map, width) {
  const piece = new Int32Array(map.length); // which piece each spot is in; 0 is none
  const sizes = [0];
  for (let first = 0; first < map.length; first++) {
    if (piece[first] || map[first] < 0.4) continue;
    const id = sizes.length;
    const spots = [first];
    piece[first] = id;
    for (let k = 0; k < spots.length; k++) {
      const i = spots[k];
      const x = i % width;
      for (const next of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (next < 0 || next >= map.length || piece[next] || map[next] < 0.4) continue;
        piece[next] = id;
        spots.push(next);
      }
    }
    sizes.push(spots.length);
  }
  const biggest = sizes.reduce((a, b) => Math.max(a, b), 0);
  return map.map((value, i) => (sizes[piece[i]] < biggest * 0.08 ? 0 : value));
}

/** The 320 x 320 answer at the photo's full size. Outside the area it's all background. */
function stretch(map, area, { width, height }) {
  const out = new Float32Array(width * height);
  const at = (n) => Math.min(SIDE - 1, Math.max(0, n));
  for (let y = 0; y < area.height; y++) {
    const my = at(((y + 0.5) * SIDE) / area.height - 0.5);
    const y0 = Math.floor(my);
    const y1 = at(y0 + 1);
    for (let x = 0; x < area.width; x++) {
      const mx = at(((x + 0.5) * SIDE) / area.width - 0.5);
      const x0 = Math.floor(mx);
      const x1 = at(x0 + 1);
      const upper = map[y0 * SIDE + x0] * (1 - mx + x0) + map[y0 * SIDE + x1] * (mx - x0);
      const lower = map[y1 * SIDE + x0] * (1 - mx + x0) + map[y1 * SIDE + x1] * (mx - x0);
      out[(area.top + y) * width + area.left + x] = upper * (1 - my + y0) + lower * (my - y0);
    }
  }
  return out;
}

/**
 * Take out the background seen through holes in the part. It counts how often
 * each colour turns up around the part and on it. A patch inside the part
 * whose colours are far more common around it is a hole. Once a hole is
 * found its colours no longer count as the part's, which makes the next one
 * easier to see, so it looks three times.
 */
function openHoles({ data, width, height }, rough, area) {
  // 16 shades each of red, green and blue: 4096 colours in all.
  const colour = new Uint16Array(rough.length);
  for (let i = 0; i < colour.length; i++) colour[i] = ((data[i * 4] >> 4) << 8) | ((data[i * 4 + 1] >> 4) << 4) | (data[i * 4 + 2] >> 4);
  const reach = Math.max(2, Math.round((Math.max(area.width, area.height) / SIDE) * 2));
  const around = countColours(colour, (i) => rough[i] < 0.05, area, width);
  let part = rough;
  for (let turn = 0; turn < 3; turn++) {
    const on = countColours(colour, (i) => part[i] > 0.6, area, width);
    if (!around.count || !on.count) return part;
    const match = new Float32Array(rough.length);
    for (let i = 0; i < match.length; i++) {
      const c = colour[i];
      if (part[i] > 0.05 && around.share[c] > 0.0003 && around.share[c] > on.share[c] * 4) match[i] = 1;
    }
    // Whole patches, not single pixels: most of the spots nearby must agree.
    const hole = patches(blur(match, width, height, reach), width, on.count * 0.0008);
    part = part.map((value, i) => value * (1 - hole[i]));
  }
  return part;
}

/** How big a share of some of the pixels each colour has. */
function countColours(colour, wanted, area, width) {
  const counts = new Float32Array(4096);
  let count = 0;
  for (let y = area.top; y < area.top + area.height; y++) {
    for (let x = area.left; x < area.left + area.width; x++) {
      const i = y * width + x;
      if (wanted(i)) (counts[colour[i]]++, count++);
    }
  }
  return { count, share: spread(counts).map((n) => n / count) };
}

/** 1 for each spot in a patch that has a sure middle and is big enough, else 0. */
function patches(agree, width, smallest) {
  const out = new Float32Array(agree.length);
  const seen = new Uint8Array(agree.length);
  for (let first = 0; first < agree.length; first++) {
    if (seen[first] || agree[first] < 0.8) continue;
    const patch = [first];
    seen[first] = 1;
    for (let k = 0; k < patch.length; k++) {
      const i = patch[k];
      for (const next of [i - 1, i + 1, i - width, i + width]) {
        if (next < 0 || next >= agree.length || seen[next] || agree[next] < 0.45) continue;
        seen[next] = 1;
        patch.push(next);
      }
    }
    if (patch.length >= smallest) for (const i of patch) out[i] = 1;
  }
  return out;
}

/** Share each colour's count with the shades next to it, as light varies a little. */
function spread(counts) {
  let from = counts;
  for (const step of [1, 16, 256]) {
    const to = new Float32Array(4096);
    for (let i = 0; i < 4096; i++) {
      const shade = Math.floor(i / step) % 16;
      to[i] = from[i] * 0.5 + (shade > 0 ? from[i - step] * 0.25 : 0) + (shade < 15 ? from[i + step] * 0.25 : 0);
    }
    from = to;
  }
  return from;
}

/**
 * Move the rough edge onto the real one. (Its name is a "guided filter".)
 * Around each pixel, it works out how the answer goes up and down with the
 * photo's brightness, then uses the photo's own brightness to redraw it.
 */
function sharpen({ data, width, height }, rough, area) {
  const reach = Math.max(2, Math.round((Math.max(area.width, area.height) / SIDE) * 2));
  const count = width * height;
  const light = new Float32Array(count);
  for (let i = 0; i < count; i++) light[i] = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
  const average = (list) => blur(list, width, height, reach);
  const times = (a, b) => a.map((value, i) => value * b[i]);

  const lightAverage = average(light);
  const roughAverage = average(rough);
  const both = average(times(light, rough));
  const square = average(times(light, light));
  const slope = new Float32Array(count);
  const start = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    slope[i] = (both[i] - lightAverage[i] * roughAverage[i]) / (square[i] - lightAverage[i] ** 2 + 0.0005);
    start[i] = roughAverage[i] - slope[i] * lightAverage[i];
  }
  const slopes = average(slope);
  const starts = average(start);
  return light.map((value, i) => slopes[i] * value + starts[i]);
}

/** Each number replaced by the average of the square around it. */
function blur(list, width, height, reach) {
  const across = new Float32Array(list.length);
  const out = new Float32Array(list.length);
  const line = (from, to, first, step, length) => {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < Math.min(reach, length); i++, n++) sum += from[first + i * step];
    for (let i = 0; i < length; i++) {
      if (i + reach < length) (sum += from[first + (i + reach) * step]), n++;
      if (i - reach - 1 >= 0) (sum -= from[first + (i - reach - 1) * step]), n--;
      to[first + i * step] = sum / n;
    }
  };
  for (let y = 0; y < height; y++) line(list, across, y * width, 1, width);
  for (let x = 0; x < width; x++) line(across, out, x, width, height);
  return out;
}

/** White wherever the part isn't. Between the two, a soft edge a pixel or so wide. */
function whiten({ data }, part) {
  for (let i = 0; i < part.length; i++) {
    const keep = Math.min(1, Math.max(0, (part[i] - 0.35) / 0.35));
    for (let c = 0; c < 3; c++) data[i * 4 + c] = data[i * 4 + c] * keep + 255 * (1 - keep);
    data[i * 4 + 3] = 255;
  }
}
