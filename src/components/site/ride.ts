import { clamp, ease, inOut, markAt, mix, ramp, rng, type Scene } from "./engine";
import { CAST, FACE, HEART, LABEL, PACKS } from "./scenes";

/** Where the ride is (0 to 1 through the section) and when the van was last pressed. The page writes it, the picture reads it. */
export const ride = { p: 0, hop: -9, beep: false };
/** How far along the stops: 0 the start, 1 to 5 the places, 6 the end. The last bit of the scroll holds the end still. */
export const stopAt = (p: number) => clamp(p / 0.94) * 6;

type Pen = (x: number, y: number, w: number, h: number, c: string) => void;
const pen = (g: CanvasRenderingContext2D, ox = 0, oy = 0): Pen => (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(Math.round(x + ox), Math.round(y + oy), Math.round(w), Math.round(h)); };
const hit = (n: number) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const blend = (a: string, b: string, k: number) => { const x = rgb(a), y = rgb(b); return `rgb(${x.map((v, i) => Math.round(mix(v, y[i], k))).join(",")})`; };

const PAPER = "#F7F6F2", INK = "#14110F", RED = "#E0492A", BLUE = "#3B5BD9", YELLOW = "#F5C518", PINK = "#FF9CC2", HUES = [BLUE, YELLOW, PINK, RED], CARD = "#D6A362";
/** The places: middle of each, left to right along the road. */
const AT = [170, 410, 650, 890, 1136], LONG = 1480, TALL = 112, FLOOR = 104;

/* ---------------------------------------------------------------- small drawings */

const GLYPH: Record<string, string> = { A: "010101111101101", B: "110101110101110", D: "110101101101110", E: "111100110100111", H: "101101111101101", I: "111010010010111", K: "101101110101101", L: "100100100100111", M: "101111111101101", N: "110101101101101", O: "111101101101111", P: "110101110100100", R: "110101110101101", S: "011100010001110", T: "111010010010010", U: "101101101101111", V: "101101101101010", W: "101101111111101", Y: "101101010010010", "!": "010010010000010" };
const word = (R: Pen, text: string, x: number, y: number, z: number, c: string) => { [...text].forEach((ch, n) => { const g = GLYPH[ch]; if (g) [...g].forEach((b, i) => { if (b === "1") R(x + (n * 4 + (i % 3)) * z, y + Math.floor(i / 3) * z, z, z, c); }); }); };
const pack = (R: Pen, n: number, x: number, bottom: number, z: number, main: string, label: string) => { const P = PACKS[n]; P.forEach((row, j) => [...row].forEach((ch, i) => { if (ch !== ".") R(x + i * z, bottom - (P.length - j) * z, z, z, ch === "#" ? main : label); })); };
const goods = (R: Pen, n: number, hue: number, x: number, bottom: number, z = 1) => pack(R, n, x, bottom, z, HUES[hue], LABEL[hue]);
/** The one product this ride follows. */
const ours = (R: Pen, x: number, bottom: number, z = 1) => goods(R, 0, 2, x, bottom, z);
const disc = (R: Pen, cx: number, cy: number, r: number, c: string) => { for (let j = -r; j <= r; j++) { const w = Math.floor(Math.sqrt(r * r + r * 0.6 - j * j)); if (w >= 0) R(cx - w, cy + j, w * 2 + 1, 1, c); } };
const heart = (R: Pen, x: number, y: number, c: string) => HEART.forEach((r, j) => [...r].forEach((q, i) => { if (q === "#") R(x + i, y + j, 1, 1, c); }));
const parcel = (R: Pen, x: number, bottom: number) => { R(x, bottom - 9, 11, 9, CARD); R(x, bottom - 9, 11, 2, "#E3B678"); R(x + 4, bottom - 9, 3, 4, RED); R(x + 9, bottom - 7, 2, 7, "#BD8846"); };

type Look = { skin: string; hair: string; top: string; legs: string; long?: boolean; bun?: boolean };
const LOOKS: Look[] = [
  { skin: "#F0B88F", hair: "#2A1B16", top: PAPER, legs: BLUE, long: true }, { skin: "#8A5638", hair: "#14110F", top: YELLOW, legs: "#2A3F8F" },
  { skin: "#F6CBA8", hair: "#B4552A", top: RED, legs: "#3A3A44", bun: true }, { skin: "#C98B5F", hair: "#1C1C22", top: PINK, legs: "#55554F" },
  { skin: "#F2C29B", hair: "#14110F", top: BLUE, legs: "#E3D9C6" }, { skin: "#6E4128", hair: "#2A1B16", top: "#FFD3E2", legs: "#7A2A1A", long: true },
  { skin: "#F6CBA8", hair: "#E3B25A", top: "#93A6EC", legs: "#3A3A44", long: true }, { skin: "#C98B5F", hair: "#55554F", top: "#F2F2F0", legs: "#2A3F8F", bun: true },
];
type Pose = { dir?: number; walk?: number; hold?: "phone" | "bag" | "up" | "wave" | "product"; up?: number; blink?: boolean };
/** Someone, 12 wide and 26 tall, standing on `y`. */
function person(R: Pen, x: number, y: number, L: Look, p: Pose = {}) {
  const d = p.dir ?? 1, B: Pen = (a, b, w, h, c) => R(d > 0 ? x + a : x + 12 - a - w, y + b, w, h, c), w = p.walk === undefined ? 0 : Math.sin(p.walk), bob = p.walk === undefined ? 0 : Math.abs(w) > 0.6 ? -1 : 0;
  B(2 + w * 2, -7, 3, 6, L.legs); B(7 - w * 2, -7, 3, 6, L.legs); B(2 + w * 2, -1, 4, 1, INK); B(7 - w * 2, -1, 4, 1, INK);
  if (L.long) B(0, -24 + bob, 3, 11, L.hair);
  B(1, -16 + bob, 10, 10, L.top); B(5, -17 + bob, 3, 2, L.skin); B(2, -25 + bob, 8, 9, L.skin);
  B(1, -27 + bob, 9, 4, L.hair); B(1, -24 + bob, 2, 5, L.hair); if (L.bun) B(2, -30 + bob, 4, 3, L.hair);
  if (!p.blink) { B(6, -21 + bob, 1, 2, INK); B(9, -21 + bob, 1, 2, INK); } B(7, -18 + bob, 2, 1, "#B23A2E");
  const u = p.up ?? 1;
  if (p.hold === "phone") { B(8, -14 + bob, 5, 2, L.skin); B(12, -18 + bob, 3, 6, INK); B(12, -17 + bob, 1, 4, "#BFD0FF"); }
  else if (p.hold === "bag") { B(2, -14 + bob, 2, 8, L.skin); B(0, -6 + bob, 7, 7, RED); B(2, -8 + bob, 3, 2, INK); }
  else if (p.hold === "wave") { const s = Math.round(u * 2); B(10, -22 + bob, 2, 8, L.skin); B(10 + s, -25 + bob, 2, 4, L.skin); }
  else if (p.hold === "product") { const yy = Math.round(mix(-9, -18, u)); B(9, yy + 3 + bob, 5, 2, L.skin); const q = d > 0 ? x + 12 : x - 5; ours(R, q, y + yy + 4 + bob); }
  else { B(1, -15 + bob, 2, 8, L.skin); B(9, -15 + bob, 2, 8, L.skin); }
}

