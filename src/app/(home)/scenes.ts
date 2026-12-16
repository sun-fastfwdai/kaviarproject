"use client";
import { ICON, bitsAt, clamp, dots, ease, inOut, mark, mix, ramp, rng, type, type Frame, type Pal, type Scene } from "./engine";

const four = (p: Pal) => [p.blue, p.yellow, p.lime, p.red];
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

/* ------------------------------------------------------------------ rows of bars */

type Row = { indent: number; segs: { w: number; c: 0 | 1 | 2 | 3 }[]; dot: 0 | 1 | 2 };
function makeRows(n: number, seed: number): Row[] {
  const r = rng(seed), out: Row[] = []; let ind = 0;
  for (let i = 0; i < n; i++) {
    if (r() < 0.1) { out.push({ indent: ind, segs: [], dot: 0 }); ind = Math.floor(r() * 2); continue; }
    ind = clamp(ind + Math.floor(r() * 3) - 1, 0, 4);
    const k = 1 + Math.floor(r() * 4), segs: Row["segs"] = [];
    for (let j = 0; j < k; j++) { const x = r(); segs.push({ w: 18 + Math.floor(r() * 10) * 6, c: x < 0.2 ? 1 : x < 0.42 ? 2 : x < 0.72 ? 0 : 3 }); }
    const d = r(); out.push({ indent: ind, segs, dot: d < 0.07 ? 2 : d < 0.2 ? 1 : 0 });
  }
  return out;
}
const segColor = (p: Pal, c: number) => (c === 1 ? p.blueDim : c === 2 ? p.yellowDim : c === 3 ? (p.light ? "#7F7F78" : "#82827C") : p.light ? "#A2A29A" : "#5E5E59");

/** The hero's panel: work streaming past, with a bar that stops to check a line. */
export function workStream(): Scene {
  const rows = makeRows(90, 11), H = 11, WORDS = ["STOCK CHECKED", "REVIEWS READ", "ADS READY", "SPEND APPROVED"];
  return ({ ctx, w, h, t, pal, font, still }) => {
    const total = Math.floor(h / H), tick = still ? 26 : Math.floor(t / 0.11), intro = still ? total : Math.min(total, Math.floor(t / 0.03));
    for (let i = 0; i < intro; i++) {
      const row = rows[(tick + i) % rows.length], y = i * H;
      ctx.fillStyle = row.dot === 2 ? pal.lime : row.dot === 1 ? pal.yellow : pal.light ? "#C6C7BD" : "#45453F";
      if (row.dot === 2) ctx.fillRect(1, y - 1, 9, 9); else ctx.fillRect(4, y + 2, 3, 3);
      let x = 22 + row.indent * 22;
      for (const s of row.segs) { if (x > w) break; ctx.fillStyle = segColor(pal, s.c); ctx.fillRect(x, y, Math.min(s.w, w - x), 6); x += s.w + 5; }
    }
    // The checking bar: rests near the foot, climbs, rests again.
    const T = 6.4, k = (t % T) / T, n = Math.floor(t / T), low = h - 15, high = h * 0.34;
    const y = still ? low : k < 0.34 ? low : k < 0.5 ? mix(low, high, inOut((k - 0.34) / 0.16)) : k < 0.84 ? high : mix(high, low, inOut((k - 0.84) / 0.16));
    const rest = still || k < 0.34 || (k > 0.5 && k < 0.84), since = k < 0.34 ? k * T : (k - 0.5) * T, found = rest && since > 0.5;
    const yy = Math.round(y / H) * H;
    ctx.fillStyle = pal.lime; ctx.fillRect(0, yy - 3, 12, 12);
    ctx.globalAlpha = rest ? (pal.light ? 0.75 : 0.24) : pal.light ? 0.9 : 0.62; ctx.fillRect(18, yy - 2, w - 18, 10); ctx.globalAlpha = 1;
    if (rest) {
      const word = found ? WORDS[(n * 2 + (k < 0.34 ? 0 : 1)) % 4] : "CHECKING" + ".".repeat(1 + (Math.floor(t * 6) % 3));
      ctx.font = `500 10px ${font.mono}`; const tw = ctx.measureText(word).width + 8, x = Math.min(w * 0.22, 150);
      ctx.fillStyle = pal.bg; ctx.fillRect(x - 6, yy - 5, tw + (found ? 26 : 12), 16);
      if (found) { ctx.fillStyle = pal.lime; ctx.fillRect(x, yy - 1, 8, 8); }
      type(ctx, word, x + (found ? 14 : 0), yy + 6.5, `500 10px ${font.mono}`, pal.fg, 0.4);
    }
  };
}

