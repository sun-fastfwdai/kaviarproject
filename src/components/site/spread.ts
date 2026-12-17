import { clamp, ease, mix, ramp, type Scene } from "./engine";
import { BLUE, INK, PAPER, PINK, RED, YELLOW, heart, hit, parcel, pen, sheet, tiny, within, word, type Pen } from "./draw";
import { HERO, TONES, product } from "./goods";
import { CREATORS, hand, portrait } from "./people";

/** How far the two long pictures have been scrolled through, 0 to 1. The page writes it, the pictures read it. */
export const spread = { flow: 0, cuts: 0, shops: 0 };

const GREEN = "#2F9E6B";

/* ---------------------------------------------------------------- one video becomes ten ads */

export const CW = 50, CH = 74;
type Cut = { wall: string; line: string; say: string; tag: string; pose: "up" | "face" | "split" | "big"; good: number };
/** The same creator and the same product, opened a different way each time. `good`: how well it does, for the bar under it. */
const CUTS: Cut[] = [
  { wall: "#FFB9D4", line: "#FFA6C8", say: "DAY 1", tag: PAPER, pose: "up", good: 0.46 }, { wall: "#6F8BF2", line: "#5F7CE8", say: "DRY SKIN", tag: YELLOW, pose: "face", good: 0.62 }, { wall: "#FFDD6B", line: "#F5CF4C", say: "WOW!", tag: RED, pose: "big", good: 0.34 },
  { wall: "#F57F5E", line: "#E86C4B", say: "STOP!", tag: PAPER, pose: "up", good: 0.71 }, { wall: "#C9B9F2", line: "#BEABEE", say: "GRWM", tag: INK, pose: "face", good: 0.5 }, { wall: "#9AD8B8", line: "#89CDA9", say: "HONEST", tag: PAPER, pose: "up", good: 0.58 },
  { wall: "#6F8BF2", line: "#5F7CE8", say: "SALE", tag: RED, pose: "big", good: 0.28 }, { wall: "#FFDD6B", line: "#F5CF4C", say: "BEFORE", tag: PAPER, pose: "split", good: 0.97 }, { wall: "#FFB9D4", line: "#FFA6C8", say: "TRY IT!", tag: BLUE, pose: "up", good: 0.55 },
  { wall: "#F57F5E", line: "#E86C4B", say: "NEW!", tag: YELLOW, pose: "big", good: 0.41 }, { wall: "#C9B9F2", line: "#BEABEE", say: "MY PICK", tag: PAPER, pose: "up", good: 0.52 }, { wall: "#9AD8B8", line: "#89CDA9", say: "DAY 7", tag: YELLOW, pose: "face", good: 0.66 },
];
const WINNER = 7;
export function cut(g: CanvasRenderingContext2D, i: number, t: number) {
  const c = CUTS[i], R = pen(g), p = CREATORS[0], talk = { talk: ([1, 0, 2, 1, 1, 0] as const)[Math.floor(t * 6 + i * 1.7) % 6], blink: (t + i * 0.8) % 3.2 < 0.13 }; g.globalAlpha = 1; g.imageSmoothingEnabled = false; R(0, 0, CW, CH, c.wall); for (let x = 4; x < CW; x += 9) R(x, 0, 2, CH, c.line);
  const o = product(HERO, 2), bob = Math.round(Math.sin(t * 2.2 + i));
  if (c.pose === "up") { portrait(R, 30, 17, p, talk); g.drawImage(o.img, 4, 60 - o.h + 8 + bob); hand(R, p, 13, 58 + bob, 30, 16); }
  else if (c.pose === "face") portrait(R, 25, 15, p, { ...talk, dots: true, blush: 0.6 });
  else if (c.pose === "split") { const x = Math.round(25 + Math.sin(t * 1.3) * 11); portrait(within(R, 0, 0, x, CH), 25, 17, p, { tired: true, blush: 0 }); g.globalAlpha = 0.3; R(0, 0, x, CH, "#3A3A44"); g.globalAlpha = 1; portrait(within(R, x, 0, CW, CH), 25, 17, p, { ...talk, blush: 0.6 }); R(x, 0, 1, CH, "#FFFFFF"); }
  else { const z = 2, w = o.w * z, h = o.h * z; g.drawImage(o.img, Math.round(25 - w / 2), CH - h - 4 + bob, w, h); }
  const w = c.say.length * 4 + 5, x = Math.round(25 - w / 2); R(x, 4, w, 10, c.tag); word(R, c.say, x + 3, 6.5, 1, c.tag === PAPER || c.tag === YELLOW ? INK : "#FFFFFF"); R(0, CH - 7, CW, 7, "rgba(20,17,15,.28)"); R(4, CH - 5, 18, 1, "#FFFFFF"); R(4, CH - 3, 30, 1, "#FFFFFF");
}
/** Scroll: the video in the middle deals itself out into a wall of ads. Each is measured, and the best one steps forward. */
export function oneToTen(): Scene {
  const cards = CUTS.map(() => sheet(CW, CH));
  return ({ ctx, w, h, t: raw, pal, still }) => {
    const t = Math.max(0, raw), p = still ? 1 : spread.cuts, small = w < 700, cols = small ? 3 : 5, rows = small ? 4 : 2, n = cols * rows, gap = small ? 12 : 22, foot = small ? 14 : 20, s = Math.max(1, Math.min((w - 28 - gap * (cols - 1)) / (cols * CW), (h - 24 - rows * foot - gap * (rows - 1)) / (rows * CH))), W = CW * s, H = CH * s, x0 = (w - cols * W - (cols - 1) * gap) / 2, y0 = (h - rows * (H + foot) - (rows - 1) * gap) / 2, big = Math.min(2.1, (h - 50) / H), judge = ease(ramp(p, 0.6, 0.78)), step = ease(ramp(p, 0.78, 0.9));
    ctx.imageSmoothingEnabled = false; const at = (i: number) => ({ x: x0 + (i % cols) * (W + gap) + W / 2, y: y0 + Math.floor(i / cols) * (H + foot + gap) + H / 2 }), k = (i: number) => ease(ramp(p, 0.1 + i * 0.026, 0.3 + i * 0.026));
    const draw = (i: number, boost: number) => {
      const u = k(i), q = at(i), z = mix(big, 1, u) * boost, X = mix(w / 2, q.x, u), Y = mix(h / 2, q.y, u), ww = Math.round(W * z), hh = Math.round(H * z), x = Math.round(X - ww / 2), b = Math.max(2, Math.round(s * z)), y = Math.round(Math.min(Y - hh / 2, boost > 1 ? h - hh - b - 4 : 1e6));
      cut(cards[i].getContext("2d")!, i, t); ctx.globalAlpha = pal.light ? 0.12 : 0.5; ctx.fillStyle = "#000000"; ctx.fillRect(x + b * 2, y + b * 2, ww, hh); ctx.globalAlpha = 1; ctx.fillStyle = INK; ctx.fillRect(x - b, y - b, ww + b * 2, hh + b * 2); ctx.drawImage(cards[i], x, y, ww, hh);
      if (i !== WINNER && step > 0) { ctx.globalAlpha = step * 0.5; ctx.fillStyle = pal.bg; ctx.fillRect(x - b, y - b, ww + b * 2, hh + b * 2); ctx.globalAlpha = 1; }
      if (u > 0.98) { const bw = Math.round(W), by = Math.round(q.y + H / 2 + (small ? 7 : 10)), full = judge * CUTS[i].good; if (!(i === WINNER && step > 0.05)) { ctx.fillStyle = pal.faint; ctx.fillRect(Math.round(q.x - W / 2), by, bw, small ? 4 : 6); ctx.fillStyle = i === WINNER ? GREEN : pal.blue; ctx.fillRect(Math.round(q.x - W / 2), by, Math.round(bw * full), small ? 4 : 6); } }
      return { x, y, ww, hh, b };
    };
    // The ones still in the pile wait under the first, then each leaves in turn.
    for (let i = n - 1; i >= 0; i--) if (k(i) <= 0 && i) { if (i < 4) { const o = i * s * 1.6 * ramp(p, 0, 0.08), ww = W * big, hh = H * big; ctx.fillStyle = INK; ctx.fillRect(Math.round(w / 2 - ww / 2 + o - s), Math.round(h / 2 - hh / 2 - o - s), Math.round(ww + s * 2), Math.round(hh + s * 2)); ctx.fillStyle = CUTS[i].wall; ctx.fillRect(Math.round(w / 2 - ww / 2 + o), Math.round(h / 2 - hh / 2 - o), Math.round(ww), Math.round(hh)); } }
    for (let i = n - 1; i >= 0; i--) if ((k(i) > 0 || i === 0) && i !== WINNER) draw(i, 1);
    if (k(WINNER) > 0) {
      const r = draw(WINNER, 1 + step * 0.34); if (step > 0) {
        const z = Math.max(2, Math.round(s * 0.9)), R: Pen = (x, y, ww, hh, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.ceil(ww), Math.ceil(hh)); }, tw = 29 * z, tx = Math.round(r.x + r.ww / 2 - tw / 2), ty = r.y - Math.round(11 * z * step) - r.b;
        ctx.globalAlpha = step; R(tx, ty, tw, 10 * z, GREEN); word(R, "WINNER", tx + 3 * z, ty + 2.5 * z, z, "#FFFFFF"); ctx.globalAlpha = 1;
        if (!still) for (let i = 0; i < 9; i++) { const u = (t * 0.36 + i / 9) % 1; ctx.globalAlpha = Math.sin(u * Math.PI) * step; const hx = r.x + r.ww * (0.1 + hit(i) * 0.8) + Math.sin(u * 7 + i) * 10, hy = r.y + r.hh * 0.5 - u * (r.hh * 0.5 + 60); heart((x, y, a, b, c) => R(hx + x * z, hy + y * z, a * z, b * z, c), 0, 0, [RED, PINK, "#FFFFFF", YELLOW][i % 4]); } ctx.globalAlpha = 1;
      }
    }
  };
}