/* ---------------------------------------------------------------- what never moves, painted once */

type Lit = { x: number; y: number; w: number; h: number; c: string };
type Town = { shell: HTMLCanvasElement; rooms: HTMLCanvasElement; lit: Lit[]; lamps: number[] };
const sheet = (w: number, h: number) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

function build(): Town {
  const shell = sheet(LONG, TALL), rooms = sheet(LONG, TALL), S = pen(shell.getContext("2d")!), I = pen(rooms.getContext("2d")!), g = FLOOR, lit: Lit[] = [], lamps: number[] = [], r = rng(41);
  const pane = (x: number, y: number, w: number, h: number, frame = PAPER) => { S(x - 1, y - 1, w + 2, h + 2, frame); S(x, y, w, h, "#7F99DD"); S(x, y, w, 2, "#A9BDF0"); S(x + Math.floor(w / 2), y, 1, h, frame); lit.push({ x, y, w, h, c: hit(x * 3 + y) > 0.5 ? "#FFE08A" : "#FFD3A0" }); };
  const tree = (x: number, kind: number) => { const c = kind ? ["#F5C518", "#FFDD5E", "#DBA90C"] : ["#FF9CC2", "#FFC3DA", "#EC7BA8"]; S(x - 1, g - 16, 3, 16, "#7A4A30"); disc(S, x, g - 24, 9, c[0]); disc(S, x - 6, g - 19, 5, c[2]); disc(S, x + 6, g - 20, 6, c[0]); disc(S, x - 2, g - 28, 4, c[1]); disc(S, x + 6, g - 23, 2, c[1]); };
  const lamp = (x: number) => { S(x, g - 34, 1, 34, INK); S(x - 1, g - 2, 3, 2, INK); S(x - 3, g - 36, 7, 2, INK); S(x - 2, g - 34, 5, 2, "#FFF3C9"); lamps.push(x); };
  const bench = (x: number) => { S(x, g - 6, 16, 2, "#A8683E"); S(x, g - 10, 16, 2, "#A8683E"); S(x + 2, g - 4, 1, 4, INK); S(x + 13, g - 4, 1, 4, INK); };
  const bush = (x: number, w: number) => { for (let i = 0; i < w; i += 4) disc(S, x + i, g - 3, 3, hit(x + i) > 0.5 ? "#2F9E6B" : "#3FB57E"); };
  const bricks = (x: number, y: number, w: number, h: number, c: string, dark: string) => { S(x, y, w, h, c); for (let j = 0; j < h; j += 4) { S(x, y + j, w, 1, dark); for (let i = (j / 4) % 2 ? 0 : 5; i < w; i += 10) S(x + i, y + j, 1, 4, dark); } };

  // 1. Where it is made.
  { const x = AT[0] - 60; bricks(x, g - 50, 120, 50, "#D4704E", "#BC5A3B"); S(x + 96, g - 76, 10, 28, "#B4502F"); S(x + 95, g - 78, 12, 3, "#8E3F2B");
    for (let n = 0; n < 3; n++) for (let i = 0; i < 28; i++) { const t = Math.round(i * 0.5); S(x + 4 + n * 30 + i, g - 50 - t, 1, t, i > 22 ? "#BFD0FF" : "#8E3F2B"); }
    S(x - 2, g - 51, 124, 3, "#8E3F2B"); S(x + 14, g - 49, 92, 13, INK); word(S, "YOUR BRAND", x + 21, g - 47.5, 2, PAPER);
    I(x + 6, g - 35, 108, 35, "#F6E9D2"); I(x + 6, g - 35, 108, 2, "#DCC7A2"); I(x + 6, g - 3, 108, 3, "#B98A5E");
    I(x + 12, g - 30, 22, 17, BLUE); I(x + 13, g - 29, 20, 15, "#5C78E6"); pack(I, 0, x + 20, g - 16, 1, "#C3CEF8", "#FFFFFF"); // the drawing on the wall
    I(x + 82, g - 25, 28, 1, "#8E5E36"); [4, 1, 5].forEach((n, i) => pack(I, n, x + 83 + i * 9, g - 25, 1, "#D8CDB8", "#F6E9D2")); }
  // 2. The creator's place.
  { const x = AT[1] - 62; S(x, g - 78, 124, 78, BLUE); for (let j = 0; j < 78; j += 6) S(x, g - 78 + j, 124, 1, "#3350C2"); S(x - 2, g - 80, 128, 4, PAPER); S(x - 1, g - 46, 126, 3, PAPER);
    S(x + 88, g - 94, 18, 12, "#8E5E36"); S(x + 90, g - 82, 2, 3, INK); S(x + 102, g - 82, 2, 3, INK); S(x + 87, g - 96, 20, 2, INK); S(x + 16, g - 92, 1, 13, INK); S(x + 12, g - 92, 9, 1, INK); S(x + 13, g - 89, 7, 1, INK);
    for (let i = 0; i < 4; i++) { pane(x + 10 + i * 29, g - 71, 16, 16); S(x + 7 + i * 29, g - 53, 22, 2, PAPER); for (let k = 0; k < 6; k++) S(x + 8 + i * 29 + k * 4, g - 57, 1, 4, PAPER); }
    S(x + 102, g - 26, 15, 26, RED); S(x + 104, g - 23, 11, 8, "#93A6EC"); S(x + 113, g - 11, 1, 2, YELLOW); S(x + 99, g - 1, 20, 1, PAPER);
    I(x + 6, g - 42, 90, 42, "#FFB9D4"); I(x + 6, g - 3, 90, 3, "#C98B5F"); I(x + 6, g - 42, 90, 1, "#E8809F"); I(x + 12, g - 36, 18, 18, PAPER); I(x + 13, g - 35, 16, 16, "#BFD0FF"); I(x + 21, g - 35, 1, 16, PAPER);
    I(x + 70, g - 27, 22, 1, "#A8683E"); goods(I, 2, 0, x + 71, g - 27); goods(I, 1, 1, x + 79, g - 27); goods(I, 6, 3, x + 87, g - 27); I(x + 36, g - 4, 40, 1, "#FFF6E6");
    I(x + 84, g - 9, 7, 6, "#A8683E"); disc(I, x + 87, g - 13, 4, "#2F9E6B"); disc(I, x + 89, g - 15, 2, "#3FB57E"); I(x + 34, g - 34, 9, 11, YELLOW); heart(I, x + 35, g - 31, RED); }
  // 3. The square with the screens.
  { const x = AT[2] - 52; S(x, g - 30, 104, 30, "#FFF3DC"); S(x - 2, g - 32, 108, 3, INK); for (let i = 0; i < 13; i++) S(x + i * 8, g - 28, 8, 6, i % 2 ? PAPER : YELLOW); for (let i = 0; i < 13; i++) S(x + i * 8 + 1, g - 22, 6, 1, i % 2 ? PAPER : YELLOW);
    pane(x + 8, g - 18, 24, 13, INK); pane(x + 72, g - 18, 24, 13, INK); S(x + 42, g - 20, 18, 20, INK); S(x + 44, g - 18, 14, 18, "#7F99DD"); lit.push({ x: x + 44, y: g - 18, w: 14, h: 18, c: "#FFE08A" });
    S(x + 18, g - 38, 4, 7, INK); S(x + 82, g - 38, 4, 7, INK); S(x + 6, g - 88, 92, 51, INK);
    for (const s of [x - 34, x + 116]) { S(s + 9, g - 8, 4, 8, INK); S(s, g - 42, 22, 35, INK); } }
  // 4. The shop in a phone.
  { const x = AT[3] - 34; S(x - 8, g - 5, 84, 5, "#93A6EC"); S(x - 8, g - 5, 84, 1, "#C3CEF8"); S(x + 2, g - 95, 64, 92, INK); S(x, g - 93, 68, 88, INK);
    S(x + 68, g - 9, 64, 4, "#3A3A44"); S(x + 68, g - 9, 64, 1, "#77776F"); for (let i = 0; i < 4; i++) S(x + 74 + i * 16, g - 5, 3, 5, "#3A3A44"); S(x + 64, g - 26, 8, 18, "#3A3A44");
    const h = x - 66; S(h, g - 26, 40, 26, "#FFD3E2"); for (let i = 0; i < 14; i++) S(h - 4 + i * 1.8, g - 26 - i, 48 - i * 3.6, 1, RED); pane(h + 5, g - 20, 10, 9); S(h + 24, g - 18, 10, 18, BLUE); S(h + 32, g - 9, 1, 2, YELLOW); }
  // 5. The store.
  { const x = AT[4] - 78; S(x, g - 72, 156, 72, RED); for (let j = 0; j < 22; j += 5) S(x, g - 72 + j, 156, 1, "#C23A1E"); S(x - 2, g - 75, 160, 4, INK); S(x + 34, g - 69, 88, 16, INK);
    for (let i = 0; i < 20; i++) { const c = i % 2 ? PAPER : RED; S(x + i * 8 - 2, g - 51, 8, 8, c); S(x + i * 8 - 1, g - 43, 6, 2, c); } S(x - 2, g - 52, 160, 1, INK);
    S(x + 4, g - 41, 148, 41, "#7A2A1A"); I(x + 6, g - 40, 116, 37, "#FFF3DC"); I(x + 6, g - 4, 116, 2, "#D8B98A"); I(x + 126, g - 34, 22, 34, INK); I(x + 128, g - 32, 18, 32, "#FFF3DC"); I(x + 143, g - 17, 1, 5, INK);
    for (let j = 0; j < 3; j++) I(x + 10, g - 28 + j * 12, 72, 1, "#8E5E36"); I(x + 9, g - 39, 1, 36, "#8E5E36"); I(x + 82, g - 39, 1, 36, "#8E5E36"); }
  // Between them.
  ([[20, 0], [52, 1], [300, 0], [322, 1], [546, 1], [768, 0], [1030, 1], [1250, 0], [1300, 1], [1352, 0], [1400, 1], [1440, 0]] as const).forEach(([x, k]) => tree(x, k));
  [76, 258, 340, 504, 566, 750, 800, 1010, 1042, 1232, 1276, 1326, 1376, 1424].forEach(lamp); [30, 274, 532, 1262].forEach(bench); [86, 284, 480, 736, 1016, 1238, 1312, 1384].forEach((x) => bush(x, 10 + Math.floor(r() * 12)));
  return { shell, rooms, lit, lamps };
}

