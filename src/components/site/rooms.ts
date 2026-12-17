import { clamp, ease, inOut, mix, ramp, type Scene } from "./engine";
import { BLUE, INK, LOOKS, PAPER, PINK, RED, YELLOW, blend, disc, heart, hit, parcel, pen, person, sheet, tiny, within, word, type Pen, type Pose } from "./draw";
import { HERO, product, type Goods } from "./goods";
import { CREATORS, portrait } from "./people";
import type { Topic, Who } from "./copy";

/** How far each step has been scrolled through, 0 to 1. The page writes it, the rooms read it. */
export const steps = { k: [0, 0, 0] };

/** One room: `k` how far through its step, `t` seconds, `w` the width, `g` the floor. */
type Room = { R: Pen; put: (o: Goods, cx: number, bottom: number) => void; fade: (a: number) => void; k: number; t: number; w: number; g: number; c: number };
type Set = { /** Where the thing in the middle stands, 0 to 1 across. */ mid?: number; wall: string; line: string; floor: string; plain?: boolean; /** Where the visitor stops, 0 to 1 across. */ stop: number; draw: (r: Room) => void; front?: (r: Room) => void; hold: (k: number) => Pose };

const GREEN = "#2F9E6B", WOOD = "#C98B5F", DARK = "#8E5E36";
const on = (k: number, a: number, b: number) => ease(ramp(k, a, b));
const tick = (R: Pen, x: number, y: number, z = 1, c = GREEN) => { R(x, y, 11 * z, 11 * z, c); [[2, 5], [3, 6], [4, 7], [5, 6], [6, 5], [7, 4], [8, 3]].forEach(([a, b]) => R(x + a * z, y + b * z, z, 2 * z, "#FFFFFF")); };
const window_ = (R: Pen, x: number, y: number, w: number, h: number, sky = "#BFD3FF", low = "#E4EDFF") => { R(x - 2, y - 2, w + 4, h + 4, PAPER); R(x, y, w, h, sky); R(x, y + h * 0.6, w, h * 0.4, low); R(x + Math.floor(w / 2), y, 1, h, PAPER); R(x, y + Math.floor(h * 0.45), w, 1, PAPER); R(x - 3, y + h + 2, w + 6, 2, "#D6CFC0"); };
const ledge = (R: Pen, x: number, y: number, w: number) => { R(x, y, w, 2, WOOD); R(x, y + 2, w, 1, DARK); R(x + 3, y + 3, 1, 3, DARK); R(x + w - 4, y + 3, 1, 3, DARK); };
const plant = (R: Pen, x: number, y: number) => { R(x, y - 8, 9, 8, "#D4704E"); R(x, y - 8, 9, 2, "#E88A66"); R(x + 4, y - 18, 1, 10, "#2A7A54"); disc(R, x + 1, y - 16, 3, GREEN); disc(R, x + 7, y - 19, 4, "#3FB57E"); disc(R, x + 4, y - 24, 3, GREEN); };
const table = (R: Pen, x: number, y: number, w: number, h = 13) => { R(x, y - h, w, 3, WOOD); R(x, y - h, w, 1, "#E0A878"); R(x + 2, y - h + 3, 2, h - 3, DARK); R(x + w - 4, y - h + 3, 2, h - 3, DARK); };
const rug = (R: Pen, x: number, y: number, w: number, c: string) => { R(x, y + 2, w, 3, c); R(x + 2, y + 1, w - 4, 5, c); for (let i = 3; i < w - 3; i += 4) R(x + i, y + 3, 2, 1, "#FFFFFF"); };
const ring = (R: Pen, x: number, y: number, lit: boolean, t: number, screen = "#BFD0FF") => { const c = lit ? "#FFFDF0" : "#A9A9B4"; for (let i = 0; i < 28; i++) { const a = (i / 28) * 6.283; R(x + Math.cos(a) * 9 - 1, y - 40 + Math.sin(a) * 9 - 1, 3, 3, c); } R(x, y - 30, 1, 30, INK); for (let i = 0; i < 6; i++) { R(x - i, y - 6 + i, 1, 1, INK); R(x + i, y - 6 + i, 1, 1, INK); } R(x - 3, y - 46, 7, 12, INK); R(x - 2, y - 45, 5, 10, lit ? screen : "#3D3D48"); if (lit && Math.floor(t * 2) % 2) R(x + 1, y - 44, 1, 1, RED); };
/** Small flags on a string along the ceiling, swaying. */
const bunting = (R: Pen, w: number, t: number, n: number) => { for (let x = 0; x < w; x++) R(x, 3 + Math.round(Math.sin((x / w) * Math.PI) * 5), 1, 1, INK); for (let i = 0; i < Math.floor(w / 11); i++) { const x = 4 + i * 11, y = 4 + Math.round(Math.sin((x / w) * Math.PI) * 5), dx = Math.round(Math.sin(t * 1.7 + i * 0.8) * 0.8); for (let j = 0; j < 7; j++) R(x + Math.floor(j / 2) + (j > 3 ? dx : 0), y + j, 7 - 2 * Math.floor(j / 2), 1, [BLUE, PAPER, RED, YELLOW, PINK][(i + n * 2) % 5]); } };
/** Hearts rising from one place. */
const love = ({ R, t, fade }: Room, x: number, y: number, n: number, high: number, much: number) => { for (let i = 0; i < n; i++) { if (i / n > much) break; const u = (t * 0.32 + i / n) % 1; fade(Math.sin(u * Math.PI)); heart(R, x + Math.sin(u * 7 + i * 2) * 7, y - u * high, [RED, PINK, "#FFFFFF", YELLOW][i % 4]); } fade(1); };
const talk = (t: number, n = 0) => ({ talk: ([1, 0, 2, 1] as const)[Math.floor(t * 5 + n) % 4], blink: (t + n * 0.9) % 3.1 < 0.13 });
/** A video in a frame. */
const video = (R: Pen, x: number, y: number, w: number, h: number, who: number, wall: string, t: number, lit: number, dx = 0) => { R(x - 2, y - 2, w + 4, h + 4, INK); R(x, y, w, h, "#2A2A33"); if (lit <= 0) return; const I = within(R, x, y, x + w, y + Math.round(h * lit)); I(x, y, w, h, wall); portrait(I, x + Math.floor(w / 2) + dx, y + Math.max(3, Math.round(h * 0.16)), CREATORS[who], talk(t, who)); };

