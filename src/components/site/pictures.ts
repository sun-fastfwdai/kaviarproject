import { clamp, ease, inOut, ramp, type as write, type Scene } from "./engine";
import { BLUE, INK, LOOKS, PAPER, PINK, RED, YELLOW, heart, hit, parcel, pen, person, sheet, van, within, word, type Pen } from "./draw";
import { BLANK_HUE, HERO, product, type Goods } from "./goods";
import { CREATORS, hand, portrait } from "./people";
import { shopfront } from "./spread";
import type { Hue, OfferId } from "./copy";

/** Small moving pictures of what Kaviar does, about 90 to 130 squares wide. `t` is seconds since the picture came up. */
type View = { R: Pen; put: (o: Goods, cx: number, bottom: number) => void; fade: (a: number) => void; t: number; w: number; h: number };
type Picture = (v: View) => void;

const GREEN = "#2F9E6B";
const stripes = (R: Pen, w: number, h: number, a: string, b: string) => { R(0, 0, w, h, a); for (let i = 4; i < w; i += 9) R(i, 0, 2, h, b); };
const tick = (R: Pen, x: number, y: number, k = 1) => { if (k <= 0) return; const d = Math.round((1 - ease(k)) * 6); R(x, y - d, 11, 11, GREEN); [[2, 5], [3, 6], [4, 7], [5, 6], [6, 5], [7, 4], [8, 3]].forEach(([a, b]) => R(x + a, y - d + b, 1, 2, "#FFFFFF")); };
const talk = (t: number, n = 0) => ({ talk: ([1, 0, 2, 1, 1, 0] as const)[Math.floor(t * 6 + n) % 6], blink: (t + n * 0.9) % 3.1 < 0.13 });
const love = ({ R, t, fade }: View, x: number, y: number, n: number, high: number) => { for (let i = 0; i < n; i++) { const u = (t * 0.34 + i / n) % 1; if (t < u) continue; fade(Math.sin(u * Math.PI)); heart(R, x + Math.sin(u * 7 + i * 2) * 6, y - u * high, [RED, PINK, "#FFFFFF", YELLOW][i % 4]); } fade(1); };
const town = (R: Pen, w: number, g: number, t: number, speed: number) => { for (let i = 0; i < 3; i++) { const x = ((t * speed * 0.15 + i * 53) % (w + 50)) - 30; R(w - x, 8 + i * 9, 22, 4, "#FFFFFF"); R(w - x + 4, 5 + i * 9, 11, 3, "#FFFFFF"); } const off = t * speed * 0.4, n0 = Math.floor(off / 13); for (let n = n0; n < n0 + w / 13 + 2; n++) { const h = 24 + Math.round(hit(n * 3 + 1) * 34), x = Math.round(n * 13 - off); R(x, g - h, 12, h, "#8FA8E6"); for (let j = 4; j < h - 3; j += 6) if (hit(n * 7 + j) > 0.45) R(x + 2 + (j % 4), g - h + j, 2, 2, "#C3D2FB"); } };
const video = (R: Pen, x: number, y: number, w: number, h: number, who: number, wall: string, t: number) => { R(x - 2, y - 3, w + 4, h + 6, INK); R(x - 3, y - 1, w + 6, h + 2, INK); const I = within(R, x, y, x + w, y + h); I(x, y, w, h, wall); portrait(I, x + Math.floor(w / 2), y + Math.max(4, Math.round(h * 0.2)), CREATORS[who], talk(t, who)); I(x + 2, y + h - 3, w - 4, 1, "#FFFFFF"); I(x + 2, y + h - 3, (w - 4) * ((t * 0.16 + who * 0.2) % 1), 1, RED); };

