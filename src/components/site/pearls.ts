import { clamp, ease, markAt, type as write, type Scene } from "./engine";
import { hit } from "./draw";

/**
 * Kaviar, as its name says: many small pearls that are worth a lot together. They pour in, settle into the mark, and then regroup as
 * the things we do: a phone, a megaphone, a shop. The pointer parts them; a press sends them on to the next.
 */
const MARK = Array.from({ length: 13 }, (_, j) => Array.from({ length: 19 }, (_, i) => [".", "#", "o"][markAt(i, j)]).join(""));
/** `#` a black pearl, `o` a red one. */
const SHAPES: string[][] = [
  MARK,
  ["..#######..", ".#########.", ".##.....##.", ".##.o...##.", ".##.oo..##.", ".##.ooo.##.", ".##.oooo##.", ".##.ooo.##.", ".##.oo..##.", ".##.o...##.", ".##.....##.", ".#########.", "..#######.."],
  [".............##....", "...........####..o.", ".........######.o..", ".......########....", "###############....", "###############.ooo", "###############.ooo", "###############....", "..###..########....", "..###....######.o..", "..###......####..o.", "..###........##....", "..###.............."],
  ["###################", "oo##oo##oo##oo##oo#", "oo##oo##oo##oo##oo#", "oo..oo..oo..oo..oo.", "#.................#", "#.#######...#####.#", "#.#.....#...#...#.#", "#.#..o..#...#...#.#", "#.#.ooo.#...#...#.#", "#.#.ooo.#...#..##.#", "#.#######...#...#.#", "#...........#...#.#", "###################"],
];
const COLS = 19, ROWS = 13, STAY = [5.2, 4.2, 4.2, 4.2];
const BEAD = ["..kkkk..", ".kbbbbk.", "kbhlbbbk", "kblbbbsk", "kbbbbbsk", "kbbbbssk", ".kbsssk.", "..kkkk.."];
type Tone = Record<string, string>;
const INK: Tone = { k: "#0C0C0C", b: "#2E2E38", s: "#1A1A20", l: "#7C7C8A", h: "#FFFFFF" }, CREAM: Tone = { k: "#77756C", b: "#E9E6DC", s: "#BDB8A9", l: "#FFFFFF", h: "#FFFFFF" }, ROE: Tone = { k: "#7F2010", b: "#E0492A", s: "#B8331B", l: "#F9A58A", h: "#FFFFFF" };
const bead = (tone: Tone, size: number) => { const c = document.createElement("canvas"); c.width = c.height = Math.max(8, Math.round(size)); const g = c.getContext("2d")!, z = c.width / 8; BEAD.forEach((row, j) => [...row].forEach((ch, i) => { if (ch !== ".") { g.fillStyle = tone[ch]; g.fillRect(Math.round(i * z), Math.round(j * z), Math.ceil(z), Math.ceil(z)); } })); return c; };

type Pearl = { x: number; y: number; vx: number; vy: number; red: boolean; shape: number; wait: number; fall: boolean };
/** Where each pearl goes in each shape: first one to every place of its colour, then the rest double up. */
const cells = SHAPES.map((rows) => { const find = (c: string) => rows.flatMap((r, j) => [...r].flatMap((ch, i) => (ch === c ? [[i, j] as const] : []))).sort((a, b) => hit(a[0] * 3.1 + a[1] * 17.7) - hit(b[0] * 3.1 + b[1] * 17.7)); return { black: find("#"), red: find("o"), wide: Math.max(...rows.map((r) => r.length)) }; });

