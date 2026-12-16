/** The beauty products on Kaviar's shelves, drawn pixel by pixel: light from the left, five tones to a colour, glass, gold and paper labels. */

type Ramp = readonly [hi: string, light: string, base: string, shade: string, dark: string];
const PINK: Ramp = ["#FFE6EF", "#FFC3DA", "#FF9CC2", "#E8749F", "#B94B78"], RED: Ramp = ["#FFC9B8", "#F57F5E", "#E0492A", "#B8331B", "#7F2010"], BLUE: Ramp = ["#CFD9FF", "#8199FB", "#3B5BD9", "#2A43AE", "#1B2C78"], YELLOW: Ramp = ["#FFF6CF", "#FFE072", "#F5C518", "#CF970A", "#8F6505"];
const CREAM: Ramp = ["#FFFFFF", "#FFFBF3", "#F8EDDA", "#E0CDAE", "#B59B74"], INK: Ramp = ["#A9A9B4", "#666672", "#3D3D48", "#2A2A33", "#1B1B22"], GOLD: Ramp = ["#FFF9DC", "#FADF8E", "#E3B04A", "#B57F25", "#784C12"], MIRROR: Ramp = ["#FFFFFF", "#E8EFFF", "#C6D6FA", "#9FB4E8", "#7A90C9"];
/** In the order of the page's colours: blue, yellow, pink, red. */
export const TONES = [BLUE, YELLOW, PINK, RED, ["#F6F1E6", "#E6DECE", "#CFC6B4", "#B3A994", "#8F8573"] as Ramp];
/** Not a colour yet: the same products before they have a brand. */
export const BLANK_HUE = 4;
/** What goes with each: the cap, and the second colour. */
const CAP = [GOLD, INK, GOLD, GOLD, MIRROR], TWIN = [PINK, RED, RED, YELLOW, CREAM];

const W = 26, H = 32, C = 13, FOOT = 30;
type Sheet = (string | null)[];
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toward = (a: string, b: string, k: number) => { const x = hex(a), y = hex(b); return `#${x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, "0")).join("")}`; };

function painter() {
  const g: Sheet = Array(W * H).fill(null);
  const dot = (x: number, y: number, c: string | null) => { if (x >= 0 && y >= 0 && x < W && y < H) g[y * W + x] = c; };
  const flat = (x: number, y: number, w: number, h: number, c: string) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) dot(x + i, y + j, c); };
  /** The tone at one place across something round, `w` wide. */
  const round = (i: number, w: number, gloss: boolean) => { const r = w - 1 - i; if (w < 4) return i === 0 ? 1 : r === 0 ? 3 : 2; if (w < 8) return i === 0 ? 1 : i === 1 && gloss ? 0 : r === 0 ? 3 : 2; return i === 0 ? 2 : i === 1 ? 1 : i === 2 ? (gloss ? 0 : 1) : r === 0 ? 4 : r <= Math.round(w * 0.2) ? 3 : 2; };
  /** Something turned on a wheel: a width for each row, from the top. */
  const turn = (y: number, widths: number[], R: Ramp, gloss = true, cx = C) => { widths.forEach((w, j) => { const x = cx - Math.floor(w / 2); for (let i = 0; i < w; i++) dot(x + i, y + j, R[round(i, w, gloss)]); }); return y + widths.length; };
  const same = (w: number, n: number) => Array<number>(n).fill(w);
  /** A flat-fronted box. */
  const box = (x: number, y: number, w: number, h: number, R: Ramp) => { flat(x, y, w, h, R[2]); flat(x, y, w, 1, R[1]); flat(x, y, 1, h, R[1]); flat(x + w - 1, y, 1, h, R[3]); flat(x, y + h - 1, w, 1, R[3]); dot(x, y, R[0]); dot(x + w - 1, y + h - 1, R[4]); };
  /** A paper label around something round: a brand line, then small print. */
  const label = (w: number, y: number, h: number, ink: string, lines: number[], cx = C, paper: Ramp = CREAM) => { const x = cx - Math.floor(w / 2); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) dot(x + i, y + j, paper[w - 1 - i <= 1 ? 3 : i === 0 ? 2 : 1]); lines.forEach((n, j) => { if (n) flat(cx - Math.floor(n / 2), y + 1 + j, n, 1, j ? toward(ink, paper[2], 0.45) : ink); }); };
  const disc = (cx: number, cy: number, r: number, c: (x: number, y: number) => string) => { for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r + r * 0.8) dot(cx + i, cy + j, c(i, j)); };
  return { g, dot, flat, turn, same, box, label, disc };
}

