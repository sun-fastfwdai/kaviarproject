import { markAt } from "./engine";
import { TONES } from "./goods";

/** Small things every picture shares: a pen that works in whole squares, lettering, discs, hearts, parcels and people. */

export type Pen = (x: number, y: number, w: number, h: number, c: string) => void;
export const pen = (g: CanvasRenderingContext2D, ox = 0, oy = 0): Pen => (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(Math.round(x + ox), Math.round(y + oy), Math.round(w), Math.round(h)); };
/** The same pen, kept inside a box. */
export const within = (R: Pen, x0: number, y0: number, x1: number, y1: number): Pen => (x, y, w, h, c) => { const a = Math.max(x0, Math.round(x)), b = Math.max(y0, Math.round(y)), e = Math.min(x1, Math.round(x) + Math.round(w)), f = Math.min(y1, Math.round(y) + Math.round(h)); if (e > a && f > b) R(a, b, e - a, f - b, c); };
export const hit = (n: number) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export const blend = (a: string, b: string, k: number) => { const x = rgb(a), y = rgb(b); return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(",")})`; };
export const sheet = (w: number, h: number) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

export const PAPER = "#F7F6F2", INK = "#14110F", RED = "#E0492A", BLUE = "#3B5BD9", YELLOW = "#F5C518", PINK = "#FF9CC2", CARD = "#D6A362";

const GLYPH: Record<string, string> = { A: "010101111101101", B: "110101110101110", C: "011100100100011", D: "110101101101110", E: "111100110100111", F: "111100110100100", G: "011100101101011", H: "101101111101101", I: "111010010010111", K: "101101110101101", L: "100100100100111", M: "101111111101101", N: "110101101101101", O: "111101101101111", P: "110101110100100", R: "110101110101101", S: "011100010001110", T: "111010010010010", U: "101101101101111", V: "101101101101010", W: "101101111111101", Y: "101101010010010", "0": "111101101101111", "1": "010110010010111", "2": "110001010100111", "4": "101101111001001", "7": "111001010010010", "9": "111101111001110", ":": "000010000010000", "!": "010010010000010" };
export const word = (R: Pen, text: string, x: number, y: number, z: number, c: string) => { [...text].forEach((ch, n) => { const g = GLYPH[ch]; if (g) [...g].forEach((b, i) => { if (b === "1") R(x + (n * 4 + (i % 3)) * z, y + Math.floor(i / 3) * z, z, z, c); }); }); };
export const disc = (R: Pen, cx: number, cy: number, r: number, c: string) => { for (let j = -r; j <= r; j++) { const w = Math.floor(Math.sqrt(Math.max(0, r * r + r * 0.6 - j * j))); R(cx - w, cy + j, w * 2 + 1, 1, c); } };
/** A box with its corners cut in steps. */
export const slab = (R: Pen, x: number, y: number, w: number, h: number, r: number, c: string) => { for (let j = 0; j < r; j++) { const d = r - Math.round(Math.sqrt(r * r - (r - j - 0.5) ** 2)); R(x + d, y + j, w - d * 2, 1, c); R(x + d, y + h - 1 - j, w - d * 2, 1, c); } R(x, y + r, w, h - r * 2, c); };
export const HEART = [".##.##.", "#######", "#######", ".#####.", "..###..", "...#..."];
export const heart = (R: Pen, x: number, y: number, c: string) => HEART.forEach((r, j) => [...r].forEach((q, i) => { if (q === "#") R(x + i, y + j, 1, 1, c); }));
export const parcel = (R: Pen, x: number, bottom: number) => { R(x, bottom - 9, 11, 9, CARD); R(x, bottom - 9, 11, 2, "#E3B678"); R(x + 4, bottom - 9, 3, 4, RED); R(x + 9, bottom - 7, 2, 7, "#BD8846"); };

/** Products beside a person, about 5 wide: k cap, g gold, w label, m glass, l b s light, middle and shade of the colour. */
const MINI = [
  ["kkk..", "..k..", ".ggg.", "lbbbs", "lwwws", "lwwws", "lwwws", "lbbbs", "lbbbs", "lbbbs"], [".ggggg.", "ggggggk", "mmmmmmm", "lbbbbbs", "lbwwwbs", "lbbbbbs", ".bbbbs."], ["..gg..", "..gk..", "mmmmmm", "mlbbsm", "mbwwsm", "mbbbsm", "mmmmmm"],
  ["lblbl", "lbbbs", "lwwws", "lbbbs", "lbbbs", ".bbs.", ".ggg.", ".ggg."], ["..l", ".lb", "lbs", "lbs", "ggg", "kkk", "kkk", "kkk"], [".k.", ".k.", ".g.", "lbs", "lbbs", "lwws", "lwws", "lbbs"], ["..k..", "..k..", "..k..", ".ggg.", "lbbbs", "lbwbs", ".bbs."],
];
export const MINIS = MINI.length;
const BLANK: Record<string, string> = { k: "#A89F8E", g: "#BDB3A0", m: "#EFE9DD", l: "#E6DECE", b: "#CFC6B4", s: "#B3A994", w: "#DDD5C4" };
/** `hue` is blue, yellow, pink or red (0 to 3), or -1 for one nobody has named yet. */
export const tiny = (R: Pen, kind: number, hue: number, x: number, bottom: number, z = 1) => { const m = hue < 0 ? null : TONES[hue], c: Record<string, string> = m ? { k: "#2A2A33", g: "#E3B04A", m: "#E8EFFF", w: "#FFF9EE", l: m[1], b: m[2], s: m[3] } : BLANK, M = MINI[kind]; M.forEach((row, j) => [...row].forEach((ch, i) => { if (ch !== ".") R(x + i * z, bottom - (M.length - j) * z, z, z, c[ch]); })); };
/** The one product the ride follows: the pump bottle, in pink. */
export const mini = (R: Pen, x: number, bottom: number, z = 1, blank = false) => tiny(R, 0, blank ? -1 : 2, x, bottom, z);

/** The Kaviar van, 48 long, its wheels on `vy`. */
export function van(V: Pen, vx: number, vy: number, dir: number, shake: number, roll: number) {
  const W = 48, B: Pen = (x, y, w, h, c) => V(dir > 0 ? vx + x : vx + W - x - w, vy + y - shake, w, h, c); B(0, -25, 33, 21, PAPER); B(0, -25, 33, 1, "#FFFFFF"); B(33, -19, 10, 15, PAPER); B(43, -12, 5, 8, PAPER); B(35, -17, 7, 6, "#7F99DD"); B(35, -17, 7, 1, "#C3CEF8"); B(0, -6, 48, 2, RED); B(33, -18, 1, 12, "#D3CAB8"); B(46, -10, 2, 3, YELLOW); B(0, -10, 1, 3, RED); B(37, -15, 3, 4, "#F0B88F"); B(37, -16, 3, 1, INK); B(9, -27, 17, 2, INK);
  for (let b = 0; b < 13; b++) for (let a = 0; a < 19; a++) { const m = markAt(a, b); if (m) V(vx + (dir > 0 ? 0 : W - 33) + 7 + a, vy - 21 - shake + b, 1, 1, m === 2 ? RED : INK); }
  for (const c of [10, 38]) { const X = dir > 0 ? vx + c : vx + W - c, a = roll * 0.22; disc(V, X, vy - 3, 4, INK); disc(V, X, vy - 3, 2, "#AEAEA8"); V(X + Math.round(Math.cos(a) * 1.6), vy - 3 + Math.round(Math.sin(a) * 1.6), 1, 1, INK); V(X - Math.round(Math.cos(a) * 1.6), vy - 3 - Math.round(Math.sin(a) * 1.6), 1, 1, INK); }
}

export type Look = { skin: string; hair: string; top: string; legs: string; long?: boolean; bun?: boolean };
export const LOOKS: Look[] = [
  { skin: "#F0B88F", hair: "#2A1B16", top: PAPER, legs: BLUE, long: true }, { skin: "#8A5638", hair: "#14110F", top: YELLOW, legs: "#2A3F8F" },
  { skin: "#F6CBA8", hair: "#B4552A", top: RED, legs: "#3A3A44", bun: true }, { skin: "#C98B5F", hair: "#1C1C22", top: PINK, legs: "#55554F" },
  { skin: "#F2C29B", hair: "#14110F", top: BLUE, legs: "#E3D9C6" }, { skin: "#6E4128", hair: "#2A1B16", top: "#FFD3E2", legs: "#7A2A1A", long: true },
  { skin: "#F6CBA8", hair: "#E3B25A", top: "#93A6EC", legs: "#3A3A44", long: true }, { skin: "#C98B5F", hair: "#55554F", top: "#F2F2F0", legs: "#2A3F8F", bun: true },
];
export type Pose = { dir?: number; walk?: number; hold?: "phone" | "bag" | "up" | "wave" | "product" | "parcel"; up?: number; blink?: boolean };
/** Someone, 12 wide and 26 tall, standing on `y`. */
export function person(R: Pen, x: number, y: number, L: Look, p: Pose = {}) {
  const d = p.dir ?? 1, B: Pen = (a, b, w, h, c) => R(d > 0 ? x + a : x + 12 - a - w, y + b, w, h, c), w = p.walk === undefined ? 0 : Math.sin(p.walk), bob = p.walk === undefined ? 0 : Math.abs(w) > 0.6 ? -1 : 0, dark = (c: string) => blend(c, "#2A1420", 0.22);
  B(2 + w * 2, -7, 3, 6, dark(L.legs)); B(7 - w * 2, -7, 3, 6, L.legs); B(2 + w * 2, -1, 4, 1, INK); B(7 - w * 2, -1, 4, 1, INK);
  if (L.long) B(0, -24 + bob, 3, 11, L.hair);
  B(1, -16 + bob, 10, 10, L.top); B(1, -16 + bob, 2, 10, dark(L.top)); B(5, -17 + bob, 3, 2, dark(L.skin)); B(2, -25 + bob, 8, 9, L.skin); B(2, -17 + bob, 7, 1, dark(L.skin));
  B(1, -27 + bob, 9, 4, L.hair); B(1, -24 + bob, 2, 5, L.hair); B(4, -27 + bob, 4, 1, blend(L.hair, "#FFFFFF", 0.28)); if (L.bun) B(2, -30 + bob, 4, 3, L.hair);
  if (!p.blink) { B(6, -21 + bob, 1, 2, INK); B(9, -21 + bob, 1, 2, INK); } B(7, -18 + bob, 2, 1, "#B23A2E"); B(4, -19 + bob, 2, 1, blend(L.skin, "#E0492A", 0.3));
  const u = p.up ?? 1;
  if (p.hold === "phone") { B(8, -14 + bob, 5, 2, L.skin); B(12, -18 + bob, 3, 6, INK); B(12, -17 + bob, 1, 4, "#BFD0FF"); }
  else if (p.hold === "bag") { B(2, -14 + bob, 2, 8, L.skin); B(0, -6 + bob, 7, 7, RED); B(1, -5 + bob, 1, 5, "#F57F5E"); B(2, -8 + bob, 3, 2, INK); }
  else if (p.hold === "wave") { const s = Math.round(u * 2); B(10, -22 + bob, 2, 8, L.skin); B(10 + s, -25 + bob, 2, 4, L.skin); }
  else if (p.hold === "up") { B(0, -27 + bob, 2, 12, L.skin); B(10, -27 + bob, 2, 12, L.skin); }
  else if (p.hold === "parcel") { parcel(R, d > 0 ? x + 7 : x - 6, y - 6 + bob); B(7, -12 + bob, 5, 2, L.skin); }
  else if (p.hold === "product") { const yy = Math.round(-9 + (-18 + 9) * u); B(9, yy + 3 + bob, 5, 2, L.skin); mini(R, d > 0 ? x + 12 : x - 5, y + yy + 4 + bob); }
  else { B(1, -15 + bob, 2, 8, L.skin); B(9, -15 + bob, 2, 8, L.skin); }
}