/** A page is written at a desk, folded, and flies out of the window. */
const paper = (title: string, wall = "#6F8BF2", line = "#5F7CE8"): Set => ({
      wall, line, floor: "#C98B5F", stop: 0.2, hold: (k) => (k > 0.36 && k < 0.7 ? { hold: "wave", up: Math.sin(k * 40) } : {}),
      draw: ({ R, k, t, w, g, c }) => {
        window_(R, w - 32, g - 78, 25, 30); plant(R, w - 14, g); ledge(R, 4, g - 60, 28); [0, 5, 1, 6].forEach((n, i) => tiny(R, n, i, 6 + i * 6.5, g - 60)); table(R, c - 18, g, 46, 14); R(c - 10, g - 16, 26, 2, "#3D3D48"); R(c - 8, g - 32, 22, 16, INK); R(c - 7, g - 31, 20, 14, "#BFD0FF"); tiny(R, 1, 3, c + 18, g - 14);
        const rise = on(k, 0.14, 0.32), write = on(k, 0.28, 0.46), fold = ramp(k, 0.5, 0.58), fly = inOut(ramp(k, 0.58, 0.84)), bob = Math.round(Math.sin(t * 2) * 1);
        if (fold < 1 && rise > 0) { const H = Math.round(44 * rise * (1 - fold * 0.7)), x = Math.round(c - 15), y = g - 36 - H + bob; R(x - 1, y - 1, 32, H + 2, INK); R(x, y, 30, H, "#FFFFFF"); if (H > 14) { word(R, title, x + 5, y + 4, 1, RED); R(x, y, 30, 2, YELLOW); } for (let i = 0; i < 4; i++) if (H > 18 + i * 6) R(x + 4, y + 13 + i * 5, clamp(write * 4 - i) * [22, 17, 21, 12][i], 2, "#A89F8E"); if (H > 40 && write > 0.9) tick(R, x + 17, y + 31); }
        else if (fold >= 1) { const x = mix(c - 8, w + 14, fly), y = g - 62 + bob - Math.sin(fly * Math.PI) * 14; for (let i = 0; i < 9; i++) R(x + i, y + Math.abs(4 - i * 0.5), 10 - i, 1, i % 2 ? "#FFFFFF" : "#DDE4F6"); for (let i = 0; i < 7; i++) { R(x - 2 + i * 2.4, y + i * 0.7, 9 - i, 2, "#FFFFFF"); R(x - 1 + i * 2.2, y + 4 + (6 - i) * 0.5, 8 - i, 1, "#BFC8E4"); } for (let i = 1; i < 6; i++) if (fly > 0.04 * i) R(x - 5 - i * 6, y + 3 + Math.sin(i + fly * 9) * 2, 3, 1, "#FFFFFF"); }
      } });

