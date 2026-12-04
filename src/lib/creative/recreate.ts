import "server-only";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { ask, type Block } from "../ai/client";
import { readAssets, saveAsset } from "@/lib/assets/storage";
import { marketContext } from "../research/context";
import { getIdentity } from "../brand/identity";
import { HF_ADS, hfImage, hfPresets, hfPrices, hfRun, hfUpload } from "./higgsfield";
import { presetShoot } from "./shoots";
import { looseBatch } from "../growth/your-ads";

/**
 * Recreate a finished ad style with the brand's own product. The style is a designed ad (a Higgsfield preset); the brand wants THAT design —
 * its layout, typefaces, colours, graphics and light — with its own pack, its own words and its own logo. So Iris first reads the design the
 * way a designer would (every block of type with its typeface, size, colour and place; the staging; the graphics) and writes this brand's
 * words for each block. Ads Studio (GPT Image) then redraws the design from that sheet with the real pack, the template and the logo as
 * references. If Ads Studio returns nothing, the preset renders it instead. Each picture becomes an ad without a campaign until the brand
 * puts it in one.
 */
const Spec = z.object({
  canvas: z.string().describe("The background exactly: colours as hex, texture (paper grain, linen, gradient, photo backdrop), borders or frames, and the light. Under 45 words"),
  product: z.string().describe("How the design stages its product — how many packs, where (% from left and top), how big (% of the height), angle, open or closed, what touches it, its shadow — rewritten for OUR pack, adapted only where our pack's form needs it. Under 55 words"),
  graphics: z.string().describe("Every other graphic element with its place and colour: tape, stickers, frames, circles, arrows, underlines, doodles, bands of colour, textures. Under 60 words"),
  blocks: z.array(z.object({
    role: z.enum(["headline", "subline", "label", "callout", "caption", "tag", "wordmark", "logo"]),
    template: z.string().describe("What the design says here, exactly (for a logo, what it shows)"),
    ours: z.string().describe("What OUR ad says here — the same role and about the same number of characters (±25%). For wordmark or logo: our brand name"),
    where: z.string().describe("Its place and alignment, e.g. 'bottom band, left, 7% from the left edge'"),
    typeface: z.string().describe("The lettering as a type designer would name it: its class and the closest well-known family (e.g. 'condensed grotesque like Druk', 'typewriter mono like Courier', 'hand-drawn marker script'), weight, width, case, letter-spacing, italic, outline or shadow"),
    size: z.string().describe("Cap height as % of the ad's height, e.g. '5%'"),
    colour: z.string().describe("Its colour as hex"),
  })).describe("Every block of type on the design, at most 9"),
  colours: z.array(z.object({
    hex: z.string(), where: z.string(),
    ours: z.string().describe("The hex for our ad: the same — unless this colour echoes the template's own product or brand (its pack colour, its logo colour), then the matching colour of OUR pack"),
  })).describe("The design's main colours, at most 8"),
  hasLogo: z.boolean().describe("True when the design shows its brand's logo or wordmark anywhere (on the ad, not only printed on its product)"),
  primaryText: z.string().describe("The text above the ad in the Facebook and Instagram feed: 1–3 short sentences in the brand's voice"),
  headline: z.string().describe("The headline under the ad in the feed, under 40 characters"),
  cta: z.enum(["Shop now", "Learn more", "Get offer", "Order now", "See more"]),
});
export type RecreateSpec = z.infer<typeof Spec>;
type Spec = RecreateSpec;

export type RecreateIn = { product: string; imageUrl: string; presetId: string; aspect: "4:5" | "9:16" | "1:1"; n: number };
export type RecreateOut = { ids: string[]; adIds: string[]; error?: string };

