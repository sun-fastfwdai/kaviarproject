import { clamp, ease, inOut, ramp, type Scene } from "./engine";
import { BLUE, CARD, INK, PAPER, PINK, RED, YELLOW, blend, disc, heart, hit, pen, sheet, slab, within, word, type Pen } from "./draw";
import { product, type Goods } from "./goods";
import { CREATORS, hand, portrait, type Mood } from "./people";

/** A phone playing a creator's video. The picture is drawn small, 50 squares wide, and enlarged in whole steps, so every square is the same size. */
const VW = 50, VH = 102, EDGE = 3;
type Shot = { R: Pen; g: CanvasRenderingContext2D; u: number; t: number };
const LONG = 10; // seconds in one video

const put = (s: Shot, o: Goods, cx: number, bottom: number) => s.g.drawImage(o.img, Math.round(cx - o.w / 2), Math.round(bottom - o.h));
const tag = (R: Pen, text: string, x: number, y: number, bg = PAPER, c = INK) => { R(x, y, text.length * 4 + 3, 9, bg); word(R, text, x + 2, y + 2, 1, c); };
const chat = (t: number): Mood => ({ talk: ([1, 0, 2, 1, 1, 0] as const)[Math.floor(t * 6) % 6], blink: t % 3.1 < 0.13 });
const pane = (R: Pen, x: number, y: number, w: number, h: number, sky: string, low: string, frame = PAPER) => { R(x - 2, y - 2, w + 4, h + 4, frame); R(x, y, w, h, sky); R(x, y + h * 0.6, w, h * 0.4, low); R(x + Math.floor(w / 2), y, 1, h, frame); R(x, y + Math.floor(h * 0.45), w, 1, frame); R(x - 3, y + h + 2, w + 6, 2, blend(frame, "#2A1420", 0.16)); };
const ledge = (R: Pen, x: number, y: number, w: number) => { R(x, y, w, 2, "#C98B5F"); R(x, y + 2, w, 1, "#8E5E36"); };
/** Light turning slowly behind a product. */
const rays = (R: Pen, cx: number, cy: number, t: number, c: string) => { for (let y = 0; y < VH; y += 2) for (let x = 0; x < VW; x += 2) { const a = Math.atan2(y - cy, x - cx) + t * 0.35; if (((a / Math.PI) * 6 + 24) % 2 < 1) R(x, y, 2, 2, c); } };
/** The creator with the product held up beside the face. */
function show(s: Shot, who: number, kind: number, hue: number, m: Mood, up = 1) {
  const p = CREATORS[who], o = product(kind, hue), sway = Math.round(Math.sin(s.t * 1.6)), y = Math.round(92 - 12 * up + Math.sin(s.t * 2.1)); portrait(s.R, 28 + sway, 34, p, m); if (up > 0.02) { put(s, o, 14, y); hand(s.R, p, 14, y - 9, 40, Math.max(14, o.w - 2)); }
}