const film: Picture = (v) => {
  const { R, put, t, w, h } = v, c = Math.round(w / 2), p = CREATORS[0], y = Math.round(h - 12 - 14 * ease(ramp(t, 0.1, 0.5)) + Math.sin(t * 2.1)); stripes(R, w, h, "#FFB9D4", "#FFA6C8"); R(6, 12, 24, 28, PAPER); R(8, 14, 20, 24, "#BFD3FF"); R(8, 28, 20, 10, "#E4EDFF"); R(17, 14, 1, 24, PAPER); R(4, 40, 28, 2, "#D6CFC0");
  const X = w - 18; for (let i = 0; i < 36; i++) { const a = (i / 36) * 6.283; R(X + Math.cos(a) * 13 - 1, 34 + Math.sin(a) * 13 - 1, 3, 3, "#FFFDF0"); } R(X, 47, 2, h, INK); R(X - 4, 27, 9, 15, INK); R(X - 3, 28, 7, 13, "#BFD0FF"); if (Math.floor(t * 2) % 2) R(X + 1, 29, 2, 2, RED);
  portrait(R, c + 5 + Math.round(Math.sin(t * 1.6)), h - 62, p, talk(t)); put(product(HERO, 0), c - 14, y); hand(R, p, c - 14, y - 10, 44, 16); love(v, c + 26, h - 30, 6, 44); R(6, h - 15, 25, 9, INK); if (Math.floor(t * 1.6) % 2) R(8, h - 12, 3, 3, RED); word(R, "REC", 14, h - 13, 1, PAPER);
};
const ad: Picture = (v) => {
  const { R, put, t, w, h } = v, g = h - 14; R(0, 0, w, h, "#9DB8FA"); town(R, w, g, t, 0); const W = Math.min(88, w - 12), x = Math.round((w - W) / 2), y = 9, live = ramp(t, 0.1, 0.8); R(x + 14, y + 50, 4, g, INK); R(x + W - 18, y + 50, 4, g, INK); R(x, y, W, 52, INK); R(x + 2, y + 2, W - 4, 48, "#2A2A33");
  const I = within(R, x + 2, y + 2, x + W - 2, y + 50); I(x, y, W, 52, BLUE); for (let i = 0; i < 6; i++) I(x + 42 + i * 9, y, 4, 52, "#5C78E6"); portrait(I, x + 22, y + 9, CREATORS[1], talk(t)); put(product(HERO, 2), x + 54, y + 48 + Math.round(Math.sin(t * 2.4))); word(R, "NEW", x + W - (W > 86 ? 26 : 15), y + 7, W > 86 ? 2 : 1, YELLOW);
  if (live < 1) for (let j = 0; j < 12; j++) for (let i = 0; i * 4 < W - 4; i++) if (hit(i * 3.7 + j * 17.3) > live) R(x + 2 + i * 4, y + 2 + j * 4, Math.min(4, W - 4 - i * 4), 4, "#2A2A33");
  R(0, g, w, 14, "#E6DFD0"); R(0, g, w, 1, "#CFC6B4"); for (let i = 0; i < 3; i++) person(R, w * (0.16 + i * 0.3), g + 8 - Math.abs(Math.sin(t * 4 + i)) * 2, LOOKS[[0, 4, 6][i]], { dir: i % 2 ? -1 : 1, hold: i === 1 ? "wave" : "phone", up: Math.sin(t * 6), blink: (t + i) % 3 < 0.12 });
};
const yes: Picture = ({ R, put, t, w, h }) => {
  stripes(R, w, h, "#FFDD6B", "#F5CF4C"); const W = Math.min(92, w - 14), x = Math.round((w - W) / 2), y = 10, n = Math.floor((W - 10) / 3); R(x + 10, y + 64, 3, h, "#8E5E36"); R(x + W - 13, y + 64, 3, h, "#8E5E36"); R(x, y, W, 68, "#8E5E36"); R(x + 2, y + 2, W - 4, 64, "#FFFDF6"); word(R, "PLAN", x + 7, y + 6, 1, INK); R(x + 26, y + 8, W - 33, 1, "#D6CFC0");
  for (let i = 0; i < 3; i++) { const X = x + 6 + i * n; R(X, y + 16, n - 2, 34, [PINK, "#8199FB", "#F57F5E"][i]); R(X, y + 16, n - 2, 1, "#FFFFFF"); put(product([0, 2, 10][i], [0, 3, 1][i]), X + (n - 2) / 2, y + 50); tick(R, X + n - 12, y + 13, ramp(t, 0.35 + i * 0.22, 0.5 + i * 0.22)); }
  R(x + 6, y + 56, W - 12, 5, "#E3E1D9"); R(x + 6, y + 56, (W - 12) * ease(ramp(t, 0.2, 1)), 5, RED); if (t > 1.05) { const z = t < 1.13 ? 4 : 3, X = Math.round(w / 2 - 5.5 * z), Y = h - 30; R(X - 6, Y - 6, 11 * z + 12, 5 * z + 12, GREEN); R(X - 3, Y - 3, 11 * z + 6, 5 * z + 6, "#FFFFFF"); word(R, "YES", X, Y, z, GREEN); }
};
const shop: Picture = ({ R, put, t, w, h }) => {
  stripes(R, w, h, "#C9B9F2", "#BEABEE"); const W = 66, x = Math.round((w - W) / 2), g = h - 8, n = Math.floor(t / 1.1); R(0, g, w, 8, "#8E7BD0"); R(0, g, w, 1, "#A896E0"); R(x + 2, 5, W - 4, g - 5, INK); R(x, 7, W, g - 7, INK); R(x + 3, 9, W - 6, g - 13, PAPER); R(x + 3, 9, W - 6, 11, PINK); word(R, "SHOP", x + 7, 12, 1, INK); R(x + W - 13, 13, 6, 5, INK); R(x + W - 12, 11, 4, 2, INK); R(x + W / 2 - 8, 7, 16, 2, "#3D3D48");
  for (let i = 0; i < 4; i++) { const X = x + 5 + (i % 2) * 29, Y = 23 + Math.floor(i / 2) * 34, sold = (n + 3) % 4 === [0, 2, 1, 3][i], o = product([HERO, 2, 3, 1][i], [2, 3, 1, 0][i]), P = within(R, x + 3, 9, x + W - 3, g - 4); P(X, Y, 27, 32, sold ? YELLOW : "#E9E7DF"); put(o, X + 13.5, Y + 31 - (sold && t % 1.1 < 0.2 ? 3 : 0)); if (sold) { P(X + 5, Y + 20, 17, 8, INK); word(R, "SOLD", X + 6, Y + 21.5, 1, PAPER); } }
  R(x, g - 4, W, 4, INK); R(0, g, w, 8, "#8E7BD0"); R(0, g, w, 1, "#A896E0");
  // Every sale becomes a parcel on the floor.
  for (let i = 0; i < Math.min(6, n + 2); i++) { const left = i % 2 === 0, fall = clamp((t - (i - 2) * 1.1) / 0.3), X = left ? x - 14 : x + W + 3, Y = g - Math.floor(i / 2) * 9; parcel(R, X, Y - (1 - fall * fall) * 60); }
};
const store: Picture = ({ R, put, t, w, h }) => {
  R(0, 0, w, h, "#FFF3DC"); for (let i = 0; i * 9 < w; i++) { const c = i % 2 ? PAPER : RED; R(i * 9, 0, 9, 9, c); R(i * 9 + 1, 9, 7, 2, c); } R(0, 0, w, 2, INK); const n = Math.floor((w - 4) / 25), cw = w / n;
  [48, 86].forEach((y, j) => { R(0, y, w, 2, "#C98B5F"); R(0, y + 2, w, 2, "#8E5E36"); for (let i = 0; i < n; i++) { const a = 0.1 + i * 0.13 + j * 0.3, u = ramp(t, a, a + 0.18), mine = (i + j) % 2 === 0; if (u > 0) put(product(mine ? HERO : [1, 3, 5, 9, 0][(i + j * 2) % 5], mine ? 2 : [0, 1, 3][(i + j) % 3]), (i + 0.5) * cw, y - Math.round((1 - ease(u)) * 12)); R((i + 0.5) * cw - 4, y + 5, 8, 3, mine && t > 1 ? RED : "#D6CFC0"); } }); R(0, h - 6, w, 6, "#D8B98A");
};
const make: Picture = ({ R, put, t, w, h }) => {
  R(0, 0, w, h, "#D4704E"); for (let y = 0; y < h; y += 6) { R(0, y, w, 1, "#BC5A3B"); for (let x = (y / 6) % 2 ? 0 : 7; x < w; x += 14) R(x, y, 1, 6, "#BC5A3B"); } R(6, 6, 34, 26, BLUE); R(7, 7, 32, 24, "#5C78E6"); R(20, 11, 6, 2, PAPER); R(18, 14, 10, 13, "#93A6EC"); R(20, 18, 6, 5, PAPER);
  const g = h - 20, c = Math.round(w / 2), P = 2, GAP = 34, turn = (t % P) / P, move = inOut(clamp(turn / 0.5)), down = turn > 0.52 && turn < 0.9 ? Math.sin(((turn - 0.52) / 0.38) * Math.PI) : 0; for (let i = -3; i < 4; i++) { const x = c + (i + move) * GAP; put(product(HERO, x > c + 2 || (Math.abs(x - c) <= 2 && turn > 0.7) ? 2 : BLANK_HUE), x, g); }
  R(0, g, w, 8, "#3A3A44"); R(0, g, w, 1, "#77776F"); for (let i = -1; i < w / 8 + 1; i++) R(((i + (move * GAP) / 8) * 8) % (w + 8), g + 3, 3, 3, "#77776F"); R(0, g + 8, w, 12, "#7F3A28"); R(8, g + 8, 4, 12, INK); R(w - 12, g + 8, 4, 12, INK);
  const y = Math.round(g - 46 + down * 13); R(c - 20, 0, 40, 12, RED); R(c - 20, 0, 40, 2, "#F57F5E"); R(c - 4, 12, 8, Math.max(0, y - 12), "#A9A9B4"); R(c - 4, 12, 2, Math.max(0, y - 12), "#E4E4EA"); R(c - 14, y, 28, 5, INK); R(c - 14, y, 28, 1, "#666672"); if (down > 0.85) ([[-19, 8], [17, 7], [-22, 14], [20, 13]] as const).forEach(([a, b]) => R(c + a, y + b, 3, 3, YELLOW));
};
const page = (title: string): Picture => ({ R, t, w, h }) => {
  stripes(R, w, h, "#6F8BF2", "#5F7CE8"); const W = 66, x = Math.round((w - W) / 2), y = Math.round(8 + (1 - ease(ramp(t, 0, 0.35))) * 60), H = h - 20; R(x + 4, y + 4, W, H, "#4A63C8"); R(x - 1, y - 1, W + 2, H + 2, INK); R(x, y, W, H, "#FFFFFF"); R(x, y, W, 4, YELLOW); word(R, title, x + 8, y + 11, 2, RED);
  const n = ramp(t, 0.35, 1.3) * 4, at = Math.min(3, Math.floor(n)), L = [50, 40, 47, 28]; L.forEach((l, i) => R(x + 8, y + 29 + i * 9, l * clamp(n - i), 4, "#C9C4B6")); if (n < 4) { const X = x + 8 + L[at] * (n - at), Y = y + 29 + at * 9; for (let i = 0; i < 12; i++) R(X + i, Y - i + 2, 4, 4, i < 2 ? INK : i > 9 ? PINK : YELLOW); } tick(R, x + W - 17, y + H - 17, ramp(t, 1.35, 1.5));
};
const brief = page("BRIEF");
const pick: Picture = ({ R, t, w, h }) => {
  stripes(R, w, h, "#FFDD6B", "#F5CF4C"); const n = 3, cw = Math.min(36, Math.floor((w - 14) / n)), gap = Math.floor((w - cw * n) / (n + 1)), on = Math.min(2, Math.floor(t / 0.55)), y = 20; for (let i = 0; i < n; i++) { const sure = t > 1.5 ? i === 1 || i === 2 : false, look = t < 1.5 && on === i, x = gap + i * (cw + gap), up = sure ? Math.round(ease(ramp(t, 1.5, 1.7)) * 8) : 0; R(x + 2, y - up + 3, cw, 62, "#D9A91E"); R(x - 1, y - up - 1, cw + 2, 64, look || sure ? (sure ? GREEN : INK) : "#8F6505"); R(x, y - up, cw, 62, PAPER); const I = within(R, x + 2, y - up + 2, x + cw - 2, y - up + 46); I(x, y - up, cw, 48, [PINK, "#8199FB", "#C9B9F2"][i]); portrait(I, x + Math.floor(cw / 2), y - up + 9, CREATORS[[2, 1, 4][i]], { ...talk(t, i), talk: sure ? 1 : 0 }); R(x + 4, y - up + 50, cw - 12, 3, INK); R(x + 4, y - up + 55, cw - 18, 2, "#A89F8E"); if (sure) tick(R, x + cw - 8, y - up - 5, ramp(t, 1.5, 1.7)); }
};
const ship: Picture = ({ R, put, t, w, h }) => {
  R(0, 0, w, h, "#9DB8FA"); const g = h - 24, v = 46, roll = t * v; town(R, w, g, t, v); R(0, g, w, 6, "#E6DFD0"); R(0, g, w, 1, "#CFC6B4"); R(0, g + 6, w, 18, "#4A4A56"); for (let i = 0; i < w / 26 + 2; i++) R(((i * 26 - roll) % (w + 26) + w + 26) % (w + 26) - 14, g + 17, 13, 2, "#F2E7C4"); const come = ease(ramp(t, 0, 0.6)), x = Math.round(-70 + (w / 2 - 26 + 70) * come), y = g + 14, shake = Math.floor(roll / 5) % 2; put(product(HERO, 2), x + 17, y - 26 - shake); van(R, x, y, 1, shake, roll);
  for (let i = 0; i < 4; i++) { const u = (t * 1.6 + i / 4) % 1; R(x - 4 - u * 16, y - 4 - u * 7, 4 - u * 2, 4 - u * 2, "#FFFFFF"); }
};
const check: Picture = ({ R, t, w, h }) => {
  stripes(R, w, h, "#F57F5E", "#E86C4B"); const H = h - 22, W = 46, x = Math.max(6, Math.round(w / 2 - 48)); video(R, x, 11, W, H, 5, "#8199FB", t); const X = x + W + 10, B = Math.min(50, w - X - 5); for (let i = 0; i < 3; i++) { const y = 17 + i * 22, k = ramp(t, 0.4 + i * 0.35, 0.55 + i * 0.35); R(X, y, B, 17, PAPER); R(X, y + 16, B, 1, "#D6CFC0"); R(X + 18, y + 5, Math.max(6, (B - 23) * [1, 0.7, 0.85][i]), 3, INK); R(X + 18, y + 10, Math.max(4, (B - 23) * 0.5), 2, "#A89F8E"); R(X + 3, y + 3, 11, 11, "#E3E1D9"); tick(R, X + 3, y + 3, k); }
};
const use: Picture = (v) => {
  const { R, t, w, h } = v, g = h - 12, c = Math.round(w / 2); stripes(R, w, h, "#FFB9D4", "#FFA6C8"); R(0, g, w, 12, "#B97A4E"); R(0, g, w, 1, "#CF9468"); const a = ease(ramp(t, 0, 0.35)), b = ease(ramp(t, 0.15, 0.5)), d = ease(ramp(t, 0.3, 0.65)); video(R, c - 20, 10 - Math.round((1 - a) * 80), 40, 54, 2, YELLOW, t); video(R, c - 56, 18 - Math.round((1 - b) * 90), 28, 44, 0, "#8199FB", t); video(R, c + 28, 18 - Math.round((1 - d) * 90), 28, 44, 3, "#C9B9F2", t);
  for (let i = 0; i < 4; i++) person(R, c - 44 + i * 25, g + 6 - Math.abs(Math.sin(t * 4.6 + i * 1.2)) * 4, LOOKS[[3, 6, 1, 7][i]], { dir: i < 2 ? 1 : -1, hold: "up", blink: (t + i) % 3 < 0.12 }); love(v, c + 14, h - 34, 5, 30);
};
/** The product and its list are looked over before any shop sees them. */
const inspect: Picture = ({ R, put, t, w, h }) => {
  stripes(R, w, h, "#FFDD6B", "#F5CF4C"); const x = Math.max(6, Math.round(w / 2 - 50)), X = x + 50, B = Math.min(52, w - X - 5); R(x - 1, 13, 44, h - 26, INK); R(x, 14, 42, h - 28, PAPER); R(x, h - 22, 42, 8, RED); R(x, h - 22, 42, 2, "#F57F5E"); const o = product(HERO, 2); put(o, x + 21, h - 22); const z = Math.round(16 + ((t * 26) % (h - 50))); R(x - 3, z, 48, 2, "#8199FB");
  for (let i = 0; i < 3; i++) { const y = 18 + i * 22, k = ramp(t, 0.5 + i * 0.35, 0.65 + i * 0.35); R(X, y, B, 17, PAPER); R(X, y + 16, B, 1, "#D6CFC0"); R(X + 18, y + 5, Math.max(6, (B - 23) * [0.8, 1, 0.65][i]), 3, INK); R(X + 18, y + 10, Math.max(4, (B - 23) * 0.5), 2, "#A89F8E"); R(X + 3, y + 3, 11, 11, "#E3E1D9"); tick(R, X + 3, y + 3, k); }
};
/** Shop after shop opens with it in the window. */
const street: Picture = ({ R, t, w, h }) => {
  R(0, 0, w, h, "#C9B9F2"); const n = Math.floor((w - 4) / 33), m = Math.floor((h - 4) / 36), ox = (w - n * 33) / 2 + 2, oy = (h - m * 36) / 2 + 5; for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const q = j * n + i, a = 0.15 + hit(q * 3.1) * 1.1; R(ox + i * 33 - 2, oy + j * 36 + 28, 32, 2, "#A896E0"); shopfront(R, Math.round(ox + i * 33), Math.round(oy + j * 36), (q * 3 + j) % 4, ramp(t, a, a + 0.25), true, t > 1.7 && Math.floor(t * 1.6) % (n * m) === (q * 5) % (n * m)); }
};

