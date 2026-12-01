import "server-only";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { ask, searchWeb } from "../ai/client";
import { readPage } from "../ai/site";
import { parseReviews, type Quote } from "./reviews-rules";

/**
 * Where customers' words come from, without anyone pasting them: the reviews the brand's own product pages show (whatever review app it
 * uses), and what customers say about it on the public web — found by Iris with web search, each tied to the page it came from.
 */
export async function findReviews(brandId: string, product: string): Promise<{ store: Quote[]; web: Quote[]; app: string | null; host: string | null }> {
  const [[shop], rows] = await Promise.all([
    db.select({ details: schema.connections.details }).from(schema.connections).where(and(eq(schema.connections.brandId, brandId), eq(schema.connections.provider, "shopify"))).limit(1),
    db.execute(sql`select title, handle, vendor from shop_products where brand_id = ${brandId} and handle is not null and coalesce(status, 'ACTIVE') = 'ACTIVE'
      order by (title = ${product}) desc, total_inventory desc nulls last limit 4`).then((r) => r.rows as { title: string; handle: string; vendor: string | null }[]),
  ]);
  const host = (shop?.details as { primaryHost?: string } | undefined)?.primaryHost ?? null;
  const [b] = await db.select({ name: schema.brands.name }).from(schema.brands).where(eq(schema.brands.id, brandId));
  const brand = rows.find((r) => r.vendor)?.vendor ?? b?.name ?? "";

  // 1 · The brand's own product pages — this product first.
  const pages = host ? await Promise.all(rows.map((r) => readPage(`https://${host}/products/${r.handle}`).catch(() => null))) : [];
  let app: string | null = null;
  const store: Quote[] = [];
  for (const pg of pages) if (pg) { const r = parseReviews(pg.html); app ??= r.app; for (const q of r.reviews) if (!store.some((x) => x.text === q.text)) store.push(q); }

  // 2 · The public web, read by Iris. Only a review tied to a page she actually read is kept.
  const found = await searchWeb({
    system: `You find what real customers say about a brand's product on the public web — review sites (Trustpilot, Amazon, Sephora, Ulta, Influenster), Reddit threads, YouTube and blog comments. Search for the brand and its product. Quote customers word for word, each quote right after the page it comes from. Only genuine customer words; no marketing copy, no press, no paraphrase. If you find none, say so.`,
    prompt: `Brand: ${brand}${host ? ` (store ${host})` : ""}. Product: ${product}. Find up to 8 customer reviews or comments about this product; if it has too few, about the brand's other products — say which product each one is about.`, maxUses: 6,
  }).catch(() => null);
  let web: Quote[] = [];
  if (found?.sources.length) {
    const out = await ask("iris", {
      system: "From these research notes, list each customer quote exactly as written in the notes, with the number of the source it is marked with ([S#]). Skip anything that isn't a customer's own words.",
      content: `${found.text}\n\nSources:\n${found.sources.map((s, i) => `S${i + 1}: ${s.title} — ${s.url}`).join("\n")}`,
      schema: z.object({ quotes: z.array(z.object({ text: z.string(), source: z.number().describe("The N of S#"), stars: z.number().nullable() })) }),
      maxTokens: 3000,
    });
    web = (out?.quotes ?? []).map((q) => { const s = found.sources[q.source - 1]; return s ? { text: q.text.replace(/^["“]|["”]$/g, "").trim().slice(0, 400), source: siteOf(s.url), url: s.url, stars: q.stars, quotable: false } : null; })
      .filter((q): q is NonNullable<typeof q> => Boolean(q && q.text.length >= 12)).slice(0, 8);
  }
  return { store: store.slice(0, 12), web, app, host };
}
const siteOf = (url: string) => { try { const h = new URL(url).hostname.replace(/^www\./, ""); return /trustpilot/.test(h) ? "Trustpilot" : /amazon\./.test(h) ? "Amazon" : /reddit/.test(h) ? "Reddit" : /sephora/.test(h) ? "Sephora" : /ulta/.test(h) ? "Ulta" : /youtube/.test(h) ? "YouTube" : h; } catch { return "The web"; } };
