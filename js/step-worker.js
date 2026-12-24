/**
 * Draws a picture of a STEP file. Runs in the background (a "worker"), so the
 * page doesn't freeze while a big part is being read. js/step-preview.js
 * starts it, sends it the file, and gets back the picture's pixels.
 *
 *   1. occt-import-js (js/vendor/) turns the STEP file into small triangles.
 *   2. chooseView() picks an angle that shows the part's biggest side.
 *   3. drawPart() colours in each triangle, nearest on top, then draws dark
 *      lines where two faces meet.
 */

const SIZE = 800; // the finished picture is this many pixels square
const DETAIL = 2; // drawn this many times bigger, then shrunk, for smooth edges
const FILL = 0.88; // how much of the picture the part takes up
const PART = [172, 182, 200];
const LINE = [39, 45, 66];

self.onmessage = async (event) => {
  try {
    // Loaded here, not at the top: it's big, and only needed for a STEP file.
    importScripts("vendor/occt-import-js.js");
    const reader = await occtimportjs({ locateFile: (name) => `vendor/${name}` });
    const result = reader.ReadStepFile(new Uint8Array(event.data), { linearDeflectionType: "bounding_box_ratio", linearDeflection: 0.001, angularDeflection: 0.3 });
    const triangles = result.success ? listTriangles(result.meshes) : null;
    if (!triangles || !triangles.count) throw new Error("Nothing to draw in that file.");
    const pixels = drawPart(triangles, chooseView(triangles));
    self.postMessage({ size: SIZE, pixels }, [pixels.buffer]);
  } catch (error) {
    self.postMessage({ error: String(error?.message || error) });
  }
};

/** Every triangle of every body: 3 corners, 3 normals (which way the surface faces), and which face it's on. */
function listTriangles(meshes) {
  const count = meshes.reduce((sum, m) => sum + m.index.array.length / 3, 0);
  const corners = new Float32Array(count * 9);
  const normals = new Float32Array(count * 9);
  const faces = new Int32Array(count);
  let t = 0;
  let face = 0;
  for (const mesh of meshes) {
    const index = mesh.index.array;
    const position = mesh.attributes.position.array;
    const normal = mesh.attributes.normal?.array;
    const start = t;
    for (let i = 0; i < index.length; i += 3, t++) {
      for (let c = 0; c < 3; c++) {
        for (let k = 0; k < 3; k++) {
          corners[t * 9 + c * 3 + k] = position[index[i + c] * 3 + k];
          if (normal) normals[t * 9 + c * 3 + k] = normal[index[i + c] * 3 + k];
        }
      }
      if (!normal) normals.set([...flat(corners, t), ...flat(corners, t), ...flat(corners, t)], t * 9);
      faces[t] = face;
    }
    for (const f of mesh.brep_faces || []) {
      face++;
      for (let i = f.first; i <= f.last; i++) faces[start + i] = face;
    }
    face++;
  }
  return { count, corners, normals, faces };
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const length = Math.hypot(...a) || 1;
  return a.map((n) => n / length);
};

/** Which way a triangle faces; its length is twice the triangle's area. */
function crossOf(corners, t) {
  const p = (c, k) => corners[t * 9 + c * 3 + k];
  const side = (c) => [p(c, 0) - p(0, 0), p(c, 1) - p(0, 1), p(c, 2) - p(0, 2)];
  return cross(side(1), side(2));
}
const flat = (corners, t) => unit(crossOf(corners, t));

/**
 * The angle to look from: mostly at the part's biggest side (so a plate shows
 * its outline and holes), tilted a little so its thickness shows, and turned
 * so its longer way runs across.
 */
function chooseView({ count, corners }) {
  const area = [0, 0, 0];
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < count; t++) {
    crossOf(corners, t).forEach((n, k) => (area[k] += Math.abs(n)));
    for (let i = 0; i < 9; i++) {
      low[i % 3] = Math.min(low[i % 3], corners[t * 9 + i]);
      high[i % 3] = Math.max(high[i % 3], corners[t * 9 + i]);
    }
  }
  const axis = (k) => [0, 1, 2].map((n) => (n === k ? 1 : 0));
  const front = area.indexOf(Math.max(...area));
  const [a, b] = [0, 1, 2].filter((k) => k !== front);
  const up = axis(high[a] - low[a] < high[b] - low[b] ? a : b);
  const side = cross(up, axis(front));
  const toward = unit(axis(front).map((n, k) => n + 0.45 * side[k] + 0.55 * up[k]));
  const right = unit(cross(up, toward));
  return { right, up: cross(toward, right), toward };
}

