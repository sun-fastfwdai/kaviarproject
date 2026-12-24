/**
 * Draws the pictures in Kaviar's emails from the public site's own sprites, and saves them in public/mail. Email apps don't run canvases
 * or load fonts, so the pixel lettering is part of the picture (and its alt text). Run again after changing a sprite: npm run email:art
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const noop = { fillStyle: "", fillRect() {} };
Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => noop }) } });

async function main() {
  const { BLUE, CARD, INK, LOOKS, PAPER, PINK, RED, YELLOW, disc, heart, parcel, person, slab, tiny, van, within } = await import("../src/components/site/draw");
  const { HERO, product } = await import("../src/components/site/goods"), { CREATORS, hand, portrait } = await import("../src/components/site/people"), { markAt } = await import("../src/components/site/engine");
  type Pen = Parameters<typeof person>[0];
  const Z = 8, W = 140, H = 60, X = 66, w = W - X, WHITE = "#FFFFFF", LINE = "#D9D7CF", GREEN = "#2F9E6B", FRAMES = 12, STEP = 200, ROUNDS = 4;

  const letters = JSON.parse(await readFile("scripts/email-letters.json", "utf8")) as { em: number; cap: number; glyphs: Record<string, { w: number; d: string }> };
  const caption = (lines: string[]) => {
    const size = 96, k = size / letters.em, lead = 88, foot = (H - 6) * Z; // 96 puts every square of the lettering on whole pixels
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W * Z}" height="${H * Z}" shape-rendering="crispEdges">${lines.map((l, n) => {
      let x = 5 * Z; const y = foot - (lines.length - 1 - n) * lead;
      return [...l].map((c) => { const g = letters.glyphs[c]; if (!g) throw new Error(`No letter ${c}`); const at = `<path transform="translate(${x} ${y}) scale(${k})" d="${g.d}" fill="${INK}"/>`; x += g.w * k; if (x > X * Z) throw new Error(`"${l}" is too wide`); return at; }).join("");
    }).join("")}</svg>`;
  };

  const tint = (c: string): [number, number, number] => { const m = c.match(/^rgb\((\d+),(\d+),(\d+)\)$/); return m ? [+m[1], +m[2], +m[3]] : [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number]; };
  const board = (cols: number, rows: number, z: number) => {
    const px = Buffer.alloc(cols * z * rows * z * 3, 255);
    const R: Pen = (x, y, a, b, c) => { const [r, g, u] = tint(c); for (let j = Math.max(0, Math.round(y)); j < Math.min(rows, Math.round(y) + Math.round(b)); j++) for (let i = Math.max(0, Math.round(x)); i < Math.min(cols, Math.round(x) + Math.round(a)); i++) for (let q = 0; q < z; q++) for (let p = 0; p < z; p++) { const o = ((j * z + q) * cols * z + i * z + p) * 3; px[o] = r; px[o + 1] = g; px[o + 2] = u; } };
    return { px, R };
  };

  /** `t` runs 0 to 1 and joins up again; at 0 every picture is complete, for email apps that only show the first frame. */
  type Scene = (R: Pen, t: number) => void;
  const wave = (t: number, n = 1) => Math.round(Math.sin(t * Math.PI * 2 * n));
  const stripes = (R: Pen, a: string, b: string) => { R(0, 0, w, H, a); for (let i = 4; i < w; i += 9) R(i, 0, 2, H, b); };
  const put = (R: Pen, kind: number, hue: number, cx: number, bottom: number) => { const g = product(kind, hue), x = Math.round(cx - g.w / 2), y = bottom - g.h; g.cells.forEach((c) => R(x + c.x, y + c.y, 1, 1, c.c)); };
  const tick = (R: Pen, x: number, y: number, z: number) => { R(x, y, 11 * z, 11 * z, GREEN); [[2, 5], [3, 6], [4, 7], [5, 6], [6, 5], [7, 4], [8, 3]].forEach(([a, b]) => R(x + a * z, y + b * z, z, 2 * z, WHITE)); };
  const cloud = (R: Pen, x: number, y: number) => { R(x, y, 18, 3, WHITE); R(x + 4, y - 3, 9, 3, WHITE); };
  const letter = (R: Pen, y: number) => {
    const a = 14, b = 48; R(a + 3, y + 3, b, 30, "#2A43AE"); R(a - 1, y - 1, b + 2, 32, INK); R(a, y, b, 30, PAPER); R(a, y + 28, b, 2, "#E0DCCF");
    for (let i = 0; i < 24; i++) { const d = Math.round(i * 0.72); R(a + i, y + d, 1, 2, "#A8A498"); R(a + b - 1 - i, y + d, 1, 2, "#A8A498"); R(a + i, y, 1, d, WHITE); R(a + b - 1 - i, y, 1, d, WHITE); }
    disc(R, a + 24, y + 17, 5, RED); heart(R, a + 21, y + 15, "#FFD3C9");
  };

  const SCENES: Record<string, { say: string[]; draw: Scene }> = {
    // A brief to read, with the product it is about.
    brief: { say: ["NEW", "BRIEF."], draw: (R, t) => {
      stripes(R, "#FFDD6B", "#F5CF4C"); R(10, 9, 34, 45, "#CF970A"); R(7, 6, 34, 45, INK); R(8, 7, 32, 43, PAPER); R(17, 4, 14, 6, INK); R(19, 5, 10, 3, "#AEAEA8"); R(12, 14, 17, 3, INK);
      for (let i = 0; i < 3; i++) { const y = 21 + i * 9; R(12, y, 6, 6, i === 2 && t >= 0.5 ? LINE : GREEN); if (!(i === 2 && t >= 0.5)) { R(13, y + 3, 1, 1, WHITE); R(14, y + 4, 1, 1, WHITE); R(15, y + 3, 1, 1, WHITE); R(16, y + 2, 1, 1, WHITE); } R(21, y + 1, 14 - i * 2, 1, "#55554F"); R(21, y + 4, 10 + i, 1, "#AEAEA8"); }
      put(R, HERO, 2, 57, 52 + (wave(t) > 0 ? -1 : 0)); R(45, 52, 24, 2, "#CF970A");
    } },
    // They are in: the creator with the product in hand.
    in: { say: ["YOU’RE", "IN."], draw: (R, t) => {
      stripes(R, "#FFB9D4", "#FFA6C8"); R(6, 6, 22, 26, INK); R(7, 7, 20, 24, "#BFD3FF"); cloud(within(R, 7, 7, 27, 31), 9, 16); R(16, 7, 2, 24, INK);
      portrait(R, 46, 8, CREATORS[0], { blink: t > 0.7 && t < 0.8, talk: t > 0.3 && t < 0.6 ? 1 : 0 }); const y = 50 + (wave(t) > 0 ? -1 : 0); put(R, HERO, 0, 22, y); hand(R, CREATORS[0], 22, y - 10, 30, 16);
      heart(R, 64, 14 - Math.round(t * 5), RED); heart(R, 60, 28 - Math.round(((t + 0.5) % 1) * 5), WHITE);
    } },
    got: { say: ["GOT", "IT."], draw: (R, t) => { stripes(R, "#93A6EC", "#839AEA"); letter(R, 15 + wave(t)); } },
    // The van, with the product inside.
    way: { say: ["ON ITS", "WAY."], draw: (R, t) => {
      R(0, 0, w, H, "#9DB8FA"); cloud(R, ((60 - t * 94 + 94) % 94) - 18, 12); cloud(R, ((14 - t * 94 + 94) % 94) - 18, 20); R(0, 44, w, 16, "#55554F"); R(0, 43, w, 2, "#E6DFD0"); R(0, 45, w, 1, INK);
      for (let i = 0; i < 6; i++) R(((i * 16 - Math.round(t * 32) + 96) % 96) - 10, 53, 9, 2, PAPER); van(R, 13, 50, 1, wave(t, 3) > 0 ? 1 : 0, t * Math.PI * 2 / 0.22);
    } },
    // Their video, passed.
    yes: { say: ["IT’S A", "YES."], draw: (R, t) => {
      stripes(R, "#5C78E6", "#506EE2"); slab(R, 14, 3, 38, 60, 4, INK); const S = within(R, 16, 6, 50, 60); S(16, 6, 34, 54, "#FFC3DA"); portrait(S, 33, 16, CREATORS[1], { talk: t > 0.4 && t < 0.7 ? 1 : 0, blink: t > 0.8 && t < 0.9 }); R(28, 8, 10, 2, INK);
      tick(R, 47, 35 + (wave(t) > 0 ? -1 : 0), 2); heart(R, 4, 22 - Math.round(t * 5), PINK); heart(R, 58, 16 - Math.round(((t + 0.4) % 1) * 5), WHITE);
    } },
    // One more go: the clapperboard.
    take: { say: ["ONE MORE", "TAKE."], draw: (R, t) => {
      stripes(R, "#C9B9F2", "#BEABEE"); const up = t > 0.35 && t < 0.7 ? 1 : 0; R(15, 25, 48, 28, "#8E7BD0"); R(12, 22, 48, 28, INK); R(14, 31, 44, 1, "#77776F"); R(30, 32, 1, 16, "#77776F");
      for (let i = 0; i < 48; i++) { const lift = up ? Math.round((i / 48) * 9) : 0; R(12 + i, 14 - lift, 1, 7, Math.floor((i + 3) / 6) % 2 ? PAPER : INK); R(12 + i, 23, 1, 6, Math.floor((i + 3) / 6) % 2 ? INK : PAPER); }
      R(17, 36, 9, 2, PAPER); R(17, 41, 7, 2, PAPER); for (let i = 0; i < 9; i++) R(41 + i, 35 + Math.ceil(i / 2), 1, 9 - Math.ceil(i / 2) * 2 + 1, RED); if (t < 0.5) { R(64, 8, 5, 5, RED); }
    } },
    // The day it is due.
    due: { say: ["DUE", "SOON."], draw: (R, t) => {
      stripes(R, "#FFDD6B", "#F5CF4C"); R(15, 12, 46, 42, "#CF970A"); R(12, 9, 46, 42, INK); R(13, 10, 44, 40, PAPER); R(13, 10, 44, 9, RED); for (const x of [22, 45]) { R(x, 6, 3, 7, INK); }
      for (let j = 0; j < 3; j++) for (let i = 0; i < 5; i++) { const x = 17 + i * 8, y = 23 + j * 9, n = j * 5 + i; R(x, y, 5, 5, n < 8 ? LINE : n === 8 ? RED : "#EFEDE6"); } if (t < 0.5) { R(39, 30, 9, 1, INK); R(39, 38, 9, 1, INK); R(39, 30, 1, 9, INK); R(47, 30, 1, 9, INK); }
    } },
    // Six digits, one at a time.
    code: { say: ["YOUR", "CODE."], draw: (R, t) => {
      stripes(R, "#5C78E6", "#506EE2"); for (let j = 0; j < 9; j++) R(j < 3 ? 31 + (2 - j) : 31, 8 + j, j < 3 ? 14 - (2 - j) * 2 : 14, 1, INK); R(34, 11, 8, 6, "#5C78E6"); R(27, 16, 22, 15, INK); R(28, 17, 20, 13, YELLOW); R(28, 17, 20, 2, "#FFE072"); R(28, 28, 20, 2, "#CF970A"); R(37, 21, 2, 5, INK); R(36, 21, 4, 2, INK);
      for (let i = 0; i < 6; i++) { const x = 5 + i * 11, on = t === 0 || t * 8 > i + 1; R(x, 38, 9, 13, INK); R(x + 1, 39, 7, 11, on ? PAPER : "#E3E1D9"); if (on) R(x + 3, 43, 3, 3, INK); }
    } },
    // Someone new at the door, for the team.
    hello: { say: ["NEW", "SIGN-UP."], draw: (R, t) => {
      stripes(R, "#FFB9D4", "#FFA6C8"); R(0, 50, w, 10, "#E8749F"); R(0, 50, w, 1, "#B94B78"); R(12, 10, 26, 40, INK); R(14, 12, 22, 38, "#3B5BD9"); R(16, 14, 18, 15, "#8199FB"); R(16, 32, 18, 15, "#2A43AE"); R(32, 30, 2, 3, YELLOW);
      person(R, 46, 54, LOOKS[2], { dir: -1, hold: "wave", up: wave(t, 2), blink: t > 0.7 && t < 0.8 }); parcel(R, 60, 54); tiny(R, 1, 1, 62, 45);
    } },
    mail: { say: ["NEW", "MESSAGE."], draw: (R, t) => { stripes(R, "#FFDD6B", "#F5CF4C"); letter(R, 15 + wave(t)); } },
    // A brand's first hello to a creator: someone waving, with the product beside them.
    hi: { say: ["HI", "THERE."], draw: (R, t) => {
      stripes(R, "#BFD3FF", "#AFC6FB"); R(0, 50, w, 10, "#8199FB"); R(0, 50, w, 1, "#3B5BD9");
      person(R, 14, 54, LOOKS[1], { hold: "wave", up: wave(t, 2), blink: t > 0.7 && t < 0.8 });
      put(R, HERO, 1, 50, 54 + (wave(t) > 0 ? -1 : 0)); heart(R, 31, 20 - Math.round(t * 5), RED); heart(R, 62, 16 - Math.round(((t + 0.5) % 1) * 5), WHITE);
    } },
  };
  void CARD; void BLUE;

  await mkdir("public/mail", { recursive: true });
  for (const [name, s] of Object.entries(SCENES)) {
    const say = await sharp(Buffer.from(caption(s.say))).raw().ensureAlpha().toBuffer(), pages: Buffer[] = [];
    for (let f = 0; f < FRAMES; f++) {
      const { px, R } = board(W, H, Z), inside = within(R, X, 0, W, H);
      s.draw((x, y, a, b, c) => inside(x + X, y, a, b, c), f / FRAMES);
      for (const [x, y] of [[0, 0], [W - 2, 0], [0, H - 2], [W - 2, H - 2]]) R(x, y, 2, 2, RED);
      for (let i = 0; i < W * Z * H * Z; i++) { const a = say[i * 4 + 3] / 255; if (a) for (let q = 0; q < 3; q++) px[i * 3 + q] = Math.round(px[i * 3 + q] * (1 - a) + say[i * 4 + q] * a); }
      pages.push(px);
    }
    const frames = await Promise.all(pages.map((p) => sharp(p, { raw: { width: W * Z, height: H * Z, channels: 3 } }).png().toBuffer()));
    const gif = await sharp(frames, { join: { animated: true } }).gif({ loop: ROUNDS, delay: Array(FRAMES).fill(STEP), colours: 64, dither: 0, effort: 10 }).toBuffer();
    await writeFile(`public/mail/${name}.gif`, gif);
    console.log(name.padEnd(6), `${Math.round(gif.length / 1024)} KB`);
  }
  const { px, R } = board(25, 19, 4); R(0, 0, 25, 19, PAPER); for (let j = 0; j < 13; j++) for (let i = 0; i < 19; i++) { const m = markAt(i, j); if (m) R(3 + i, 3 + j, 1, 1, m === 2 ? RED : "#0C0C0C"); }
  await writeFile("public/mail/mark.png", await sharp(px, { raw: { width: 100, height: 76, channels: 3 } }).png({ palette: true }).toBuffer());
}
main().catch((e: Error) => { console.error(e); process.exit(1); });
