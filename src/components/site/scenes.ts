"use client";
import { ICON, bitsAt, clamp, dots, ease, inOut, mark, mix, ramp, rng, type, type Frame, type Pal, type Scene } from "./engine";
import type { CaseId, Hue } from "./copy";

const four = (p: Pal) => [p.blue, p.yellow, p.pink, p.red];
const hit = (seed: number) => { const x = Math.sin(seed * 127.1) * 43758.5453; return x - Math.floor(x); };

/* ------------------------------------------------------------------ dotted paper */

/** Small dots on a 16px grid that swell and colour near the pointer. */
export function dotField(): Scene {
  const G = 16; let mx = -999, my = -999, on = 0;
  return ({ ctx, w, h, pal, mouse, dt }) => {
    on = mix(on, mouse ? 1 : 0, Math.min(1, dt * 6));
    if (mouse) { mx = mx < -900 ? mouse.x : mix(mx, mouse.x, Math.min(1, dt * 12)); my = my < -900 ? mouse.y : mix(my, mouse.y, Math.min(1, dt * 12)); }
    ctx.fillStyle = pal.light ? "#D9DAD1" : "#2C2C2A";
    const R = 120, c0 = Math.floor((mx - R) / G), c1 = Math.ceil((mx + R) / G), r0 = Math.floor((my - R) / G), r1 = Math.ceil((my + R) / G);
    for (let y = G / 2; y < h; y += G) for (let x = G / 2; x < w; x += G) ctx.fillRect(x, y, 1.5, 1.5);
    if (on < 0.02) return;
    const cs = four(pal);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const x = c * G + G / 2, y = r * G + G / 2; if (x < 0 || y < 0 || x > w || y > h) continue;
      const k = (1 - Math.hypot(x - mx, y - my) / R) * on; if (k <= 0) continue;
      const s = 1.5 + k * 4.5, tint = hit(r * 91 + c * 17);
      ctx.globalAlpha = k; ctx.fillStyle = tint > 0.86 ? cs[Math.floor(tint * 997) % 4] : pal.mid;
      ctx.fillRect(x + 0.75 - s / 2, y + 0.75 - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  };
}

/* ------------------------------------------------------------------ the shelf: products arrive, sell and are replaced */

/** `#` the pack, `o` its label. */
export const PACKS: string[][] = [
  ["..#..", "..#..", ".ooo.", "#####", "#####", "#ooo#", "#ooo#", "#####", "#####", "#####"],
  [".ooooo.", ".ooooo.", "#######", "#######", "#ooooo#", "#######"],
  ["######", "#oooo#", "######", "######", "##oo##", "##oo##", "######", "######", "######"],
  ["####", "####", "#oo#", "#oo#", "####", "####", "####", ".oo.", ".oo."],
  [".ooo.", "#####", "#####", "ooooo", "ooooo", "#####", "#####", ".ooo."],
  ["#######", "ooooooo", "#######", "##ooo##", "##ooo##", "##ooo##", "#######", "#######"],
  ["..oo..", "..oo..", ".####.", "######", "##oo##", "##oo##", "######", ".####."],
];
/** The label colour that reads on each pack, in the order blue, yellow, pink, red. */
export const LABEL = ["#C3CEF8", "#0C0C0C", "#0C0C0C", "#FFD0BF"];
/** The same on a dark page, where a black lid would disappear. */
export const labelOn = (pal: Pal, hue: number) => (pal.light ? LABEL[hue] : ["#C3CEF8", "#FFF3C2", "#FFE6EF", "#FFD0BF"][hue]);
export function shelf(): Scene {
  type Slot = { pack: number; hue: number; born: number; gone: number }; let key = "", slots: Slot[] = [], next = 2.6, n = 7; const r = rng(23);
  const fresh = (born: number): Slot => ({ pack: Math.floor(r() * PACKS.length), hue: Math.floor(r() * 4), born, gone: 0 });
  return ({ ctx, w, h, t, pal, mouse, still }) => {
    const s = w < 420 ? 5 : w < 560 ? 6 : 8, rows = Math.max(1, Math.round(h / (s * 15))), rh = h / rows, cols = Math.max(4, Math.floor(w / (s * 10.5))), cw = w / cols, cs = four(pal);
    if (key !== `${rows}x${cols}`) { key = `${rows}x${cols}`; slots = Array.from({ length: rows * cols }, (_, i) => fresh(still ? -9 : t + 0.15 + (i % cols) * 0.05 + (rows - 1 - Math.floor(i / cols)) * 0.22 + r() * 0.12)); next = t + 2.8; }
    if (!still && t > next) { n = (n * 5 + 3) % slots.length; const q = slots[n]; if (!q.gone && t - q.born > 1.4) q.gone = t; next = t + 0.5 + r() * 0.6; }
    for (let j = 0; j < rows; j++) {
      const y = Math.round((j + 1) * rh) - s * 2.6;
      ctx.fillStyle = pal.fg; ctx.fillRect(0, y, w, 2);
      for (let i = 0; i < cols; i++) {
        const q = slots[j * cols + i], P = PACKS[q.pack], x0 = Math.round((i + 0.5) * cw - (P[0].length * s) / 2), out = q.gone ? (t - q.gone) / 0.7 : 0;
        if (out >= 1) { slots[j * cols + i] = fresh(t + 0.25); continue; }
        // The price tag under it: lit for a moment when it sells.
        const tx = Math.round((i + 0.5) * cw - s * 1.6); ctx.fillStyle = q.gone ? cs[q.hue] : pal.faint; ctx.fillRect(tx, y + 5, s * 3.2, s * 1.2);
        const k = still ? 1 : clamp((t - q.born) / 0.3); if (k <= 0) continue;
        const over = mouse && Math.abs(mouse.x - (i + 0.5) * cw) < cw / 2 && mouse.y < y && mouse.y > y - rh ? 5 : 0, y0 = Math.round(y - P.length * s - (1 - ease(k)) * 26 - over);
        for (let b = 0; b < P.length; b++) for (let a = 0; a < P[b].length; a++) {
          const c = P[b][a]; if (c === ".") continue; const z = hit(b * 11 + a * 5 + i), go = clamp(out * 1.7 - z * 0.7); if (go >= 1) continue;
          // Sold: it leaves upwards, square by square.
          ctx.globalAlpha = k * (1 - go); ctx.fillStyle = c === "#" ? cs[q.hue] : labelOn(pal, q.hue); ctx.fillRect(x0 + a * s + (z - 0.5) * go * 26, y0 + b * s - go * go * 44, s + 0.3, s + 0.3);
        }
        ctx.globalAlpha = 1;
      }
    }
  };
}

/* ------------------------------------------------------------------ features: a campaign from goal to live */

const W0 = 604, H0 = 624;
type Node = { x: number; y: number; icon: keyof typeof ICON; name: string; c: "blue" | "yellow" | "pink" | "red"; at: number };
const NODES: Node[] = [
  { x: 302, y: 298, icon: "bag", name: "ORDERS", c: "blue", at: 6.2 }, { x: 466, y: 358, icon: "box", name: "STOCK", c: "pink", at: 6.9 },
  { x: 466, y: 490, icon: "image", name: "ADS", c: "yellow", at: 8.2 }, { x: 302, y: 548, icon: "chart", name: "REPORT", c: "red", at: 14.1 },
  { x: 138, y: 490, icon: "star", name: "REVIEWS", c: "blue", at: 7.5 }, { x: 138, y: 358, icon: "horn", name: "META", c: "red", at: 9.0 },
];
const PLAN = ["Read orders and stock", "Pick who should see it", "Make six ads", "Put them on Meta"];
const GOAL = "Sell Peony Duo before it runs out";

function corePicture({ ctx, pal, font }: Frame, t: number) {
  const m = (px: number, b = 500) => `${b} ${px}px ${font.mono}`, cx = 302, cy = 424, up = inOut(ramp(t, 2.9, 3.5));
  const edge = pal.light ? "#CBCCC3" : "#3A3A35", off = pal.light ? "#E9EAE2" : "#1A1A18", done = t > 13.9, paused = t > 9.6 && t < 12.5;
  // The box the goal is typed into; it rises to the top once it is sent.
  const iy = mix(258, 34, up), chars = Math.floor(clamp((t - 0.5) / 1.8) * GOAL.length);
  if (up < 0.3) type(ctx, "GOAL", 40, iy - 12, m(9), pal.blue, 0.5);
  ctx.fillStyle = pal.panel; ctx.fillRect(40, iy, 524, 48); ctx.lineWidth = 1; ctx.strokeStyle = up < 0.3 ? pal.blue : edge; ctx.strokeRect(40.5, iy + 0.5, 523, 47);
  type(ctx, ">", 56, iy + 29, m(13), pal.blue, 0); type(ctx, GOAL.slice(0, chars), 72, iy + 29, m(13), pal.fg, 0); ctx.font = m(13);
  if (t < 2.6 && (t < 2.3 || Math.floor(t * 5) % 2)) { ctx.fillStyle = pal.blue; ctx.fillRect(74 + ctx.measureText(GOAL.slice(0, chars)).width, iy + 17, 8, 15); }
  const sent = t > 2.45; ctx.fillStyle = done ? pal.pink : sent ? pal.fg : pal.light ? "#D9DAD1" : "#33332F"; ctx.fillRect(524, iy + 8, 32, 32);
  bitsAt(ctx, done ? "check" : "arrow", 540, iy + 24, 2, done ? "#0C0C0C" : sent ? pal.bg : pal.dim);
  if (done) type(ctx, "LIVE", 512, iy + 28, m(9), pal.fg, 0.5, "right");

  // The step it is on.
  const step = t < 2.9 ? 0 : t < 5.8 ? 1 : t < 12.5 ? 2 : 3;
  (["GOAL", "PLAN", "MAKE", "RUN"] as const).forEach((n, i) => {
    const x = 143 + i * 106, on = step === i || (done && i === 3), z = on ? 22 : 20, c = [pal.blue, pal.yellow, pal.pink, pal.red][i];
    ctx.globalAlpha = on ? 1 : i < step ? 0.55 : 0.28; ctx.fillStyle = c; ctx.fillRect(x - z / 2, 590 - z / 2, z, z); ctx.globalAlpha = 1;
    type(ctx, n, x, 616, m(9), on ? pal.fg : pal.dim, 0.3, "center"); if (i < 3) type(ctx, "→", x + 53, 594, m(10), pal.dim, 0, "center");
  });

  // The words it was given break up and fall into a plan.
  if (t > 2.7 && t < 4.4) {
    const p = (t - 2.7) / 1.7, cs = four(pal);
    for (let i = 0; i < 130; i++) {
      const a = hit(i + 1), b = hit(i + 200), x = 74 + a * 300 + (b - 0.5) * 120 * p, y = 270 + Math.sin(b * 6) * 8 + p * (40 + b * 130) - Math.sin(p * 3) * 40 * a;
      ctx.globalAlpha = 1 - p; ctx.fillStyle = cs[i % 4]; ctx.fillRect(mix(x, 302, p * 0.35), y, 4, 4);
    }
    ctx.globalAlpha = 1;
  }
  const pl = ease(ramp(t, 3.7, 4.2));
  if (pl > 0) {
    const ph = 34 + 94 * pl; ctx.globalAlpha = pl; ctx.fillStyle = pal.panel; ctx.fillRect(40, 94, 524, ph); ctx.strokeStyle = edge; ctx.strokeRect(40.5, 94.5, 523, ph); ctx.beginPath(); ctx.moveTo(40, 124.5); ctx.lineTo(564, 124.5); ctx.stroke();
    type(ctx, "PLAN", 55, 114, `600 13px ${font.pixel}`, pal.yellow, 0.4);
    const got = NODES.filter((n) => n.name !== "REPORT" && n.name !== "META" && t > n.at).length;
    const note = t < 5.8 ? "planning" : paused ? "waiting for your yes" : t < 13.9 && t >= 12.5 ? "approved · going live" : done ? "live · 4/4" : `working · ${Math.min(3, got)}/4`;
    type(ctx, note, 550, 113, m(10), paused ? pal.red : t >= 12.5 ? (pal.light ? "#6E7F05" : pal.pink) : pal.dim, 0.2, "right");
    const ticks = [6.9, 7.5, 9.0, 13.9];
    PLAN.forEach((p, i) => {
      const a = ease(ramp(t, 4.2 + i * 0.28, 4.5 + i * 0.28)); if (a <= 0) return; ctx.globalAlpha = a;
      const y = 146 + i * 21, ok = t > ticks[i], hold = i === 3 && paused;
      ctx.fillStyle = ok ? pal.pink : hold ? pal.red : "transparent"; ctx.fillRect(55, y - 9, 12, 12); ctx.strokeStyle = ok ? pal.pink : hold ? pal.red : pal.dim; ctx.strokeRect(55.5, y - 8.5, 11, 11);
      if (ok) bitsAt(ctx, "check", 61, y - 3, 1, "#0C0C0C"); if (hold) { ctx.fillStyle = "#fff"; ctx.fillRect(58.5, y - 6, 2, 6); ctx.fillRect(62, y - 6, 2, 6); }
      type(ctx, `0${i + 1}`, 78, y, m(10), pal.dim, 0); type(ctx, p, 102, y, m(12), ok ? pal.dim : pal.fg, 0);
      if (ok) { ctx.font = m(12); ctx.fillStyle = pal.dim; ctx.fillRect(102, y - 4, ctx.measureText(p).width * ease(ramp(t, ticks[i], ticks[i] + 0.35)), 1); }
    });
    ctx.globalAlpha = 1;
  }

  // Kaviar in the middle, joined to what it reads and what it does.
  const born = ease(ramp(t, 4.6, 5.6));
  if (born > 0) {
    for (const n of NODES) {
      const lit = t > n.at, go = ramp(t, n.at - 0.55, n.at), c = pal[n.c], side = n.x !== cx, ex = side ? n.x : cx, live = (x1: number, y1: number, x2: number, y2: number, col: string, f: number) => dots(ctx, x1, y1, x2, y2, 4, 9, col, 0, f);
      if (side) { live(cx, cy, ex, cy, edge, born); live(ex, cy, ex, n.y, edge, born); if (go > 0) { live(cx, cy, ex, cy, c, Math.min(1, go * 2)); live(ex, cy, ex, n.y, c, clamp(go * 2 - 1)); } }
      else { live(cx, cy, cx, n.y, edge, born); if (go > 0) live(cx, cy, cx, n.y, c, go); }
      if (lit && !done) { const f = (t * 0.9 + n.x) % 1, fx = side ? (f < 0.5 ? mix(ex, cx, 0) : mix(ex, cx, f * 2 - 1)) : cx, fy = side ? (f < 0.5 ? mix(n.y, cy, f * 2) : cy) : mix(n.y, cy, f); ctx.fillStyle = pal.fg; ctx.fillRect(fx - 3, fy - 3, 6, 6); }
    }
    for (const n of NODES) {
      const lit = t > n.at, hold = n.name === "META" && paused, pop = lit ? 1 + 0.14 * Math.sin(Math.PI * ramp(t, n.at, n.at + 0.3)) : 1, z = 54 * pop * born, c = pal[n.c];
      ctx.globalAlpha = born; ctx.fillStyle = lit ? c : off; ctx.fillRect(n.x - z / 2, n.y - z / 2, z, z); if (!lit) { ctx.strokeStyle = edge; ctx.strokeRect(n.x - z / 2 + 0.5, n.y - z / 2 + 0.5, z - 1, z - 1); }
      const ink = lit ? (n.c === "pink" || n.c === "yellow" ? "#0C0C0C" : "#fff") : pal.dim; bitsAt(ctx, n.icon, n.x, n.y - 6, 2.4, ink); type(ctx, n.name, n.x, n.y + 20, m(7, 600), ink, 0.2, "center");
      if (hold) { ctx.fillStyle = pal.red; ctx.fillRect(n.x - 27, n.y - 47, 54, 14); type(ctx, "PAUSED", n.x, n.y - 37, m(8, 600), "#fff", 0.2, "center"); }
      if (lit && t < n.at + 0.6) { const q = ramp(t, n.at, n.at + 0.6); ctx.globalAlpha = 1 - q; ctx.fillStyle = c; for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.28 + n.x; ctx.fillRect(n.x + Math.cos(a) * (34 + q * 34), n.y + Math.sin(a) * (34 + q * 34), 3, 3); } }
      ctx.globalAlpha = 1;
    }
    const cols = [pal.blue, pal.yellow, pal.pink, pal.red], s = 5.4 * born;
    ctx.fillStyle = pal.bg; ctx.fillRect(cx - 62, cy - 45, 124, 90);
    mark(ctx, cx, cy, s, (i, j, p) => (p === 2 || t < 5.8 ? pal.fg : cols[Math.floor(t * 0.9 - (i + j) * 0.016) % 4]));
  }

  // It stops before spending, and a person says yes.
  const ask = ease(ramp(t, 9.7, 10)) * (1 - ramp(t, 12.9, 13.2));
  if (ask > 0) {
    const yes = t > 12, x = 30, y = 398; ctx.globalAlpha = ask; ctx.fillStyle = pal.panel; ctx.fillRect(x, y, 218, 84); ctx.strokeStyle = edge; ctx.strokeRect(x + 0.5, y + 0.5, 217, 83);
    ctx.fillStyle = yes ? (pal.light ? "#8AA400" : pal.pink) : pal.red; ctx.fillRect(x + 14, y + 14, 7, 7); type(ctx, yes ? "APPROVED" : "SPEND $140?", x + 28, y + 21, m(10, 600), pal.fg, 0.4);
    ctx.fillStyle = yes ? pal.pink : pal.fg; ctx.fillRect(x + 14, y + 36, 104, 32); type(ctx, "Approve", x + 66, y + 56, m(11, 600), yes ? "#0C0C0C" : pal.bg, 0, "center");
    ctx.strokeStyle = edge; ctx.strokeRect(x + 126.5, y + 36.5, 77, 31); type(ctx, "Not yet", x + 165, y + 56, m(11), pal.mid, 0, "center");
    const g = inOut(ramp(t, 10.5, 11.7)), px = mix(x + 250, x + 92, g), py = mix(y + 150, y + 56, g) + (t > 11.85 && t < 12.05 ? 3 : 0);
    const ptr = ["#.......", "##......", "#o#.....", "#oo#....", "#ooo#...", "#oooo#..", "#ooooo#.", "#oo####.", "#o#.....", "##......"];
    for (let j = 0; j < ptr.length; j++) for (let i = 0; i < 8; i++) if (ptr[j][i] !== ".") { ctx.fillStyle = ptr[j][i] === "#" ? "#0C0C0C" : "#fff"; ctx.fillRect(px + i * 2.2, py + j * 2.2, 2.4, 2.4); }
    ctx.fillStyle = pal.blue; ctx.fillRect(px + 16, py + 16, 26, 13); type(ctx, "YOU", px + 29, py + 25.5, m(8, 600), "#fff", 0.2, "center"); ctx.globalAlpha = 1;
  }
}