/** What both steps read: the style, the brand's name, facts and words to avoid, and its current logo. */
async function contextFor(brandId: string, input: { product: string; presetId: string }) {
  const style = (await hfPresets().catch(() => [])).find((x) => x.id === input.presetId) ?? null;
  const [[b], market, id] = await Promise.all([
    db.select({ name: schema.brands.name }).from(schema.brands).where(eq(schema.brands.id, brandId)),
    marketContext(brandId, input.product).catch(() => null), getIdentity(brandId).catch(() => null),
  ]);
  const brand = b?.name ?? "the brand";
  // The brand's current logo, from the Brand kit — a raster file the image model can copy (an SVG can't go in).
  const [logo] = id?.logo ? await readAssets(and(eq(schema.brandAssets.id, id.logo), eq(schema.brandAssets.brandId, brandId))).catch(() => []) : [];
  const logoOk = Boolean(logo && /^image\/(png|jpe?g|webp)$/.test(logo.mime));
  const facts = [...(id?.claims ?? []), ...(market?.positioning?.proofWeCanUse ?? [])].map((f) => f.trim()).filter(Boolean).slice(0, 8);
  const never = [...(id?.avoid ?? []), ...(market?.positioning?.stayAwayFrom ?? [])].slice(0, 8);
  return { style, brand, logo: logo ?? null, logoOk, facts, never, voice: id?.tone ?? market?.positioning?.voice ?? null };
}

/** Step 1 — Iris reads the design, the pack and the logo, and writes our words for every block. Null when she can't. */
export async function readStyle(brandId: string, input: Omit<RecreateIn, "n">): Promise<{ spec: RecreateSpec | null; error?: string }> {
  const { style, brand, logo, logoOk, facts, never, voice } = await contextFor(brandId, input);
  if (!style?.cover) return { spec: null, error: "That style isn’t available any more — pick another." };
  const blocks: Block[] = [
    { type: "text", text: `The design to recreate — “${style.name}” (${style.group}):` }, { type: "image", source: { type: "url", url: style.cover } },
    { type: "text", text: `OUR product, the real pack — “${input.product}”:` }, { type: "image", source: { type: "url", url: input.imageUrl } },
    ...(logoOk && logo ? [{ type: "text" as const, text: "OUR logo:" }, { type: "image" as const, source: { type: "base64" as const, media_type: logo.mime as "image/png", data: logo.data.toString("base64") } }] : []),
  ];
  const spec = await ask("iris", {
    system: `You are Iris, Kaviar's creative strategist with a senior graphic designer's eye. The brand ${brand} wants the design shown first recreated EXACTLY for its own product: the same layout, typefaces, type sizes, colours, background, graphics, light and camera — only the product, the words and the logo change. Read the design like a designer handing it to another: every block of type with its exact typeface style, size, colour and place; how the product is staged; every graphic element.
Then write OUR words for each block: the same job and about the same length as the design's words, true for our product. Use what is printed on our pack, the facts given and the plain use of the product — never a benefit, result, number, price, discount, rating, award or medical claim beyond them. Never reuse the design's brand name, product name or sentences. A wordmark or logo block is ours: our brand name.
Colours stay the design's, except a colour that only echoes the design's own product or brand (its pack colour, its logo colour): that one takes the matching colour of our pack.`,
    content: [...blocks, { type: "text", text: JSON.stringify({ brand, product: input.product, facts, neverSay: never, voice, format: input.aspect }) }],
    schema: Spec,
    maxTokens: 4000,
  });
  if (spec) { spec.blocks = spec.blocks.slice(0, 9); spec.colours = spec.colours.slice(0, 8); }
  return { spec: spec ?? null };
}

