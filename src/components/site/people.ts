import { blend, disc, INK, type Pen } from "./draw";

/** The creators, close up: head and shoulders in shaded pixels, about 38 wide. Light comes from the left. */
type Skin = readonly [light: string, base: string, shade: string, deep: string]; type Hair = readonly [light: string, base: string, dark: string]; type Cloth = readonly [light: string, base: string, shade: string];
export type Creator = { skin: Skin; hair: Hair; top: Cloth; style: "long" | "curls" | "bun" | "crop" | "bob" | "towel"; lips: string };
export type Mood = { talk?: 0 | 1 | 2; blink?: boolean; wink?: boolean; shut?: boolean; lips?: string; blush?: number; dots?: boolean; mask?: number; tired?: boolean };

const FAIR: Skin = ["#FFE7D4", "#FACFB0", "#EBAE8B", "#CC8966"], TAN: Skin = ["#EFC49A", "#DDA374", "#C1835A", "#96603F"], DEEP: Skin = ["#B57E57", "#925C3B", "#784829", "#54301C"], WARM: Skin = ["#FBDCBF", "#F0BC92", "#DA9C72", "#B27550"];
const BROWN: Hair = ["#6E4636", "#3A231C", "#22130F"], BLACK: Hair = ["#4A4A58", "#22222A", "#131318"], GINGER: Hair = ["#E08A4E", "#B95A2B", "#8A3D1A"], ASH: Hair = ["#8A6A54", "#5B4030", "#3C281D"];
export const CREATORS: Creator[] = [
  { skin: WARM, hair: BROWN, top: ["#FFFFFF", "#F3F0E8", "#D6CFC0"], style: "long", lips: "#C9483F" }, { skin: DEEP, hair: BLACK, top: ["#FFE072", "#F5C518", "#CF970A"], style: "curls", lips: "#A8383A" },
  { skin: FAIR, hair: GINGER, top: ["#F57F5E", "#E0492A", "#B8331B"], style: "bun", lips: "#D0574C" }, { skin: TAN, hair: BLACK, top: ["#FFC3DA", "#FF9CC2", "#E8749F"], style: "crop", lips: "#B4614C" },
  { skin: FAIR, hair: BLACK, top: ["#8199FB", "#3B5BD9", "#2A43AE"], style: "bob", lips: "#E6A59A" }, { skin: WARM, hair: ASH, top: ["#FFFFFF", "#F3F0E8", "#D6CFC0"], style: "towel", lips: "#D58478" },
];