type Paint = (p: ReturnType<typeof painter>, m: Ramp, cap: Ramp, twin: Ramp) => void;
const PRODUCTS: Paint[] = [
  // Serum with a dropper
  ({ turn, same, label, flat, dot }, m, cap) => {
    let y = FOOT - 26; y = turn(y, [3, 5, 5, 5, 5, 5], INK); y = turn(y, same(7, 3), cap); for (let i = 0; i < 7; i += 2) flat(C - 3 + i, y - 2, 1, 2, cap[3]); y = turn(y, [5], MIRROR);
    const top = y; turn(y, [9, 11, 13, ...same(15, 12), 13], m); flat(C - 4, top + 1, 8, 1, m[1]); flat(C - 5, top + 2, 10, 1, m[0]); flat(C - 1, top, 1, 5, m[4]); // the glass above the liquid, and the pipette
    label(15, top + 5, 8, m[4], [5, 0, 9, 7, 0, 5]); dot(C - 6, top + 3, m[0]); },
  // Perfume
  ({ turn, same, box, flat, dot }, m, cap) => {
    const y = FOOT - 24; box(C - 4, y, 8, 7, cap); flat(C - 2, y + 1, 1, 5, cap[0]); turn(y + 7, same(5, 1), GOLD); turn(y + 8, same(7, 1), GOLD);
    const t = y + 9; box(C - 9, t, 18, 15, MIRROR); flat(C - 7, t + 2, 14, 10, m[2]); flat(C - 7, t + 2, 14, 2, m[1]); flat(C + 5, t + 3, 2, 9, m[3]); flat(C - 7, t + 11, 14, 1, m[3]); for (let i = 0; i < 6; i++) { dot(C - 7 + i, t + 8 - i, m[0]); dot(C - 6 + i, t + 8 - i, m[1]); } flat(C - 9, t + 13, 18, 1, MIRROR[0]);
    flat(C - 3, t + 5, 7, 5, CREAM[1]); flat(C + 3, t + 5, 1, 5, CREAM[3]); flat(C - 1, t + 6, 3, 1, m[4]); flat(C - 2, t + 8, 5, 1, toward(m[4], CREAM[2], 0.5)); },
  // Lipstick
  ({ turn, same, flat, dot }, m, cap) => {
    const R = m === PINK ? PINK : m === YELLOW ? RED : m, y = FOOT - 26; const cut = [2, 3, 4, 5]; cut.forEach((n, j) => { for (let i = 0; i < n; i++) dot(C + 3 - i, y + j, R[i === n - 1 ? 0 : i === 0 ? 3 : 1]); }); turn(y + 4, same(7, 7), R);
    turn(y + 11, same(9, 5), GOLD); flat(C - 4, y + 13, 9, 1, GOLD[3]); turn(y + 16, same(11, 9), m === BLUE ? BLUE : cap === INK ? INK : m === RED ? INK : m); turn(y + 25, [11], GOLD); flat(C - 5, y + 16, 11, 1, GOLD[1]); },
  // Cream in a jar
  ({ turn, same, flat, label }, m, cap) => {
    let y = FOOT - 17; y = turn(y, [17, ...same(19, 5)], cap); for (let i = 0; i < 19; i += 2) flat(C - 9 + i, y - 4, 1, 3, cap[i > 13 ? 4 : 3]); flat(C - 7, y - 6, 12, 1, cap[0]); y = turn(y, [17], MIRROR); turn(y, [19, ...same(21, 7), 19, 17], m); flat(C - 8, y, 15, 1, m[0]); label(13, y + 2, 5, m[4], [5, 0, 7]); },
  // Lotion with a pump
  ({ turn, same, flat, dot, label }, m, cap) => {
    const y = FOOT - 28; flat(C - 7, y, 11, 2, INK[2]); flat(C - 6, y, 8, 1, INK[0]); flat(C - 7, y + 2, 2, 2, INK[3]); flat(C + 3, y, 1, 2, INK[4]); flat(C - 1, y + 2, 3, 3, INK[2]); dot(C - 1, y + 2, INK[1]); flat(C + 1, y + 2, 1, 3, INK[4]);
    turn(y + 5, [5, 7, 7], cap); turn(y + 8, [9, 13, 15, ...same(15, 16), 13], m); label(15, y + 13, 10, m[4], [7, 0, 3, 0, 9, 7, 0, 5]); },
  // Hand cream in a tube, on its cap
  ({ turn, same, flat, dot }, m, cap, twin) => {
    let y = FOOT - 27; for (let i = 0; i < 17; i++) flat(C - 8 + i, y, 1, 3, i % 2 ? m[1] : m[3]); y += 3; const top = y; y = turn(y, [17, 17, 17, 17, 15, 15, 15, 15, 15, 15, 13, 13, 13, 13, 11, 11, 11], m); y = turn(y, [9], m); turn(y, [11, ...same(11, 4), 9], cap); for (let i = 1; i < 10; i += 2) flat(C - 5 + i, y + 1, 1, 4, cap[3]);
    flat(C - 7, top + 8, 15, 2, twin[2]); flat(C - 7, top + 8, 3, 2, twin[0]); flat(C + 5, top + 8, 3, 2, twin[3]); flat(C - 3, top + 3, 7, 1, CREAM[0]); flat(C - 2, top + 5, 5, 1, CREAM[1]); flat(C - 2, top + 12, 5, 1, CREAM[1]); dot(C, top + 14, CREAM[0]); },
  // Nail polish
  ({ turn, same, flat }, m) => {
    let y = FOOT - 24; y = turn(y, [5, 5, 5, 7, 7, 7, 7, 7, 7, 7, 7, 9], INK); y = turn(y, [7], GOLD); turn(y, [11, 15, ...same(17, 7), 15, 13], m); flat(C - 6, y + 2, 2, 5, m[0]); flat(C - 2, y + 4, 6, 3, CREAM[1]); flat(C - 1, y + 5, 4, 1, m[4]); },
  // A compact, open
  ({ disc, turn, flat, dot }, m) => {
    const y = FOOT - 24; disc(C, y + 9, 9, (i, j) => (i + j > 5 ? GOLD[3] : i + j < -6 ? GOLD[0] : GOLD[2])); disc(C, y + 9, 7, (i, j) => { const k = i + j; return k === -5 || k === -4 || k === 1 ? "#FFFFFF" : k < -6 ? MIRROR[1] : k < 4 ? MIRROR[2] : MIRROR[3]; });
    flat(C - 2, y + 18, 5, 1, GOLD[3]); turn(y + 19, [19, 21, 21, 21, 19], m); flat(C - 7, y + 19, 15, 1, "#F6CBA8"); flat(C - 7, y + 19, 5, 1, "#FFE3CB"); flat(C - 1, y + 22, 3, 1, GOLD[1]); dot(C + 2, y + 22, GOLD[3]); },
  // Lip gloss, two of them
  ({ turn, same, flat }, m, cap, twin) => {
    ([[C - 5, m, 0], [C + 5, twin, 3]] as const).forEach(([x, r, d]) => { let y = FOOT - 25 + d; y = turn(y, [5, ...same(7, 8 - d)], cap, true, x); y = turn(y, [5], GOLD, true, x); turn(y, [7, ...same(7, 13), 5], r, true, x); flat(x - 2, y + 2, 1, 9, r[0]); flat(x, y + 4, 1, 6, CREAM[0]); }); },
  // A sheet mask
  ({ box, flat, dot, disc }, m) => {
    const y = FOOT - 26; box(C - 9, y, 19, 26, m); for (let i = 0; i < 19; i++) { if (i % 2) { flat(C - 9 + i, y, 1, 2, m[1]); flat(C - 9 + i, y + 24, 1, 2, m[3]); } } flat(C - 9, y + 2, 19, 1, m[3]); flat(C - 9, y + 23, 19, 1, m[3]); for (let i = 0; i < 5; i++) dot(C - 8 + i, y + 9 - i, m[0]);
    disc(C, y + 14, 5, (i, j) => (i + j > 4 ? CREAM[3] : CREAM[1])); flat(C - 4, y + 18, 9, 2, CREAM[1]); flat(C - 3, y + 20, 7, 1, CREAM[3]); flat(C - 3, y + 13, 2, 1, m[4]); flat(C + 2, y + 13, 2, 1, m[4]); flat(C, y + 15, 1, 1, CREAM[4]); flat(C - 1, y + 17, 3, 1, m[4]); flat(C - 4, y + 5, 9, 1, CREAM[0]); flat(C - 2, y + 7, 5, 1, CREAM[1]); },
  // Sun spray
  ({ turn, same, flat, disc, dot }, m, _cap, twin) => {
    let y = FOOT - 28; y = turn(y, [5, 7, 9, 9, 9, 9], CREAM); y = turn(y, [9], GOLD); turn(y, [11, 13, ...same(13, 17), 13, 11], m); disc(C, y + 7, 3, (i, j) => (i + j < -1 ? YELLOW[0] : twin === YELLOW || m === RED ? YELLOW[2] : m === YELLOW ? RED[2] : YELLOW[1])); for (let i = 0; i < 13; i++) { const u = Math.round(Math.sin(i * 0.9) * 1.2); flat(C - 6 + i, y + 14 + u, 1, 2, CREAM[i > 10 ? 3 : 0]); } dot(C - 4, y + 2, m[0]); flat(C - 2, y + 18, 5, 1, m[0]); },
  // Eyeshadow, open
  ({ box, flat }, m) => {
    const y = FOOT - 22; box(C - 10, y, 21, 12, m); flat(C - 8, y + 2, 17, 8, MIRROR[2]); for (let i = 0; i < 8; i++) { flat(C - 8 + i, y + 9 - i, 2, 1, MIRROR[0]); flat(C - 2 + i, y + 9 - i, 1, 1, MIRROR[0]); } flat(C - 10, y + 12, 21, 1, GOLD[2]); flat(C - 8, y + 12, 3, 1, GOLD[0]); box(C - 11, y + 13, 23, 9, m); const pans = ["#F6CBA8", PINK[2], "#B4552A", GOLD[1], RED[2], "#8A4B6E", YELLOW[2], BLUE[1]]; pans.forEach((c, i) => { const x = C - 9 + (i % 4) * 5, yy = y + 14 + Math.floor(i / 4) * 4; flat(x, yy, 4, 3, c); flat(x, yy, 4, 1, toward(c, "#FFFFFF", 0.45)); }); },
];
export const KINDS = PRODUCTS.length;
/** The pump bottle: the one product the ride follows. */
export const HERO = 4;