export function coreScene(): Scene {
  const T = 20.5;
  return (f) => {
    const { ctx, w, h, pal, still } = f, t = still ? 14.8 : f.t % T, fit = Math.min(w / W0, h / H0), out = inOut(ramp(t, 15.8, 17.1)), fade = 1 - ramp(t, 19.6, 20.2);
    const z = mix(1, 0.185, out), bx = (w - W0 * fit) / 2, by = (h - H0 * fit) / 2;
    ctx.save(); ctx.translate(bx, by); ctx.scale(fit, fit); ctx.globalAlpha = 1;
    if (out > 0) {
      // Step back: this is one campaign of many.
      const cs = four(pal), cw = W0 / 5, ch = H0 / 5, big = mix(1 / 0.185, 1, out);
      ctx.save(); ctx.translate(W0 / 2, H0 / 2); ctx.scale(big, big); ctx.translate(-W0 / 2, -H0 / 2); ctx.globalAlpha = ramp(out, 0.25, 0.9) * fade;
      for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
        if (r === 2 && c === 2) continue; const x = c * cw + 4, y = r * ch + 4, q = hit(r * 11 + c * 5 + 2), k = cs[Math.floor(q * 97) % 4], go = clamp((t - 16) * (0.25 + q * 0.35));
        ctx.fillStyle = pal.light ? "#EFF0E9" : "#161615"; ctx.fillRect(x, y, cw - 8, ch - 8);
        mark(ctx, x + cw / 2 - 4, y + ch / 2 - 8, 1.9, (_i, _j, p) => (p === 2 ? pal.fg : k));
        [[12, 12], [cw - 28, 12], [12, ch - 40], [cw - 28, ch - 40]].forEach(([dx, dy], i) => { ctx.fillStyle = go * 5 > i + 0.6 ? cs[(i + Math.floor(q * 10)) % 4] : pal.light ? "#D6D7CE" : "#2E2E2B"; ctx.fillRect(x + dx, y + dy, 8, 8); });
        ctx.fillStyle = k; ctx.fillRect(x + 12, y + ch - 20, (cw - 32) * go, 3);
      }
      ctx.restore();
    }
    ctx.save(); ctx.globalAlpha = 1; ctx.translate(W0 / 2, H0 / 2); ctx.scale(z, z); ctx.translate(-W0 / 2, -H0 / 2);
    if (out > 0) { ctx.globalAlpha = fade; ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W0, H0); ctx.strokeStyle = pal.light ? "#B9BAB0" : "#4A4A44"; ctx.lineWidth = 1 / z; ctx.strokeRect(0, 0, W0, H0); }
    if (fade > 0) corePicture(f, t); ctx.restore(); if (fade < 1) { ctx.globalAlpha = 1 - fade; ctx.fillStyle = pal.bg; ctx.fillRect(-bx, -by, w / fit + 1, h / fit + 1); }
    ctx.restore(); ctx.globalAlpha = 1;
  };
}