const ROOMS: Record<Who, Set[]> = {
  creators: [
    { // Apply
      wall: "#FFB9D4", line: "#FFA6C8", floor: "#C98B5F", stop: 0.25, hold: () => ({ hold: "phone" }),
      draw: ({ R, put, k, t, g, c }) => {
        window_(R, 8, g - 78, 22, 26); ledge(R, 5, g - 34, 28); put(product(7, 0), 18, g - 34); rug(R, Math.round(c - 40), g - 1, 44, RED);
        const x = Math.round(c - 4), y = g - 82, n = Math.round(on(k, 0.3, 0.55) * 60), sent = on(k, 0.6, 0.66); R(x + 2, y - 2, 36, 76, INK); R(x, y, 40, 72, INK); R(x + 3, y + 2, 34, 68, PAPER); R(x + 3, y + 2, 34, 13, YELLOW); R(x + 14, y - 1, 12, 2, "#3D3D48"); word(R, "APPLY", x + 10, y + 7, 1, INK);
        for (let i = 0; i < 3; i++) { R(x + 7, y + 20 + i * 11, 26, 7, "#E3E1D9"); R(x + 7, y + 20 + i * 11, clamp(n - i * 20, 0, 20) * 1.3, 7, [PINK, "#93A6EC", "#F6DC7C"][i]); }
        R(x + 7, y + 54 + (sent > 0 && sent < 1 ? 1 : 0), 26, 11, sent > 0 ? GREEN : RED); if (sent > 0) tick(R, x + 14, y + 54); else word(R, "SEND", x + 12, y + 57, 1, "#FFFFFF");
        if (k > 0.55 && sent < 1) { const u = on(k, 0.5, 0.6), X = x + mix(40, 22, u), Y = y + mix(80, 61, u); for (let i = 0; i < 7; i++) { R(X, Y + i, i + 1, 1, INK); } R(X + 2, Y + 6, 2, 4, INK); }
        if (sent > 0) for (let i = 0; i < 8; i++) { const u = (t * 0.6 + i / 8) % 1, a = (i / 8) * 6.28; R(x + 20 + Math.cos(a) * u * 26, y + 58 + Math.sin(a) * u * 20, 2, 2, [PINK, BLUE, YELLOW, RED][i % 4]); }
      } },
    { // Get the product
      mid: 0.46, wall: "#FFDD6B", line: "#F5CF4C", floor: "#B97A4E", stop: 0.3, hold: (k) => (k < 0.34 ? {} : k < 0.64 ? { hold: "up" } : { hold: "product", up: 1 }),
      draw: (r) => {
        const { R, put, k, t, w, g, c } = r, open = on(k, 0.14, 0.26), dx = w - 34; R(dx - 3, g - 62, 30, 62, PAPER); R(dx, g - 59, 24, 59, "#BFD3FF"); R(dx, g - 16, 24, 16, "#8FCB9B"); disc(R, dx + 17, g - 48, 4, "#FFF6CF");
        if (open > 0) { person(R, dx + 8, g - 1, { skin: "#8A5638", hair: RED, top: BLUE, legs: "#2A3F8F" }, { dir: -1, hold: "wave", up: Math.sin(t * 7) }); } const d = Math.round(24 * (1 - open * 0.82)); R(dx, g - 59, d, 59, RED); R(dx + 2, g - 55, Math.max(0, d - 4), 20, "#F57F5E"); R(dx + Math.max(1, d - 4), g - 28, 2, 3, YELLOW);
        ledge(R, 4, g - 58, 30); put(product(0, 2), 14, g - 58); tiny(R, 6, 3, 26, g - 58); rug(R, Math.round(c - 24), g - 1, 48, BLUE);
        const fall = ramp(k, 0.2, 0.33), drop = fall * fall, lid = on(k, 0.4, 0.46), up = on(k, 0.44, 0.58), x = Math.round(c - 15), b = Math.round(mix(-6, g, drop)), gone = k > 0.82 ? 1 : 0; if (fall > 0) {
          if (lid > 0) { R(x, b - 24, 30, 3, "#8A5E2C"); if (!gone) { if (up > 0.5) { for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.28 + t * 0.5; R(c + Math.cos(a) * 21, b - 44 + Math.sin(a) * 21, 2, 2, [PINK, RED, "#FFFFFF", BLUE][i % 4]); } } put(product(HERO, 2), c, b - 4 - up * 26 + (up === 1 ? Math.round(Math.sin(t * 3)) : 0)); } }
          R(x, b - 22, 30, 22, "#D6A362"); R(x, b - 22, 30, 2, "#E3B678"); R(x + 26, b - 20, 4, 20, "#BD8846"); R(x + 4, b - 12, 11, 7, PAPER); R(x + 6, b - 10, 7, 1, INK); R(x + 6, b - 8, 4, 1, "#8A8A82"); const f = Math.round(lid * 9); if (lid > 0) for (let i = 0; i < f; i++) { R(x - i, b - 23 - i * 0.6, 2, 2, "#E3B678"); R(x + 28 + i, b - 23 - i * 0.6, 2, 2, "#E3B678"); } else { R(x, b - 25, 30, 4, "#E3B678"); R(x + 12, b - 25, 6, 9, RED); } }
      } },
    { // Film it
      wall: "#F57F5E", line: "#E86C4B", floor: "#7F3A28", stop: 0.44, hold: (k) => ({ hold: "product", up: k > 0.4 ? 0.8 + Math.sin(k * 60) * 0.2 : 0.4 }),
      draw: (r) => {
        const { R, k, t, w, g, c } = r, lit = k > 0.3; R(c - 34, g - 78, 60, 2, INK); R(c - 32, g - 76, 56, 70, "#FFE9D6"); R(c - 32, g - 6, 56, 6, "#FFDCC0"); R(c - 32, g - 6, 56, 1, "#FFD0AC"); R(c - 34, g - 80, 2, 80, INK); R(c + 25, g - 80, 2, 80, INK);
        if (w > 112) { ledge(R, 1, g - 58, 22); tiny(R, 3, 1, 5, g - 58); tiny(R, 5, 0, 14, g - 58); } R(6, g - 14, 16, 14, BLUE); R(6, g - 14, 16, 1, "#8199FB"); tiny(R, 2, 2, 11, g - 14);
        if (lit) { R(c - 28, g - 72, 21, 9, INK); if (Math.floor(t * 1.6) % 2) R(c - 26, g - 69, 3, 3, RED); word(R, "REC", c - 21, g - 70, 1, PAPER); } if (w > 96) { R(w - 9, g - 70, 1, 70, INK); R(w - 20, g - 80, 14, 12, INK); R(w - 21, g - 78, 2, 8, lit ? "#FFF6CF" : "#77776F"); }
      },
      front: (r) => { const { R, k, t, g, c, w } = r, much = ramp(k, 0.4, 0.95); ring(R, Math.min(w - 20, c + 38), g + 4, k > 0.3, t); if (much > 0) love(r, c + 12, g - 34, 14, 48, much); } },
  ],
  brands: [
    { // Tell us about your brand
      wall: "#6F8BF2", line: "#5F7CE8", floor: "#C98B5F", stop: 0.2, hold: (k) => ({ hold: "product", up: k > 0.1 ? 1 : 0.3 }),
      draw: ({ R, put, fade, k, t, w, g, c }) => {
        ledge(R, 3, g - 54, 25); put(product(1, 2), 14, g - 54);
        const x = Math.round(Math.min(c - 16, w - 64)), y = g - 70, scan = ramp(k, 0.3, 0.62), z = Math.round(scan * 42); table(R, x - 4, g, 66, 15); R(x + 24, g - 22, 10, 7, "#3D3D48"); R(x + 18, g - 17, 22, 2, "#3D3D48"); R(x, y, 58, 50, INK); R(x + 2, y + 2, 54, 46, PAPER); R(x + 2, y + 2, 54, 6, "#D6CFC0"); [RED, YELLOW, GREEN].forEach((q, i) => R(x + 4 + i * 4, y + 4, 2, 2, q)); R(x + 20, y + 4, 30, 2, PAPER);
        R(x + 4, y + 10, 24, 36, PINK); put(product(HERO, 0), x + 16, y + 45); word(R, "BRAND", x + 31, y + 12, 1, INK); R(x + 31, y + 20, 21, 2, "#A89F8E"); R(x + 31, y + 24, 16, 2, "#A89F8E"); R(x + 31, y + 30, 20, 6, RED); for (let i = 0; i < 3; i++) R(x + 31 + i * 7, y + 39, 6, 7, [BLUE, YELLOW, PINK][i]);
        if (scan > 0 && scan < 1) { fade(0.28); R(x + 2, y + 8, 54, z - 4 > 0 ? z - 4 : 0, YELLOW); fade(1); R(x - 2, y + 4 + z, 62, 2, YELLOW); }
        // What we learn from it comes off the screen.
        [BLUE, YELLOW, PINK, RED].forEach((q, i) => { const u = on(k, 0.4 + i * 0.07, 0.55 + i * 0.07); if (u <= 0) return; const X = mix(x + 30, x + 1 + i * 15, u), Y = mix(y + 30, y - 15, u) + Math.round(Math.sin(t * 2 + i) * u); R(X, Y, 12, 12, INK); R(X + 1, Y + 1, 10, 10, q); tiny(R, [0, 5, 4, 6][i], (i + 2) % 4, X + [4, 4, 5, 4][i], Y + 10); });
      } },
    { // Say yes to the plan
      wall: "#FFDD6B", line: "#F5CF4C", floor: "#B97A4E", stop: 0.17, hold: (k) => (k > 0.32 && k < 0.72 ? { hold: "wave", up: Math.sin(k * 50) } : {}),
      draw: ({ R, put, k, w, g, c }) => {
        const x = Math.round(Math.max(26, c - 30)), W = Math.min(76, w - x - 5), y = g - 80, n = Math.floor((W - 8) / 3); R(x + 6, y + 58, 2, 22, DARK); R(x + W - 8, y + 58, 2, 22, DARK); R(x, y, W, 60, DARK); R(x + 2, y + 2, W - 4, 56, "#FFFDF6"); word(R, "PLAN", x + 6, y + 6, 1, INK); R(x + 24, y + 8, W - 32, 1, "#D6CFC0");
        for (let i = 0; i < 3; i++) { const u = on(k, 0.1 + i * 0.07, 0.2 + i * 0.07), X = x + 4 + i * n, Y = y + 15 - Math.round((1 - u) * 10); if (u <= 0) continue; R(X, Y, n - 2, 31, [PINK, "#8199FB", "#F57F5E"][i]); R(X, Y, n - 2, 1, "#FFFFFF"); put(product([0, 2, 10][i], [0, 3, 1][i]), X + (n - 2) / 2, Y + 31); const s = on(k, 0.4 + i * 0.08, 0.45 + i * 0.08); if (s > 0) tick(R, X + n - 12, Y - 2 - Math.round((1 - s) * 8)); }
        R(x + 5, y + 50, W - 10, 4, "#E3E1D9"); R(x + 5, y + 50, (W - 10) * on(k, 0.25, 0.6), 4, RED);
        const yes = on(k, 0.66, 0.7); if (yes > 0) { const z = yes < 1 ? 3 : 2, X = x + W / 2 - 6 * z, Y = y + 44; R(X - 4, Y - 4, 12 * z + 7, 5 * z + 8, GREEN); R(X - 2, Y - 2, 12 * z + 3, 5 * z + 4, "#FFFFFF"); word(R, "YES", X, Y, z, GREEN); }
        plant(R, 5, g); if (w > 112) tiny(R, 1, 3, 3, g - 58); window_(R, 5, g - 76, 14, 18, "#FFE9B8", "#FFD27A");
      } },
    { // Go live
      wall: "#7FA0F5", line: "#7FA0F5", floor: "#4A4A56", plain: true, stop: 0.3, hold: (k) => (k > 0.44 ? { hold: "up" } : {}),
      draw: (r) => {
        const { R, put, fade, k, t, w, g } = r; for (let i = 0; i < w / 11; i++) { const h = 22 + Math.round(hit(i * 3 + 1) * 30); R(i * 11, g - h - 6, 10, h, "#6C8BE6"); for (let j = 3; j < h - 4; j += 5) if (hit(i * 7 + j) > 0.45) R(i * 11 + 2 + (j % 2) * 4, g - h - 6 + j, 2, 2, "#A9BDF0"); } for (let i = 0; i < 3; i++) { const X = ((t * 2.4 + i * 47) % (w + 40)) - 26, Y = g - 96 + i * 9; R(X, Y, 20, 4, "#FFFFFF"); R(X + 4, Y - 3, 10, 3, "#FFFFFF"); }
        R(0, g - 6, w, 6, "#E6DFD0"); R(0, g - 6, w, 1, "#CFC6B4"); const BW = Math.round(clamp(w - 35, 56, 80)), x = Math.round((w - BW - 27) / 2), y = g - 80, live = ramp(k, 0.22, 0.36); R(x + 12, y + 44, 4, 30, INK); R(x + BW - 14, y + 44, 4, 30, INK); R(x, y, BW, 48, INK); R(x + 2, y + 2, BW - 4, 44, "#2A2A33");
        if (live > 0) { const I = within(R, x + 2, y + 2, x + BW - 2, y + 46); I(x, y, BW, 48, PINK); for (let i = 0; i < 5; i++) I(x + 42 + i * 9, y, 4, 48, "#FFB9D4"); portrait(I, x + 20, y + 7, CREATORS[1], talk(t)); put(product(HERO, 3), x + 46, y + 45 + Math.round(Math.sin(t * 2.4))); if (BW > 70) word(R, "NEW", x + 61, y + 7, 1, RED); if (live < 1) for (let j = 0; j < 11; j++) for (let i = 0; i * 4 < BW - 4; i++) if (hit(i * 3.7 + j * 17.3) > live) R(x + 2 + i * 4, y + 2 + j * 4, Math.min(4, BW - 4 - i * 4), 4, "#2A2A33"); }
        // The one that loses money is switched off.
        { const X = x + BW + 7; R(X + 8, g - 12, 4, 9, INK); video(R, X, g - 44, 20, 30, 3, YELLOW, t, on(k, 0.3, 0.38)); const off = on(k, 0.6, 0.68); if (off > 0) { fade(off * 0.85); R(X, g - 44, 20, 30, "#2A2A33"); fade(off); for (let j = 0; j < 10; j++) { R(X + 5 + j, g - 34 + j, 2, 1, "#A9A9B4"); R(X + 14 - j, g - 34 + j, 2, 1, "#A9A9B4"); } fade(1); } }
      },
      front: (r) => { const { R, k, t, w, g } = r; for (let i = 0; i < 5; i++) { const u = on(k, 0.5 + i * 0.06, 0.8 + i * 0.05); if (u <= 0) continue; const to = w * (0.46 + i * 0.12), x = mix(w + 8, to, u); person(R, x, g + 3 + (i % 2) * 3, LOOKS[[0, 1, 5, 6, 2][i]], { dir: u < 1 ? -1 : i % 2 ? 1 : -1, walk: u < 1 ? x * 0.35 : undefined, hold: "bag", blink: (t + i) % 3 < 0.12 }); } const much = ramp(k, 0.5, 1); if (much > 0) love(r, w * 0.5, g - 30, 6, 26, much); } },
  ],
  agencies: [
    paper("BRIEF"),
    { // Creators film it
      mid: 0.46, wall: "#FFB9D4", line: "#FFA6C8", floor: "#B97A4E", stop: 0.1, hold: () => ({}),
      draw: (r) => {
        const { R, k, t, w, g } = r, n = w > 104 ? 3 : 2, cw = (w - 18) / n; for (let i = 0; i < n; i++) { const a = 0.12 + i * 0.16, lit = k > a, x = 14 + i * cw; R(x, g - 78, cw - 3, 75, lit ? ["#FFDD6B", "#8199FB", "#F57F5E"][i] : "#B98AA0"); R(x, g - 78, cw - 3, 2, INK); R(x, g - 4, cw - 3, 4, lit ? "#FFF1E2" : "#9A7486"); const X = x + cw / 2 - 13;
          person(R, X, g - 2, LOOKS[[0, 1, 2][i]], { hold: "product", up: lit ? 0.6 + Math.sin(t * 2.4 + i * 2) * 0.4 : 0.2, blink: (t + i) % 3 < 0.12 }); if (lit) { R(x + 3, g - 74, 15, 8, INK); word(R, "REC", x + 5, g - 72.5, 1, Math.floor(t * 1.6 + i) % 2 ? "#FF8A70" : PAPER); love(r, X + 14, g - 32, 5, 36, ramp(k, a, a + 0.3)); } }
      },
      front: ({ R, k, t, w, g }) => { const n = w > 104 ? 3 : 2, cw = (w - 18) / n; for (let i = 0; i < n; i++) { const x = 14 + i * cw + cw - 8, lit = k > 0.12 + i * 0.16; R(x, g - 20, 1, 24, INK); for (let j = 0; j < 4; j++) { R(x - j, g + j, 1, 1, INK); R(x + j, g + j, 1, 1, INK); } R(x - 2, g - 30, 5, 10, INK); R(x - 1, g - 29, 3, 8, lit ? "#BFD0FF" : "#55554F"); if (lit && Math.floor(t * 2) % 2) R(x, g - 28, 1, 1, RED); } } },
    { // Use the videos
      wall: "#F57F5E", line: "#E86C4B", floor: "#7F3A28", stop: 0.46, hold: (k) => (k > 0.5 ? { hold: "up" } : {}),
      draw: (r) => {
        const { R, k, t, w, g, c } = r, W = Math.min(28, Math.floor((w - 24) / 3)), gap = Math.floor((w - W * 3) / 4); for (let i = 0; i < 3; i++) { const x = gap + i * (W + gap), y = g - 82 + (i === 1 ? -4 : 0), u = on(k, 0.14 + i * 0.1, 0.26 + i * 0.1); R(x + W / 2 - 1, 0, 1, y, "#B8533A"); video(R, x, y, W, 44, [0, 3, 4][i], [PINK, YELLOW, "#C9B9F2"][i], t, u); if (u >= 1) { R(x + 2, y + 41, W - 4, 1, "#FFFFFF"); R(x + 2, y + 41, (W - 4) * ((t * 0.12 + i * 0.3) % 1), 1, RED); } const s = on(k, 0.5 + i * 0.07, 0.56 + i * 0.07); if (s > 0) tick(R, x + W - 7, y - 5 - Math.round((1 - s) * 8)); }
        R(c - 30, g - 5, 60, 5, "#A34C35"); R(c - 30, g - 5, 60, 1, "#C9694F"); const much = ramp(k, 0.55, 1); if (much > 0) { love(r, c - 22, g - 8, 5, 24, much); love(r, c + 16, g - 10, 5, 24, much); }
      } },
  ],
};
/** You ship: the product goes into a box, the box is closed, and the courier at the door takes it. */
const packing: Set = {
  mid: 0.42, wall: "#F57F5E", line: "#E86C4B", floor: "#7F3A28", stop: 0.08, hold: (k) => (k < 0.3 ? { hold: "product", up: 0.4 } : k > 0.72 ? { hold: "wave", up: Math.sin(k * 60) } : {}),
  draw: ({ R, put, k, t, w, g, c }) => {
    const dx = w - 32, open = on(k, 0.5, 0.6), away = inOut(ramp(k, 0.62, 0.74)), lid = on(k, 0.44, 0.52), drop = inOut(ramp(k, 0.24, 0.42)), gone = k > 0.76; R(dx - 3, g - 62, 30, 62, PAPER); R(dx, g - 59, 24, 59, "#BFD3FF"); R(dx, g - 16, 24, 16, "#8FCB9B"); disc(R, dx + 17, g - 48, 4, "#FFF6CF");
    if (open > 0.3) person(R, dx + (gone ? 4 + on(k, 0.82, 1) * 26 : 7), g - 1, { skin: "#C98B5F", hair: BLUE, top: "#3B5BD9", legs: "#2A3F8F" }, { dir: gone ? 1 : -1, hold: gone ? "parcel" : "wave", up: Math.sin(t * 7), walk: gone && k < 0.99 ? k * 70 : undefined }); R(dx + 24, g - 62, w, 62, "#F57F5E"); R(dx + 24, g - 62, 3, 62, PAPER); const d = Math.round(24 * (1 - open * 0.82)); R(dx, g - 59, d, 59, YELLOW); R(dx + 2, g - 55, Math.max(0, d - 4), 20, "#FFE072"); R(dx + Math.max(1, d - 4), g - 28, 2, 3, INK);
    parcel(R, 22, g); parcel(R, 11, g); parcel(R, 16, g - 9); ledge(R, 4, g - 60, 30); [0, 5, 1, 4].forEach((n, i) => tiny(R, n, 2, 6 + i * 7, g - 60)); R(c - 12, g - 84, 30, 12, INK); word(R, "SOLD", c - 7, g - 80.5, 1, k > 0.14 ? YELLOW : "#55554F"); if (k > 0.14 && Math.floor(t * 2) % 2) R(c + 12, g - 79, 3, 3, RED);
    if (!gone) { const x = Math.round(mix(c - 15, dx - 4, away)), b = g; if (lid < 1) { R(x, b - 24, 30, 3, "#8A5E2C"); put(product(HERO, 2), x + 15, Math.round(mix(b - 34, b - 1, drop))); } R(x, b - 22, 30, 22, "#D6A362"); R(x, b - 22, 30, 2, "#E3B678"); R(x + 26, b - 20, 4, 20, "#BD8846"); R(x + 4, b - 12, 11, 7, PAPER); R(x + 6, b - 10, 7, 1, INK); R(x + 6, b - 8, 4, 1, "#8A8A82"); if (lid > 0.5) { R(x, b - 25, 30, 4, "#E3B678"); R(x + 12, b - 25, 6, 9, RED); } else for (let i = 0; i < 8; i++) { R(x - i, b - 23 - i * 0.6, 2, 2, "#E3B678"); R(x + 28 + i, b - 23 - i * 0.6, 2, 2, "#E3B678"); } }
  } };
