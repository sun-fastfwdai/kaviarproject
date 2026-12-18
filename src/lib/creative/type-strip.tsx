import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

/**
 * Words for a video, drawn as see-through pictures that ffmpeg lays over the frames. The ffmpeg on our servers can't be relied on to
 * draw type itself (its "drawtext" is an optional part, and ads with words failed there while ads without were fine).
 */
let font: Promise<ArrayBuffer> | null = null;
const bold = () => (font ??= readFile(join(process.cwd(), "src/lib/creative/fonts/Poppins-Bold.ttf")).then((b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer));
async function draw(el: React.ReactElement, width: number, height: number): Promise<Buffer> {
  const res = new ImageResponse(el, { width, height, fonts: [{ name: "Poppins", data: await bold(), weight: 700, style: "normal" }] });
  return Buffer.from(await res.arrayBuffer());
}
const even = (n: number) => Math.ceil(n / 2) * 2;

/** Our line at the top of an ad: black on white boxes, one under the other. */
export async function hookStrip(lines: string[], w: number): Promise<Buffer> {
  const k = w / 1080, size = Math.round(60 * k), row = Math.round(size * 1.6);
  return draw(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", fontFamily: "Poppins", fontWeight: 700 }}>
      {lines.map((l, i) => <div key={i} style={{ display: "flex", alignItems: "center", height: row, padding: `0 ${Math.round(24 * k)}px`, backgroundColor: "#fff", color: "#111", fontSize: size, lineHeight: 1, whiteSpace: "nowrap" }}>{l}</div>)}
    </div>, w, even(row * lines.length));
}

/** One caption: white with a dark edge, so it reads on any picture. */
export async function captionStrip(text: string, w: number): Promise<Buffer> {
  const k = w / 1080, size = Math.round(58 * k), e = Math.max(2, Math.round(5 * k));
  const edge = [[e, 0], [-e, 0], [0, e], [0, -e], [e, e], [-e, e], [e, -e], [-e, -e]].map(([x, y]) => `${x}px ${y}px 0 rgba(0,0,0,.85)`).join(", ");
  return draw(
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "Poppins", fontWeight: 700, fontSize: size, lineHeight: 1, color: "#fff", textShadow: edge, whiteSpace: "nowrap" }}>{text}</div>, w, even(size * 1.9));
}
