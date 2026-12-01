import "server-only";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { generateImage } from "ai";
import { gateway } from "@ai-sdk/gateway";
import { db, schema } from "../db";
import { ask } from "../ai/client";
import { readAssets, saveAsset } from "../assets/storage";
import { hfImage, hfReady, hfRun, hfUpload, HF_PHOTO, imageSize } from "./higgsfield";
import { SHOOT_MODEL } from "./shoots";
import type { AdDesign, Layer } from "../db/schema";

/**
 * A finished ad, taken apart so it can be edited: Otto reads every piece of type on it — the wordmark, the headline, the supporting line,
 * the callouts — with where it sits, how big, which weight and colour; an image model then paints the same picture with that type taken
 * out (the product, and the words printed on its own pack, untouched). The result is the ad's design: the clean picture as the bottom
 * layer and each piece of type as its own layer — opened by Kaviar's Editor and by Creatomate's. The finished picture stays the ad's
 * picture until the brand saves an edit.
 */
const Blocks = z.object({ blocks: z.array(z.object({
  role: z.enum(["brand", "headline", "sub", "callout", "badge", "cta", "other"]),
  text: z.string().describe("Exactly as written, line breaks as \\n"),
  x: z.number().describe("Left edge of the box around all its lines, 0–1 of the ad's width"), y: z.number().describe("Top edge of that box, 0–1 of the ad's height"),
  w: z.number().describe("Width of that box, 0–1 of the ad's width"), h: z.number().describe("Height of that box, 0–1 of the ad's height"),
  capHeight: z.number().describe("Height of one capital letter in pixels, if the ad were 1080 pixels wide"), lines: z.number().describe("How many lines it is set on"),
  weight: z.number().describe("400, 500, 600, 700 or 800"), color: z.string().describe("Hex"), align: z.enum(["left", "center", "right"]),
  font: z.enum(["sans", "serif", "display", "condensed"]).describe("serif: high-contrast serif; display: bold geometric or heavy; condensed: tall narrow; sans: any other sans"),
  upper: z.boolean(), background: z.string().nullable().describe("Hex of a pill or box behind it, or null"),
})) });

const PLATE = "This is an edit, not a new picture. Remove every piece of graphic text from this advertisement — the headline, the supporting lines, the brand wordmark, the callouts, badges, icons beside them and any button — and fill only those areas with the background that would be behind them. Every other pixel stays exactly where it is: do not move, resize, re-crop, relight or recolour the product, its printed label and the words on that label, the props or the scene. Same framing, same size, same position. Do not add anything.";

/** Otto holds the clean picture to the ad it came from: same product, same place and size, same scene — and no graphic type left. */
async function samePicture(ad: { data: Buffer; mime: string }, plate: { data: Buffer; mime: string }): Promise<boolean> {
  const img = (x: { data: Buffer; mime: string }) => ({ type: "image" as const, source: { type: "base64" as const, media_type: (/^image\/(png|jpeg|webp)$/.test(x.mime) ? x.mime : "image/png") as "image/png" | "image/jpeg" | "image/webp", data: x.data.toString("base64") } });
  const r = await ask("otto", {
    system: "Compare an advertisement with the same picture after its graphic type was removed. Answer whether the second keeps the product at the same position and size, the same framing and scene, and has no graphic type left (words printed on the product's own label are expected to stay).",
    content: [{ type: "text", text: "The ad:" }, img(ad), { type: "text", text: "Without its type:" }, img(plate)],
    schema: z.object({ sameProductPlaceAndSize: z.boolean(), sameScene: z.boolean(), typeGone: z.boolean() }), maxTokens: 400,
  }).catch(() => null);
  return !r || (r.sameProductPlaceAndSize && r.sameScene && r.typeGone);
}

async function cleanPlate(data: Buffer, mime: string): Promise<{ data: Buffer; mime: string } | null> {
  // Flux Kontext (through Vercel's AI Gateway) edits a picture in place, keeping what it isn't asked to change.
  try {
    const r = await generateImage({ model: gateway.imageModel(SHOOT_MODEL), prompt: { images: [new Uint8Array(data)], text: PLATE }, maxRetries: 1 });
    if (r.image?.uint8Array?.byteLength) return { data: Buffer.from(r.image.uint8Array), mime: r.image.mediaType || "image/png" };
  } catch (e) { console.error("plate · gateway", (e as Error).message.slice(0, 160)); }
  if (!hfReady()) return null;
  try {
    const url = await hfUpload(data, mime);
    const r = await hfRun(HF_PHOTO, { prompt: PLATE, image_urls: [url], aspect_ratio: "3:4", resolution: "2k", quality: "high", enhance_prompt: false }, 150_000);
    const out = r.out?.images?.[0]?.url;
    return out ? await hfImage(out) : null;
  } catch (e) { console.error("plate · higgsfield", (e as Error).message.slice(0, 160)); return null; }
}