export type Goods = { w: number; h: number; img: HTMLCanvasElement; cells: { x: number; y: number; c: string }[] };
const kept = new Map<string, Goods>();
/** One product in one of the four colours (blue, yellow, pink, red), drawn once and kept. Each is trimmed to its own size and stands on its last row. */
export function product(kind: number, hue: number): Goods {
  const key = `${kind}:${hue}`, had = kept.get(key); if (had) return had;
  const p = painter(); PRODUCTS[kind](p, TONES[hue], CAP[hue], TWIN[hue]); const g = p.g, full = [...g];
  // A thin edge in a deeper tone of whatever it touches, so the pale ones still stand out on paper.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { if (g[y * W + x]) continue; const n = [[x - 1, y], [x + 1, y], [x, y + 1], [x, y - 1]].map(([a, b]) => (a >= 0 && b >= 0 && a < W && b < H ? g[b * W + a] : null)).find(Boolean); if (n) full[y * W + x] = toward(n, "#2A1420", 0.62); }
  const cells = full.flatMap((c, i) => (c ? [{ x: i % W, y: Math.floor(i / W), c }] : [])), x0 = Math.min(...cells.map((c) => c.x)), y0 = Math.min(...cells.map((c) => c.y)), w = Math.max(...cells.map((c) => c.x)) - x0 + 1, h = Math.max(...cells.map((c) => c.y)) - y0 + 1;
  const img = document.createElement("canvas"); img.width = w; img.height = h; const ctx = img.getContext("2d")!; cells.forEach((c) => { c.x -= x0; c.y -= y0; ctx.fillStyle = c.c; ctx.fillRect(c.x, c.y, 1, 1); });
  const made = { w, h, img, cells }; kept.set(key, made); return made;
}
/** Draws one standing on `bottom`, its middle at `cx`, each pixel `s` wide. */
export function stand(ctx: CanvasRenderingContext2D, g: Goods, cx: number, bottom: number, s: number) { ctx.imageSmoothingEnabled = false; ctx.drawImage(g.img, Math.round(cx - (g.w * s) / 2), Math.round(bottom - g.h * s), g.w * s, g.h * s); }