const CLIPS: ((s: Shot) => void)[] = [
  // Unboxing
  (s) => {
    const { R, u, t } = s; R(0, 0, VW, VH, "#FFB9D4"); if (u < 4.4) {
      const open = ramp(u, 1.1, 1.6), rise = ease(ramp(u, 1.5, 2.6)), shake = u > 0.5 && u < 1.1 ? Math.round(Math.sin(t * 50)) : 0; rays(R, 25, 58, t, "#FFC9DE"); R(0, 80, VW, 22, "#FFF1E2"); R(0, 80, VW, 1, "#E8CFB4");
      if (open > 0) { R(8, 52, 34, 4, "#8A5E2C"); put(s, product(1, 2), 25, 66 - rise * 12); } R(8 + shake, 56, 34, 30, CARD); R(8 + shake, 56, 34, 2, "#E3B678"); R(38 + shake, 58, 4, 28, "#BD8846"); R(8 + shake, 84, 34, 2, "#BD8846"); if (open > 0) { const f = Math.round(open * 11); for (let i = 0; i < f; i++) { R(7 - i, 55 - i * 0.6, 2, 3, "#E3B678"); R(41 + i, 55 - i * 0.6, 2, 3, "#E3B678"); } } else { R(8 + shake, 52, 34, 5, "#E3B678"); R(22 + shake, 52, 6, 12, RED); }
      R(13 + shake, 72, 13, 8, PAPER); R(15 + shake, 74, 9, 1, INK); R(15 + shake, 76, 6, 1, "#8A8A82"); tag(R, "OPEN IT!", 8, 18);
    } else { pane(R, 5, 14, 15, 20, "#BFD3FF", "#E4EDFF"); ledge(R, 28, 33, 22); put(s, product(3, 0), 40, 33); show(s, 0, 1, 2, chat(t), ease(ramp(u, 4.4, 4.9))); }
  },
  // First try
  (s) => {
    const { R, u, t } = s; R(0, 0, VW, VH, "#4A68E0"); for (let i = 0; i < 5; i++) R(i * 11 + 3, 0, 1, VH, "#3F5CD2"); ledge(R, 0, 33, 24); put(s, product(3, 1), 11, 33); R(34, 10, 12, 15, YELLOW); heart(R, 37, 14, RED);
    if (u < 3) { show(s, 1, 0, 2, chat(t), ease(ramp(u, 0, 0.5))); tag(R, "DAY 1", 27, 22); }
    else if (u < 6.2) { portrait(R, 25, 34, CREATORS[1], { dots: u > 3.9, talk: 0, shut: u > 3.3 && u < 5.4 }); const f = ramp(u, 3.2, 3.9); if (f < 1) { R(17, 30 + f * 22, 2, 3, "#FFD9E8"); R(34, 26 + f * 26, 2, 3, "#FFD9E8"); } const rub = Math.round(Math.sin(t * 7) * 2); if (u > 4.6) { hand(R, CREATORS[1], 9 + rub, 56, 40, 10); } }
    else { show(s, 1, 0, 2, { ...chat(t), talk: u > 8 ? 0 : 1, blush: 0.62 }); tag(R, "WOW", 33, 22, YELLOW); }
  },
  // Before and after
  (s) => {
    const { R, g, t, u } = s, x = Math.round(25 + Math.sin(t * 0.9) * 17); R(0, 0, VW, VH, "#E6C77B"); portrait(within(R, 0, 0, x, VH), 25, 34, CREATORS[2], { tired: true, blush: 0 }); R(0, 0, x, 8, "#E6C77B"); g.globalAlpha = 0.16; R(0, 0, x, VH, "#3A3A44"); g.globalAlpha = 1;
    const A = within(R, x, 0, VW, VH); A(0, 0, VW, VH, "#FFD84A"); for (let i = 0; i < 6; i++) A(i * 10, 0, 5, VH, "#FFE07A"); portrait(A, 25, 34, CREATORS[2], { talk: u % 4 < 2 ? 0 : 1, blush: 0.6 });
    R(x, 0, 1, VH, "#FFFFFF"); R(x - 3, 70, 7, 7, "#FFFFFF"); R(x - 2, 73, 1, 1, INK); R(x + 2, 73, 1, 1, INK); tag(within(R, 0, 0, x, VH), "BEFORE", 2, 15, "#55554F", PAPER); tag(A, "AFTER", 26, 15, PAPER, RED); put(s, product(3, 2), 13, 96);
  },
  // Every day
  (s) => {
    const { R, u, t } = s; R(0, 0, VW, VH, "#F57F5E"); for (let y = 0; y < VH; y += 8) R(0, y, VW, 1, "#E86C4B"); for (let y = 0; y < VH; y += 8) for (let i = (y / 8) % 2 ? 0 : 5; i < VW; i += 10) R(i, y, 1, 8, "#E86C4B"); pane(R, 29, 12, 16, 20, "#FFE9B8", "#FFD27A"); disc(R, 37, 24, 4, "#FFF6CF"); ledge(R, 0, 33, 25); put(s, product(11, 0), 13, 33);
    if (u < 5) show(s, 3, 5, 1, chat(t), ease(ramp(u, 0, 0.5))); else { portrait(R, 25, 34, CREATORS[3], { dots: u < 7.4, talk: u < 7.4 ? 0 : 1, blink: t % 2.6 < 0.13, blush: 0.55 }); const p = Math.round(Math.abs(Math.sin(t * 5)) * 3); if (u < 7.4) hand(R, CREATORS[3], 10, 56 + p, 40, 10); else { const o = product(5, 1); put(s, o, 11, 84); hand(R, CREATORS[3], 11, 75, 40, 14); } } tag(R, "7AM", 25, 73, PAPER, RED);
  },
  // Get ready with me
  (s) => {
    const { R, u, t } = s, done = ramp(u, 1.4, 3.8), p = CREATORS[4]; R(0, 0, VW, VH, "#C9B9F2"); slab(R, 4, 10, 42, 66, 6, "#FFF3DC"); slab(R, 8, 14, 34, 58, 4, "#E9E2FB"); for (let i = 0; i < 7; i++) { const on = Math.floor(t * 3 + i) % 7 ? "#FFF6CF" : YELLOW; R(5, 15 + i * 8, 2, 2, on); R(43, 15 + i * 8, 2, 2, on); if (i < 5) R(9 + i * 7, 11, 2, 2, on); }
    const lips = blend("#E6A59A", "#C81F2D", done), go = u < 4.2; portrait(R, 26, 34, p, { lips, talk: u > 5 && u < 8 ? chat(t).talk : 0, wink: u > 4.4 && u < 5, blink: t % 3.3 < 0.13, blush: 0.5 });
    if (go) { const x = 13 + done * 9 + Math.sin(t * 9) * 1.2, o = product(2, 3); if (u > 0.6) { put(s, o, x, 82); hand(R, p, Math.round(x), 72, 40, 12); } } else { const o = product(2, 3); put(s, o, 10, 84); hand(R, p, 10, 74, 40, 12); } tag(R, "GRWM", 26, 20, RED, PAPER);
  },
  // Before bed
  (s) => {
    const { R, u, t } = s, off = ramp(u, 4, 5.2), p = CREATORS[5]; R(0, 0, VW, VH, "#1B2C78"); for (let i = 0; i < 4; i++) R(0, i * 26, VW, 13, "#20338A"); pane(R, 29, 11, 16, 20, "#0B1030", "#151D4D", "#8199FB"); disc(R, 36, 18, 3, "#FFF6CF"); R(37, 16, 2, 3, "#0B1030"); [[31, 14], [42, 13], [41, 24], [32, 27]].forEach(([x, y], i) => { if (Math.sin(t * 2 + i) > -0.4) R(x, y, 1, 1, "#FFFFFF"); });
    portrait(R, 27, 36, p, { mask: u < 5.2 ? off : undefined, shut: u < 4, talk: u > 6 ? chat(t).talk : 0, blink: t % 3 < 0.13, blush: 0.6 }); if (u > 5.4) { const up = ease(ramp(u, 5.4, 5.9)), y = Math.round(96 - 12 * up), o = product(3, 2); put(s, o, 13, y); hand(R, p, 13, y - 5, 40, 18); } tag(R, "10 PM", 3, 18, "#8199FB", PAPER);
  },
];
export const FILMS = CLIPS.length;

