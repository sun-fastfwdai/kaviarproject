import { ease, ramp, rng, type Scene } from "./engine";
import { LOOKS, heart, pen, person, sheet, PINK, RED, YELLOW } from "./draw";
import { KINDS, product, stand, type Goods } from "./goods";

/** How far the last section has been scrolled into view, 0 to 1. The page writes it. */
export const finale = { p: 0 };

const TOP = ["#5C78E6", "#FFDD5E", "#FFC3DA", "#F57F5E"], FRONT = ["#3B5BD9", "#F5C518", "#FF9CC2", "#E0492A"], SIDE = ["#2A43AE", "#CF970A", "#E8749F", "#B8331B"];
/** The end of a page: steps rise on both sides as you scroll, a product lands on each, and people run in below. `goods` off leaves only the people. */
export const podium = (goods: boolean) => (): Scene => {
  type Spot = { g: Goods; hue: number; y: number; v: number; on: boolean; hop: number }; const r = rng(9); let spots: Spot[] = [], key = ""; const cv = sheet(1, 1), away: number[] = [];
  return ({ ctx, w, h, t: raw, dt, mouse, still }) => {
    const t = Math.max(0, raw), small = w < 760, s = small ? 2 : w > 1500 ? 5 : 4, p = still ? 1 : finale.p, cw = 29 * s, side = small ? 2 : Math.max(2, Math.floor((w - Math.min(680, w * 0.46)) / 2 / cw)), n = side * 2, floor = h;
    if (goods) {
      if (key !== `${n}:${s}`) { key = `${n}:${s}`; spots = Array.from({ length: n }, (_, i) => { const hue = (i * 3 + (i >= side ? 1 : 0)) % 4; return { g: product((i * 5 + 4) % KINDS, (hue + 2) % 4), hue, y: -400, v: 0, on: false, hop: 0 }; }); }
      for (let i = 0; i < n; i++) {
        const q = spots[i], left = i < side, d = left ? i : n - 1 - i, x0 = left ? i * cw : w - (n - i) * cw, tall = small ? [0.2, 0.12][d] : [0.5, 0.39, 0.28, 0.2, 0.14][Math.min(4, d)], up = ease(ramp(p, 0.1 + (side - 1 - d) * 0.09, 0.42 + (side - 1 - d) * 0.09)), H = Math.round((h * tall * up) / s) * s, top = floor - H;
        ctx.fillStyle = FRONT[q.hue]; ctx.fillRect(x0, top, cw, H); ctx.fillStyle = TOP[q.hue]; ctx.fillRect(x0, top, cw, s * 3); ctx.fillStyle = SIDE[q.hue]; ctx.fillRect(left ? x0 + cw - s * 2 : x0, top + s * 3, s * 2, H);
        // Rows of small lights down the front.
        for (let j = 0; j * s * 9 < H - s * 14; j++) for (let k = 0; k < 4; k++) { const lit = (Math.floor(t * 2.4) + j + k + i) % 5 === 0; ctx.fillStyle = lit ? "#FFFFFF" : SIDE[q.hue]; ctx.fillRect(x0 + s * (5 + k * 6), top + s * (9 + j * 9), s * 2, s * 2); }
        if (up > 0.94 && !q.on) { q.on = true; q.y = -h * 0.8 - r() * 120; q.v = 0; } else if (up < 0.8) q.on = false;
        if (!q.on && !still) continue;
        // It falls, bounces twice, and hops when pointed at.
        if (still) q.y = 0; else { q.v += h * 4.2 * dt; q.y += q.v * dt; if (q.y > 0) { q.y = 0; q.v = q.v > h * 0.35 ? -q.v * 0.34 : 0; } if (mouse && Math.abs(mouse.x - x0 - cw / 2) < cw / 2 && mouse.y > top - q.g.h * s - 20 && q.y === 0 && t > q.hop) { q.v = -h * 0.62; q.hop = t + 0.9; } }
        stand(ctx, q.g, x0 + cw / 2, top + q.y, s);
      }
    }
    // The people: they come in from both sides and gather in the middle.
    const z = small ? 2 : 3, gw = Math.ceil(w / z), gh = 64, room = goods ? Math.max(120, w - n * cw - 20) / z : gw * 0.9, many = small ? (goods ? 5 : 8) : goods ? 10 : 18; if (cv.width !== gw || cv.height !== gh) { cv.width = gw; cv.height = gh; } const x = cv.getContext("2d")!; x.globalAlpha = 1; x.clearRect(0, 0, gw, gh); const R = pen(x);
    for (let i = 0; i < many; i++) {
      const a = 0.3 + ((i * 7) % many) / many * 0.36, go = still ? 1 : ramp(p, a, a + 0.26), u = ease(go), lead = i < many / 2, to = gw / 2 + ((i + 0.5) / many - 0.5) * room - 6, from = lead ? -16 : gw + 4, px = from + (to - from) * u, was = away[i] ?? px, moving = Math.abs(px - was) > 0.02; away[i] = px; if (go <= 0) continue;
      const joy = go >= 1 ? Math.abs(Math.sin(t * 4.6 + i * 1.3)) : 0, near = mouse && Math.abs(mouse.x / z - px - 6) < 14 ? 4 : 0; person(R, px, gh - 10 - (i % 2) * 3 - joy * (3 + near * 2), LOOKS[(i * 3 + 1) % LOOKS.length], { dir: moving ? (px > was ? 1 : -1) : lead ? 1 : -1, walk: moving ? px * 0.4 : undefined, hold: goods ? (i % 3 === 0 ? "bag" : i % 3 === 1 ? "up" : "wave") : i % 2 ? "product" : "phone", up: goods ? Math.sin(t * 8 + i) : 0.6 + Math.sin(t * 2.6 + i) * 0.4, blink: (t + i * 0.7) % 3.2 < 0.12 });
      if (go >= 1 && i % 2 === 0) { const f = (t * 0.45 + i * 0.37) % 1; x.globalAlpha = Math.sin(f * Math.PI); heart(R, px + 6 + Math.sin(f * 6 + i) * 4, gh - 41 - f * 20, [RED, PINK, YELLOW][i % 3]); x.globalAlpha = 1; }
    }
    ctx.imageSmoothingEnabled = false; ctx.drawImage(cv, 0, h - gh * z, gw * z, gh * z);
  };
};