/* ------------------------------------------------------------------ statement: one idea becomes many ads */

export function growScene(): Scene {
  const rows = makeRows(27, 4).map((r) => ({ ...r, segs: r.segs.slice(0, 3) })), GOAL = "sell more of the discovery set", N = 16, FAIL = 11;
  const STAGES: [number, number, string][] = [[1, 1, "×1"], [2, 1, "×2"], [2, 4, "×8"], [8, 8, "×64"], [26, 30, "×∞"]];
  const T = 16.5;
  return ({ ctx, w, h, t: raw, pal, font, still }) => {
    const t = still ? 6.4 : raw % T, cs = four(pal), mono = `500 12px ${font.mono}`, k = Math.min(1, w / 520);
    ctx.fillStyle = pal.light ? "#E4E5DC" : "#1D1D1B";
    for (let y = 12; y < h; y += 24) for (let x = 12; x < w; x += 24) ctx.fillRect(x, y, 1.5, 1.5);
    const bx = Math.max(24, w * 0.1), by = Math.max(40, h * 0.09), fade = 1 - ramp(t, 8.4, 8.9);
    if (fade > 0) {
      ctx.globalAlpha = fade * ramp(t, 0, 0.35);
      const step = t < 2.1 ? 0 : t < 4.2 ? 1 : t < 5.9 ? 2 : t < 6.9 ? 3 : 4;
      const [name, note, col] = ([["GOAL", "", pal.blue], ["MAKE", "writing the ads", pal.yellow], ["CHECK", "checking every ad", pal.lime], ["FIX", "one sent back, done again", pal.red], ["READY", "waiting for your yes", pal.lime]] as const)[step];
      ctx.fillStyle = col; ctx.fillRect(bx - 22, by - 8, 9, 9);
      type(ctx, name, bx - 6, by, `700 11px ${font.mono}`, pal.fg, 0.5); ctx.font = `700 11px ${font.mono}`;
      if (note) type(ctx, note, bx + ctx.measureText(name).width + 14, by, `500 11px ${font.mono}`, pal.dim, 0.2);
      const chars = Math.floor(clamp((t - 0.35) / 1.4) * GOAL.length), gy = by + 46;
      type(ctx, ">", bx, gy, `500 15px ${font.mono}`, pal.blue, 0); type(ctx, GOAL.slice(0, chars), bx + 18, gy, `500 15px ${font.mono}`, pal.fg, 0);
      if (step === 0 && Math.floor(t * 2.4) % 2 === 0) { ctx.font = `500 15px ${font.mono}`; ctx.fillStyle = pal.lime; ctx.fillRect(bx + 20 + ctx.measureText(GOAL.slice(0, chars)).width, gy - 13, 9, 17); }
      // The ads being written, a row at a time.
      const top = gy + 34, rh = Math.min(21, (h - top - 150) / rows.length), shown = ramp(t, 2.1, 4.0) * rows.length, hot = step === 3 ? Math.floor((t - 5.9) * 14) % 6 : -1;
      for (let i = 0; i < rows.length && i < shown; i++) {
        const y = top + i * rh, part = clamp(shown - i); let x = bx + 18 + rows[i].indent * 16 * k;
        ctx.fillStyle = pal.faint; ctx.fillRect(bx - 4, y + 2, 2.5, 2.5);
        for (const s of rows[i].segs) { const sw = s.w * k * part; ctx.fillStyle = step === 3 && i >= 14 && i < 18 ? (i - 14 <= hot ? pal.lime : pal.red) : segColor(pal, s.c); ctx.fillRect(x, y, sw, Math.min(6, rh * 0.5)); x += s.w * k + 5; }
      }
      // One square per check.
      const sq = Math.min(13, (w - bx * 2) / N - 5), gap = sq + 5, sx = bx - 2, sy = top + rows.length * rh + 26;
      const first = ramp(t, 4.2, 5.7) * N, again = ramp(t, 6.1, 6.9) * N;
      if (step >= 2) {
        for (let i = 0; i < N; i++) {
          const a = step >= 3 ? again : first, done = i < a, bad = step === 2 && i === FAIL;
          ctx.fillStyle = done ? (bad ? pal.red : pal.lime) : pal.light ? "#CFD0C6" : "#3B3B37"; const jump = done && i + 1 > a - 0.6 && a < N ? 5 : 0;
          ctx.fillRect(sx + i * gap, sy - jump, sq, sq);
        }
        const line = step === 2 ? (first < N ? "CHECKS" : "15/16 READY · 1 SENT BACK") : step === 3 ? "CHECKING AGAIN" : "16/16 READY";
        type(ctx, line, sx + (N * gap) / 2, sy + sq + 22, `500 10px ${font.mono}`, step === 4 ? pal.fg : pal.dim, 0.5, "center");
      }
      ctx.globalAlpha = 1;
    }
    // …and one square multiplies until it fills the panel.
    if (t > 8.5) {
      const at = [8.7, 9.6, 10.5, 11.5, 12.7], back = ramp(t, 14.9, 15.7);
      let s = 0; while (s < 4 && t > at[s + 1]) s++;
      const [cn, rn, label] = STAGES[s], [pc, pr] = STAGES[Math.max(0, s - 1)], e = s === 0 ? 1 : ease((t - at[s]) / 0.75), size = s === 4 ? Math.min(9, (w / cn) * 0.42) : 13;
      const cell = (c: number, r: number, nc: number, nr: number) => [((c + 0.5) / nc) * w, ((r + 0.5) / nr) * h];
      ctx.font = `600 30px ${font.pixel}`; const a = back >= 1 ? 0 : 1, tag = back < 0.4 && s > 0 ? ctx.measureText(label).width + 64 : 0;
      if (a) for (let r = 0; r < rn; r++) for (let c = 0; c < cn; c++) {
        const [x1, y1] = cell(Math.floor((c / cn) * pc), Math.floor((r / rn) * pr), pc, pr), [x2, y2] = cell(c, r, cn, rn);
        const q = hit(r * 53 + c * 7 + 3), order = s === 4 ? clamp(e * 1.7 - q * 0.7) : e; if (order <= 0) continue;
        const b = inOut(clamp(back * 1.5 - q * 0.5)), x = mix(mix(x1, x2, order), w / 2, b), y = mix(mix(y1, y2, order), h / 2, b), z = size * (s === 4 ? order : 1);
        if (tag && x < tag + z && y < 82 + z) continue; // room for the count
        const tw = s === 4 && Math.sin(t * 5 + q * 40) > 0.93; ctx.fillStyle = tw ? pal.fg : s === 0 ? pal.lime : cs[(c + r * 3 + Math.floor(q * 3)) % 4];
        ctx.fillRect(x - z / 2, y - z / 2, z, z);
      }
      if (t > 15.5) { const z = 13 * (1 - ramp(t, 15.9, 16.4)); ctx.fillStyle = pal.lime; ctx.fillRect(w / 2 - z / 2, h / 2 - z / 2, z, z); }
      if (tag) {
        type(ctx, label, 38, 60, `600 30px ${font.pixel}`, s === 4 ? pal.lime : pal.fg, 0);
      }
    }
    ctx.font = mono;
  };
}