/* ------------------------------------------------------------------ mosaics behind the four example cards */

export type { Hue };
/** The four flat colours, and paper for a fifth thing. */
export type Shade = Hue | "paper";
const SHADES: Record<Shade, { tiles: string[]; inner: string; icon: string; ink: string; wire: string }> = {
  blue: { tiles: ["#3B5BD9", "#3B5BD9", "#4A69E2", "#3553C9", "#6F89EC", "#8A9FF1", "#2E47AE"], inner: "#2B4295", icon: "#22357C", ink: "#FFFFFF", wire: "#FFFFFF" },
  yellow: { tiles: ["#F5C518", "#F5C518", "#F2BE10", "#F7D04A", "#F9DC78", "#ECAF12", "#F5C518"], inner: "#E5A411", icon: "#FAE08A", ink: "#E0492A", wire: "#E0492A" },
  pink: { tiles: ["#FF9CC2", "#FF9CC2", "#FF8DB8", "#FFAFCE", "#FFC6DC", "#F57FAB", "#FF9CC2"], inner: "#EE7BA7", icon: "#0C0C0C", ink: "#FF9CC2", wire: "#0C0C0C" },
  red: { tiles: ["#E0492A", "#E0492A", "#E8582F", "#D13F22", "#EE7433", "#C9381D", "#E0492A"], inner: "#C2371B", icon: "#F08A24", ink: "#FFFFFF", wire: "#FFFFFF" },
  paper: { tiles: ["#E6E6E1", "#E6E6E1", "#DCDCD6", "#EFEFEB", "#F6F6F3", "#CFCFC8", "#E6E6E1"], inner: "#C2C2BA", icon: "#0C0C0C", ink: "#F2F2F0", wire: "#0C0C0C" },
};
/** Icon tiles: column and row (negative counts from the far side), and the way its wire leaves. */
type Spot = [string, number, number, "down" | "up" | "side"];
const LOOK: Record<CaseId, { shade: Shade; icon: string; spots: Spot[] }> = {
  test: { shade: "blue", icon: "video", spots: [["video", 1, 0, "down"], ["user", 8, 1, "down"], ["check", 5, -1, "up"], ["star", 10, -2, "up"], ["chat", 15, -2, "up"], ["loop", -1, -1, "side"]] },
  growth: { shade: "yellow", icon: "chart", spots: [["coin", 3, 1, "down"], ["chart", 15, 0, "down"], ["bolt", 8, -1, "up"], ["horn", 15, -1, "up"], ["find", -2, -3, "side"]] },
  online: { shade: "pink", icon: "bag", spots: [["bag", 2, 0, "down"], ["plug", 12, 0, "down"], ["box", 5, -1, "up"], ["truck", 11, -1, "up"], ["loop", -1, -1, "side"]] },
  offline: { shade: "red", icon: "shop", spots: [["truck", 0, 1, "side"], ["user", 1, 5, "side"], ["shop", 9, -1, "up"], ["box", 12, -1, "up"], ["doc", 15, -1, "up"], ["star", -1, -1, "side"]] },
  brand: { shade: "paper", icon: "star", spots: [["image", 1, 0, "down"], ["gear", 8, 1, "down"], ["box", 5, -1, "up"], ["check", 10, -2, "up"], ["bolt", 15, -2, "up"], ["shop", -1, -1, "side"]] },
  picked: { shade: "blue", icon: "user", spots: [["user", 1, 0, "down"], ["find", 8, 1, "down"], ["user", 5, -1, "up"], ["star", 10, -2, "up"], ["user", 15, -2, "up"], ["check", -1, -1, "side"]] },
  handled: { shade: "yellow", icon: "truck", spots: [["doc", 3, 1, "down"], ["truck", 15, 0, "down"], ["mail", 8, -1, "up"], ["video", 15, -1, "up"], ["check", -2, -3, "side"]] },
  rights: { shade: "pink", icon: "doc", spots: [["doc", 2, 0, "down"], ["horn", 12, 0, "down"], ["video", 5, -1, "up"], ["shop", 11, -1, "up"], ["check", -1, -1, "side"]] },
};
export const shadeOf = (id: CaseId) => LOOK[id].shade;

