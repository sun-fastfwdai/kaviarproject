import { clamp, ease, inOut, markAt, mix, ramp, type Scene } from "./engine";
import { BLUE, INK, LOOKS, PAPER, PINK, RED, YELLOW, blend, heart, hit, pen, person, sheet, slab, within, word, type Pen } from "./draw";
import { PHONE, casing, glass } from "./film";
import { HERO, product } from "./goods";
import { CREATORS, hand, portrait } from "./people";
import { CH, CW, cut, spread } from "./spread";

/** How many moments there are: the brief arrives, the agreement is signed, it is filmed, sent, posted, and made into more ads. */
export const MOMENTS = 6;
/** Which moment the scroll is at, 0 to just under 6. The last bit of the scroll holds the end still. */
export const momentAt = (p: number) => clamp(p / 0.95) * (MOMENTS - 0.001);

const GREEN = "#2F9E6B", WALL = ["#6F8BF2", "#FFDD6B", "#FFB9D4", "#F57F5E", "#9AD8B8", "#C9B9F2"], LINE = ["#5F7CE8", "#F5CF4C", "#FFA6C8", "#E86C4B", "#89CDA9", "#BEABEE"];
const { vw: W, vh: H } = PHONE;
type Shot = { R: Pen; g: CanvasRenderingContext2D; u: number; t: number };

const bar = (R: Pen, light = false) => { [0, 1, 2].forEach((i) => R(6 + i * 2, 6 - i, 1, 2 + i, light ? "#FFFFFF" : INK)); R(W - 11, 4, 7, 4, light ? "#FFFFFF" : INK); };
const tick = (R: Pen, x: number, y: number, z = 1) => [[2, 5], [3, 6], [4, 7], [5, 6], [6, 5], [7, 4], [8, 3]].forEach(([a, b]) => R(x + a * z, y + b * z, z, 2 * z, "#FFFFFF"));
const mark = (R: Pen, x: number, y: number, ink: string) => { for (let j = 0; j < 13; j++) for (let i = 0; i < 19; i++) { const m = markAt(i, j); if (m) R(x + i, y + j, 1, 1, m === 2 ? RED : ink); } };
const creator = (s: Shot, y = 0, low = 0) => { const p = CREATORS[0], o = product(HERO, 2), b = Math.round(Math.sin(s.t * 2.1)), say = { talk: ([1, 0, 2, 1, 1, 0] as const)[Math.floor(s.t * 6) % 6], blink: s.t % 3.1 < 0.13 }; s.R(0, 0, W, H, "#FFDD6B"); for (let x = 4; x < W; x += 9) s.R(x, 0, 2, H, "#F5CF4C"); portrait(s.R, 29 + Math.round(Math.sin(s.t * 1.6)), 34 + y, p, say); s.g.drawImage(o.img, Math.round(14 - o.w / 2), 80 + y + b - o.h + low); hand(s.R, p, 14, 71 + y + b + low, 46, 16); };

