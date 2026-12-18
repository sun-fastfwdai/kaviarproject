"use client";
import { useEffect, useRef } from "react";

/** Canvas colours. The page's CSS uses the same two sets (site.css). */
export type Pal = {
  bg: string; fg: string; mid: string; dim: string; faint: string; line: string; panel: string;
  red: string; blue: string; yellow: string; pink: string; pinkDim: string; blueDim: string; yellowDim: string; light: boolean;
};
const DARK: Pal = { bg: "#0C0C0C", fg: "#F2F2F0", mid: "#AEAEA8", dim: "#77776F", faint: "#2A2A27", line: "#33332E", panel: "#171716", red: "#E0492A", blue: "#3B5BD9", yellow: "#F5C518", pink: "#FF9CC2", pinkDim: "#7D3F58", blueDim: "#2A3F8F", yellowDim: "#8F7212", light: false };
const LIGHT: Pal = { bg: "#F7F6F2", fg: "#0C0C0C", mid: "#55554F", dim: "#8A8A82", faint: "#DADBD3", line: "#D9D7CF", panel: "#FFFFFF", red: "#E0492A", blue: "#3B5BD9", yellow: "#F5C518", pink: "#FF9CC2", pinkDim: "#FFD3E2", blueDim: "#93A6EC", yellowDim: "#F6DC7C", light: true };

export type Frame = {
  ctx: CanvasRenderingContext2D; w: number; h: number; t: number; dt: number; pal: Pal;
  /** Pointer inside the host, or null. */
  mouse: { x: number; y: number } | null;
  font: { pixel: string; mono: string };
  /** Reduced motion: draw one finished picture, no loop. */
  still: boolean; host: HTMLElement;
};
export type Scene = (f: Frame) => void;

export const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
export const rootOf = (el: Element) => el.closest<HTMLElement>(".v2");
export const palOf = (el: Element) => (rootOf(el)?.dataset.theme === "light" ? LIGHT : DARK);
export const fontsOf = (el: Element) => {
  const cs = getComputedStyle(rootOf(el) ?? el);
  return { pixel: cs.getPropertyValue("--v2-pixel").trim() || "monospace", mono: cs.getPropertyValue("--v2-mono").trim() || "monospace" };
};

/** A canvas that fills its parent, runs only while on screen, and redraws on resize and theme change. `make` builds one scene with its own state. These pictures keep moving when a phone asks for less motion; pass `play={false}` for one still frame. */
export function Stage({ make, className, play = true }: { make: () => Scene; className?: string; play?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current, host = cv?.parentElement;
    if (!cv || !host) return;
    const ctx = cv.getContext("2d")!, scene = make(), still = reduced() && !play;
    let w = 0, h = 0, t = 0, last = 0, raf = 0, seen = false, mouse: Frame["mouse"] = null, font = fontsOf(host);
    const paint = (dt: number) => {
      if (!w || !h) return;
      ctx.clearRect(0, 0, w, h); ctx.globalAlpha = 1; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic"; ctx.imageSmoothingEnabled = false;
      scene({ ctx, w, h, t, dt, pal: palOf(host), mouse, font, still, host });
    };
    const mobile = /iPhone|iPad|CriOS|Android/i.test(navigator.userAgent);
    let on = false;
    const measure = () => { const b = host.getBoundingClientRect(); on = b.width > 1 && b.height > 1 && b.bottom > -120 && b.top < window.innerHeight + 120; };
    const loop = (now: number) => {
      if (document.hidden || !on) { raf = 0; return; }
      const dt = Math.min(0.05, (now - last) / 1000 || 0); last = now; t += dt; paint(dt);
      // Mobile Chrome keeps the last canvas bitmap until the layer is nudged.
      if (mobile) cv.style.transform = `translateZ(${(now / 16) & 1 ? 0.01 : 0}px)`;
      raf = requestAnimationFrame(loop);
    };
    const start = () => { if (still || raf || document.hidden || !on) return; seen = true; last = performance.now(); raf = requestAnimationFrame(loop); };
    const wake = () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; return; } measure(); if (!on) { cancelAnimationFrame(raf); raf = 0; return; } start(); };
    const size = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = host.clientWidth; h = host.clientHeight;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paint(0); wake();
    };
    const ro = new ResizeObserver(size); ro.observe(host);
    const io = new IntersectionObserver(() => wake(), { rootMargin: "120px" });
    io.observe(host);
    window.addEventListener("scroll", wake, { passive: true });
    window.addEventListener("resize", wake);
    document.addEventListener("visibilitychange", wake);
    wake();
    const move = (e: PointerEvent) => { const r = host.getBoundingClientRect(); mouse = { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const leave = () => { mouse = null; };
    host.addEventListener("pointermove", move); host.addEventListener("pointerleave", leave);
    const root = rootOf(host), mo = new MutationObserver(() => { if (still || !seen) paint(0); });
    if (root) mo.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    document.fonts.ready.then(() => { font = fontsOf(host); if (still) paint(0); });
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); mo.disconnect(); window.removeEventListener("scroll", wake); window.removeEventListener("resize", wake); document.removeEventListener("visibilitychange", wake); host.removeEventListener("pointermove", move); host.removeEventListener("pointerleave", leave); };
  }, [make, play]);
  return <canvas ref={ref} aria-hidden className={`v2-cv${className ? ` ${className}` : ""}`} />;
}