/** The phone's own measures: the whole body, and where its screen starts. */
export const PHONE = { w: VW + EDGE * 2 + 2, h: VH + EDGE * 2, x: EDGE + 1, y: EDGE, vw: VW, vh: VH };
/** The body of a phone. The screen is drawn on it, and `glass` goes over that. */
export function casing(b: CanvasRenderingContext2D, light: boolean) {
  const B = pen(b), PW = PHONE.w, PH = PHONE.h, rim = light ? "#3D3D48" : "#A9A9B4", lit = light ? "#7B7B88" : "#E4E4EA"; b.clearRect(0, 0, PW, PH);
  B(0, 24, 2, 8, rim); B(0, 35, 2, 8, rim); B(PW - 2, 28, 2, 13, rim); slab(B, 1, 0, PW - 2, PH, 7, rim); for (let j = 8; j < PH - 8; j++) B(1, j, 1, 1, lit); B(9, 0, PW - 18, 1, lit); slab(B, 2, 1, PW - 4, PH - 2, 6, "#14110F");
}
/** The rounded corners of the screen, and the camera. */
export function glass(b: CanvasRenderingContext2D) {
  const B = pen(b), { x: X, y: Y } = PHONE; for (let j = 0; j < 5; j++) { const c = 5 - Math.round(Math.sqrt(25 - (5 - j - 0.5) ** 2)); for (const y of [Y + j, Y + VH - 1 - j]) { B(X, y, c, 1, "#14110F"); B(X + VW - c, y, c, 1, "#14110F"); } } slab(B, X + VW / 2 - 8, Y + 2, 16, 5, 2, "#14110F"); B(X + VW / 2 + 4, Y + 4, 1, 1, BLUE);
}