/** A shimmering tile with one big picture in it, which pulls itself together when it comes into view. */
export const offerTile = (id: CaseId) => (): Scene => {
  const { shade, icon } = LOOK[id], S = SHADES[shade], rows = ICON[icon], n = rows[0].length; let k = 0;
  return ({ ctx, w, h, t, dt, mouse, still }) => {
    const cols = Math.max(7, Math.round(w / 34)), cw = w / cols, rn = Math.max(1, Math.round(h / cw)), ch = h / rn; k = still ? 1 : Math.min(1, k + dt / 1.1);
    for (let r = 0; r < rn; r++) for (let c = 0; c < cols; c++) {
      const q = hit(r * 37 + c * 13 + id.length), beat = still ? 0 : Math.floor(t * 0.7 + q * 7), pick = hit(r * 5 + c * 11 + beat * 3.7), near = mouse ? Math.hypot((c + 0.5) * cw - mouse.x, (r + 0.5) * ch - mouse.y) < cw * 1.8 : false;
      ctx.fillStyle = S.tiles[near ? 4 + (Math.floor(q * 10) % 2) : Math.floor(pick * S.tiles.length)]; ctx.fillRect(c * cw, r * ch, cw + 0.6, ch + 0.6);
    }
    const s = Math.floor(Math.min(w / (n + 5), h / (rows.length + 4))), ox = Math.round((w - n * s) / 2), oy = Math.round((h - rows.length * s) / 2), pad = s * 1.5;
    ctx.fillStyle = S.inner; ctx.fillRect(ox - pad, oy - pad, n * s + pad * 2, rows.length * s + pad * 2);
    for (let j = 0; j < rows.length; j++) for (let i = 0; i < n; i++) {
      if (rows[j][i] === ".") continue; const q = hit(j * 19 + i * 7), e = ease(clamp(k * 1.5 - q * 0.5)), a = q * 6.28, far = (1 - e) * s * 5;
      ctx.globalAlpha = e; ctx.fillStyle = shade === "pink" || shade === "paper" ? S.icon : S.ink; ctx.fillRect(ox + i * s + Math.cos(a) * far, oy + j * s + Math.sin(a) * far, s + 0.4, s + 0.4);
    }
    ctx.globalAlpha = 1;
  };
};