/** Repeatable noise: the same seed always gives the same picture. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}
export const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
/** 0 → 1 as `v` goes from a to b. */
export const ramp = (v: number, a: number, b: number) => clamp((v - a) / (b - a));
export const ease = (x: number) => 1 - Math.pow(1 - clamp(x), 3);
export const inOut = (x: number) => { const v = clamp(x); return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2; };
export const mix = (a: number, b: number, x: number) => a + (b - a) * x;

/** Lettering in the mono face. `gap` is letter spacing in px. */
export function type(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, font: string, color: string, gap = 0.4, align: CanvasTextAlign = "left") {
  ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align;
  (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${gap}px`;
  ctx.fillText(text, x, y);
  (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "0px"; ctx.textAlign = "left";
}
export function dots(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, s: number, gap: number, color: string, from = 0, to = 1) {
  const len = Math.hypot(x2 - x1, y2 - y1), n = Math.floor(len / gap); ctx.fillStyle = color;
  for (let i = Math.ceil(n * from); i <= n * to; i++) { const k = i / (n || 1); ctx.fillRect(Math.round(x1 + (x2 - x1) * k - s / 2), Math.round(y1 + (y2 - y1) * k - s / 2), s, s); }
}

/** A little picture made of square pixels. `#` main colour, `o` second colour, anything else empty. */
export function bits(ctx: CanvasRenderingContext2D, rows: string[], x: number, y: number, s: number, color: string, second = color) {
  for (let j = 0; j < rows.length; j++) for (let i = 0; i < rows[j].length; i++) {
    const c = rows[j][i]; if (c !== "#" && c !== "o") continue;
    ctx.fillStyle = c === "#" ? color : second; ctx.fillRect(x + i * s, y + j * s, s + 0.3, s + 0.3);
  }
}
/** The Kaviar mark on a 19 × 13 pixel grid: the round pearl, and the half circle whose flat side meets it. 1 = pearl, 2 = half, 0 = empty. */
export function markAt(i: number, j: number): 0 | 1 | 2 {
  if (Math.hypot(i - 6, j - 6) <= 6.35) return 1;
  return i >= 13 && Math.hypot(i - 12, j - 6) <= 6.35 ? 2 : 0;
}
export function mark(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: (i: number, j: number, part: 1 | 2) => string) {
  for (let j = 0; j < 13; j++) for (let i = 0; i < 19; i++) { const p = markAt(i, j); if (!p) continue; ctx.fillStyle = color(i, j, p); ctx.fillRect(cx + (i - 9.5) * s, cy + (j - 6.5) * s, s + 0.7, s + 0.7); }
}

export const ICON: Record<string, string[]> = {
  bag: ["...###...", "..#...#..", "..#...#..", "#########", "#.......#", "#.......#", "#.......#", "#.......#", "#########"],
  box: ["..#####..", ".#..#..#.", "#...#...#", "#########", "#.......#", "#..###..#", "#.......#", "#.......#", "#########"],
  chat: ["#########", "#.......#", "#.#.#.#.#", "#.......#", "#########", "..##.....", "..#......"],
  coin: ["..#####..", ".#.....#.", "#...#...#", "#..###..#", "#..#....#", "#..###..#", "#....#..#", ".#.###.#.", "..#####.."],
  image: ["#########", "#.......#", "#.##....#", "#.##..#.#", "#....##.#", "#.#.###.#", "#######.#", "#########"],
  horn: [".......#.", ".....###.", "#######.#", "#.....#.#", "#.....#.#", "#######.#", ".##..###.", ".##....#."],
  check: ["........#", ".......##", "......##.", "#....##..", "##..##...", ".####....", "..##....."],
  mail: ["#########", "##.....##", "#.#...#.#", "#..#.#..#", "#...#...#", "#.......#", "#########"],
  find: [".####....", "#....#...", "#....#...", "#....#...", ".####....", ".....##..", "......##.", ".......##"],
  bolt: ["....##...", "...##....", "..##.....", ".######..", "....##...", "...##....", "..##.....", ".##......"],
  chart: [".......##", ".......##", "....##.##", "....##.##", ".##.##.##", ".##.##.##", "#########"],
  star: ["....#....", "....#....", "...###...", "#########", ".#######.", "..#####..", "..##.##..", ".##...##.", ".#.....#."],
  video: ["#######..", "#.....#.#", "#.....###", "#.....###", "#.....###", "#.....#.#", "#######.."],
  user: ["...###...", "..#####..", "..#####..", "...###...", ".........", ".#######.", "#########", "#########"],
  truck: ["######...", "#....###.", "#....#.##", "#....#..#", "#########", ".##...##.", ".##...##."],
  doc: ["######...", "#....##..", "#....###.", "#......#.", "#.####.#.", "#......#.", "#.####.#.", "#......#.", "########."],
  plug: ["..#...#..", "..#...#..", ".#######.", ".#.....#.", ".#.....#.", "..#...#..", "...###...", "....#....", "....#...."],
  loop: [".##...##.", "#..#.#..#", "#...#...#", "#...#...#", "#..#.#..#", ".##...##."],
  g: ["..#####..", ".##...##.", "##.......", "##..#####", "##.....##", ".##...##.", "..#####.."],
  shop: ["#########", "#.#.#.#.#", "#.#.#.#.#", "#########", ".#.....#.", ".#.###.#.", ".#.#.#.#.", ".#.#.#.#.", ".###.###."],
  arrow: ["....#....", "...###...", "..#.#.#..", "....#....", "....#....", "....#...."],
  gear: ["....#....", ".#.###.#.", "..#####..", ".##...##.", "###...###", ".##...##.", "..#####..", ".#.###.#.", "....#...."],
  hand: ["#........", "##.......", "###......", "####.....", "#####....", "######...", "###......", "#.##.....", "..##....."],
};
export const bitsAt = (ctx: CanvasRenderingContext2D, name: string, cx: number, cy: number, s: number, color: string, second?: string) => {
  const r = ICON[name]; bits(ctx, r, Math.round(cx - (r[0].length * s) / 2), Math.round(cy - (r.length * s) / 2), s, color, second);
};

/** Points covering some text as it sits on the page, for breaking it into pixels and building it up again. */
export function textPoints(els: Element[], origin: DOMRect, step = 3): { x: number; y: number; c: string }[] {
  const out: { x: number; y: number; c: string }[] = [];
  for (const el of els) {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el), text = el.textContent ?? "";
    const w = Math.ceil(r.width), h = Math.ceil(r.height); if (!w || !h) continue;
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true })!;
    x.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; x.textBaseline = "middle"; (x as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = cs.letterSpacing === "normal" ? "0px" : cs.letterSpacing;
    x.fillText(text, 0, h / 2);
    const d = x.getImageData(0, 0, w, h).data;
    for (let j = 0; j < h; j += step) for (let i = 0; i < w; i += step) if (d[(j * w + i) * 4 + 3] > 110) out.push({ x: r.left - origin.left + i, y: r.top - origin.top + j, c: cs.color });
  }
  return out;
}