const BUBBLE = [".#####.", "#######", "#######", ".#####.", ".##....", ".#....."], SHARE = ["...#...", "...##..", ".######", "#######", "#..##..", "...#..."];
/** `n`: which video. `bare` leaves the little dots behind the phone out. */
export const filming = (n: number, bare = false) => (): Scene => {
  const body = sheet(VW + EDGE * 2 + 2, VH + EDGE * 2), screen = sheet(VW, VH); type Up = { x: number; y: number; v: number; a: number; c: string; w: number }; const ups: Up[] = []; let clock = n * 1.7, k = 0, next = 1, liked = 0;
  return ({ ctx, w, h, t: raw, dt, pal, mouse, still, host }) => {
    const t = Math.max(0, raw); if (!bare) { ctx.fillStyle = pal.light ? "#E3E1D9" : "#262623"; for (let y = 12; y < h; y += 24) for (let x = 12; x < w; x += 24) ctx.fillRect(x, y, 1.5, 1.5); }
    const PW = body.width, PH = body.height, s = Math.max(1, Math.min(Math.floor((w - 12) / PW), Math.floor((h - 12) / PH), 8)), paused = host.dataset.paused === "1"; k = still ? 1 : Math.min(1, k + dt / 0.6); if (!paused && !still) clock += dt; const u = still ? 7.2 : clock % LONG, turn = Math.floor(clock / LONG);
    // The video.
    const g = screen.getContext("2d")!, S = pen(g); g.globalAlpha = 1; g.imageSmoothingEnabled = false; CLIPS[n % FILMS]({ R: S, g, u, t: clock });
    // What the app puts on top: the creator, like, comment, share, the caption and how far through.
    g.fillStyle = "rgba(20,17,15,.2)"; g.fillRect(0, VH - 17, VW, 17); const over = Boolean(mouse), like = u > 5.6 || over; if (like && !liked) liked = t; if (!like) liked = 0; const pop = liked ? Math.max(0, 1 - (t - liked) / 0.25) : 0, rx = VW - 9;
    disc(S, rx + 3, 49, 4, "#FFFFFF"); disc(S, rx + 3, 49, 3, CREATORS[n % FILMS].hair[1]); S(rx + 2, 48, 3, 4, CREATORS[n % FILMS].skin[1]); S(rx + 2, 53, 3, 3, RED); S(rx + 3, 53, 1, 3, "#FFFFFF"); S(rx + 2, 54, 3, 1, "#FFFFFF");
    heart(S, rx, 60 - Math.round(pop * 2), like ? RED : "#FFFFFF"); [BUBBLE, SHARE].forEach((b, i) => b.forEach((row, y) => [...row].forEach((q, x) => { if (q === "#") S(rx + x, 70 + i * 10 + y, 1, 1, "#FFFFFF"); })));
    S(4, VH - 13, 17, 2, "#FFFFFF"); S(4, VH - 9, 27, 1, "#FFFFFF"); S(4, VH - 4, VW - 8, 1, "rgba(255,255,255,.4)"); const at = (VW - 8) * (u / LONG); S(4, VH - 4, at, 1, "#FFFFFF"); S(3 + at, VH - 5, 3, 3, "#FFFFFF");
    if (!still && !paused && like && t > next) { ups.push({ x: rx + hit(t) * 3 - 1, y: 56, v: 14 + hit(t * 3) * 12, a: 1, c: [RED, PINK, "#FFFFFF"][Math.floor(hit(t * 7) * 3)], w: hit(t * 5) * 6 }); next = t + (over ? 0.14 : 0.4); }
    for (let i = ups.length - 1; i >= 0; i--) { const f = ups[i]; f.y -= f.v * dt; f.a -= dt * 0.55; if (f.a <= 0) { ups.splice(i, 1); continue; } g.globalAlpha = Math.min(1, f.a * 1.6); heart(S, f.x + Math.sin(f.y * 0.18 + f.w) * 4 - 2, f.y, f.c); } g.globalAlpha = 1;
    if (paused) { g.fillStyle = "rgba(20,17,15,.35)"; g.fillRect(0, 0, VW, VH); for (let i = 0; i < 7; i++) S(21 + i, 44 + i, 1, 14 - i * 2, "#FFFFFF"); }
    // The phone around it.
    const b = body.getContext("2d")!, B = pen(b); casing(b, pal.light);
    const X = EDGE + 1, Y = EDGE, slide = still ? 0 : inOut(clamp(1 - u / 0.35)) * (turn ? 1 : 0); b.drawImage(screen, 0, 0, VW, VH - Math.round(slide * VH), X, Y + Math.round(slide * VH), VW, VH - Math.round(slide * VH)); if (slide > 0) { B(X, Y, VW, Math.round(slide * VH), "#14110F"); }
    glass(b);
    const x0 = Math.round((w - PW * s) / 2), y0 = Math.round((h - PH * s) / 2 + (1 - ease(k)) * 50); ctx.globalAlpha = k * (pal.light ? 0.1 : 0.5); ctx.fillStyle = "#000000"; ctx.fillRect(x0 + s * 6, y0 + PH * s, (PW - 12) * s, s * 2); ctx.globalAlpha = k; ctx.imageSmoothingEnabled = false; ctx.drawImage(body, x0, y0, PW * s, PH * s); ctx.globalAlpha = 1;
  };
};