/* ------------------------------------------------------------------ features: a campaign from goal to live */

const W0 = 604, H0 = 624;
type Node = { x: number; y: number; icon: keyof typeof ICON; name: string; c: "blue" | "yellow" | "lime" | "red"; at: number };
const NODES: Node[] = [
  { x: 302, y: 298, icon: "bag", name: "ORDERS", c: "blue", at: 6.2 }, { x: 466, y: 358, icon: "box", name: "STOCK", c: "lime", at: 6.9 },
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
  const sent = t > 2.45; ctx.fillStyle = done ? pal.lime : sent ? pal.fg : pal.light ? "#D9DAD1" : "#33332F"; ctx.fillRect(524, iy + 8, 32, 32);
  bitsAt(ctx, done ? "check" : "arrow", 540, iy + 24, 2, done ? "#0C0C0C" : sent ? pal.bg : pal.dim);
  if (done) type(ctx, "LIVE", 512, iy + 28, m(9), pal.fg, 0.5, "right");

  // The step it is on.
  const step = t < 2.9 ? 0 : t < 5.8 ? 1 : t < 12.5 ? 2 : 3;
  (["GOAL", "PLAN", "MAKE", "RUN"] as const).forEach((n, i) => {
    const x = 143 + i * 106, on = step === i || (done && i === 3), z = on ? 22 : 20, c = [pal.blue, pal.yellow, pal.lime, pal.red][i];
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
    type(ctx, note, 550, 113, m(10), paused ? pal.red : t >= 12.5 ? (pal.light ? "#6E7F05" : pal.lime) : pal.dim, 0.2, "right");
    const ticks = [6.9, 7.5, 9.0, 13.9];
    PLAN.forEach((p, i) => {
      const a = ease(ramp(t, 4.2 + i * 0.28, 4.5 + i * 0.28)); if (a <= 0) return; ctx.globalAlpha = a;
      const y = 146 + i * 21, ok = t > ticks[i], hold = i === 3 && paused;
      ctx.fillStyle = ok ? pal.lime : hold ? pal.red : "transparent"; ctx.fillRect(55, y - 9, 12, 12); ctx.strokeStyle = ok ? pal.lime : hold ? pal.red : pal.dim; ctx.strokeRect(55.5, y - 8.5, 11, 11);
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
      const ink = lit ? (n.c === "lime" || n.c === "yellow" ? "#0C0C0C" : "#fff") : pal.dim; bitsAt(ctx, n.icon, n.x, n.y - 6, 2.4, ink); type(ctx, n.name, n.x, n.y + 20, m(7, 600), ink, 0.2, "center");
      if (hold) { ctx.fillStyle = pal.red; ctx.fillRect(n.x - 27, n.y - 47, 54, 14); type(ctx, "PAUSED", n.x, n.y - 37, m(8, 600), "#fff", 0.2, "center"); }
      if (lit && t < n.at + 0.6) { const q = ramp(t, n.at, n.at + 0.6); ctx.globalAlpha = 1 - q; ctx.fillStyle = c; for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.28 + n.x; ctx.fillRect(n.x + Math.cos(a) * (34 + q * 34), n.y + Math.sin(a) * (34 + q * 34), 3, 3); } }
      ctx.globalAlpha = 1;
    }
    const cols = [pal.blue, pal.yellow, pal.lime, pal.red], s = 5.4 * born;
    ctx.fillStyle = pal.bg; ctx.fillRect(cx - 62, cy - 45, 124, 90);
    mark(ctx, cx, cy, s, (i, j, p) => (p === 2 || t < 5.8 ? pal.fg : cols[Math.floor(t * 0.9 - (i + j) * 0.016) % 4]));
  }

  // It stops before spending, and a person says yes.
  const ask = ease(ramp(t, 9.7, 10)) * (1 - ramp(t, 12.9, 13.2));
  if (ask > 0) {
    const yes = t > 12, x = 30, y = 398; ctx.globalAlpha = ask; ctx.fillStyle = pal.panel; ctx.fillRect(x, y, 218, 84); ctx.strokeStyle = edge; ctx.strokeRect(x + 0.5, y + 0.5, 217, 83);
    ctx.fillStyle = yes ? (pal.light ? "#8AA400" : pal.lime) : pal.red; ctx.fillRect(x + 14, y + 14, 7, 7); type(ctx, yes ? "APPROVED" : "SPEND $140?", x + 28, y + 21, m(10, 600), pal.fg, 0.4);
    ctx.fillStyle = yes ? pal.lime : pal.fg; ctx.fillRect(x + 14, y + 36, 104, 32); type(ctx, "Approve", x + 66, y + 56, m(11, 600), yes ? "#0C0C0C" : pal.bg, 0, "center");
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

export type Hue = "blue" | "yellow" | "lime" | "red";
const SHADES: Record<Hue, { tiles: string[]; inner: string; icon: string; ink: string; wire: string }> = {
  blue: { tiles: ["#3B5BD9", "#3B5BD9", "#4A69E2", "#3553C9", "#6F89EC", "#8A9FF1", "#2E47AE"], inner: "#2B4295", icon: "#22357C", ink: "#FFFFFF", wire: "#FFFFFF" },
  yellow: { tiles: ["#F5C518", "#F5C518", "#F2BE10", "#F7D04A", "#F9DC78", "#ECAF12", "#F5C518"], inner: "#E5A411", icon: "#FAE08A", ink: "#E0492A", wire: "#E0492A" },
  lime: { tiles: ["#D2F500", "#D7FF00", "#C4E600", "#E1FF4D", "#EAFF85", "#B5D400", "#D7FF00"], inner: "#A9C600", icon: "#0C0C0C", ink: "#D7FF00", wire: "#0C0C0C" },
  red: { tiles: ["#E0492A", "#E0492A", "#E8582F", "#D13F22", "#EE7433", "#C9381D", "#E0492A"], inner: "#C2371B", icon: "#F08A24", ink: "#FFFFFF", wire: "#FFFFFF" },
};
/** Icon tiles: column and row (negative counts from the far side), and the way its wire leaves. */
type Spot = [string, number, number, "down" | "up" | "side"];
const SPOTS: Record<Hue, Spot[]> = {
  blue: [["bag", 1, 0, "down"], ["bolt", 8, 1, "down"], ["box", 5, -1, "up"], ["star", 10, -2, "up"], ["coin", 15, -2, "up"], ["loop", -1, -1, "side"]],
  yellow: [["chat", 3, 1, "down"], ["check", 15, 0, "down"], ["find", 8, -1, "up"], ["image", 15, -1, "up"], ["mail", -2, -3, "side"]],
  lime: [["find", 2, 0, "down"], ["chart", 12, 0, "down"], ["horn", 5, -1, "up"], ["user", 11, -1, "up"], ["star", -1, -1, "side"]],
  red: [["truck", 0, 1, "side"], ["user", 1, 5, "side"], ["bag", 9, -1, "up"], ["bolt", 12, -1, "up"], ["plug", 15, -1, "up"], ["gear", -1, -1, "side"]],
};

export const mosaic = (hue: Hue) => (): Scene => ({ ctx, w, h, t, pal, still, mouse }) => {
  const S = SHADES[hue], cols = w < 500 ? 9 : 20, cw = w / cols, rows = Math.round(h / cw), ch = h / rows, small = cols < 20;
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
  SPOTS[hue].forEach(([name, c, r, way], n) => {
    const cc = small ? Math.round((c < 0 ? cols + c : (c / 20) * cols)) : c < 0 ? cols + c : c, rr = r < 0 ? rows + r : r; if (cc >= cols) return;
    const x = cc * cw, y = rr * ch, mx = x + cw / 2, my = y + ch / 2, pulse = still ? 0.5 : (t * 0.55 + n * 0.31) % 1;
    ctx.fillStyle = S.icon; ctx.fillRect(x, y, cw + 0.5, ch + 0.5); bitsAt(ctx, name, mx, my, Math.max(1.5, cw / 24), S.ink);
    if (small) return;
    const path: [number, number][] = way === "down" ? [[mx, y + ch], [mx, y0 + (rr === 0 ? 0 : ch * 0.6)]] : way === "up" ? [[mx, y], [mx, y1 - (rr === rows - 1 ? 0 : ch * 0.6)]]
      : cc > cols / 2 ? [[mx, y], [mx, y - ch * 0.5], [mx - cw, y - ch * 0.5], [mx - cw, Math.min(y1, y - ch)]] : [[x + cw, my], [x + cw * 2, my], [x + cw * 2, my + ch * 0.5]];
    ctx.strokeStyle = S.wire; ctx.setLineDash([2, 2]); ctx.beginPath(); path.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py))); ctx.stroke(); ctx.setLineDash([]);
    const lens = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1])), total = lens.reduce((a, b) => a + b, 0); let d = pulse * total, i = 0; while (i < lens.length - 1 && d > lens[i]) d -= lens[i++];
    const k = lens[i] ? d / lens[i] : 0, px = mix(path[i][0], path[i + 1][0], k), py = mix(path[i][1], path[i + 1][1], k), end = path[path.length - 1];
    ctx.fillStyle = S.wire; ctx.fillRect(end[0] - 3, end[1] - 3, 6, 6); ctx.fillStyle = pulse < 0.96 ? (hue === "red" ? pal.lime : S.wire) : S.ink; ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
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