export type RoomSet = Who | Topic;
const SETS: Record<RoomSet, Set[]> = { ...ROOMS, ugc: ROOMS.agencies, retail: [ROOMS.brands[0], paper("SHEET", "#FFB9D4", "#FFA6C8"), packing] };
const VISITOR: Record<RoomSet, number> = { creators: 0, brands: 4, agencies: 3, ugc: 6, retail: 4 };

/** One of the three rooms of "How it works". The lights come on as its step begins, and someone walks through from the room before. */
export const room = (who: RoomSet, n: number) => (): Scene => {
  const set = SETS[who][n], cv = sheet(1, 1); let light = n ? 0 : 1, seen = NaN, dir = 1, step = 0, still0 = 1;
  return ({ ctx, w, h, t: raw, dt, pal, mouse, still }) => {
    const t = Math.max(0, raw), s = Math.max(2, Math.min(Math.floor(w / 92), Math.round(h / 96))), gw = Math.ceil(w / s), gh = Math.ceil(h / s), g = gh - 11, c = Math.round(gw * (set.mid ?? 0.54)); if (cv.width !== gw || cv.height !== gh) { cv.width = gw; cv.height = gh; }
    const x = cv.getContext("2d")!, R = pen(x), k = still ? 1 : steps.k[n], on_ = still || !n || k > 0.015; light = still ? 1 : clamp(light + (on_ ? dt / 0.35 : -dt / 0.3)); x.globalAlpha = 1; x.imageSmoothingEnabled = false;
    const r: Room = { R, k, t, w: gw, g, c, fade: (a) => { x.globalAlpha = clamp(a); }, put: (o, cx, bottom) => x.drawImage(o.img, Math.round(cx - o.w / 2), Math.round(bottom - o.h)) };
    R(0, 0, gw, gh, set.wall); if (!set.plain) { for (let i = 4; i < gw; i += 9) R(i, 0, 2, g, set.line); R(0, g - 4, gw, 4, PAPER); R(0, g - 4, gw, 1, "#D6CFC0"); bunting(R, gw, t, n); }
    set.draw(r); x.globalAlpha = 1; if (!set.plain) { R(0, g, gw, gh - g, set.floor); R(0, g, gw, 1, blend(set.floor, "#FFFFFF", 0.3)); for (let i = 6; i < gw; i += 21) R(i, g + 1, 1, gh - g, blend(set.floor, "#2A1420", 0.18)); R(0, g + 5, gw, 1, blend(set.floor, "#2A1420", 0.18)); } else { R(0, g, gw, gh - g, set.floor); for (let i = 3; i < gw; i += 18) R(i, g + 6, 9, 1, "#F2E7C4"); }
    // Things standing on the floor are drawn again over it.
    if (!set.plain) { const keep = within(R, 0, g, gw, gh); rug(keep, c - 24, g - 1, n === 0 ? 40 : 48, n === 1 ? BLUE : n ? YELLOW : RED); }
    // The visitor: in from the left, a stop at the thing to do, and on to the next room.
    const from = n === 0 ? 0.06 : -0.06, last = n === 2, at = k < 0.3 ? mix(from, set.stop, inOut(k / 0.3)) : last || k < 0.74 ? set.stop : mix(set.stop, 1.04, inOut((k - 0.74) / 0.26)), px = at * gw; if (!Number.isNaN(seen) && Math.abs(px - seen) > 0.04) { dir = px > seen ? 1 : -1; step += Math.abs(px - seen) * 0.42; still0 = 0; } else still0 += dt; seen = px;
    if (on_ && px > -12 && px < gw) person(R, px, g + 4, LOOKS[VISITOR[who]], { ...set.hold(k), dir: still0 < 0.25 ? dir : 1, walk: still0 < 0.12 ? step : undefined, blink: t % 3.3 < 0.12 });
    set.front?.(r); x.globalAlpha = 1;
    // Lights off: the room waits in the dark, in the colour of the page.
    if (light < 1) { const f = light > 0.2 && light < 0.5 ? 0.35 : light; x.globalAlpha = (pal.light ? 0.84 : 0.88) * (1 - f); R(0, 0, gw, gh, pal.light ? "#E9E7DF" : "#101012"); x.globalAlpha = 1; }
    if (mouse && light === 1) { const mx = Math.floor(mouse.x / s), my = Math.floor(mouse.y / s); x.globalAlpha = 0.85; heart(R, mx - 3, my - 9 + Math.round(Math.sin(t * 5)), "#FFFFFF"); x.globalAlpha = 1; }
    ctx.imageSmoothingEnabled = false; ctx.drawImage(cv, 0, h - gh * s, gw * s, gh * s);
  };
};