const draw = (cv: HTMLCanvasElement, p: Picture, t: number) => { const x = cv.getContext("2d")!; x.globalAlpha = 1; x.imageSmoothingEnabled = false; x.clearRect(0, 0, cv.width, cv.height); p({ R: pen(x), t, w: cv.width, h: cv.height, fade: (a) => { x.globalAlpha = clamp(a); }, put: (o, cx, bottom) => x.drawImage(o.img, Math.round(cx - o.w / 2), Math.round(bottom - o.h)) }); x.globalAlpha = 1; };

const OFFER: Record<OfferId, Picture> = { test: film, growth: ad, online: shop, offline: store, brand: make };
/** One service, as a square picture. */
export const offerPicture = (id: OfferId) => (): Scene => {
  const cv = sheet(1, 1); return ({ ctx, w, h, t: raw, still }) => { const s = Math.max(1, Math.floor(Math.min(w, h) / 88)), gw = Math.ceil(w / s), gh = Math.ceil(h / s); if (cv.width !== gw || cv.height !== gh) { cv.width = gw; cv.height = gh; } draw(cv, OFFER[id], still ? 2.3 : Math.max(0, raw)); ctx.imageSmoothingEnabled = false; ctx.drawImage(cv, 0, 0, gw * s, gh * s); };
};