const LINKS: [string, string][] = [["bag", "SHOPIFY"], ["horn", "META ADS"], ["box", "STOCK"], ["star", "REVIEWS"], ["find", "SEARCH"], ["coin", "SALES"], ["image", "PHOTOS"], ["chart", "SPEND"]];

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

/* ------------------------------------------------------------------ the four agents */

export type Who = "iris" | "cleo" | "remy" | "otto";
const LOOK: Record<Who, { in: (x: number, y: number) => boolean; ramp: string[]; spill: string[]; eye: [number, number, number] }> = {
  iris: { in: (x, y) => { const r = 0.6, d = Math.max(0, Math.abs(y) - 0.36); return Math.hypot(x, d) <= r; }, ramp: ["#101B45", "#2036A0", "#3B5BD9", "#6B86F0", "#B9C7FF"], spill: ["#3B5BD9", "#6B86F0", "#D7FF00", "#FFFFFF"], eye: [0.25, -0.18, 1] },
  cleo: { in: (x, y) => Math.hypot(x, y) <= 0.88, ramp: ["#232B02", "#5E7000", "#9EBB00", "#D7FF00", "#F3FFB0"], spill: ["#D7FF00", "#9EBB00", "#3B5BD9", "#F5C518"], eye: [0.28, -0.06, 1] },
  remy: { in: (x, y) => { const r = 0.34, a = Math.max(0, Math.abs(x) - (0.82 - r)), b = Math.max(0, Math.abs(y) - (0.82 - r)); return Math.hypot(a, b) <= r; }, ramp: ["#3A2900", "#8A6505", "#D9A40B", "#F5C518", "#FFEBA3"], spill: ["#F5C518", "#E0492A", "#FFEBA3", "#D7FF00"], eye: [0.28, -0.06, 1] },
  otto: { in: (x, y) => { const v = (y + 0.86) / 1.66; return v >= 0 && v <= 1 && Math.abs(x) <= 0.12 + v * 0.84 - (v > 0.93 ? (v - 0.93) * 2.4 : 0); }, ramp: ["#3A0E05", "#8C2410", "#C93C1E", "#F0603A", "#FFB59E"], spill: ["#E0492A", "#F5C518", "#FFB59E", "#3B5BD9"], eye: [0.22, 0.24, 0.9] },
};