const FACE = [14, 16, 18, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 18, 18, 16, 14, 12, 8];
export function portrait(R: Pen, cx: number, top: number, p: Creator, m: Mood = {}) {
  const [l, b, s, d] = p.skin, [hl, hb, hd] = p.hair, [tl, tb, ts] = p.top, f = top + 5, row = (y: number, w: number, c: string, dx = 0) => R(cx - w / 2 + dx, y, w, 1, c);
  // Hair behind.
  if (p.style === "long") { [12, 18, 22, 24, 26, 26, 28].forEach((w, j) => row(top + j, w, hb)); R(cx - 14, top + 7, 28, 22, hb); [28, 28, 26, 26, 24, 22, 18].forEach((w, j) => row(top + 29 + j, w, hb)); R(cx - 14, top + 9, 2, 20, hl); for (const x of [-11, 10]) R(cx + x, top + 12, 1, 21, hd); R(cx + 12, top + 8, 2, 22, hd); }
  if (p.style === "bob") { [12, 18, 22, 24, 26, 26, 28].forEach((w, j) => row(top + j, w, hb)); R(cx - 14, top + 7, 28, 17, hb); row(top + 24, 28, hd); row(top + 25, 26, hd); R(cx - 14, top + 8, 2, 15, hl); R(cx + 12, top + 8, 2, 16, hd); }
  if (p.style === "curls") { ([[-11, 4, 6], [-13, 11, 6], [-12, 18, 5], [11, 4, 6], [13, 11, 6], [12, 18, 5], [-5, 0, 7], [5, 0, 7], [0, -2, 6]] as const).forEach(([x, y, r]) => disc(R, cx + x, top + y + 1, r, hb)); ([[-14, 6], [-10, 1], [-4, -5], [3, -6], [-16, 13], [9, -1], [-8, -2], [12, 4]] as const).forEach(([x, y]) => { R(cx + x, top + y, 2, 1, hl); R(cx + x - 1, top + y + 1, 1, 1, hl); }); ([[15, 9], [16, 15], [13, 20], [9, 5], [-9, 14], [-14, 19]] as const).forEach(([x, y]) => R(cx + x, top + y, 2, 1, hd)); }
  if (p.style === "bun") { disc(R, cx, top - 4, 6, hb); R(cx - 4, top - 8, 3, 2, hl); R(cx - 5, top - 6, 1, 3, hl); R(cx + 3, top - 5, 1, 4, hd); R(cx - 4, top + 1, 9, 1, hd); [12, 18, 22, 24, 24].forEach((w, j) => row(top + j, w, hb)); R(cx - 12, top + 5, 24, 9, hb); }
  // Neck and shoulders.
  R(cx - 4, f + 18, 9, 9, b); R(cx - 4, f + 19, 9, 3, s); R(cx + 3, f + 19, 2, 8, s);
  [14, 24, 30, 33, 35, 36, 37, 38].forEach((w, j) => R(cx - Math.floor(w / 2), f + 25 + j, w, 1, j < 2 ? tl : tb)); R(cx - 19, f + 33, 38, 34, tb); R(cx - 19, f + 33, 3, 34, tl); R(cx - 16, f + 29, 4, 1, tl); R(cx + 15, f + 31, 4, 36, ts); R(cx - 10, f + 40, 1, 27, ts); R(cx + 11, f + 40, 1, 27, ts);
  [13, 11, 9, 7, 5].forEach((w, j) => R(cx - Math.floor(w / 2), f + 25 + j, w, 1, j ? b : s)); R(cx - 4, f + 30, 9, 1, ts);
  // Ears, face.
  R(cx - 12, f + 9, 2, 5, b); R(cx + 10, f + 9, 2, 5, s); R(cx - 11, f + 11, 1, 2, s);
  FACE.forEach((w, j) => { const x = cx - w / 2; R(x, f + j, w, 1, j > 18 ? s : b); if (j < 18) R(x, f + j, 2, 1, l); R(x + w - 2, f + j, 2, 1, s); }); R(cx - 6, f + 5, 8, 2, l);
  const look = (x: number, shut: boolean) => {
    if (shut) { R(x, f + 11, 4, 1, hd); R(x - 1, f + 10, 1, 1, hd); return; }
    R(x, f + 9, 4, 1, INK); R(x, f + 10, 4, 3, "#FFFFFF"); R(x + 1, f + 10, 2, 3, "#4A2A1A"); R(x + 1, f + 11, 2, 1, INK); R(x + 1, f + 10, 1, 1, "#FFFFFF"); R(x + 3, f + 12, 1, 1, "#E9E2DC"); if (m.tired) R(x, f + 13, 4, 1, d);
  };
  look(cx - 7, Boolean(m.blink || m.shut)); look(cx + 3, Boolean(m.blink || m.shut || m.wink)); R(cx - 8, f + 9, 1, 1, INK); R(cx + 7, f + 9, 1, 1, INK);
  const up = m.talk === 1 ? 1 : 0, brow = p.style === "towel" ? ASH[1] : hd; R(cx - 8, f + 7 - up, 5, 1, brow); R(cx + 3, f + 7 - up, 5, 1, brow);
  R(cx, f + 12, 1, 3, s); R(cx - 1, f + 15, 3, 1, d); R(cx - 1, f + 12, 1, 2, l);
  const glow = m.blush ?? 0.45; if (glow > 0) { const c = blend(b, "#F2607A", glow); R(cx - 9, f + 14, 4, 2, c); R(cx + 5, f + 14, 4, 2, c); }
  if (m.tired) ([[-6, 4], [5, 5], [-4, 16], [7, 14], [-8, 13]] as const).forEach(([x, y]) => R(cx + x, f + y, 1, 1, "#D0574C"));
  if (m.dots) ([[-9, 13], [-6, 15], [-8, 16], [5, 13], [8, 14], [6, 16], [-1, 4]] as const).forEach(([x, y]) => { R(cx + x, f + y, 2, 2, "#FFFFFF"); R(cx + x + 1, f + y + 1, 1, 1, "#DCE4FF"); });
  // The mouth: closed and smiling, talking, or a small "oh".
  const lip = m.lips ?? p.lips, low = blend(lip.startsWith("#") ? lip : p.lips, "#FFFFFF", 0.22);
  if (m.tired) { R(cx - 2, f + 17, 5, 1, lip); R(cx - 3, f + 18, 1, 1, d); R(cx + 3, f + 18, 1, 1, d); }
  else if (m.talk === 1) { R(cx - 3, f + 16, 7, 1, lip); R(cx - 3, f + 17, 7, 2, "#6B1A1E"); R(cx - 2, f + 17, 5, 1, "#FFFFFF"); R(cx - 1, f + 18, 3, 1, "#E06A6A"); R(cx - 2, f + 19, 5, 1, low); }
  else if (m.talk === 2) { R(cx - 1, f + 16, 3, 1, lip); R(cx - 2, f + 17, 5, 1, "#6B1A1E"); R(cx - 1, f + 18, 3, 1, low); }
  else { R(cx - 4, f + 16, 1, 1, d); R(cx + 4, f + 16, 1, 1, d); R(cx - 3, f + 17, 7, 1, lip); R(cx - 2, f + 18, 5, 1, low); }
  // A sheet mask, lying on the face or on its way off.
  if (m.mask !== undefined && m.mask < 1) { const y = f + Math.round(m.mask * 46), M = "#FFFFFF", N = "#DDE4F6"; FACE.forEach((w, j) => { if (j < 3) return; const x = cx - w / 2 + 1, ww = w - 2; if (j >= 9 && j <= 13) { R(x, y + j, 2, 1, M); R(cx - 2, y + j, 4, 1, M); R(x + ww - 2, y + j, 2, 1, N); } else if (j >= 16 && j <= 18) { R(x, y + j, cx - 5 - x, 1, M); R(cx + 5, y + j, x + ww - cx - 5, 1, N); } else { R(x, y + j, ww, 1, j > 18 ? N : M); R(x + ww - 2, y + j, 2, 1, N); } }); R(cx - 6, y + 6, 12, 1, N); }
  // Hair in front.
  if (p.style === "long") { [12, 18, 22, 24, 24].forEach((w, j) => row(top + j, w, hb)); for (let j = 0; j < 9; j++) { const w = 11 - j; R(cx - 12, top + 5 + j, w, 1, hb); R(cx + 12 - w + 1, top + 5 + j, w - 1, 1, j > 5 ? hd : hb); } R(cx - 12, top + 13, 2, 14, hb); R(cx + 10, top + 13, 2, 14, hd); R(cx - 9, top + 3, 6, 1, hl); R(cx - 10, top + 4, 5, 1, hl); R(cx + 3, top + 3, 5, 1, hl); R(cx, top, 1, 6, hd); }
  if (p.style === "bob") { [12, 18, 22, 24, 24, 24, 24, 24, 24, 24].forEach((w, j) => row(top + j, w, hb)); row(top + 10, 22, hd); for (let i = -10; i < 11; i += 4) R(cx + i, top + 6, 1, 5, hd); R(cx - 12, top + 9, 3, 15, hb); R(cx + 9, top + 9, 3, 15, hd); R(cx - 8, top + 4, 14, 1, hl); R(cx - 10, top + 5, 6, 1, hl); R(cx + 2, top + 5, 5, 1, hl); }
  if (p.style === "curls") ([[-8, 5, 4], [-3, 4, 4], [3, 4, 4], [8, 5, 4]] as const).forEach(([x, y, r]) => disc(R, cx + x, top + y, r, hb));
  if (p.style === "bun") { [12, 18, 22, 24, 24].forEach((w, j) => row(top + j, w, hb)); for (let j = 0; j < 5; j++) { const w = 9 - j * 2; R(cx - 12, top + 5 + j, w, 1, hb); R(cx + 12 - w, top + 5 + j, w, 1, hd); } R(cx - 11, top + 10, 1, 6, hb); R(cx - 8, top + 2, 10, 1, hl); R(cx - 9, top + 3, 5, 1, hl); }
  if (p.style === "crop") { [14, 18, 22, 24, 24, 24, 24].forEach((w, j) => row(top - 1 + j, w, hb)); for (let i = -11; i < 11; i += 3) R(cx + i, top + 6, 2, 1 + (i % 2 ? 1 : 0), hb); R(cx - 12, top + 6, 2, 7, hb); R(cx + 10, top + 6, 2, 7, hd); R(cx - 7, top + 1, 11, 1, hl); R(cx - 9, top + 2, 5, 1, hl); }
  if (p.style === "towel") { const T = ["#FFFFFF", "#EFEAFB", "#CFC6EA"]; [10, 14, 16, 18, 20, 22, 24, 26, 26, 26, 26, 24].forEach((w, j) => { row(top - 5 + j, w, T[1]); R(cx - w / 2, top - 5 + j, 3, 1, T[0]); R(cx + w / 2 - 4, top - 5 + j, 4, 1, T[2]); }); for (let i = 0; i < 9; i++) R(cx - 9 + i * 2, top + 4 - i, 3, 1, T[2]); R(cx - 12, top + 5, 24, 1, T[2]); disc(R, cx + 8, top - 2, 3, T[0]); R(cx + 7, top - 1, 4, 2, T[2]); }
}
/** A hand in front of what it holds: the forearm comes up from below, four fingers close over it. `x` is the middle, `y` where the fingers start. */
export function hand(R: Pen, p: Creator, x: number, y: number, reach: number, w = 16) {
  const [l, b, s, d] = p.skin, [, tb, ts] = p.top; for (let j = 0; j < reach; j++) { const dx = -Math.round(j * 0.16); R(x - 5 + dx, y + 8 + j, 11, 1, j > 13 ? tb : b); R(x - 5 + dx, y + 8 + j, 2, 1, j > 13 ? tb : l); R(x + 4 + dx, y + 8 + j, 2, 1, j > 13 ? ts : s); }
  R(x - w / 2, y + 6, w, 4, b); R(x - w / 2, y + 9, w, 1, s);
  for (let i = 0; i < 3; i++) { R(x - w / 2 - 1, y + i * 3, 7, 2, b); R(x - w / 2 - 1, y + i * 3, 2, 1, l); R(x - w / 2 - 1, y + i * 3 + 2, 7, 1, s); R(x - w / 2 + 5, y + i * 3, 1, 2, d); } R(x + w / 2 - 4, y + 1, 5, 6, b); R(x + w / 2 - 4, y + 1, 1, 6, d); R(x + w / 2 - 3, y + 1, 3, 2, l);
}