/** What is on the phone at each moment. `u` is how far through it, 0 to 1. */
const SCREEN: ((s: Shot) => void)[] = [
  // A brief arrives.
  ({ R, u }) => {
    R(0, 0, W, H, "#3B5BD9"); for (let i = 0; i < 6; i++) R(0, i * 18, W, 9, "#4A68E0"); bar(R, true); word(R, "9:41", 9, 16, 2, "#FFFFFF"); [PINK, YELLOW, RED, "#8199FB", "#9AD8B8", PAPER, "#C9B9F2", PINK].forEach((c, i) => slab(R, 5 + (i % 4) * 10.5, 74 + Math.floor(i / 4) * 12, 8, 8, 2, c));
    const d = ease(ramp(u, 0.42, 0.62)); if (d > 0) { const y = Math.round(mix(-34, 33, d)), shake = u > 0.62 && u < 0.72 ? Math.round(Math.sin(u * 400)) : 0; slab(R, 3 + shake, y, W - 6, 32, 3, "#FFFFFF"); slab(R, 6 + shake, y + 4, 12, 12, 2, INK); R(9 + shake, y + 7, 4, 6, "#FFFFFF"); R(14 + shake, y + 7, 2, 6, RED); word(R, "BRIEF", 22 + shake, y + 5, 1, INK); R(22 + shake, y + 13, 18, 2, "#A89F8E"); R(6 + shake, y + 20, 36, 2, "#D6CFC0"); R(6 + shake, y + 25, 26, 2, "#D6CFC0"); R(41, y - 2, 6, 6, RED); R(43, y, 2, 2, "#FFFFFF"); }
  },
  // The creator reads the agreement and signs it: the rights to use the video come with it.
  ({ R, u }) => {
    R(0, 0, W, H, PAPER); R(0, 0, W, 21, PINK); bar(R); word(R, "AGREE", 15, 12.5, 1, INK); const lines = [34, 40, 28, 38, 22]; lines.forEach((l, i) => R(5, 26 + i * 4, l, 1, "#A89F8E"));
    ["ADS", "SOCIAL", "AI CUTS"].forEach((l, i) => { const y = 49 + i * 8; R(5, y, 6, 6, u > 0.1 + i * 0.07 ? GREEN : "#E3E1D9"); if (u > 0.1 + i * 0.07) { R(6, y + 3, 1, 1, "#FFFFFF"); R(7, y + 4, 1, 1, "#FFFFFF"); R(8, y + 2, 1, 2, "#FFFFFF"); R(9, y + 1, 1, 1, "#FFFFFF"); } word(R, l, 15, y + 0.5, 1, INK); });
    R(5, 82, 40, 1, INK); R(5, 78, 2, 2, RED); const k = ramp(u, 0.36, 0.56), n = Math.round(k * 64); for (let i = 0; i < n; i++) { const a = i / 64, x = 9 + a * 31, y = 76 + Math.sin(a * 21) * (4.2 - a * 2.6) - Math.sin(a * 3.1) * 1.5; R(x, y, 1, 1, BLUE); R(x, y + 1, 1, 1, BLUE); }
    if (k > 0 && k < 1) { const x = 9 + k * 31, y = 76 + Math.sin(k * 21) * (4.2 - k * 2.6) - Math.sin(k * 3.1) * 1.5; for (let i = 0; i < 11; i++) R(x + i, y - i - 1, 3, 3, i < 2 ? INK : i > 8 ? PINK : YELLOW); }
    const yes = u > 0.6; slab(R, 5, 87, 40, 12, 2, yes ? GREEN : "#D6CFC0"); if (yes) { tick(R, 7, 87); word(R, "SIGNED", 19, 90.5, 1, "#FFFFFF"); } else word(R, "SIGN", 17, 90.5, 1, "#FFFFFF");
  },
  // It is filmed.
  (s) => { creator(s); const { R, u, t } = s; ([[5, 12, 1, 1], [W - 6, 12, -1, 1], [5, 82, 1, -1], [W - 6, 82, -1, -1]] as const).forEach(([x, y, a, b]) => { R(a > 0 ? x : x - 6, y, 7, 1, "#FFFFFF"); R(x, b > 0 ? y : y - 6, 1, 7, "#FFFFFF"); }); R(13, 16, 24, 9, INK); if (Math.floor(t * 1.8) % 2) R(15, 19, 3, 3, RED); word(R, "REC", 21, 18, 1, "#FFFFFF"); R(0, H - 16, W, 16, "rgba(20,17,15,.5)"); slab(R, 19, H - 14, 12, 12, 5, "#FFFFFF"); slab(R, 21, H - 12, 8, 8, 3, RED); R(5, H - 18, (W - 10) * clamp(u * 1.1), 2, RED); },
  // It is sent.
  (s) => {
    const { R, g, u } = s, small = sheet50(s), done = u > 0.5; R(0, 0, W, H, PAPER); bar(R); R(8, 15, 34, 56, INK); g.drawImage(small, 0, 8, 32, 54, 9, 16, 32, 54); const k = ramp(u, 0.08, 0.48); R(8, 76, 34, 4, "#E3E1D9"); R(8, 76, 34 * k, 4, done ? GREEN : BLUE); slab(R, 8, 84, 34, 12, 2, done ? GREEN : INK); if (done) { tick(R, 10, 84); word(R, "SENT", 23, 87.5, 1, "#FFFFFF"); } else word(R, "SENDING", 11.5, 87.5, 1, "#FFFFFF");
  },
  // It goes on the creator's own social media, and people like it.
  (s) => {
    const { R, g, u } = s, n = Math.floor(ramp(u, 0.2, 0.95) * 24), like = u > 0.22; R(0, 0, W, H, PAPER); R(0, 0, W, 23, "#FFFFFF"); R(0, 23, W, 1, "#E3E1D9"); slab(R, 5, 9, 12, 12, 5, YELLOW); const face = within(R, 6, 10, 16, 20); face(8, 10, 6, 3, CREATORS[0].hair[1]); face(8, 13, 6, 5, CREATORS[0].skin[1]); face(7, 18, 8, 3, "#FFFFFF"); R(20, 11, 18, 2, INK); R(20, 16, 12, 2, "#A89F8E"); sheet50(s); g.drawImage(mini!, 4, 12, 44, 50, 3, 27, 44, 50);
    if (u < 0.2) { const k = ramp(u, 0, 0.16); R(3, 27, 44, 50, "rgba(20,17,15,.35)"); R(9, 50, 32, 4, "#FFFFFF"); R(9, 50, 32 * k, 4, GREEN); } else if (u < 0.5) { slab(R, 9, 44, 32, 14, 2, GREEN); word(R, "POSTED", 13.5, 48.5, 1, "#FFFFFF"); }
    heart(R, 5, 81, like ? RED : "#A89F8E"); slab(R, 16, 81, 7, 5, 1, "#A89F8E"); R(17, 86, 2, 1, "#A89F8E"); for (let i = 0; i < 4; i++) R(28 + i, 81 + i, 1, 6 - i * 2 > 0 ? 6 - i * 2 : 1, "#A89F8E"); R(5, 91, 2 + n * 1.5, 3, RED); R(5, 97, 24, 1, "#D6CFC0");
  },
  // The original keeps playing while the new ads leave it.
  (s) => { creator(s); const { R } = s; R(10, 12, 30, 9, PAPER); word(R, "ONE TAKE", 10, 14, 1, INK); R(0, H - 12, W, 12, "rgba(20,17,15,.4)"); R(5, H - 8, 18, 1, "#FFFFFF"); R(5, H - 5, 28, 1, "#FFFFFF"); },
];
let mini: HTMLCanvasElement | null = null;
/** The film again, two thirds of its size, for the sending screen. */
function sheet50(s: Shot) { mini ??= sheet(W, H); const g = mini.getContext("2d")!; creator({ ...s, g, R: pen(g) }, -18, 0); const out = (small ??= sheet(32, 66)), o = out.getContext("2d")!; o.imageSmoothingEnabled = false; o.drawImage(mini, 8, 8, 32, 66, 0, 0, 32, 66); return out; }
let small: HTMLCanvasElement | null = null;

