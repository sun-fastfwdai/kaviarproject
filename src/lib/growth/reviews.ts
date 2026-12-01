import "server-only";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { ask, searchWeb } from "../ai/client";
import { readPage } from "../ai/site";
import { parseReviews, type Quote } from "./reviews-rules";
import { tpBusiness, tpQuotes, tpReady } from "./trustpilot";
import { getCompete } from "../seo/bench";

/**
 * Where customers' words come from, without anyone pasting them: the reviews the brand's own product pages show (whatever review app it
 * uses), and what customers say about it on the public web — found by Iris with web search, each tied to the page it came from.
 */
export async function findReviews(brandId: string, product: string): Promise<{ store: Quote[]; web: Quote[]; app: string | null; host: string | null; trustpilot: { ready: boolean; found: boolean; reviews: number | null; score: number | null } }> {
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
      system: "From these research notes, list each customer quote exactly as written in the notes, with the number of its source: the S# it is marked with, or else the S# whose address or title matches the page the notes list it under. Skip anything that isn't a customer's own words, and any quote whose page isn't in the list.",
      content: `${found.text}\n\nSources:\n${found.sources.map((s, i) => `S${i + 1}: ${s.title} — ${s.url}`).join("\n")}`,
      schema: z.object({ quotes: z.array(z.object({ text: z.string(), source: z.number().describe("The N of S#"), stars: z.number().nullable() })) }),
      maxTokens: 3000,
    });
    web = (out?.quotes ?? []).map((q) => { const s = found.sources[q.source - 1]; return s ? { text: q.text.replace(/^["“]|["”]$/g, "").trim().slice(0, 400), source: siteOf(s.url), url: s.url, stars: q.stars, quotable: false } : null; })
      .filter((q): q is NonNullable<typeof q> => Boolean(q && q.text.length >= 12)).slice(0, 8);
  }
  // 3 · Trustpilot, when its key is in: the brand's own page there (found by its store's address).
  const tp = host ? await tpBusiness(brandId, host).catch(() => null) : null;
  if (tp) web = [...tpQuotes(tp), ...web.filter((q) => q.source !== "Trustpilot")].slice(0, 12);
  return { store: store.slice(0, 12), web, app, host, trustpilot: { ready: tpReady(), found: Boolean(tp), reviews: tp?.reviews ?? null, score: tp?.score ?? null } };
}

/**
 * What competitors' buyers praise, complain about and still want — read from their reviews on the public web (and on Trustpilot when
 * its key is in). Each becomes a need for the brand's ads to answer, in its own words, never naming who said it or quoting them.
 */
export async function competitorNeeds(brandId: string, names: string[], product: string): Promise<Quote[]> {
  const want = [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 3);
  if (!want.length) return [];
  const sites = (await getCompete(brandId).catch(() => null))?.rivals ?? [];
  const siteOfName = (n: string) => sites.find((r) => r.name.toLowerCase().includes(n.toLowerCase().split(/\s+/)[0]) || n.toLowerCase().includes(r.name.toLowerCase().split(/\s+/)[0]))?.url ?? null;
  const tp = await Promise.all(want.map((n) => { const u = siteOfName(n); return u ? tpBusiness(brandId, u).catch(() => null) : Promise.resolve(null); }));
  const found = await searchWeb({
    system: "You study what customers of competing brands say in their reviews — on Amazon, Sephora, Ulta, Trustpilot, Reddit and beauty forums: what they praise, what they complain about, and what they still wish for. Search each brand's reviews. Report each finding right after the page it comes from, in plain words.",
    prompt: `Competitors: ${want.map((n) => `${n}${siteOfName(n) ? ` (${siteOfName(n)})` : ""}`).join("; ")}. Their category: products like ${product}. Find what their buyers praise, complain about and want.`, maxUses: 8,
  }).catch(() => null);
  const tpText = tp.map((b, i) => (b?.list.length ? `Trustpilot reviews of ${want[i]}:\n${b.list.slice(0, 10).map((r) => `- ${r.stars ?? "?"}★ ${r.text}`).join("\n")}` : "")).filter(Boolean).join("\n\n");
  if (!found?.text && !tpText) return [];
  const out = await ask("iris", {
    system: "From these notes on competitors' customer reviews, write the needs a rival brand's ads could answer. Each need is one short line in the buyer's voice ('I want a toner that doesn't sting', 'I hate products that leave my skin tight'), from what reviews praise, complain about or wish for. Give its competitor and its source: the S# it is marked with, or else the S# whose address or title matches the page the notes list it under; 0 when it comes from the Trustpilot reviews given. Skip a finding whose page isn't in the list.",
    content: `${found?.text ?? ""}\n\n${tpText}\n\nSources:\n${(found?.sources ?? []).map((s, i) => `S${i + 1}: ${s.title} — ${s.url}`).join("\n")}`,
    schema: z.object({ needs: z.array(z.object({ need: z.string(), competitor: z.string(), kind: z.enum(["praise", "complaint", "wish"]), source: z.number() })) }),
    maxTokens: 3000,
  });
  return (out?.needs ?? []).map((x): Quote | null => {
    const s = x.source > 0 ? found?.sources[x.source - 1] : null, b = x.source === 0 ? tp[want.findIndex((n) => n.toLowerCase() === x.competitor.toLowerCase())] ?? tp.find(Boolean) : null;
    if (!s && !b) return null;
    return { text: x.need.replace(/^["“]|["”]$/g, "").trim().slice(0, 200), source: `${x.competitor} buyers · ${s ? siteOf(s.url) : "Trustpilot"}`, url: s?.url ?? (b ? `https://www.trustpilot.com/review/${b.domain}` : null), quotable: false, kind: "need" };
  }).filter((q): q is Quote => Boolean(q && q.text.length >= 8)).slice(0, 12);
}
const siteOf = (url: string) => { try { const h = new URL(url).hostname.replace(/^www\./, ""); return /trustpilot/.test(h) ? "Trustpilot" : /amazon\./.test(h) ? "Amazon" : /reddit/.test(h) ? "Reddit" : /sephora/.test(h) ? "Sephora" : /ulta/.test(h) ? "Ulta" : /youtube/.test(h) ? "YouTube" : h; } catch { return "The web"; } };
