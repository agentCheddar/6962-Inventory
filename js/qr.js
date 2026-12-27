/**
 * Makes the QR code on a label. It holds a location's ID, up to 10 letters
 * and numbers, so this only makes the smallest QR code there is: 21 x 21
 * squares, the easiest size to scan. It uses the strongest error correction
 * ("H"), so a label still scans with nearly a third of it scratched off.
 *
 * qrSquares("2C0781FC") gives 21 rows of 21 true (dark) or false (light).
 * The steps are the QR standard's (ISO 18004), in the same order.
 */
const SIZE = 21;
const LETTERS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
const DATA_BYTES = 9;
const CHECK_BYTES = 17;

export function qrSquares(text) {
  const value = String(text).toUpperCase();
  if (!value || value.length > 10 || [...value].some((c) => !LETTERS.includes(c))) throw new Error(`“${text}” does not fit in a label's QR code.`);

  const data = dataBytes(value);
  const bits = [...data, ...checkBytes(data)].flatMap((byte) => toBits(byte, 8));

  // Any of the 8 patterns can be scanned. The one with the fewest solid
  // blocks is the easiest to read.
  let best = null;
  for (let pattern = 0; pattern < 8; pattern++) {
    const squares = draw(bits, pattern);
    const blocks = countBlocks(squares);
    if (!best || blocks < best.blocks) best = { squares, blocks };
  }
  return best.squares;
}

function toBits(number, length) {
  return Array.from({ length }, (_, i) => (number >> (length - 1 - i)) & 1);
}

/** 1. The text as bytes: two characters at a time, then filler to the end. */
function dataBytes(value) {
  const bits = [0, 0, 1, 0, ...toBits(value.length, 9)];
  for (let i = 0; i < value.length; i += 2) {
    const first = LETTERS.indexOf(value[i]);
    if (i + 1 < value.length) bits.push(...toBits(first * 45 + LETTERS.indexOf(value[i + 1]), 11));
    else bits.push(...toBits(first, 6));
  }
  for (let i = 0; i < 4 && bits.length < DATA_BYTES * 8; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const bytes = [];
  for (let i = 0; i < bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let filler = 0xec; bytes.length < DATA_BYTES; filler ^= 0xec ^ 0x11) bytes.push(filler);
  return bytes;
}

/** Multiply two bytes the way QR codes do (in the field GF(256)). */
function times(a, b) {
  let result = 0;
  for (let i = 7; i >= 0; i--) {
    result = (result << 1) ^ ((result >> 7) * 0x11d);
    if ((b >> i) & 1) result ^= a;
  }
  return result;
}

/** 2. The extra bytes that let a scratched code be read (Reed-Solomon). */
function checkBytes(data) {
  const divisor = Array(CHECK_BYTES).fill(0);
  divisor[CHECK_BYTES - 1] = 1;
  let root = 1;
  for (let i = 0; i < CHECK_BYTES; i++) {
    for (let j = 0; j < CHECK_BYTES; j++) divisor[j] = times(divisor[j], root) ^ (divisor[j + 1] || 0);
    root = times(root, 2);
  }
  const rest = Array(CHECK_BYTES).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift();
    rest.push(0);
    divisor.forEach((d, i) => (rest[i] ^= times(d, factor)));
  }
  return rest;
}

const PATTERNS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** 3. Put the squares in place. */
function draw(bits, pattern) {
  const squares = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  const set = (x, y, dark) => (squares[y][x] = Boolean(dark));

  // The big squares in three corners, each with a light edge around it.
  for (const [cx, cy] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        if (squares[cy + dy]?.[cx + dx] !== undefined) set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
      }
    }
  }
  // The dotted lines between them.
  for (let i = 8; i < SIZE - 8; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }

  // Which error correction and pattern this uses, written twice.
  const about = (2 << 3) | pattern;
  let rest = about;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
  const format = ((about << 10) | rest) ^ 0x5412;
  const bit = (i) => (format >> i) & 1;
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(SIZE - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, SIZE - 15 + i, bit(i));
  set(8, SIZE - 8, true);

  // The data zigzags up and down in columns two wide, from the right.
  let next = 0;
  let up = true;
  for (let right = SIZE - 1; right > 0; right -= 2) {
    if (right === 6) right = 5; // the dotted line's column
    for (let i = 0; i < SIZE; i++) {
      const y = up ? SIZE - 1 - i : i;
      for (const x of [right, right - 1]) {
        if (squares[y][x] === null) set(x, y, bits[next++] ^ PATTERNS[pattern](x, y));
      }
    }
    up = !up;
  }
  return squares;
}

/** How many 2 x 2 blocks are all dark or all light. */
function countBlocks(squares) {
  let count = 0;
  for (let y = 1; y < SIZE; y++) {
    for (let x = 1; x < SIZE; x++) {
      const same = squares[y][x];
      if (squares[y - 1][x] === same && squares[y][x - 1] === same && squares[y - 1][x - 1] === same) count++;
    }
  }
  return count;
}