/** Step 2 — redraw the design from Iris's sheet (or with the preset, without one), save each picture and make it an ad. */
export async function drawStyle(brandId: string, memberId: string | null, input: RecreateIn, given: unknown): Promise<RecreateOut> {
  const { style, brand, logo, logoOk, facts, never } = await contextFor(brandId, input);
  if (!style?.cover) return { ids: [], adIds: [], error: "That style isn’t available any more — pick another." };
  const parsed = Spec.safeParse(given), spec = parsed.success ? parsed.data : null;

  if (spec) { spec.blocks = spec.blocks.slice(0, 9); spec.colours = spec.colours.slice(0, 8); }
  const n = Math.min(4, Math.max(1, Math.round(input.n) || 1));
  const prices = await hfPrices().catch(() => null);
  const cost = prices?.photos.ads ?? null;
  let urls: string[] = [], engine = `Higgsfield · Ads Studio · ${style.name}`, error: string | undefined;
  if (spec) {
    const refs = [input.imageUrl, style.cover];
    const logoUrl = spec.hasLogo && logoOk && logo ? await hfUpload(logo.data, logo.mime).catch(() => "") : "";
    if (logoUrl) refs.push(logoUrl);
    const prompt = brief(spec, { brand, product: input.product, aspect: input.aspect, logo: Boolean(logoUrl), never });
    const rs = await Promise.all(Array.from({ length: n }, () => hfRun(HF_ADS, { prompt, image_urls: refs, aspect_ratio: input.aspect, batch_size: 1 }, 230_000)));
    urls = rs.map((r) => r.out?.images?.[0]?.url).filter((u): u is string => Boolean(u));
    if (urls.length < n) error = rs.find((r) => r.error)?.error ?? "One of the pictures didn’t come back.";
    if (!urls.length && /credit|safety|busy/i.test(error ?? "")) return { ids: [], adIds: [], error };
  }
  let ids: string[] = [];
  if (urls.length) {
    for (const url of urls) {
      try {
        const img = await hfImage(url);
        const [row] = await saveAsset({
          brandId, kind: "imagery", name: `${input.product.slice(0, 40)} · ${style.name.slice(0, 40)}`, mime: img.mime.startsWith("image/") ? img.mime : "image/png", size: img.data.byteLength, data: img.data,
          meta: { ai: true, finished: true, prompt: `Recreated · ${style.group} · ${style.name}`, product: input.product, engine, preset: { id: style.id, name: style.name },
            concept: { angle: `Recreated from “${style.name}”`, headline: spec?.blocks.find((x) => x.role === "headline")?.ours ?? "", sub: spec?.blocks.find((x) => x.role === "subline")?.ours ?? "",
              callouts: (spec?.blocks ?? []).filter((x) => x.role === "callout").map((x) => x.ours), facts }, ...(cost != null ? { cost } : {}) },
          createdBy: memberId,
        });
        ids.push(row.id);
      } catch (e) { error = (e as Error).message.slice(0, 160); }
    }
  } else {
    // Iris or Ads Studio couldn't: the preset renders it, held to our words.
    if (spec) console.error("recreate: ads studio returned nothing —", error);
    const r = await presetShoot(brandId, memberId, { product: input.product, imageUrl: input.imageUrl, presetId: style.id, aspect: input.aspect, n,
      facts: spec ? spec.blocks.filter((x) => x.role !== "logo" && x.role !== "wordmark").map((x) => x.ours) : facts });
    ids = r.ids; error = r.error; engine = "preset";
  }
  if (!ids.length) return { ids, adIds: [], error: error ?? "No picture came back." };

  // ---- Each picture is an ad, without a campaign until the brand puts it in one.
  const batchId = await looseBatch(brandId, memberId);
  const start = Number((await db.execute(sql`select coalesce(max(position), -1)::int + 1 as n from ads where batch_id = ${batchId}`)).rows[0]?.n ?? 0);
  const headline = spec?.headline.trim().slice(0, 40) || input.product.slice(0, 40);
  const made = await db.insert(schema.ads).values(ids.map((assetId, i) => ({
    batchId, brandId, position: start + i, format: "static" as const,
    hook: (spec?.blocks.find((x) => x.role === "headline")?.ours ?? headline).slice(0, 120), primaryText: (spec?.primaryText ?? "").slice(0, 1200), headline,
    cta: spec?.cta ?? "Shop now", offer: "No offer", product: input.product, imageUrl: `/api/assets/${assetId}`,
    why: `Recreated from the “${style.name}” style${engine === "preset" ? "" : " — its layout, type and colours, with this product"}.`.slice(0, 300),
  }))).returning({ id: schema.ads.id });
  return { ids, adIds: made.map((m) => m.id), error };
}