const STORY = { brands: [[film, "blue"], [ad, "yellow"], [yes, "pink"], [shop, "blue"], [store, "red"]], agencies: [[brief, "blue"], [pick, "yellow"], [ship, "red"], [check, "blue"], [use, "pink"]], retail: [[page("SHEET"), "blue"], [inspect, "yellow"], [street, "pink"], [shop, "blue"], [ship, "red"]] } satisfies Record<string, [Picture, Hue][]>;
/** The picture beside a headline: five moments, one after another, each breaking into squares to show the next. */
export const story = (who: keyof typeof STORY, labels: string[]) => (): Scene => {
  const list = STORY[who], a = sheet(1, 1), b = sheet(1, 1), HOLD = 3.1, GO = 0.6, T = HOLD + GO;
  return ({ ctx, w, h, t: raw, pal, font, still }) => {
    const t = Math.max(0, raw), room = h - 46, s = Math.max(1, Math.floor(Math.min(w / 108, room / 88))), gw = Math.floor(w / s), gh = Math.floor(room / s), x0 = Math.round((w - gw * s) / 2); [a, b].forEach((c) => { if (c.width !== gw || c.height !== gh) { c.width = gw; c.height = gh; } });
    const at = still ? 2 : Math.floor(t / T) % list.length, next = (at + 1) % list.length, u = t % T, m = still ? 0 : clamp((u - HOLD) / GO), open = still ? 1 : clamp(t / 0.6), born = t < T ? 0 : GO * 0.5; draw(a, list[at][0], still ? 2.3 : u + born); ctx.imageSmoothingEnabled = false; if (m > 0) draw(b, list[next][0], (u - HOLD) * 0.5);
    const Q = 8; for (let y = 0; y < gh; y += Q) for (let x = 0; x < gw; x += Q) { const q = hit(x * 1.3 + y * 7.1), W = Math.min(Q, gw - x), H = Math.min(Q, gh - y); if (q > open) continue; ctx.drawImage(m > q ? b : a, x, y, W, H, x0 + x * s, y * s, W * s, H * s); }
    const now = m > 0.5 ? next : at, Y = gh * s + 30, label = labels[now], num = String(now + 1).padStart(2, "0"); ctx.fillStyle = pal[list[now][1]]; ctx.fillRect(x0, Y - 9, 9, 9); write(ctx, `${num}  ${label}`, x0 + 20, Y, `600 12px ${font.mono}`, pal.fg, 0.4);
    list.forEach(([, c], i) => { const X = x0 + gw * s - (list.length - i) * 26 + 4; ctx.fillStyle = pal.faint; ctx.fillRect(X, Y - 7, 22, 5); ctx.fillStyle = pal[c]; if (i < now) ctx.fillRect(X, Y - 7, 22, 5); else if (i === now) ctx.fillRect(X, Y - 7, 22 * (still ? 1 : m > 0.5 ? 0.05 : clamp(u / T + 0.05)), 5); });
  };
};