/** One picture turns into the next, square by square: what happens to a creator, or to an agency's brief. */
export const cycle = (steps: [icon: string, hue: Hue, label: string][]) => (): Scene => {
  const cells = steps.map(([icon]) => { const r = ICON[icon], out: [number, number][] = []; r.forEach((row, j) => [...row].forEach((c, i) => { if (c !== ".") out.push([i - r[0].length / 2, j - r.length / 2]); })); return out; });
  const HOLD = 1.7, GO = 0.75, T = HOLD + GO, N = Math.max(...cells.map((c) => c.length));
  return ({ ctx, w, h, t: raw, pal, font, mouse, still }) => {
    const t = Math.max(0, raw); ctx.fillStyle = pal.light ? "#DADBD2" : "#262623"; for (let y = 12; y < h; y += 24) for (let x = 12; x < w; x += 24) ctx.fillRect(x, y, 1.5, 1.5);
    const at = still ? 0 : Math.floor(t / T) % steps.length, next = (at + 1) % steps.length, m = still ? 0 : clamp(((t % T) - HOLD) / GO), s = Math.max(6, Math.min(34, Math.floor(Math.min((w - 40) / 12, (h - 90) / 12)))), cx = Math.round(w / 2), cy = Math.round((h - 34) / 2), A = cells[at], B = cells[next], open = still ? 1 : clamp(t / 0.8);
    for (let i = 0; i < N; i++) {
      const a = A[i % A.length], b = B[i % B.length], q = hit(i * 7 + 3), e = inOut(clamp(m * 1.5 - q * 0.5)), burst = Math.sin(Math.PI * e) * s * 1.6, ang = q * 6.28;
      let x = cx + mix(a[0], b[0], e) * s + Math.cos(ang) * burst, y = cy + mix(a[1], b[1], e) * s + Math.sin(ang) * burst;
      if (mouse) { const dx = x - mouse.x, dy = y - mouse.y, d = Math.hypot(dx, dy) || 1, push = Math.max(0, 1 - d / 70) * 16; x += (dx / d) * push; y += (dy / d) * push; }
      ctx.globalAlpha = clamp(open * 2 - q); ctx.fillStyle = pal[e < 0.5 ? steps[at][1] : steps[next][1]]; const z = s - 1 - Math.sin(Math.PI * e) * s * 0.35; ctx.fillRect(x, y, z, z);
    }
    ctx.globalAlpha = 1;
    const [, hue, label] = m > 0.5 ? steps[next] : steps[at], num = String((m > 0.5 ? next : at) + 1).padStart(2, "0"), y = h - 10;
    ctx.font = `600 12px ${font.mono}`; const tw = ctx.measureText(`${num}  ${label}`).width + label.length * 0.4, x = Math.round(cx - tw / 2);
    ctx.fillStyle = pal.bg; ctx.fillRect(x - 24, y - 15, tw + 36, 22); ctx.fillStyle = pal[hue]; ctx.fillRect(x - 14, y - 9, 8, 8); type(ctx, `${num}  ${label}`, x, y, `600 12px ${font.mono}`, pal.fg, 0.4);
    // One mark for each step, the current one lit.
    const gw = 14, gx = Math.round(cx - (steps.length * gw) / 2); steps.forEach(([, c], i) => { ctx.fillStyle = i === (m > 0.5 ? next : at) ? pal[c] : pal.faint; ctx.fillRect(gx + i * gw, y - 32, 9, 3); });
  };
};

export const mosaic = (id: CaseId) => (): Scene => ({ ctx, w, h, t, pal, still, mouse }) => {
  const { shade: hue, spots } = LOOK[id], S = SHADES[hue], cols = w < 500 ? 9 : 20, cw = w / cols, rows = Math.round(h / cw), ch = h / rows, small = cols < 20;
  const ic = small ? 1 : 2, ir = small ? 1 : 2, x0 = ic * cw - (small ? 0 : cw), y0 = ir * ch, x1 = w - ic * cw + (small ? 0 : cw), y1 = h - ir * ch;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const q = hit(r * 37 + c * 13 + hue.length), beat = still ? 0 : Math.floor(t * 0.7 + q * 7), pick = hit(r * 5 + c * 11 + beat * 3.7);
    const near = mouse ? Math.hypot((c + 0.5) * cw - mouse.x, (r + 0.5) * ch - mouse.y) < cw * 2.2 : false;
    ctx.fillStyle = S.tiles[near ? 4 + (Math.floor(q * 10) % 2) : Math.floor(pick * S.tiles.length)]; ctx.fillRect(c * cw, r * ch, cw + 0.6, ch + 0.6);
  }
  ctx.globalAlpha = 0.92; ctx.fillStyle = S.inner; ctx.fillRect(x0, y0, x1 - x0, y1 - y0); ctx.globalAlpha = 1;
  ctx.strokeStyle = hue === "blue" ? "rgba(255,255,255,.16)" : "rgba(255,255,255,.2)"; ctx.lineWidth = 1; ctx.beginPath();
  for (let c = 1; c < cols; c++) { ctx.moveTo(Math.round(c * cw) + 0.5, 0); ctx.lineTo(Math.round(c * cw) + 0.5, h); }
  for (let r = 1; r < rows; r++) { ctx.moveTo(0, Math.round(r * ch) + 0.5); ctx.lineTo(w, Math.round(r * ch) + 0.5); }
  ctx.stroke();
  spots.forEach(([name, c, r, way], n) => {
    const cc = small ? Math.round((c < 0 ? cols + c : (c / 20) * cols)) : c < 0 ? cols + c : c, rr = r < 0 ? rows + r : r; if (cc >= cols) return;
    const x = cc * cw, y = rr * ch, mx = x + cw / 2, my = y + ch / 2, pulse = still ? 0.5 : (t * 0.55 + n * 0.31) % 1;
    ctx.fillStyle = S.icon; ctx.fillRect(x, y, cw + 0.5, ch + 0.5); bitsAt(ctx, name, mx, my, Math.max(1.5, cw / 24), S.ink);
    if (small) return;
    const path: [number, number][] = way === "down" ? [[mx, y + ch], [mx, y0 + (rr === 0 ? 0 : ch * 0.6)]] : way === "up" ? [[mx, y], [mx, y1 - (rr === rows - 1 ? 0 : ch * 0.6)]]
      : cc > cols / 2 ? [[mx, y], [mx, y - ch * 0.5], [mx - cw, y - ch * 0.5], [mx - cw, Math.min(y1, y - ch)]] : [[x + cw, my], [x + cw * 2, my], [x + cw * 2, my + ch * 0.5]];
    ctx.strokeStyle = S.wire; ctx.setLineDash([2, 2]); ctx.beginPath(); path.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.stroke(); ctx.setLineDash([]);
    const lens = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1])), total = lens.reduce((a, b) => a + b, 0); let d = pulse * total, i = 0; while (i < lens.length - 1 && d > lens[i]) d -= lens[i++];
    const k = lens[i] ? d / lens[i] : 0, px = mix(path[i][0], path[i + 1][0], k), py = mix(path[i][1], path[i + 1][1], k), end = path[path.length - 1];
    ctx.fillStyle = S.wire; ctx.fillRect(end[0] - 3, end[1] - 3, 6, 6); ctx.fillStyle = pulse < 0.96 ? (hue === "red" ? pal.pink : S.wire) : S.ink; ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
  });
};