/* ---------------------------------------------------------------- the sky through one day */

const SKY: [number, string, string, string][] = [
  [0, "#BFD3FF", "#E6ECFF", "#FFF3DC"], [0.24, "#6C97F7", "#A9C3FF", "#E4EDFF"], [0.48, "#6F95EE", "#C3D2FB", "#FFE9B8"], [0.66, "#5458BE", "#FF9CC2", "#FFC95A"], [0.78, "#262B74", "#8B4A9E", "#FF8A5C"], [0.9, "#0B1030", "#18215A", "#3B4398"], [1, "#080C26", "#121A4C", "#2B3486"],
];
function sky(g: CanvasRenderingContext2D, w: number, h: number, d: number) {
  let n = 0; while (n < SKY.length - 2 && d > SKY[n + 1][0]) n++; const A = SKY[n], B = SKY[n + 1], k = ramp(d, A[0], B[0]), c = [1, 2, 3].map((i) => blend(A[i] as string, B[i] as string, k)), hex = (s: string) => `#${s.match(/\d+/g)!.map((v) => Number(v).toString(16).padStart(2, "0")).join("")}`, [a, b, e] = c.map(hex), N = 18;
  const at = (i: number) => { const v = clamp(i / N); return v < 0.55 ? blend(a, b, v / 0.55) : blend(b, e, (v - 0.55) / 0.45); };
  for (let y = 0; y < h; y++) { const f = (y / h) * N, i = Math.floor(f), q = f - i; g.fillStyle = at(i); g.fillRect(0, y, w, 1); if (q > 0.5) { g.fillStyle = at(i + 1); for (let x = q > 0.75 ? y % 2 : (y % 2) * 2; x < w; x += q > 0.75 ? 2 : 4) g.fillRect(x, y, 1, 1); } }
}

