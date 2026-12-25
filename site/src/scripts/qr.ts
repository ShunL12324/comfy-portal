/**
 * A QR code for a short text (bytes, error correction M, up to 106 characters). Rows of modules, true is dark.
 * It follows ISO/IEC 18004: data and correction words, the fixed patterns, the best of the eight masks.
 */
const BLOCKS = [[10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27]]; // correction words, blocks, data words
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x > 127 ? 0x11d : 0);
}
const times = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function correction(data: number[], count: number) {
  let poly = [1];
  for (let i = 0; i < count; i++) {
    const next = [...poly, 0];
    poly.forEach((c, j) => (next[j + 1] ^= times(c, EXP[i])));
    poly = next;
  }
  const rest = [...data, ...Array<number>(count).fill(0)];
  data.forEach((_, i) => {
    const lead = rest[i];
    if (lead) poly.forEach((c, j) => (rest[i + j] ^= times(c, lead)));
  });
  return rest.slice(data.length);
}

const MASKS = [
  (r: number, c: number) => (r + c) % 2 === 0,
  (r: number) => r % 2 === 0,
  (_: number, c: number) => c % 3 === 0,
  (r: number, c: number) => (r + c) % 3 === 0,
  (r: number, c: number) => ((r >> 1) + Math.floor(c / 3)) % 2 === 0,
  (r: number, c: number) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r: number, c: number) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r: number, c: number) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

export function qr(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  const version = BLOCKS.findIndex(([, n, k]) => n * k - 2 >= bytes.length) + 1;
  if (!version) throw new Error('This text is too long for the code.');
  const [extra, blocks, words] = BLOCKS[version - 1];

  const bits = [0, 1, 0, 0, ...[...Array(8)].map((_, i) => (bytes.length >> (7 - i)) & 1), ...bytes.flatMap((b) => [...Array(8)].map((_, i) => (b >> (7 - i)) & 1)), 0, 0, 0, 0];
  const data: number[] = [];
  for (let i = 0; i < bits.length && data.length < blocks * words; i += 8) data.push([...Array(8)].reduce<number>((v, _, j) => (v << 1) | (bits[i + j] ?? 0), 0));
  for (let pad = 0xec; data.length < blocks * words; pad ^= 0xec ^ 0x11) data.push(pad);
  const parts = [...Array(blocks)].map((_, i) => data.slice(i * words, (i + 1) * words));
  const ends = parts.map((p) => correction(p, extra));
  const stream = [...[...Array(words)].flatMap((_, i) => parts.map((p) => p[i])), ...[...Array(extra)].flatMap((_, i) => ends.map((e) => e[i]))];

  const size = 17 + 4 * version;
  const grid: (boolean | null)[][] = [...Array(size)].map(() => Array(size).fill(null));
  const put = (r: number, c: number, v: boolean) => r >= 0 && c >= 0 && r < size && c < size && (grid[r][c] = v);
  for (const [y, x] of [[0, 0], [0, size - 7], [size - 7, 0]])
    for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) put(y + r, x + c, r >= 0 && r < 7 && c >= 0 && c < 7 && (r === 0 || r === 6 || c === 0 || c === 6 || (r > 1 && r < 5 && c > 1 && c < 5)));
  if (version > 1) {
    const at = size - 7;
    for (let r = -2; r < 3; r++) for (let c = -2; c < 3; c++) put(at + r, at + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  for (let i = 8; i < size - 8; i++) grid[6][i] = grid[i][6] = i % 2 === 0;
  const fixed = grid.map((row) => row.map((v) => v !== null));
  const reserve = (r: number, c: number) => (fixed[r][c] = true);
  for (let i = 0; i < 9; i++) reserve(8, i), reserve(i, 8);
  for (let i = 0; i < 8; i++) reserve(8, size - 1 - i), reserve(size - 1 - i, 8);

  let n = 0;
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let k = 0; k < size; k++)
      for (const c of [right, right - 1]) {
        const r = up ? size - 1 - k : k;
        if (fixed[r][c]) continue;
        grid[r][c] = (((stream[n >> 3] ?? 0) >> (7 - (n & 7))) & 1) === 1;
        n++;
      }
  }

  const drawn = MASKS.map((mask, m) => {
    const g = grid.map((row, r) => row.map((v, c) => (fixed[r][c] ? v === true : v !== mask(r, c))));
    let tail = m << 10; // level M is 00
    for (let i = 14; i > 9; i--) if (tail & (1 << i)) tail ^= 0x537 << (i - 10);
    const form = ((m << 10) | tail) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const bit = ((form >> i) & 1) === 1;
      if (i < 6) g[i][8] = bit;
      else if (i < 8) g[i + 1][8] = bit;
      else g[size - 15 + i][8] = bit;
      if (i < 8) g[8][size - 1 - i] = bit;
      else if (i < 9) g[8][15 - i] = bit;
      else g[8][14 - i] = bit;
    }
    g[size - 8][8] = true;
    return g;
  });
  return drawn.reduce((a, b) => (cost(b) < cost(a) ? b : a));
}

/** How hard a code is to read: long runs, blocks, patterns that look like a corner, and too much of one colour. */
function cost(g: boolean[][]) {
  const size = g.length;
  let sum = 0;
  const lines = [...g, ...g.map((_, c) => g.map((row) => row[c]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (line[i] === line[i - 1]) run++;
      else {
        if (run > 4) sum += run - 2;
        run = 1;
      }
    }
    const s = line.map(Number).join('');
    for (const p of ['10111010000', '00001011101']) for (let i = s.indexOf(p); i >= 0; i = s.indexOf(p, i + 1)) sum += 40;
  }
  for (let r = 1; r < size; r++) for (let c = 1; c < size; c++) if (g[r][c] === g[r - 1][c] && g[r][c] === g[r][c - 1] && g[r][c] === g[r - 1][c - 1]) sum += 3;
  const dark = g.flat().filter(Boolean).length / size ** 2;
  return sum + Math.floor(Math.abs(dark - 0.5) * 20) * 10;
}