/* ------------------------------------------------------------------ how it works: icons built pixel by pixel */

export const stepIcon = (name: keyof typeof ICON, hue: Hue) => (): Scene => {
  let k = 0;
  return ({ ctx, w, h, t, dt, pal, host, still }) => {
    const on = host.closest("[data-step]")?.getAttribute("data-on") === "1"; k = still ? 1 : mix(k, on ? 1 : 0, Math.min(1, dt * 3.4));
    const rows = ICON[name], n = rows[0].length, s = Math.floor(Math.min(w / n, h / rows.length)), ox = (w - n * s) / 2, oy = (h - rows.length * s) / 2;
    for (let j = 0; j < rows.length; j++) for (let i = 0; i < n; i++) {
      const c = rows[j][i]; if (c === ".") continue;
      const q = hit(j * 19 + i * 7), e = ease(clamp(k * 1.5 - q * 0.5)), a = q * 6.28, far = (1 - e) * (on ? 26 : 5);
      ctx.globalAlpha = mix(0.3, 1, e); ctx.fillStyle = c === "o" ? pal.fg : k > 0.95 && Math.sin(t * 3 + q * 50) > 0.97 ? pal.fg : pal[hue];
      ctx.fillRect(ox + i * s + Math.cos(a) * far, oy + j * s + Math.sin(a) * far, s + 0.4, s + 0.4);
    }
    ctx.globalAlpha = 1;
  };
};

/* ------------------------------------------------------------------ the store and the ads, joined up */

const LINKS: [string, string][] = [["bag", "SHOPS"], ["horn", "ADS"], ["box", "STOCK"], ["star", "REVIEWS"], ["user", "CREATORS"], ["coin", "SALES"], ["video", "VIDEOS"], ["shop", "STORES"]];

export function network(): Scene {
  type Spot = { c: number; r: number; hue: number; icon: number }; type Bit = { x: number; y: number; vx: number; vy: number; a: number; c: string };
  let key = "", spots: Spot[] = [], at = { x: 0, y: 0 }, from = { x: 0, y: 0 }, to = { x: 0, y: 0 }, near: Spot[] = [], clock = 0, turn = 0, seq = 0; const bits: Bit[] = [];
  const MOVE = 1.1, REACH = 0.55, HOLD = 2.4, LEAVE = 0.45;
  return ({ ctx, w, h, dt, pal, font, still }) => {
    const small = w < 700, G = small ? (w - 48) / 5 : 96, ox = small ? 24 + G / 2 : 76, oy = small ? 40 : 40, nc = Math.floor((w - ox - 20) / G) + 1, nr = Math.floor((h - oy - 20) / G) + 1, X = (c: number) => ox + c * G, Y = (r: number) => oy + r * G, cs = four(pal);
    if (key !== `${nc}x${nr}`) {
      key = `${nc}x${nr}`; spots = []; clock = 0; seq = 0;
      for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
        // Room for the headline and for the line of text at the foot.
        if (!small && (r < 2 && X(c) < Math.min(980, w * 0.72))) continue; if (!small && r >= nr - 2 && X(c) > w * 0.66) continue;
        if (hit(r * 23 + c * 41 + 5) < (small ? 0.5 : 0.24)) spots.push({ c, r, hue: Math.floor(hit(r * 3 + c * 17) * 4), icon: spots.length % LINKS.length });
      }
      at = from = to = { x: X(Math.floor(nc / 2)), y: Y(Math.floor(nr / 2)) };
    }
    if (!spots.length) return;
    clock += dt;
    const total = MOVE + REACH + HOLD + LEAVE;
    if (clock > total || seq === 0) {
      clock = 0; turn++; const s = spots[(turn * 7 + 3) % spots.length]; from = at;
      const gx = clamp(s.c + (s.c > nc / 2 ? -1 : 1), 0, nc - 1), gy = clamp(s.r + (turn % 2 ? 0 : s.r > 2 ? -1 : 1), small ? 0 : 2, nr - 1); to = { x: X(gx) + (spots.some((q) => q.c === gx && q.r === gy) ? G / 2 : 0), y: Y(gy) };
      near = [...spots].sort((a, b) => Math.hypot(X(a.c) - to.x, Y(a.r) - to.y) - Math.hypot(X(b.c) - to.x, Y(b.r) - to.y)).slice(0, small ? 2 : 2 + (turn % 2)); seq = 1;
    }
    const m = still ? 1 : inOut(clock / MOVE), reach = still ? 1 : ease((clock - MOVE) / REACH), leave = still ? 0 : ramp(clock, MOVE + REACH + HOLD, total), tie = clamp(reach) * (1 - leave), prev = reach;
    // It moves along the grid: across first, then down.
    const ax = Math.abs(to.x - from.x), ay = Math.abs(to.y - from.y), d = (ax + ay) * m; at = d < ax ? { x: from.x + Math.sign(to.x - from.x) * d, y: from.y } : { x: to.x, y: from.y + Math.sign(to.y - from.y) * (d - ax) };
    ctx.fillStyle = pal.light ? "#CFD0C6" : "#34342F"; for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) ctx.fillRect(X(c) - 1, Y(r) - 1, 2, 2);
    const pack = (n: Spot) => near.includes(n) && tie > 0.55;
    if (tie > 0) for (const n of near) {
      const x = X(n.c), y = Y(n.r); ctx.strokeStyle = pal.light ? "#9B9C92" : "#66665F"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(at.x, at.y); ctx.lineTo(mix(at.x, x, tie), mix(at.y, y, tie)); ctx.stroke();
      if (tie >= 0.99) { const f = (clock * 0.9 + n.hue * 0.3) % 1; ctx.fillStyle = cs[n.hue]; ctx.fillRect(mix(x, at.x, f) - 2.5, mix(y, at.y, f) - 2.5, 5, 5); }
    }
    for (const s of spots) {
      const x = X(s.c), y = Y(s.r), on = pack(s), k = near.includes(s) ? clamp((tie - 0.55) / 0.45) : 0, z = mix(12, 34, ease(k)), col = cs[s.hue]; ctx.fillStyle = col;
      ctx.save(); ctx.translate(x, y); if (k > 0 && k < 1) ctx.scale(Math.abs(Math.cos(k * Math.PI)), 1); ctx.fillRect(-z / 2, -z / 2, z, z);
      if (on && k > 0.5) bitsAt(ctx, LINKS[s.icon][0], 0, 0, 2.3, s.hue === 1 || s.hue === 2 ? "#0C0C0C" : "#fff"); ctx.restore();
      if (k >= 0.9) { ctx.font = `500 9px ${font.mono}`; const tw = ctx.measureText(LINKS[s.icon][1]).width; ctx.fillStyle = pal.bg; ctx.fillRect(x - tw / 2 - 4, y + 20, tw + 8, 13); type(ctx, LINKS[s.icon][1], x, y + 30, `500 9px ${font.mono}`, pal.mid, 0.3, "center"); }
    }
    if (!still && prev > 0 && clock - dt < MOVE + REACH && clock >= MOVE + REACH) for (const n of near) for (let i = 0; i < 16; i++) { const a = hit(i + turn) * 6.28, v = 40 + hit(i * 3 + turn) * 90; bits.push({ x: X(n.c), y: Y(n.r), vx: Math.cos(a) * v, vy: Math.sin(a) * v, a: 1, c: cs[n.hue] }); }
    for (let i = bits.length - 1; i >= 0; i--) { const b = bits[i]; b.x += b.vx * dt; b.y += b.vy * dt; b.a -= dt * 1.3; if (b.a <= 0) { bits.splice(i, 1); continue; } ctx.globalAlpha = b.a; ctx.fillStyle = b.c; ctx.fillRect(b.x - 1.5, b.y - 1.5, 3, 3); } ctx.globalAlpha = 1;
    ctx.fillStyle = pal.bg; ctx.fillRect(at.x - 14, at.y - 14, 28, 28); ctx.strokeStyle = pal.fg; ctx.strokeRect(at.x - 12.5, at.y - 12.5, 25, 25); mark(ctx, at.x, at.y, 0.95, (_i, _j, p) => (p === 2 ? pal.red : pal.fg));
  };
}