/** Scroll: one phone tells the whole story. Around it: our desk, the parcel, the video on its way back, and the ads it becomes. */
export function storyPhone(): Scene {
  const cv = sheet(1, 1), body = sheet(PHONE.w, PHONE.h), screen = sheet(W, H), ads = Array.from({ length: 6 }, () => sheet(CW, CH)); let shown = 0;
  return ({ ctx, w, h, t: raw, dt, pal, still }) => {
    const t = Math.max(0, raw), q = still ? 5.9 : momentAt(spread.flow), n = Math.floor(q), u = q - n; shown = still ? n : shown + clamp(n - shown, -dt * 2.4, dt * 2.4);
    const s = Math.max(2, Math.min(7, Math.floor(Math.min(h / 124, w / (w < 700 ? 116 : 160))))), gw = Math.ceil(w / s), gh = Math.ceil(h / s); if (cv.width !== gw || cv.height !== gh) { cv.width = gw; cv.height = gh; } const g = cv.getContext("2d")!, R = pen(g); g.globalAlpha = 1; g.imageSmoothingEnabled = false;
    // The wall changes colour square by square when the moment changes.
    const a = Math.floor(shown), b = Math.min(MOMENTS - 1, Math.ceil(shown)), k = shown - a, paint = (i: number) => { R(0, 0, gw, gh, WALL[i]); for (let x = 4; x < gw; x += 9) R(x, 0, 2, gh, LINE[i]); }; paint(a); if (k > 0) for (let y = 0; y < gh; y += 8) for (let x = 0; x < gw; x += 8) if (hit(x * 1.3 + y * 7.1) < k) { R(x, y, 8, 8, WALL[b]); for (let i = x; i < x + 8; i++) if ((i - 4) % 9 < 2 && i >= 4) R(i, y, 1, 8, LINE[b]); }
    const floor = gh - 12, here = WALL[k > 0.5 ? b : a]; R(0, floor, gw, 12, blend(here, "#2A1420", 0.28)); R(0, floor, gw, 1, blend(here, "#2A1420", 0.12));
    const tight = gw < 150, cx = Math.round(gw * (tight ? 0.5 : 0.56)), px = cx - PHONE.w / 2, py = Math.round((gh - PHONE.h) / 2 - 1 + (still ? 0 : Math.sin(t * 1.3)) * 1.2), kx = tight ? 3 : Math.max(6, Math.round(gw * 0.07)), ky = tight ? 5 : Math.round(gh * 0.2);
    // The ads: they fan out from behind the phone.
    if (n === 5) { const spots = tight ? [[-36, -16], [36, -10], [-40, 22], [40, 26]] : [[-58, -20], [58, -14], [-84, 14], [84, 20], [-44, 24], [46, 28]]; [1, 8, 5, 3, 4, 7].slice(0, spots.length).forEach((id, i) => { const z = ease(ramp(u, 0.08 + i * 0.09, 0.4 + i * 0.09)); if (z <= 0) return; cut(ads[i].getContext("2d")!, id, t); const x = Math.round(cx - CW / 2 + spots[i][0] * z), y = Math.round(gh / 2 - CH / 2 + spots[i][1] * z + (z === 1 ? Math.round(Math.sin(t * 2 + i) * 1) : 0)); R(x - 1, y - 1, CW + 2, CH + 2, INK); g.drawImage(ads[i], x, y); }); }
    // The phone.
    const S = screen.getContext("2d")!; S.globalAlpha = 1; S.imageSmoothingEnabled = false; SCREEN[n]({ R: within(pen(S), 0, 0, W, H), g: S, u, t }); const bx = body.getContext("2d")!; casing(bx, pal.light); bx.drawImage(screen, PHONE.x, PHONE.y); glass(bx); g.globalAlpha = 0.18; R(px + 5, floor + 3, PHONE.w - 10, 3, "#000000"); g.globalAlpha = 1; g.drawImage(body, Math.round(px), py);
    // Kaviar, on the left: briefs leave from here and videos come back.
    if (!tight || n === 0 || n === 3) { const got = n === 3 && u > 0.8, hop = got ? Math.round(Math.abs(Math.sin(t * 6)) * 2) : 0; R(kx + 2, ky + 3 - hop, 31, 25, "rgba(20,17,15,.2)"); slab(R, kx, ky - hop, 31, 25, 4, PAPER); mark(R, kx + 6, ky + 6 - hop, INK); if (got) { slab(R, kx + 23, ky - 6 - hop, 12, 12, 2, GREEN); tick(R, kx + 23, ky - 6 - hop); } }
    if (n === 0) { const f = inOut(ramp(u, 0.04, 0.42)); if (f > 0 && f < 1) { const x = mix(kx + 26, px + 22, f), y = mix(ky + 8, py + 26, f) - Math.sin(f * Math.PI) * 18; for (let i = 0; i < 7; i++) { R(x - 2 + i * 2.4, y + i * 0.7, 9 - i, 2, "#FFFFFF"); R(x - 1 + i * 2.2, y + 4 + (6 - i) * 0.5, 8 - i, 1, "#DDE4F6"); } for (let i = 1; i < 6; i++) if (f > 0.05 * i) R(x - 5 - i * 6, y + 3 + Math.sin(i + f * 9) * 2, 3, 1, "#FFFFFF"); } }
    if (n === 1 || n === 2 || (n === 3 && !tight)) { const d = n === 1 ? ramp(u, 0.66, 0.86) : 1; if (d > 0) { const x = Math.min(gw - 34, cx + PHONE.w / 2 + 6), y = Math.round(mix(-30, floor + 4, d * d)), open = n > 1; R(x, y - 22, 30, 22, "#D6A362"); R(x, y - 22, 30, 2, "#E3B678"); R(x + 26, y - 20, 4, 20, "#BD8846"); R(x + 4, y - 12, 11, 7, PAPER); R(x + 6, y - 10, 7, 1, INK); if (open) { R(x, y - 24, 30, 3, "#8A5E2C"); for (let i = 0; i < 8; i++) { R(x - i, y - 23 - i * 0.6, 2, 2, "#E3B678"); R(x + 28 + i, y - 23 - i * 0.6, 2, 2, "#E3B678"); } } else { R(x, y - 25, 30, 4, "#E3B678"); R(x + 12, y - 25, 6, 9, RED); } } }
    if (n === 3) { const f = inOut(ramp(u, 0.5, 0.82)); if (f > 0 && f < 1) { const x = Math.round(mix(px + 16, kx + 4, f)), y = Math.round(mix(py + 30, ky, f) - Math.sin(f * Math.PI) * 16); R(x - 1, y - 1, 24, 32, INK); R(x, y, 22, 30, YELLOW); portrait(within(R, x, y, x + 22, y + 30), x + 11, y + 4, CREATORS[0], {}); for (let i = 0; i < 5; i++) R(x + 28 + i * 6, y + 14, 4, 1, "#FFFFFF"); } }
    // Posted: people gather, and the hearts go up.
    if (n === 4) { const crowd = tight ? 4 : 6; for (let i = 0; i < crowd; i++) { const go = ease(ramp(u, 0.16 + i * 0.05, 0.42 + i * 0.05)), left = i % 2 === 0, to = cx + (left ? -1 : 1) * (PHONE.w / 2 + 12 + Math.floor(i / 2) * 17) - 6, x = mix(left ? -14 : gw + 2, to, go); if (go > 0 && x > -14 && x < gw) person(R, x, floor + 5 + (i % 3), LOOKS[(i * 3 + 1) % LOOKS.length], { dir: left ? 1 : -1, walk: go < 1 ? x * 0.4 : undefined, hold: i % 3 === 2 ? "up" : "phone", blink: (t + i) % 3 < 0.12 }); } for (let i = 0; i < 12; i++) { const f = (t * 0.34 + i / 12) % 1, sd = i % 2 ? 1 : -1; g.globalAlpha = Math.sin(f * Math.PI) * ramp(u, 0.25, 0.5); heart(R, cx + sd * (PHONE.w / 2 + 6 + hit(i) * 20) - 3 + Math.sin(f * 7 + i) * 4, floor - 24 - f * 76, [RED, "#FFFFFF", PINK, YELLOW][i % 4]); } g.globalAlpha = 1; }
    if (n === 2) for (let i = 0; i < 7; i++) { const f = (t * 0.32 + i / 7) % 1; g.globalAlpha = Math.sin(f * Math.PI) * clamp(u * 4); heart(R, px - 10 - Math.sin(f * 7 + i * 2) * 8, floor - 10 - f * 70, [RED, "#FFFFFF", YELLOW][i % 3]); } g.globalAlpha = 1;
    ctx.imageSmoothingEnabled = false; ctx.drawImage(cv, 0, h - gh * s, gw * s, gh * s);
  };
}