/** `words`: a name and a line for each shape. `start`: the shape it opens on. */
export const pearls = (words: string[][], start: number) => (): Scene => {
  let P: Pearl[] = [], now = start, since = 0, began = false, key = "", ink: HTMLCanvasElement | null = null, red: HTMLCanvasElement | null = null, wx = NaN, seen = 0, pressed = false, down: ((e: PointerEvent) => void) | null = null;
  return ({ ctx, w, h, t, dt, pal, mouse, font, still, host }) => {
    if (!down) { down = () => { pressed = true; }; host.addEventListener("pointerdown", down); }
    if (w < 260 || h < 120) return;
    // As large as fits, with the words beside the shape or under it, whichever leaves more room.
    const side = Math.min((w - 214) / COLS, (h - 18) / (ROWS + 0.5)), under = Math.min((w - 6) / COLS, (h - 78) / (ROWS + 0.5)), beside = side >= under, S = clamp(Math.floor(beside ? side : under), 9, 36), top = Math.round((h - ROWS * S - (beside ? 0 : 62)) * (beside ? 0.5 : 0.58)), dpr = Math.min(2, window.devicePixelRatio || 1);
    const id = `${S}:${pal.light}:${dpr}`; if (id !== key) { key = id; ink = bead(pal.light ? INK : CREAM, S * 1.14 * dpr); red = bead(ROE, S * 1.14 * dpr); }
    const goal = (p: Pearl, i: number) => { const c = cells[p.shape], set = p.red ? c.red : c.black, at = set[i % set.length]; return [at[0] * S + 1, top + at[1] * S] as const; };
    if (!P.length) { const M = cells[0], all = [...M.black.map(() => false), ...M.red.map(() => true)]; let b = 0, r = 0; P = all.map((isRed) => ({ x: 0, y: 0, vx: 0, vy: 0, red: isRed, shape: start, wait: isRed ? r++ : b++, fall: true })); }
    const index = (p: Pearl) => p.wait; // a pearl keeps its number, so it keeps its place
    if (still) { P.forEach((p) => { const [x, y] = goal({ ...p, shape: 0 }, index(p)); ctx.drawImage(p.red ? red! : ink!, x - S * 0.07, y - S * 0.07, S * 1.14, S * 1.14); }); }
    else {
      if (!began) { if (!host.closest(".v2")?.hasAttribute("data-live")) return; began = true; since = 0; P.forEach((p, i) => { const [x, y] = goal(p, index(p)); p.x = x + (hit(i * 5.1) - 0.5) * S * 6; p.y = -S * 2 - hit(i * 2.3) * h * 1.5 - (y / h) * -h * 0.5; p.vx = 0; p.vy = 120; p.fall = true; }); }
      since += dt; if ((since > STAY[now] + (now === start && seen === 0 ? 1.6 : 0)) || (pressed && since > 0.5)) { now = (now + 1) % SHAPES.length; since = 0; seen++; if (pressed) P.forEach((p, i) => { p.vx += (hit(i * 7.7) - 0.5) * 900; p.vy -= 200 + hit(i * 3.3) * 500; }); } pressed = false;
      P.forEach((p, i) => {
        if (p.shape !== now && since > hit(i * 4.9) * 0.45 + (p.x / (COLS * S)) * 0.35) { p.shape = now; p.vy -= 60 + hit(i * 9.1) * 160; p.vx += (hit(i * 6.7) - 0.5) * 160; p.fall = false; }
        const [gx, gy0] = goal(p, index(p)), gy = gy0 + Math.sin(t * 1.7 + gx * 0.021) * S * 0.07;
        if (p.fall) { p.vy += h * 5.2 * dt; p.y += p.vy * dt; p.x += (gx - p.x) * Math.min(1, dt * 7); if (p.y >= gy) { p.y = gy; if (p.vy > h * 0.55) p.vy *= -0.3; else { p.fall = false; p.vy = 0; } } return; }
        p.vx += (gx - p.x) * 92 * dt; p.vy += (gy - p.y) * 92 * dt; const drag = Math.exp(-dt * 11.5); p.vx *= drag; p.vy *= drag;
        if (mouse) { const dx = p.x + S / 2 - mouse.x, dy = p.y + S / 2 - mouse.y, d = Math.hypot(dx, dy) || 1, R = S * 3.6; if (d < R) { const f = (1 - d / R) * 5200 * dt; p.vx += (dx / d) * f; p.vy += (dy / d) * f; } }
        p.x += p.vx * dt; p.y += p.vy * dt;
      });
      for (const p of P) ctx.drawImage(p.red ? red! : ink!, p.x - S * 0.07, p.y - S * 0.07, S * 1.14, S * 1.14);
    }
    // What it is called, and why.
    const said = words[still ? 0 : now], show = still ? 1 : began ? ease(clamp((since - (seen ? 0.55 : 1.3)) / 0.5)) : 0, edge = cells[still ? 0 : now].wide * S; wx = Number.isNaN(wx) || still ? edge : wx + (edge - wx) * Math.min(1, dt * 6); if (!said) return;
    ctx.globalAlpha = show; const X = beside ? Math.round(wx + 26) : 2, Y = beside ? top + ROWS * S - 30 : top + ROWS * S + 34; write(ctx, said[0], X, Y, `400 ${beside ? 26 : 30}px ${font.pixel}`, pal.fg, 0); write(ctx, said[1], X, Y + 22, `500 13px ${font.mono}`, pal.mid, 0); ctx.globalAlpha = 1;
  };
};