/* ------------------------------------------------------------------ creators at work: a phone, someone in it, a product held up */

/** H hair, S skin, E eye, M mouth, T shirt. 20 wide. */
export const FACE = [
  "......HHHHHHHH......", "....HHHHHHHHHHHH....", "...HHHHHHHHHHHHHH...", "...HHHSSSSSSSSHHH...", "...HHSSSSSSSSSSHH...", "...HSSSSSSSSSSSSH...", "...HSSEESSSSEESSH...", "...HSSEESSSSEESSH...", "....SSSSSSSSSSSS....", "....SSSSSDDSSSSS....",
  "....SSSSSSSSSSSS....", "....SSSSMMMMSSSS....", ".....SSSSMMSSSS.....", "......SSSSSSSS......", ".......SSSSSS.......", "....TTTSSSSSSTTT....", "..TTTTTTSSSSTTTTTT..", ".TTTTTTTTTTTTTTTTTT.", "TTTTTTTTTTTTTTTTTTTT", "TTTTTTTTTTTTTTTTTTTT", "TTTTTTTTTTTTTTTTTTTT", "TTTTTTTTTTTTTTTTTTTT", "TTTTTTTTTTTTTTTTTTTT", "TTTTTTTTTTTTTTTTTTTT",
];
export type Cast = { wall: string; hair: string; skin: string; shade: string; shirt: string; style: "long" | "bun" | "curl" | "short"; pack: number; hue: number; beat: number };
export const CAST: Cast[] = [
  { wall: "#FF9CC2", hair: "#2A1B16", skin: "#F0B88F", shade: "#D4946B", shirt: "#F2F2F0", style: "long", pack: 0, hue: 0, beat: 0 },
  { wall: "#3B5BD9", hair: "#14110F", skin: "#8A5638", shade: "#6E4128", shirt: "#F5C518", style: "curl", pack: 5, hue: 3, beat: 0.9 },
  { wall: "#F5C518", hair: "#B4552A", skin: "#F6CBA8", shade: "#DDA57E", shirt: "#E0492A", style: "bun", pack: 1, hue: 0, beat: 1.7 },
  { wall: "#E0492A", hair: "#1C1C22", skin: "#C98B5F", shade: "#A96F46", shirt: "#FF9CC2", style: "short", pack: 4, hue: 1, beat: 2.5 },
];
export const HEART = [".##.##.", "#######", "#######", ".#####.", "..###..", "...#..."];
export const filming = (n: number) => (): Scene => {
  const p = CAST[n]; type Float = { x: number; y: number; v: number; a: number; s: number; c: string }; const up: Float[] = []; let next = 1 + p.beat * 0.4, k = 0;
  return ({ ctx, w, h, t: raw, dt, pal, mouse, font, still }) => {
    const t = Math.max(0, raw), cs = four(pal); ctx.fillStyle = pal.light ? "#E3E1D9" : "#262623"; for (let y = 12; y < h; y += 24) for (let x = 12; x < w; x += 24) ctx.fillRect(x, y, 1.5, 1.5);
    k = still ? 1 : Math.min(1, k + dt / 0.7);
    const ph = h - 36, pw = Math.min(w - 64, ph * 0.62), x0 = Math.round((w - pw) / 2), y0 = Math.round((h - ph) / 2 + (1 - ease(k)) * 60), b = Math.max(5, Math.round(pw * 0.03)), sx = x0 + b, sy = y0 + b, sw = pw - b * 2, sh = ph - b * 2, c = pal.light ? "#0C0C0C" : "#F2F2F0";
    ctx.globalAlpha = k;
    // The phone, with its corners cut in steps.
    ctx.fillStyle = c; ctx.fillRect(x0 + b, y0, pw - b * 2, ph); ctx.fillRect(x0, y0 + b, pw, ph - b * 2);
    ctx.fillStyle = p.wall; ctx.fillRect(sx, sy, sw, sh);
    ctx.save(); ctx.beginPath(); ctx.rect(sx, sy, sw, sh); ctx.clip();
    const s = sw / 20.5, put = (i: number, j: number, color: string, z = 1, v = 1) => { ctx.fillStyle = color; ctx.fillRect(ox + i * s, oy + j * s, s * z + 0.4, s * v + 0.4); };
    const T = 3.6, u = still ? 0.5 : ((t + p.beat) % T) / T, lift = u < 0.18 ? ease(u / 0.18) : u < 0.74 ? 1 : 1 - ease((u - 0.74) / 0.26), sway = still ? 0 : Math.round(Math.sin(t * 1.7 + p.beat * 3)), ox = sx + (sw - 20 * s) / 2 + sway * s * 0.5, oy = sy + sh - 23.5 * s;
    // A window of light on the wall behind.
    ctx.fillStyle = "rgba(255,255,255,.22)"; ctx.fillRect(sx + s * 2, sy + s * 4, s * 6, s * 7); ctx.fillRect(sx + s * 9, sy + s * 4, s * 3, s * 7);
    if (p.style === "long") for (let j = 4; j < 18; j++) { put(1, j, p.hair, 3); put(16, j, p.hair, 3); }
    if (p.style === "bun") { put(7, -4, p.hair, 6, 4); put(8, -5, p.hair, 4); }
    if (p.style === "curl") for (let j = -2; j < 11; j++) { const d = j < 0 ? 5 + j : 1 - (j % 2 ? 1 : 0); put(d, j, p.hair, 20 - d * 2); }
    const blink = !still && (t + p.beat * 2) % 3.1 < 0.13, talk = still || Math.floor(t * 5 + p.beat) % 3 !== 0;
    FACE.forEach((row, j) => [...row].forEach((q, i) => {
      if (q === ".") return;
      const color = q === "H" ? p.hair : q === "T" ? p.shirt : q === "D" ? p.shade : q === "E" ? (blink && j === 6 ? p.skin : blink ? p.shade : "#14110F") : q === "M" ? (j === 12 && !talk ? p.skin : "#B23A2E") : p.skin;
      put(i, j, color);
    }));
    // The product comes up beside the face.
    const P = PACKS[p.pack], z = 1.15, px = 14.5, py = mix(24, 20 - P.length * z - 2.5, lift), label = LABEL[p.hue];
    for (let j = 0; j < P.length; j++) for (let i = 0; i < P[j].length; i++) if (P[j][i] !== ".") put(px + i * z, py + j * z, P[j][i] === "#" ? cs[p.hue] : label, z, z);
    put(px - 0.6, py + P.length * z - 2.4, p.skin, P[0].length * z + 1.2, 3); put(px + 0.4, py + P.length * z + 0.6, p.skin, P[0].length * z - 0.8, 16);
    // Hearts: one every so often, many while someone points at the phone.
    const over = mouse && mouse.x > x0 && mouse.x < x0 + pw; if (!still && t > next) { up.push({ x: sx + sw - s * 3.4, y: sy + sh * 0.62, v: 46 + hit(up.length + t) * 30, a: 1, s: s * (0.3 + hit(t) * 0.22), c: ["#FFFFFF", "#0C0C0C", "#FFFFFF"][Math.floor(hit(t * 3) * 3)] }); next = t + (over ? 0.12 : 0.9 + hit(t * 7) * 0.8); }
    for (let i = up.length - 1; i >= 0; i--) { const f = up[i]; f.y -= f.v * dt; f.x += Math.sin(f.y * 0.06) * 0.5; f.a -= dt * 0.5; if (f.a <= 0) { up.splice(i, 1); continue; } ctx.globalAlpha = f.a * k; HEART.forEach((r, j) => [...r].forEach((q, n2) => { if (q === "#") { ctx.fillStyle = f.c; ctx.fillRect(f.x + (n2 - 3.5) * f.s, f.y + j * f.s, f.s + 0.3, f.s + 0.3); } })); }
    ctx.globalAlpha = k;
    // Recording: the dot, the clock and how far through.
    const sec = still ? 8 : Math.floor((t + p.beat * 3) % 15), bw = Math.round(sw * 0.36); ctx.fillStyle = "#0C0C0C"; ctx.fillRect(sx + s, sy + s, bw, s * 2.3); if (still || Math.floor(t * 1.6) % 2 === 0) { ctx.fillStyle = "#E0492A"; ctx.fillRect(sx + s * 1.6, sy + s * 1.65, s, s); }
    type(ctx, `0:${String(sec).padStart(2, "0")}`, sx + s * 3.3, sy + s * 2.55, `600 ${Math.round(s * 1.3)}px ${font.mono}`, "#F2F2F0", 0);
    ctx.fillStyle = "rgba(255,255,255,.4)"; ctx.fillRect(sx, sy + sh - s * 0.6, sw, s * 0.6); ctx.fillStyle = "#FFFFFF"; ctx.fillRect(sx, sy + sh - s * 0.6, sw * (still ? 0.5 : ((t + p.beat * 3) % 15) / 15), s * 0.6);
    ctx.restore(); ctx.globalAlpha = 1;
  };
};