/* ---------------------------------------------------------------- one product, many shops */

const AWNING = [BLUE, YELLOW, PINK, RED];
/** A shop front, 28 wide and 28 tall. `lit` 0 to 1: shut and grey, or open with the product in its window. */
export function shopfront(R: Pen, x: number, y: number, hue: number, lit: number, light: boolean, sold = false) {
  const off = light ? ["#E2E0D7", "#D3D0C5", "#C8C5B9"] : ["#222225", "#2C2C31", "#37373D"], open = lit > 0.5, c = AWNING[hue], d = TONES[hue][3]; y -= Math.round(Math.sin(clamp(lit) * Math.PI) * 3);
  R(x + 1, y + 6, 26, 22, open ? "#FFF3DC" : off[0]); R(x + 1, y, 26, 5, open ? d : off[2]); for (let i = 0; i < 7; i++) { const s = open ? (i % 2 ? PAPER : c) : off[1 + (i % 2)]; R(x + i * 4, y + 5, 4, 5, s); R(x + i * 4 + 1, y + 10, 2, 1, s); }
  R(x + 3, y + 13, 13, 12, open ? INK : off[2]); R(x + 4, y + 14, 11, 10, open ? "#BFD3FF" : off[1]); R(x + 19, y + 14, 6, 14, open ? c : off[2]); if (open) { R(x + 4, y + 14, 11, 1, "#E4EDFF"); tiny(R, 0, 2, x + 7, y + 24); R(x + 23, y + 21, 1, 2, YELLOW); R(x + 20, y + 15, 4, 4, "#E4EDFF"); }
  if (sold) { R(x + 5, y - 5, 19, 8, INK); word(R, "SOLD", x + 7, y - 3.5, 1, YELLOW); }
}
/** Scroll: one bottle in the middle, and shop after shop opens around it with that bottle in the window. Orders come in, parcels go out. */
export function manyShops(): Scene {
  const cv = sheet(1, 1); let lit: number[] = [];
  return ({ ctx, w, h, t: raw, dt, pal, mouse, still }) => {
    const t = Math.max(0, raw), p = still ? 1 : spread.shops, s = w < 700 ? 2 : w > 1700 ? 4 : 3, gw = Math.ceil(w / s), gh = Math.ceil(h / s), g = cv.getContext("2d")!; if (cv.width !== gw || cv.height !== gh) { cv.width = gw; cv.height = gh; lit = []; } g.globalAlpha = 1; g.imageSmoothingEnabled = false; g.clearRect(0, 0, gw, gh); const R = pen(g);
    const cw = 34, ch = 36, cols = Math.max(3, Math.floor((gw - 6) / cw)), rows = Math.max(3, Math.floor((gh - 8) / ch)), ox = (gw - cols * cw) / 2, oy = (gh - rows * ch) / 2 + 3, cx = Math.round(gw / 2), cy = Math.round(gh / 2), far = Math.hypot(gw / 2, gh / 2), spots: { x: number; y: number; d: number; n: number }[] = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const x = Math.round(ox + i * cw + 3), y = Math.round(oy + j * ch + 4), mx = x + 14, my = y + 14; if (Math.abs(mx - cx) < 33 && Math.abs(my - cy) < 37) continue; spots.push({ x, y, d: Math.hypot(mx - cx, (my - cy) * 1.25) / far, n: j * cols + i }); }
    const reach = p * 1.45, beat = 0.5;
    // The wires, and an order running home along one of them.
    const wire = (q: { x: number; y: number }, k: number) => { const X = q.x + 14, Y = q.y + 14, a = Math.abs(X - cx), b = Math.abs(Y - cy), m = k * (a + b); return m < a ? [cx + Math.sign(X - cx) * m, cy] : [X, cy + Math.sign(Y - cy) * (m - a)]; };
    g.globalAlpha = pal.light ? 0.5 : 0.8; for (const q of spots) if ((lit[q.n] ?? 0) > 0.6) { const X = q.x + 14, Y = q.y + 14; R(Math.min(cx, X), cy, Math.abs(X - cx), 1, pal.line); R(X, Math.min(cy, Y), 1, Math.abs(Y - cy), pal.line); } g.globalAlpha = 1;
    const open = spots.filter((q) => (lit[q.n] ?? 0) > 0.9), sold = new Set<number>(), news: [number, number, string][] = [], out: [number, number, number][] = [];
    if (open.length && !still) for (let m = 0; m < 6; m++) { const turn = Math.floor(t / beat) - m, a = t - turn * beat, q = open[Math.floor(hit(turn * 1.7) * open.length)]; if (turn < 0) continue; if (a < 1) sold.add(q.n); const back = ramp(a, 0.5, 1.4); if (back > 0 && back < 1) { const [x, y] = wire(q, 1 - back); news.push([x, y, YELLOW]); } const go = ramp(a, 1.4, 2.9); if (go > 0 && go < 1) { const an = hit(turn * 3.3) * 6.28; out.push([cx + Math.cos(an) * go * far * 0.9, cy + Math.sin(an) * go * far * 0.6, go]); } }
    for (const q of spots) { const want = still || q.d + hit(q.n * 7.3) * 0.16 < reach ? 1 : 0, was = lit[q.n] ?? 0; lit[q.n] = still ? 1 : was + clamp(want - was, -dt / 0.25, dt / 0.3); if (want && was < 1 && !still) { const [x, y] = wire(q, clamp(was * 1.2)); news.push([x, y, PINK]); } const near = mouse && Math.abs(mouse.x / s - q.x - 14) < 17 && Math.abs(mouse.y / s - q.y - 14) < 18; shopfront(R, q.x, q.y - (near && lit[q.n] === 1 ? 2 : 0), (q.n * 7 + Math.floor(q.n / cols)) % 4, lit[q.n], pal.light, sold.has(q.n) || Boolean(near && lit[q.n] === 1)); }
    for (const [x, y, c] of news) R(x - 1, y - 1, 3, 3, c);
    // The product on its stand.
    const o = product(HERO, 2), bob = still ? 0 : Math.round(Math.sin(t * 2.2)); for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.283 + t * 0.4; R(cx + Math.cos(a) * 27, cy - 4 + Math.sin(a) * 27, 2, 2, [PINK, RED, YELLOW, BLUE][i % 4]); } R(cx - 21, cy + 21, 42, 8, RED); R(cx - 21, cy + 21, 42, 2, "#F57F5E"); R(cx - 15, cy + 14, 30, 7, YELLOW); R(cx - 15, cy + 14, 30, 2, "#FFE072"); g.drawImage(o.img, Math.round(cx - o.w / 2), cy + 14 - o.h + bob);
    for (const [x, y, k] of out) { g.globalAlpha = k > 0.75 ? (1 - k) * 4 : 1; parcel(R, x - 5, y); } g.globalAlpha = 1;
    ctx.imageSmoothingEnabled = false; ctx.drawImage(cv, 0, 0, gw * s, gh * s);
  };
}