/** A face in lit pixels, coming apart at one side. Its eyes follow the pointer. */
export const portrait = (who: Who) => (): Scene => {
  const L = LOOK[who], seed = who.length * 7 + who.charCodeAt(0); let ex = 0, ey = 0;
  return ({ ctx, w, h, t, dt, mouse, still }) => {
    ctx.fillStyle = "#060606"; ctx.fillRect(0, 0, w, h);
    const s = Math.max(4, Math.round(Math.min(w, h) / 56)), R = Math.min(w, h) * 0.4, cx = w / 2, cy = h / 2 + 4, n = Math.ceil(R / s) + 1;
    const tx = mouse ? clamp((mouse.x - cx) / (w / 2), -1, 1) : Math.sin(t * 0.7 + seed) * 0.6, ty = mouse ? clamp((mouse.y - cy) / (h / 2), -1, 1) : Math.cos(t * 0.5 + seed) * 0.35;
    ex = mix(ex, tx, Math.min(1, dt * 7)); ey = mix(ey, ty, Math.min(1, dt * 7));
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const x = (i * s) / R, y = (j * s) / R; if (!L.in(x, y)) continue;
      const q = hit(i * 13 + j * 71 + seed), light = 0.62 - x * 0.5 - y * 0.42 + (q - 0.5) * 0.34, edge = !L.in(x + 0.1, y) || !L.in(x - 0.1, y) || !L.in(x, y + 0.1) || !L.in(x, y - 0.1);
      const loose = clamp((x - 0.12) * 1.15 + (q - 0.62)), drift = still ? loose * 0.5 : loose * (0.5 + 0.5 * Math.sin(t * 0.9 + q * 9));
      if (loose > 0.5 && q > 0.72) continue;
      ctx.globalAlpha = edge ? 0.75 : 1; ctx.fillStyle = loose > 0.28 && q > 0.8 ? L.spill[Math.floor(q * 97) % 4] : L.ramp[Math.floor(clamp(light, 0, 0.99) * 5)];
      ctx.fillRect(Math.round(cx + i * s + drift * 26), Math.round(cy + j * s - drift * 14 * (q - 0.3)), s - (loose > 0.1 ? 1 : 0), s - (loose > 0.1 ? 1 : 0));
    }
    for (let i = 0; i < 90; i++) {
      const q = hit(i + seed), v = hit(i * 5 + seed), k = still ? q : (t * (0.05 + v * 0.07) + q) % 1, x = cx + R * (0.45 + k * 1.35), y = cy + (v - 0.5) * R * (1.5 + k) - k * 24, z = (1 - k) * s * 1.1; if (x > w) continue;
      ctx.globalAlpha = (1 - k) * 0.95; ctx.fillStyle = L.spill[i % 4]; ctx.fillRect(Math.round(x), Math.round(y), z, z);
    }
    ctx.globalAlpha = 1;
    const blink = !still && (t + seed * 0.37) % 4.3 < 0.13, [gap, top, k] = L.eye, e = s * 1.0, rows = 7, cols = 5;
    for (const side of [-1, 1]) {
      const ox = cx + side * gap * R + ex * s * 1.5, oy = cy + top * R + ey * s * 1.2;
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        if ((j === 0 || j === rows - 1) && (i === 0 || i === cols - 1)) continue; if (blink && j !== 3) continue;
        const px = ox + (i - cols / 2) * e * k, py = oy + (j - rows / 2) * e * k, di = i - 2 - Math.round(ex), dj = j - 3 - Math.round(ey * 1.4), pupil = !blink && (di === 0 || di === 1) && Math.abs(dj) <= 1;
        ctx.fillStyle = pupil ? "#0C0C0C" : "#FFFFFF"; ctx.fillRect(px, py, e * k + 0.5, e * k + 0.5);
      }
    }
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
      const cs = [pal.blue, pal.lime, pal.yellow, pal.red, pal.blue, pal.lime]; plain = draw(() => ink); bright = draw((i) => cs[i]);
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
