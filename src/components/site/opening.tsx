"use client";
import { useEffect, useRef } from "react";
import { clamp, ease, mark, palOf, reduced, rng } from "./engine";
import { PACKS, labelOn } from "./scenes";

const SEEN = "kaviar-opened";
const seen = () => { try { return sessionStorage.getItem(SEEN) === "1"; } catch { return false; } };

/** The opening, once in a visit: a parcel lands, pops open, and the products that fly out reveal the page. Any touch, key or scroll skips it. */
export function Opening({ done }: { done: () => void }) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = box.current, c = cv.current; if (!el || !c) return;
    if (reduced() || window.location.hash || seen()) { el.hidden = true; done(); return; }
    const x = c.getContext("2d")!, dpr = Math.min(2, window.devicePixelRatio || 1), w = window.innerWidth, h = window.innerHeight, pal = palOf(el), r = rng(Date.now() & 0xffff), cs = [pal.blue, pal.yellow, pal.pink, pal.red];
    c.width = w * dpr; c.height = h * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0);
    const s = w < 600 ? 7 : 10, BW = 26, BH = 17, cx = w / 2, floor = h * 0.6, LAND = 0.42, POP = 1.02, END = 2.9;
    const things = Array.from({ length: w < 600 ? 34 : 64 }, (_, i) => {
      const a = -Math.PI / 2 + (r() - 0.5) * 2.3, v = (0.75 + r() * 0.75) * Math.min(1500, h * 1.5), hue = Math.floor(r() * 4);
      return { pack: PACKS[i % PACKS.length], hue, z: (w < 600 ? 3 : 4) + Math.floor(r() * (w < 600 ? 4 : 7)), x: cx + (r() - 0.5) * BW * s * 0.5, vx: Math.cos(a) * v * (w < 600 ? 0.55 : 1), vy: Math.sin(a) * v, at: r() * 0.16, spin: (r() - 0.5) * 7, loose: i % 3 === 0 };
    });
    let t = 0, last = performance.now(), raf = 0, over = false;
    const skip = () => { t = Math.max(t, POP); };
    const rect = (i: number, j: number, ww: number, hh: number, color: string) => { x.fillStyle = color; x.fillRect(cx + (i - BW / 2) * s, j * s, ww * s + 0.4, hh * s + 0.4); };
    const tick = (now: number) => {
      t += Math.min(0.04, (now - last) / 1000); last = now; x.clearRect(0, 0, w, h);
      const gone = clamp((t - POP) / 0.34); if (gone < 1) { x.globalAlpha = 1 - ease(gone); x.fillStyle = pal.bg; x.fillRect(0, 0, w, h); x.globalAlpha = 1; }
      // The parcel: falls, squashes, shivers, opens, then drops out of sight.
      const fall = t < LAND ? Math.pow(t / LAND, 2) : 1, squash = t > LAND && t < LAND + 0.2 ? Math.sin(((t - LAND) / 0.2) * Math.PI) * 0.16 : 0, shake = t > 0.72 && t < POP ? Math.sin(t * 90) * 0.4 : 0, out = clamp((t - POP - 0.45) / 0.6), open = ease(clamp((t - POP) / 0.18));
      x.save(); x.translate(shake * s, -h * 0.75 * (1 - fall) + floor + out * out * h * 0.8); x.scale(1 + squash, 1 - squash); if (out < 1 && cx) {
        x.translate(cx * (1 / (1 + squash) - 1), 0);
        rect(0, -BH, BW, BH, "#D6A362"); rect(0, -2, BW, 2, "#BD8846"); rect(BW - 3, -BH, 3, BH, "#C79253");
        if (open > 0) { rect(0, -BH, BW, 2, "#8A5E2C"); const f = Math.round(open * 9); for (let i = 0; i < f; i++) { rect(-i, -BH - 1 - i * 0.5, 1.2, 2, "#E3B678"); rect(BW - 1 + i, -BH - 1 - i * 0.5, 1.2, 2, "#E3B678"); } }
        else { rect(0, -BH, BW, 3, "#E3B678"); rect(BW / 2 - 2, -BH, 4, 8, pal.red); }
        rect(3, -8, 8, 5, "#FBFAF7"); mark(x, cx + (7 - BW / 2) * s, -5.5 * s, s * 0.3, (_i, _j, part) => (part === 2 ? pal.red : "#0C0C0C"));
      }
      x.restore();
      for (const q of things) {
        const a = t - POP - q.at; if (a <= 0) continue;
        const px = q.x + q.vx * a, py = floor - BH * s + q.vy * a + 0.5 * h * 2.6 * a * a; if (py > h + 120) continue;
        x.save(); x.translate(Math.round(px), Math.round(py)); x.rotate(Math.round((q.spin * a) / 0.39) * 0.39);
        if (q.loose) { x.fillStyle = cs[q.hue]; x.fillRect(-q.z * 1.5, -q.z * 1.5, q.z * 3, q.z * 3); }
        else q.pack.forEach((row, j) => [...row].forEach((ch, i) => { if (ch === ".") return; x.fillStyle = ch === "#" ? cs[q.hue] : labelOn(pal, q.hue); x.fillRect((i - row.length / 2) * q.z, (j - q.pack.length / 2) * q.z, q.z + 0.4, q.z + 0.4); }));
        x.restore();
      }
      if (t >= POP && !over) { over = true; try { sessionStorage.setItem(SEEN, "1"); } catch {} done(); }
      if (t < END) raf = requestAnimationFrame(tick); else el.hidden = true;
    };
    raf = requestAnimationFrame(tick);
    window.addEventListener("pointerdown", skip); window.addEventListener("keydown", skip); window.addEventListener("wheel", skip, { passive: true });
    return () => { cancelAnimationFrame(raf); window.removeEventListener("pointerdown", skip); window.removeEventListener("keydown", skip); window.removeEventListener("wheel", skip); };
    // Runs once, on the first paint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div ref={box} className="v2-open" aria-hidden><canvas ref={cv} /></div>;
}