function drawPart({ count, corners, normals, faces }, view) {
  const wide = SIZE * DETAIL;
  // Every corner as seen from the chosen angle: across, up, and how near.
  const seen = new Float32Array(count * 9);
  const box = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < count * 9; i += 3) {
    const p = [corners[i], corners[i + 1], corners[i + 2]];
    seen[i] = dot(p, view.right);
    seen[i + 1] = dot(p, view.up);
    seen[i + 2] = dot(p, view.toward);
    box[0] = Math.min(box[0], seen[i]);
    box[1] = Math.max(box[1], seen[i]);
    box[2] = Math.min(box[2], seen[i + 1]);
    box[3] = Math.max(box[3], seen[i + 1]);
  }
  const scale = (wide * FILL) / (Math.max(box[1] - box[0], box[3] - box[2]) || 1);
  const X = (i) => wide / 2 + (seen[i] - (box[0] + box[1]) / 2) * scale;
  const Y = (i) => wide / 2 - (seen[i + 1] - (box[2] + box[3]) / 2) * scale;

  // For each dot of the picture: how near the surface there is, which face
  // it belongs to, and which way it's facing.
  const near = new Float32Array(wide * wide).fill(-Infinity);
  const face = new Int32Array(wide * wide).fill(-1);
  const facing = new Float32Array(wide * wide * 3);
  for (let t = 0; t < count; t++) {
    const i = t * 9;
    const [ax, ay, bx, by, cx, cy] = [X(i), Y(i), X(i + 3), Y(i + 3), X(i + 6), Y(i + 6)];
    const whole = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(whole) < 1e-9) continue; // seen exactly edge-on
    const n = [0, 3, 6].map((c) => {
      const v = [normals[i + c], normals[i + c + 1], normals[i + c + 2]];
      return [dot(v, view.right), dot(v, view.up), dot(v, view.toward)];
    });
    const left = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const end = Math.min(wide - 1, Math.ceil(Math.max(ax, bx, cx)));
    const bottom = Math.min(wide - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= bottom; y++) {
      for (let x = left; x <= end; x++) {
        // How close this dot is to each corner; all three are positive inside.
        const b = ((x + 0.5 - ax) * (cy - ay) - (cx - ax) * (y + 0.5 - ay)) / whole;
        const c = ((bx - ax) * (y + 0.5 - ay) - (x + 0.5 - ax) * (by - ay)) / whole;
        const a = 1 - b - c;
        if (a < -1e-4 || b < -1e-4 || c < -1e-4) continue;
        const depth = (a * seen[i + 2] + b * seen[i + 5] + c * seen[i + 8]) * scale;
        const at = y * wide + x;
        if (depth <= near[at]) continue;
        near[at] = depth;
        face[at] = faces[t];
        for (let k = 0; k < 3; k++) facing[at * 3 + k] = a * n[0][k] + b * n[1][k] + c * n[2][k];
      }
    }
  }

  // A dark line where the part ends, where two faces meet at a corner, and
  // where one part of it passes in front of another.
  const isLine = (at, next) => {
    if (face[at] === face[next]) return false;
    if (face[at] < 0 || face[next] < 0) return true;
    if (Math.abs(near[at] - near[next]) > 12) return true;
    const a = unit([facing[at * 3], facing[at * 3 + 1], facing[at * 3 + 2]]);
    const b = unit([facing[next * 3], facing[next * 3 + 1], facing[next * 3 + 2]]);
    return dot(a, b) < 0.9;
  };
  const line = new Uint8Array(wide * wide);
  for (let y = 1; y < wide - 2; y++) {
    for (let x = 1; x < wide - 2; x++) {
      const at = y * wide + x;
      if (isLine(at, at + 1) || isLine(at, at + wide)) line[at] = line[at + 1] = line[at + wide] = line[at + wide + 1] = 1;
    }
  }

  // Colour it in, shrinking DETAIL x DETAIL dots into one.
  const light = unit([-0.35, 0.6, 0.75]);
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const sum = [0, 0, 0];
      for (let dy = 0; dy < DETAIL; dy++) {
        for (let dx = 0; dx < DETAIL; dx++) {
          const at = (y * DETAIL + dy) * wide + x * DETAIL + dx;
          let colour = [255, 255, 255];
          if (line[at]) colour = LINE;
          else if (face[at] >= 0) {
            const v = unit([facing[at * 3], facing[at * 3 + 1], facing[at * 3 + 2]]);
            const lit = 0.62 + 0.5 * Math.max(0, dot(v[2] < 0 ? v.map((n) => -n) : v, light));
            colour = PART.map((n) => n * lit);
          }
          for (let k = 0; k < 3; k++) sum[k] += colour[k];
        }
      }
      for (let k = 0; k < 3; k++) pixels[(y * SIZE + x) * 4 + k] = sum[k] / (DETAIL * DETAIL);
      pixels[(y * SIZE + x) * 4 + 3] = 255;
    }
  }
  return pixels;
}