/* ------------------------------------------------------------------ the name at the foot, which can be painted */

export function wordmark(): Scene {
  let key = "", plain: HTMLCanvasElement | null = null, bright: HTMLCanvasElement | null = null, heat: Float32Array = new Float32Array(0), cols = 0, rows = 0, last: { x: number; y: number } | null = null, idle = 0, run = 0;
  const WORD = "Kaviar", S = 2;
  return ({ ctx, w, h, t, dt, pal, font, mouse, still }) => {
    const ink = pal.light ? "#FBFCF8" : "#0C0C0C", paper = pal.light ? "#0C0C0C" : "#EEEEEC", id = `${w}x${h}${pal.light}${font.pixel}`, cell = Math.max(14, Math.round(w / 64));
    if (key !== id) {
      key = id; cols = Math.ceil(w / cell); rows = Math.ceil(h / cell); heat = new Float32Array(cols * rows);
      const draw = (color: (i: number) => string) => {
        const c = document.createElement("canvas"); c.width = w * S; c.height = h * S; const x = c.getContext("2d")!; x.scale(S, S);
        x.font = `600 100px ${font.pixel}`; const px = (100 * w * 0.9) / x.measureText(WORD).width; x.font = `600 ${px}px ${font.pixel}`; x.textBaseline = "alphabetic";
        const m = x.measureText(WORD), y = h / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2; let at = (w - (m.actualBoundingBoxRight - m.actualBoundingBoxLeft)) / 2 - (m.actualBoundingBoxLeft < 0 ? -m.actualBoundingBoxLeft : 0);
        [...WORD].forEach((ch, i) => { x.fillStyle = color(i); x.fillText(ch, at, y); at += x.measureText(ch).width; }); return c;
      };
      const cs = [pal.blue, pal.pink, pal.yellow, pal.red, pal.blue, pal.pink]; plain = draw(() => ink); bright = draw((i) => cs[i]);
    }
    ctx.fillStyle = paper; ctx.fillRect(0, 0, w, h); if (plain) ctx.drawImage(plain, 0, 0, w, h); if (still || !bright) return;
    // Paint where the pointer goes. Left alone, a brush crosses by itself now and then.
    const dab = (x: number, y: number, rad: number) => { const c0 = Math.floor(x / cell), r0 = Math.floor(y / cell), n = Math.ceil(rad / cell); for (let r = r0 - n; r <= r0 + n; r++) for (let c = c0 - n; c <= c0 + n; c++) if (r >= 0 && c >= 0 && r < rows && c < cols) { const d = Math.hypot((c + 0.5) * cell - x, (r + 0.5) * cell - y) / rad; if (d < 1) heat[r * cols + c] = Math.max(heat[r * cols + c], 1.25 - d * 0.35 + hit(r * 7 + c * 3) * 0.2); } };
    const rad = Math.max(26, Math.min(62, w * 0.044));
    let now: { x: number; y: number } | null = mouse; idle = mouse ? 0 : idle + dt;
    if (!mouse && idle > 1.6) { run += dt; const k = (run % 6) / 2.6; now = k < 1 ? { x: k * (w + 120) - 60, y: h / 2 + Math.sin(k * 7 + Math.floor(run / 6)) * h * 0.26 } : null; }
    if (now) { const a = last ?? now, n = Math.max(1, Math.ceil(Math.hypot(now.x - a.x, now.y - a.y) / (cell * 0.7))); if (n < 60) for (let i = 1; i <= n; i++) dab(mix(a.x, now.x, i / n), mix(a.y, now.y, i / n), rad); } last = now;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c; if (heat[i] <= 0) continue; heat[i] -= dt * 0.85; const x = c * cell, y = r * cell; ctx.fillStyle = ink; ctx.fillRect(x, y, cell, cell);
      ctx.strokeStyle = pal.light ? "#E7E8E0" : "#1C1C1A"; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1); ctx.drawImage(bright, x * S, y * S, cell * S, cell * S, x, y, cell, cell);
    }
    void t;
  };
}
