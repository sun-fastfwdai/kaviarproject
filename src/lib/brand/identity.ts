import "server-only";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { aiFailure, ask, type Block } from "../ai/client";
import { readPage, styleEvidence } from "../ai/site";
import { read, write } from "../seo/run";
import type { MarketReport, Positioning } from "../research/types";
import type { IgFeed } from "../meta/instagram";
import { cleanIdentity, type Identity } from "./identity-rules";

/**
 * The brand's identity, read by Iris from what Kaviar is connected to — the Shopify store (its catalogue and its storefront's words,
 * colours and fonts), the brand's Instagram, and its market research — never typed in from scratch. The brand edits it on the Brand page;
 * every agent that writes or designs an ad reads it (see identityBrief).
 */
export const ID_KEY = "brand-identity";

export const getIdentity = async (brandId: string): Promise<Identity | null> => {
  const r = await read<Identity>(brandId, ID_KEY).catch(() => null);
  return r?.at ? cleanIdentity(r) : null;
};
export async function saveIdentity(brandId: string, v: unknown, edited = true): Promise<Identity> {
  const i = cleanIdentity(v);
  const out = { ...i, ...(edited ? { edited: new Date().toISOString() } : {}) };
  await write(brandId, ID_KEY, out as unknown as Record<string, unknown>);
  return out;
}

const Out = z.object({
  what: z.string().describe("What the brand does, in one or two plain sentences — no fluff"),
  claims: z.array(z.string()).describe("2–5 things that make it special, each one sentence, only what the sources support"),
  tone: z.string().describe("How the brand talks, 2–4 sentences a copywriter can follow"),
  use: z.array(z.string()).describe("6–14 words and short phrases the brand itself uses"),
  avoid: z.array(z.string()).describe("3–10 words or claims it must not use"),
  category: z.string().describe("The category in 2–4 words, e.g. 'Sensitive-skin skincare'"),
  needs: z.array(z.string()).describe("5–10 category needs written as the buyer says them: 'I need …', 'I hate …', 'I want …'"),
  audiences: z.array(z.object({ name: z.string(), context: z.string().describe("Who they are, what they want, in 1–2 sentences") })).describe("2–5 audiences"),
  colors: z.array(z.object({ hex: z.string(), role: z.enum(["Primary", "Secondary", "Accent", "Background", "Text"]) })).describe("3–6 brand colours chosen from the colour evidence"),
  heading: z.string().describe("The heading font from the font evidence, or empty"),
  body: z.string().describe("The body font from the font evidence, or empty"),
});

/** Iris reads the brand from its connected sources and writes its identity (the brand's own edits are replaced — the page asks first). */
export async function readIdentity(brandId: string): Promise<{ identity?: Identity; error?: string }> {
  const C = schema.connections, R = schema.marketResearch, A = schema.brandAssets;
  const [[b], [shop], products, [research], ig, [logo]] = await Promise.all([
    db.select({ name: schema.brands.name, website: schema.brands.website, category: schema.brands.category }).from(schema.brands).where(eq(schema.brands.id, brandId)),
    db.select({ details: C.details, externalId: C.externalId }).from(C).where(and(eq(C.brandId, brandId), eq(C.provider, "shopify"))).limit(1),
    db.execute(sql`select title, product_type as type, vendor, price_min::float8 as price, image_url as image from shop_products where brand_id = ${brandId} and coalesce(status, 'ACTIVE') = 'ACTIVE' order by total_inventory desc nulls last limit 30`).then((r) => r.rows as { title: string; type: string | null; vendor: string | null; price: number | null; image: string | null }[]),
    db.select({ report: R.report, positioning: R.positioning }).from(R).where(and(eq(R.brandId, brandId), sql`${R.report} is not null`)).orderBy(desc(R.updatedAt)).limit(1),
    read<IgFeed>(brandId, "instagram").catch(() => null),
    db.select({ id: A.id }).from(A).where(and(eq(A.brandId, brandId), eq(A.kind, "logo"))).orderBy(desc(A.createdAt)).limit(1),
  ]);
  if (!b) return { error: "Brand not found." };
  const host = (shop?.details as { primaryHost?: string } | undefined)?.primaryHost ?? b.website?.replace(/^https?:\/\//, "").replace(/\/.*$/, "") ?? null;
  const page = host ? await readPage(`https://${host}`).catch(() => null) : null;
  const style = page ? await styleEvidence(page).catch(() => null) : null;
  const rep = research?.report as MarketReport | null | undefined, pos = research?.positioning as Positioning | null | undefined;
  const posts = (ig?.posts ?? []).slice(0, 12).map((p) => p.caption.slice(0, 300)).filter(Boolean);
  const sources = [shop ? "Shopify" : null, page ? "your website" : null, posts.length ? "Instagram" : null, rep ? "market research" : null].filter((x): x is string => Boolean(x));
  if (!sources.length) return { error: "Connect Shopify first — Kaviar reads your brand from your store." };
  const hero = products.find((p) => p.image?.startsWith("https://"));
  const blocks: Block[] = hero ? [{ type: "text", text: `The brand's best-stocked product, ${hero.title}:` }, { type: "image", source: { type: "url", url: hero.image! } }] : [];
  const out = await ask("iris", {
    system: `You are Iris, Kaviar's analyst. Write a brand's identity for the team that makes its ads: what it does, what makes it special, how it talks, the needs of its category, who it sells to, and its colours and fonts.
Use only what the sources show — its Shopify catalogue, the words on its own storefront, its Instagram captions and its market research. Never invent a claim, an award, a number or a certification. Plain, specific words; nothing any brand could say.
Colours: choose 3–6 from the colour evidence (the storefront's own CSS, most used first) and from the product pack shown; skip pure greys used only for borders. Fonts: from the font evidence only.`,
    content: [...blocks, { type: "text", text: JSON.stringify({
      brand: b.name, store: host, category: b.category,
      catalogue: products.map((p) => ({ title: p.title, type: p.type, vendor: p.vendor, price: p.price })),
      storefront: page ? { title: page.title, description: page.description, text: page.text.slice(0, 7000) } : null,
      colourEvidence: style?.colors.slice(0, 16) ?? [], fontEvidence: style?.fonts.slice(0, 6) ?? [],
      instagram: posts.length ? { account: ig?.account?.username ?? null, captions: posts } : null,
      research: rep ? { summary: rep.summary, buyers: rep.segments.slice(0, 5).map((s) => ({ name: s.name, who: s.who, need: s.need })), positioning: pos?.statement ?? null, voice: pos?.voice ?? null, proof: pos?.proof?.slice(0, 6) ?? [] } : null,
    }) }],
    schema: Out,
    maxTokens: 5000,
  });
  if (!out) return { error: aiFailure() ?? "Iris couldn’t read the brand right now — try again." };
  const identity = await saveIdentity(brandId, { ...out, at: new Date().toISOString(), sources, fonts: { heading: out.heading, body: out.body }, logo: logo?.id ?? null }, false);
  return { identity };
}