/* ---------------------------------------------------------------- the ride */

const WALKERS = [[60, 5, 1, "bag"], [96, -4, 3, "phone"], [232, 6, 4, ""], [270, -5, 2, "bag"], [500, 5, 5, "phone"], [596, -6, 6, "phone"], [640, 4, 1, "phone"], [700, -5, 7, "phone"], [770, 6, 0, "bag"], [960, -4, 2, "phone"], [1016, 5, 4, "bag"], [1080, 4, 6, "bag"], [1150, -5, 3, "bag"], [1206, 5, 5, ""]] as const;

export function rideScene(): Scene {
  let town: Town | null = null, cam = NaN, was = 0, speed = 0, roll = 0, skyKey = "", hopAt = -9, pressed = -9;
  const lo = [0, 1].map(() => sheet(1, 1)), puffs: { x: number; y: number; a: number; s: number }[] = [];
  return ({ ctx, w, h, t: raw, dt, mouse, still }) => {
    town ??= build(); const { shell, rooms, lit, lamps } = town, t = Math.max(0, raw);
    const s = w < 600 ? 4 : Math.max(4, Math.min(9, Math.round(h / 146), Math.round(w / 125))), gw = Math.ceil(w / s) + 2, gh = Math.ceil(h / s) + 1, ground = gh - 27, small = gw < 150;
    if (lo[0].width !== gw || lo[0].height !== gh) { lo.forEach((c) => { c.width = gw; c.height = gh; }); skyKey = ""; }
    const back = lo[0], bg = back.getContext("2d")!, L = lo[1], g = L.getContext("2d")!;
    // The camera eases between stops and lingers at each.
    const q = still ? 2 : stopAt(ride.p), seg = Math.min(5, Math.floor(q)), mid = small ? 0.5 : 0.6, stops = [AT[0] - gw * mid - (small ? 70 : 130), ...AT.map((x) => x - gw * mid), AT[4] + (small ? 170 : 190) - gw * 0.5], f = q - seg, goal = Math.max(-40, mix(stops[seg], stops[seg + 1], mix(f, inOut(f), 0.7)));
    cam = Number.isNaN(cam) || still ? goal : cam + (goal - cam) * (1 - Math.exp(-dt * 7)); if (dt > 0) speed = mix(speed, (cam - was) / dt, 0.2); roll += cam - was || 0; was = cam;
    const d = clamp(q / 6), night = ramp(d, 0.64, 0.86), k = AT.map((_, i) => (still ? 1 : ramp(q, i + 0.5, i + 0.95))), look = mouse ? (mouse.x / w - 0.5) * 6 : 0;
    const key = `${gw}x${gh}:${Math.round(d * 160)}`; if (key !== skyKey) { skyKey = key; sky(bg, gw, ground + 1, d); }
    ctx.imageSmoothingEnabled = false; const blit = (c: HTMLCanvasElement, x = 0) => ctx.drawImage(c, 0, 0, gw, gh, x, 0, gw * s, gh * s);
    blit(back);
    /** One layer: drawn on the coarse grid, then placed with the part of a square it has moved. */
    const layer = (at: number, draw: (left: number) => void) => { const left = Math.floor(at); g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; g.clearRect(0, 0, gw, gh); draw(left); blit(L, -(at - left) * s); };
    const dusk = (a: number) => { if (night <= 0) return; g.globalCompositeOperation = "source-atop"; g.globalAlpha = a * night; g.fillStyle = "#101750"; g.fillRect(0, 0, gw, gh); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; };

    // Stars, the sun going down, and the mark coming up as the moon.
    layer(0, () => {
      const R = pen(g), sx = gw * 0.78, low = ramp(d, 0.2, 0.78);
      if (night > 0) for (let i = 0; i < 90; i++) { g.globalAlpha = night * (0.35 + 0.65 * Math.abs(Math.sin(t * (0.6 + hit(i)) + i))); R(hit(i * 3.1) * gw, hit(i * 7.7) * ground * 0.8, i % 11 ? 1 : 2, 1, i % 7 ? "#FFFFFF" : PINK); } g.globalAlpha = 1;
      if (low < 1) { const y = Math.round(mix(ground * 0.3, ground + 4, low * low)); disc(R, sx, y, 13, blend("#FFF6D6", "#FF7A4A", low)); }
      const up = ease(ramp(d, 0.84, 1)); if (up > 0) { const z = small ? 2 : 3, mx = gw * (small ? 0.5 : 0.72), my = mix(ground + 24, small ? ground * 0.5 : ground * 0.36, up); for (let j = 0; j < 13; j++) for (let i = 0; i < 19; i++) { const m = markAt(i, j); if (m) R(mx + (i - 9.5) * z, my + (j - 6.5) * z, z, z, m === 2 ? RED : "#FFFDF6"); } }
    });
    layer(cam * 0.1 + look * 0.3 + t * 0.8, (left) => { const R = pen(g, -left); g.globalAlpha = 0.85 - night * 0.65; for (let n = Math.floor(left / 70) - 1; n < (left + gw) / 70 + 1; n++) { const x = n * 70 + hit(n) * 30, y = ground * (0.18 + hit(n * 5) * 0.34), z = 10 + hit(n * 9) * 12; R(x, y, z * 2, 4, "#FFFFFF"); R(x + 4, y - 3, z, 3, "#FFFFFF"); R(x + 8, y - 5, z * 0.5, 2, "#FFFFFF"); } });
    // The town behind, twice.
    ([[0.22, 24, 34, "#B4C6F3", "#F0A0B8", "#1A2260", 1], [0.45, 16, 24, "#8FA8E6", "#B2689E", "#111842", 7]] as const).forEach(([z, base, more, day, eve, dark, seed]) => layer(cam * z + look * z, (left) => {
      const R = pen(g, -left), c = d < 0.66 ? blend(day, eve, ramp(d, 0.48, 0.66)) : blend(eve, dark, ramp(d, 0.68, 0.86));
      for (let n = Math.floor(left / 18) - 2; n < (left + gw) / 18 + 1; n++) { const b = hit(n * seed + 3), hh = Math.round(base + b * more), x = n * 18 + Math.round(hit(n * 2.3 + seed) * 6), ww = 14 + Math.round(hit(n * 4.1) * 10); R(x, ground - hh, ww, hh + 2, c); if (b > 0.7) R(x + 4, ground - hh - 5, 1, 5, c); if (b > 0.93) { R(x + ww / 2 - 1, ground - hh - 22, 2, 22, c); R(x + ww / 2 - 4, ground - hh - 12, 8, 4, c); }
        if (night > 0) for (let j = 4; j < hh - 3; j += 5) for (let i = 2; i < ww - 3; i += 4) if (hit(n * 31 + i * 7 + j * 13 + seed) > 0.62) { g.globalAlpha = night * 0.85; R(x + i, ground - hh + j, 2, 2, "#FFE08A"); g.globalAlpha = 1; } }
    }));

    // The street: buildings in the evening light, rooms always lit, screens on top.
    layer(cam, (left) => {
      const top = ground - FLOOR, R = pen(g, -left, top), y = FLOOR, see = (x: number, r = 90) => x + r > left && x - r < left + gw;
      g.drawImage(shell, left, 0, gw, TALL, 0, top, gw, TALL);
      if (see(AT[0])) for (let i = 0; i < 6; i++) { const u = (t * 0.22 + i / 6) % 1; g.globalAlpha = 1 - u; R(AT[0] + 38 + Math.sin(u * 5 + i) * 4 + u * 14, y - 80 - u * 26, 3 + u * 5, 3 + u * 5, "#FFFFFF"); } g.globalAlpha = 1;
      dusk(0.6);
      if (night > 0) lit.forEach((o, i) => { if (o.x + o.w < left || o.x > left + gw || night < hit(i * 5.3) * 0.9) return; R(o.x, o.y, o.w, o.h, o.c); R(o.x + Math.floor(o.w / 2), o.y, 1, o.h, "#C98B5F"); });
      g.drawImage(rooms, left, 0, gw, TALL, 0, top, gw, TALL);
      const blink = (n: number) => (t + n * 1.3) % 3.4 < 0.12;
      if (see(AT[0])) { // the belt: blank on the left, ours after the press
        const x = AT[0] - 60, P = 1.5, turn = (t % P) / P, by = y - 9; person(R, x + 40, y - 3, LOOKS[4], { blink: blink(1) }); person(R, x + 92, y - 3, LOOKS[1], { dir: -1, blink: blink(2) });
        for (let i = 0; i < 5; i++) { const px = x + 8 + (i + turn) * 22 - 4; if (px > x + 104) continue; if (px < x + 62) pack(R, 0, px, by, 1, "#CFC6B4", "#E6DECE"); else ours(R, px, by); }
        R(x + 6, by, 108, 5, "#3A3A44"); for (let i = 0; i < 18; i++) R(x + 7 + ((i * 6 + t * 14.6) % 106), by + 1, 2, 2, "#77776F"); R(x + 16, by + 5, 3, 4, "#3A3A44"); R(x + 100, by + 5, 3, 4, "#3A3A44");
        const down = Math.max(0, Math.sin((turn - 0.28) * Math.PI * 2)); R(x + 56, y - 35, 16, 7, RED); R(x + 62, y - 28, 4, 3 + down * 6, "#77776F"); R(x + 58, y - 26 + down * 6, 12, 3, INK); if (down > 0.9) { R(x + 54, y - 18, 2, 2, YELLOW); R(x + 73, y - 19, 2, 2, YELLOW); }
      }
      if (see(AT[1])) { // the creator films
        const x = AT[1] - 62, up = ease(k[1]), say = Math.sin(t * 2.2) * 0.5 + 0.5; for (let i = 0; i < 20; i++) { const a = (i / 20) * 6.283; R(x + 66 + Math.cos(a) * 7, y - 28 + Math.sin(a) * 7, 2, 2, "#FFFDF6"); } R(x + 66, y - 20, 2, 16, INK); R(x + 62, y - 4, 10, 1, INK); R(x + 64, y - 32, 6, 9, INK); R(x + 64, y - 31, 1, 7, "#BFD0FF"); if (Math.floor(t * 2) % 2) R(x + 67, y - 31, 2, 2, RED);
        person(R, x + 40, y - 3, LOOKS[0], { hold: "product", up: up * (0.6 + say * 0.4), blink: blink(3) });
        if (up > 0.5) for (let i = 0; i < 7; i++) { const u = (t * 0.34 + i / 7) % 1; g.globalAlpha = Math.sin(u * Math.PI); heart(R, x + 60 + Math.sin(u * 7 + i * 2) * 8 + u * 30, y - 36 - u * 62, [RED, PINK, "#FFFFFF"][i % 3]); } g.globalAlpha = 1;
      }
      if (see(AT[2], 120)) { // three videos run, one wins
        const x = AT[2] - 52, win = k[2], face = (c: number, X: number, Y: number, z: number, W: number, H: number) => { const p = CAST[c]; FACE.forEach((row, j) => { if ((j + 1) * z <= H) [...row].forEach((ch, i) => { if (ch !== "." && (i + 1) * z <= W) R(X + i * z, Y + j * z, z, z, ch === "H" ? p.hair : ch === "T" ? p.shirt : ch === "D" ? p.shade : ch === "E" ? INK : ch === "M" ? "#B23A2E" : p.skin); }); }); };
        ([[x - 34, 1, BLUE], [x + 116, 2, YELLOW]] as const).forEach(([X, c, wall]) => { R(X + 1, y - 41, 20, 33, wall); face(c, X + 1, y - 34, 1, 20, 26); if (win > 0.35) { g.globalAlpha = ramp(win, 0.35, 0.7); R(X + 1, y - 41, 20, 33, "#2A2A30"); for (let i = 0; i < 9; i++) { R(X + 7 + i, y - 29 + i, 2, 1, "#77776F"); R(X + 15 - i, y - 29 + i, 2, 1, "#77776F"); } g.globalAlpha = 1; } });
        const X = x + 8, Y = y - 86; R(X, Y, 88, 47, BLUE); for (let i = 0; i < 5; i++) R(X + 46 + i * 9, Y, 4, 47, "#5C78E6"); face(0, X + 2, Y + 1, 2, 88, 46); const bob = Math.round(Math.sin(t * 2.4) * 1.5); ours(R, X + 45, Y + 41 + bob, 3); word(R, "NEW", X + 63, Y + 6, 2, YELLOW);
        for (let i = 0; i < 4; i++) { const u = (t * 0.4 + i / 4) % 1; g.globalAlpha = 1 - u; heart(R, X + 71 + Math.sin(u * 8 + i) * 3, Y + 34 - u * 22, i % 2 ? "#FFFFFF" : RED); } g.globalAlpha = 1; R(X, Y + 45, 88, 2, "#FFFFFF"); R(X, Y + 45, 88 * ((t * 0.12) % 1), 2, RED);
        if (win < 1) for (let j = 0; j < 12; j++) for (let i = 0; i < 22; i++) if (hit(i * 3.7 + j * 17.3) >= win * 1.02) R(X + i * 4, Y + j * 4, 4, j === 11 ? 3 : 4, "#1C1C22");
      }
      if (see(AT[3], 200)) { // sold, packed, gone
        const x = AT[3] - 34, C = 2.2, n = Math.floor(t / C), on = k[3]; R(x + 4, y - 90, 60, 82, PAPER); R(x + 4, y - 90, 60, 11, PINK); word(R, "SHOP", x + 8, y - 87, 1, INK); R(x + 54, y - 86, 6, 5, INK); R(x + 55, y - 88, 4, 2, INK); R(x + 26, y - 93, 16, 2, "#3A3A44");
        for (let i = 0; i < 6; i++) { const X = x + 7 + (i % 2) * 28, Y = y - 76 + Math.floor(i / 2) * 22, p = [0, 5, 4, 0, 1, 2][i], hue = [2, 0, 1, 2, 3, 0][i], sold = n % 6 === (i * 5) % 6 && on > 0.5, u = (t % C) / C; R(X, Y, 26, 20, sold ? YELLOW : "#E9E7DF"); goods(R, p, hue, X + (sold ? 2 : 9), Y + 18 - (sold && u < 0.2 ? 2 : 0), 1); if (sold) { R(X + 9, Y + 6, 17, 8, INK); word(R, "SOLD", X + 10, Y + 7.5, 1, PAPER); } }
        if (on > 0.2) for (let m = n - 2; m <= n + 1; m++) { const a = t - m * C, bx = x + 70 + clamp(a / C) * 46; if (m < 0) continue; if (a >= 0 && a < C) parcel(R, bx, y - 9); const z = a - C; if (z > -1.3 && z < 3.2) { const dx = z < 0 ? -z * 26 : z * z * 17, dy = z < 0 ? Math.pow(-z, 1.6) * 40 : z * z * 15, X = x + 116 + dx, Y = y - 24 - dy; R(X - 2, Y, 15, 3, INK); R(X - 5, Y - 3, 8, 1, Math.floor(t * 24) % 2 ? "#FFFFFF" : "#93A6EC"); R(X + 8, Y - 3, 8, 1, Math.floor(t * 24) % 2 ? "#93A6EC" : "#FFFFFF"); R(X - 1, Y - 2, 1, 2, INK); R(X + 11, Y - 2, 1, 2, INK); R(X + 5, Y + 1, 1, 1, RED); if (z >= 0) { R(X + 5, Y + 3, 1, 3, INK); parcel(R, X, Y + 15); } } }
      }
      if (see(AT[4])) { // the shelves fill
        const x = AT[4] - 78, on = k[4]; word(R, "STORE", x + 59, y - 66, 2, night > 0.3 ? "#FFE08A" : PAPER);
        for (let j = 0; j < 3; j++) for (let i = 0; i < 8; i++) { const u = clamp((on * 1.5 - (i + j * 3) * 0.06) / 0.16); if (u <= 0) continue; const mine = j === 1, p = mine ? 0 : [4, 1, 5, 6, 2, 1, 4, 5][(i + j) % 8], b = y - 28 + j * 12 - Math.round((1 - ease(u)) * 6); goods(R, p, mine ? 2 : [0, 3, 1][(i + j) % 3], x + 12 + i * 9 - (mine ? -1 : 0), b); }
        person(R, x + 108, y - 4, LOOKS[7], { dir: -1, blink: blink(4) }); R(x + 98, y - 15, 24, 11, "#8E5E36"); R(x + 97, y - 16, 26, 2, "#C98B5F"); R(x + 108, y - 21, 8, 5, INK); ours(R, x + 100, y - 16); person(R, x + 84, y - 4, LOOKS[3], { blink: blink(5), hold: on > 0.8 ? "wave" : undefined, up: Math.sin(t * 6) });
        R(x + 129, y - 29, 16, 8, INK); if (Math.floor(t * 1.4) % 5) word(R, "OPEN", x + 130, y - 27.5, 1, on > 0.5 ? PINK : "#77776F");
      }
      // Light from the lamps and the rooms.
      if (night > 0.25) lamps.forEach((x) => { if (!see(x, 30)) return; R(x - 2, y - 34, 5, 2, "#FFF3C9"); g.globalAlpha = 0.13 * night; for (let j = 0; j < 8; j++) R(x - 3 - j * 1.6, y - 32 + j * 4, 7 + j * 3.2, 4, "#FFE08A"); g.globalAlpha = 1; });
    });

    // Pavement, road, people, petals.
    layer(cam, (left) => {
      const R = pen(g, -left, ground); R(left, 0, gw, 8, "#E6DFD0"); R(left, 0, gw, 1, "#CFC6B4"); for (let n = Math.floor(left / 14); n < (left + gw) / 14; n++) R(n * 14, 0, 1, 7, "#D3CAB8"); R(left, 7, gw, 2, "#B5AB98"); R(left, 9, gw, gh - ground, "#4A4A56"); R(left, 9, gw, 1, "#3A3A44"); for (let n = Math.floor(left / 26); n < (left + gw) / 26; n++) R(n * 26, 21, 13, 2, "#F2E7C4");
      WALKERS.forEach(([x, v, who, hold], i) => { const span = 60, far = (t * Math.abs(v) + i * 23) % (span * 2), px = x + (far < span ? far : span * 2 - far) - span / 2, dir = (far < span ? 1 : -1); if (px + 20 < left || px > left + gw) return; person(R, px, 5, LOOKS[who], { dir, walk: t * Math.abs(v) * 1.5, hold: hold === "" ? undefined : hold, blink: (t + i) % 3.1 < 0.12 }); });
      // The crowd at the end jumps as the van pulls in.
      const joy = still ? 0 : ramp(q, 5.25, 5.7); for (let i = 0; i < 9; i++) { const x = AT[4] + 118 + i * 17 + (i % 2) * 3, up = joy * Math.abs(Math.sin(t * 5 + i * 1.1)) * 6; if (x + 20 < left || x > left + gw) continue; person(R, x, 4 - up, LOOKS[(i * 3 + 1) % 8], { dir: i % 2 ? 1 : -1, hold: joy > 0.3 ? "wave" : "bag", up: Math.sin(t * 9 + i) }); }
      dusk(0.42);
      for (let i = 0; i < (small ? 14 : 30); i++) { const u = (t * (0.07 + hit(i) * 0.05) + hit(i * 3)) % 1, x = left + ((hit(i * 7) * gw * 1.2 + t * 7 + Math.sin(t + i) * 5 - left * 0.3) % gw + gw) % gw; g.globalAlpha = (1 - night) * 0.9; R(x, mix(-70, 8, u), 2, 1, i % 3 ? "#FFC3DA" : "#FFDD5E"); } g.globalAlpha = 1;
      if (night > 0.2) { g.globalAlpha = night * 0.22; R(AT[4] - 74, 0, 148, 8, "#FFE08A"); R(AT[0] - 54, 0, 108, 8, "#FFE08A"); R(AT[1] - 56, 0, 90, 8, PINK); g.globalAlpha = 1; }
    });

    // The van, with the product on its roof.
    layer(0, () => {
      if (ride.hop !== pressed) { if (pressed !== -9 || ride.hop > 0) hopAt = t; pressed = ride.hop; }
      const j = (t - hopAt) / 0.55, jump = j >= 0 && j < 1 ? Math.sin(j * Math.PI) * 13 : 0, go = Math.min(1, Math.abs(speed) / 90), shake = go > 0.1 && Math.floor(roll / 5) % 2 ? 1 : 0, vx = Math.round(gw * (small ? 0.16 : 0.2)), vy = ground + 20 - Math.round(jump), dir = speed < -14 ? -1 : 1, W = 48;
      const V = pen(g), R: Pen = (x, y, ww, hh, c) => V(dir > 0 ? vx + x : vx + W - x - ww, vy + y, ww, hh, c);
      if (!still && go > 0.25 && jump === 0 && Math.random() < go * 0.5) puffs.push({ x: dir > 0 ? vx - 2 : vx + W, y: vy - 3, a: 1, s: 2 + Math.random() * 3 });
      for (let i = puffs.length - 1; i >= 0; i--) { const p = puffs[i]; p.x -= speed * dt * 0.7; p.y -= dt * 9; p.a -= dt * 1.8; if (p.a <= 0) { puffs.splice(i, 1); continue; } g.globalAlpha = p.a * 0.8; V(p.x, p.y, p.s, p.s, "#FFFFFF"); } g.globalAlpha = 1;
      g.globalAlpha = 0.28; V(vx + 2, ground + 20, W - 2, 2, "#000000"); g.globalAlpha = 1;
      // The product leans back when the van pulls away.
      const lean = clamp(speed / 120, -1, 1) * 4 * dir, P = PACKS[0]; P.forEach((row, b) => [...row].forEach((ch, a) => { if (ch !== ".") R(12 + a * 2 - Math.round(((P.length - b) / P.length) * lean), -46 + b * 2 - shake - (jump > 3 ? 2 : 0), 2, 2, ch === "#" ? PINK : INK); })); R(9, -27 - shake, 17, 2, INK);
      const B: Pen = (x, y, ww, hh, c) => R(x, y - shake, ww, hh, c); B(0, -25, 33, 21, PAPER); B(0, -25, 33, 1, "#FFFFFF"); B(33, -19, 10, 15, PAPER); B(43, -12, 5, 8, PAPER); B(35, -17, 7, 6, "#7F99DD"); B(35, -17, 7, 1, "#C3CEF8"); B(0, -6, 48, 2, RED); B(33, -18, 1, 12, "#D3CAB8"); B(46, -10, 2, 3, YELLOW); B(0, -10, 1, 3, RED); B(37, -15, 3, 4, "#F0B88F"); B(37, -16, 3, 1, INK);
      for (let b = 0; b < 13; b++) for (let a = 0; a < 19; a++) { const m = markAt(a, b); if (m) V(vx + (dir > 0 ? 0 : W - 33) + 7 + a, vy - 21 - shake + b, 1, 1, m === 2 ? RED : INK); }
      for (const c of [10, 38]) { const X = dir > 0 ? vx + c : vx + W - c, a = roll * 0.22; disc(V, X, vy - 3, 4, INK); disc(V, X, vy - 3, 2, "#AEAEA8"); V(X + Math.round(Math.cos(a) * 1.6), vy - 3 + Math.round(Math.sin(a) * 1.6), 1, 1, INK); V(X - Math.round(Math.cos(a) * 1.6), vy - 3 - Math.round(Math.sin(a) * 1.6), 1, 1, INK); }
      dusk(0.22);
      if (night > 0.1) for (let i = 0; i < 11; i++) { g.globalAlpha = night * 0.3 * (1 - i / 11); R(48 + i * 4, -11 - i * 0.6, 4, 5 + i * 1.5, "#FFE08A"); } g.globalAlpha = 1; if (night > 0.1) R(46, -10 - shake, 2, 3, "#FFF6D6");
      if (j >= 0 && j < 2.2) { const X = vx + W - 2, Y = vy - 44; V(X, Y, 25, 12, INK); V(X + 1, Y + 1, 23, 10, "#FFFFFF"); V(X + 3, Y + 12, 4, 3, INK); word(V, "BEEP!", X + 4, Y + 4, 1, RED); }
    });

    // The end: fireworks in the four colours.
    const show = still ? 0 : ramp(q, 5.45, 5.75); if (show > 0) layer(0, () => {
      const V = pen(g); for (let n = 0; n < 5; n++) { const every = 0.62, i = Math.floor(t / every) - n, a = t - i * every; if (i < 0 || a > 2.1) continue; const X = gw * (0.12 + hit(i * 1.7) * 0.8), Y = ground * (0.14 + hit(i * 2.9) * 0.4), r = 12 + hit(i) * 17, c = [PINK, YELLOW, "#7E97FF", RED][((i % 4) + 4) % 4]; if (a < 0.4) { g.globalAlpha = show; V(X, mix(ground, Y, ease(a / 0.4)), 1, 4, "#FFFFFF"); continue; }
        const u = (a - 0.4) / 1.7; g.globalAlpha = show * (1 - u * u); for (let m = 0; m < 36; m++) { const an = (m / 18) * Math.PI * 2, rr = (m < 18 ? 1 : 0.55) * r * ease(u * 1.5); V(X + Math.cos(an) * rr, Y + Math.sin(an) * rr + u * u * 16, u < 0.4 ? 2 : 1, u < 0.4 ? 2 : 1, m % 3 ? c : "#FFFFFF"); } }
      g.globalAlpha = 1;
    });
  };
}