/** The brief Ads Studio renders from: the design is the template, and only the product, the words, the logo and product-colours change. */
function brief(s: Spec, o: { brand: string; product: string; aspect: RecreateIn["aspect"]; logo: boolean; never: string[] }): string {
  const words = s.blocks.filter((x) => x.role !== "logo");
  const swaps = s.colours.filter((c) => c.ours && c.ours.toLowerCase() !== c.hex.toLowerCase());
  const logoBlock = s.blocks.find((x) => x.role === "logo" || x.role === "wordmark");
  return [
    "RECREATE THIS DESIGN",
    "Reference image 2 is a finished ad design. Recreate it EXACTLY for a different product, as if the same designer made both one after the other: the same layout and proportions, the same typefaces, type sizes, weights, case and letter-spacing, the same colours, background, textures and graphic elements, the same light, camera angle and shadows.",
    o.aspect === "9:16" ? "Format: vertical 9:16 — keep the design's order and proportions, extend its background to fill the height, and keep the top 14% and the bottom 20% free of words." : o.aspect === "1:1" ? "Format: square 1:1 — keep the design's order and proportions." : "Format: portrait 4:5 — keep the design's order and proportions.",
    "",
    "WHAT CHANGES — ONLY THIS",
    `1. The product. Reference image 1 is the real pack of ${o.product}: put it where the design's product is, staged the same way — ${s.product} Keep the pack exactly: shape, cap, label layout, printed words and colours. Never redraw or relabel it.`,
    `2. The words. Replace each piece of text in its own place, keeping its typeface, size, colour and case:\n${words.map((x) => `- ${x.role} — ${x.where}; ${x.typeface}; cap height ${x.size}; ${x.colour}: “${x.ours}” (instead of “${x.template}”)`).join("\n")}`,
    logoBlock ? (o.logo
      ? `3. The logo. Where the design shows its brand's logo (${logoBlock.where}), put OUR logo from reference image 3 instead, at the same size — copy its letterforms and symbol exactly; it may be set in one solid colour to sit on that background, never redrawn.`
      : `3. The logo. Where the design shows its brand's logo (${logoBlock.where}), set our brand name “${o.brand}” in the same style and size — no invented symbol.`) : "",
    swaps.length ? `${logoBlock ? 4 : 3}. Colours that belonged to the design's product now follow ours: ${swaps.map((c) => `${c.where} ${c.hex} → ${c.ours}`).join("; ")}.` : "",
    "",
    "KEEP FROM THE DESIGN",
    `Background: ${s.canvas}`,
    `Graphics: ${s.graphics}`,
    "",
    "RULES",
    "Every word on the ad is listed above, spelled exactly; no other words. Never copy the design's brand name, product name, logo or sentences.",
    "No price, discount, percentage, rating, award, review or medical claim beyond the words above. No button or badge with words such as “Shop now” — the platform adds its own.",
    ...(o.never.length ? [`Never say or imply: ${o.never.join("; ")}.`] : []),
    "All lettering fully inside the frame with a 5% margin, nothing cut off or repeated. No watermark, no QR code, no other company's logo.",
  ].filter(Boolean).join("\n").slice(0, 8000);
}

/** Both steps in one go. */
export async function recreateStyle(brandId: string, memberId: string | null, input: RecreateIn): Promise<RecreateOut> {
  const r = await readStyle(brandId, input);
  return drawStyle(brandId, memberId, input, r.spec);
}