export async function splitAd(brandId: string, memberId: string, adId: string, planKey: string): Promise<{ design?: AdDesign; error?: string }> {
  const [ad] = await db.select({ id: schema.ads.id, image: schema.ads.imageUrl, design: schema.ads.design, product: schema.ads.product }).from(schema.ads).where(and(eq(schema.ads.id, adId), eq(schema.ads.brandId, brandId)));
  if (!ad) return { error: "That ad is no longer there." };
  if (ad.design?.split === 2 && ad.design.layers?.length && ad.design.image) return { design: ad.design };
  const id = /^\/api\/assets\/([0-9a-f-]{36})/.exec(ad.image ?? "")?.[1];
  if (!id) return { error: "This ad’s picture is a store photo, not a finished ad — there is nothing to take apart." };
  const [a] = await readAssets(and(eq(schema.brandAssets.id, id), eq(schema.brandAssets.brandId, brandId)), 1);
  if (!a || !/^image\/(png|jpeg|webp)$/.test(a.mime)) return { error: "The ad’s picture couldn’t be read." };
  const [read, plate] = await Promise.all([
    ask("otto", {
      system: "You take a finished advertisement apart for a designer. List every piece of graphic type set ON the ad — the brand wordmark, headline, supporting lines, callouts, badges, button — with its exact words, where it sits and how it is styled. Do NOT list words printed on the product's own label or packaging; they belong to the photo. Measure carefully: positions and widths as fractions of the whole ad, sizes as if the ad were 1080 pixels wide.",
      content: [{ type: "text", text: "The ad:" }, { type: "image", source: { type: "base64", media_type: a.mime as "image/png" | "image/jpeg" | "image/webp", data: a.data.toString("base64") } }],
      schema: Blocks, maxTokens: 3000,
    }),
    // The clean picture, checked against the ad; drawn once more if the product moved or type is left.
    cleanPlate(a.data, a.mime).then(async (p) => (p && !(await samePicture(a, p)) ? (await cleanPlate(a.data, a.mime)) ?? p : p)),
  ]);
  if (!read?.blocks.length) return { error: "Otto couldn’t read the type on this ad." };
  if (!plate) return { error: "The picture without its words didn’t come back — try again." };
  const z1 = (v: number) => Math.min(1, Math.max(0, v));
  const layers: Layer[] = read.blocks.slice(0, 12).map((b, i) => ({
    id: `l${i}`, kind: b.role === "cta" || b.role === "badge" || b.background ? "badge" : "text", text: b.text.slice(0, 200), role: b.role,
    // A box a little roomier than measured, so the same words fit in the editors' fonts; the type is fitted inside it.
    x: z1(b.x - 0.01), y: z1(b.y - 0.005), w: Math.max(0.1, Math.min(1 - z1(b.x - 0.01), b.w * 1.12 + 0.02)), h: Math.max(0.02, Math.min(1 - z1(b.y), b.h * 1.15 + 0.01)),
    size: Math.min(200, Math.max(12, Math.round(b.capHeight / 0.7))), font: b.font, weight: [400, 500, 600, 700, 800].includes(b.weight) ? b.weight : 600,
    color: /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : "#121212", align: b.align, upper: b.upper, ...(b.background && /^#[0-9a-f]{6}$/i.test(b.background) ? { bg: b.background } : {}),
  }));
  const dims = imageSize(plate.data);
  const [row] = await saveAsset({ brandId, kind: "imagery", name: `${(ad.product ?? "Ad").slice(0, 40)} · without its words`, mime: plate.mime, size: plate.data.byteLength, data: plate.data,
    meta: { ai: true, plan: planKey, ad: adId, edit: "plate", ...(dims ? { width: dims.w, height: dims.h } : {}) }, createdBy: memberId });
  const design: AdDesign = { image: `/api/assets/${row.id}`, overlay: 0, layers, split: 2 };
  await db.update(schema.ads).set({ design, updatedAt: new Date() }).where(eq(schema.ads.id, adId));
  return { design };
}

/** The design as Creatomate's RenderScript: the clean picture, then every piece of type as its own text element, in the same fonts as Kaviar's Editor. */
export function designScript(picture: string, layers: Layer[]): Record<string, unknown> {
  const vmin = 1080 / 100; // a 1080 × 1350 canvas: 1 vmin is 10.8 px
  const family = (l: Layer) => (l.font === "serif" ? "DM Serif Display" : l.font === "condensed" ? "Anton" : "Poppins");
  return {
    output_format: "png", width: 1080, height: 1350,
    elements: [
      { type: "image", name: "Picture", track: 1, source: picture, fit: "cover" },
      ...layers.map((l, i) => ({
        type: "text", name: l.role ? `${l.role[0].toUpperCase()}${l.role.slice(1)}` : `Text ${i + 1}`, track: i + 2,
        text: l.upper ? l.text.toUpperCase() : l.text, font_family: family(l), font_weight: l.weight ?? 600, line_height: "115%",
        // Measured off the finished ad: the type fits its box, never larger than the size read off it.
        ...(l.h ? { font_size: null, font_size_maximum: `${(l.size / vmin).toFixed(2)} vmin`, font_size_minimum: `${((l.size * 0.45) / vmin).toFixed(2)} vmin`, height: `${(l.h * 100).toFixed(2)}%` } : { font_size: `${(l.size / vmin).toFixed(2)} vmin` }),
        fill_color: l.color, x: `${(l.x * 100).toFixed(2)}%`, y: `${(l.y * 100).toFixed(2)}%`, x_anchor: "0%", y_anchor: "0%", width: `${(l.w * 100).toFixed(2)}%`,
        x_alignment: l.align === "center" ? "50%" : l.align === "right" ? "100%" : "0%", y_alignment: "50%",
        ...(l.bg ? { background_color: l.bg, background_x_padding: "30%", background_y_padding: "20%", background_border_radius: "40%" } : {}),
      })),
    ],
  };
}
