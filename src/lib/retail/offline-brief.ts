import "server-only";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { ask } from "../ai/client";
import { money, num, roas } from "../format";
import { getIdentity } from "../brand/identity";
import { summary } from "../queries/growth";
import { brandLiveVideos } from "../creators/brand-view";
import { savedReviews } from "../growth/customer-reviews";
import { read, write } from "../seo/run";
import type { BriefAudience, BriefKind, BrokerBrief, OfflineFacts } from "./offline-types";

export type { BriefAudience, BriefKind, BrokerBrief, OfflineFacts };

const KEY = "offline-briefs";

const emptyFacts = (brand: string, currency: string): OfflineFacts => ({
  brand, currency, category: null, what: null, claims: [],
  revenue90: 0, orders90: 0, spend90: 0, roas: null, returning: null, newCustomers: 0,
  products: [], posts: 0, views: 0, likes: 0, reviews: { store: 0, amazon: 0, tiktok: 0, social: 0 },
});

/** The numbers a broker or buyer brief is allowed to use. Missing sources stay at zero. */
export async function offlineFacts(brand: { id: string; name: string; currency: string | null; timezone: string | null; category: string | null }): Promise<OfflineFacts> {
  const currency = brand.currency || "USD";
  const facts = emptyFacts(brand.name, currency);
  facts.category = brand.category;
  const [sales, products, videos, reviews, identity] = await Promise.all([
    summary(brand.id, brand.timezone || "UTC", 90).catch(() => null),
    db.execute(sql`select p.title, coalesce(min(v.price), p.price_min)::float8 as price,
        coalesce((select sum(l.quantity) from shop_order_lines l join shop_orders o on o.id = l.order_id and o.brand_id = l.brand_id
          where l.brand_id = ${brand.id} and l.product_id = p.id and o.cancelled_at is null and o.created_at >= now() - interval '30 days'), 0)::int as sold30
      from shop_products p left join shop_variants v on v.product_id = p.id and v.brand_id = p.brand_id
      where p.brand_id = ${brand.id} and coalesce(p.status, 'ACTIVE') = 'ACTIVE'
      group by p.id, p.title, p.price_min order by sold30 desc limit 8`).then((r) => r.rows as { title: string; price: number | null; sold30: number }[]).catch(() => []),
    brandLiveVideos(brand.id).catch(() => []),
    savedReviews(brand.id).catch(() => null),
    getIdentity(brand.id).catch(() => null),
  ]);
  if (sales) {
    facts.revenue90 = sales.revenue;
    facts.orders90 = sales.orders;
    facts.spend90 = sales.spend;
    facts.roas = sales.spend > 0 ? sales.revenue / sales.spend : null;
    facts.returning = sales.customerOrders > 0 ? sales.returningOrders / sales.customerOrders : null;
    facts.newCustomers = sales.newCustomers;
  }
  facts.products = products.map((p) => ({ title: p.title, price: p.price, sold30: p.sold30 }));
  facts.posts = videos.length;
  facts.views = videos.reduce((n, p) => n + (p.stat?.views ?? 0), 0);
  facts.likes = videos.reduce((n, p) => n + (p.stat?.likes ?? 0), 0);
  for (const r of reviews?.reviews ?? []) {
    if (r.channel === "store" || r.channel === "amazon" || r.channel === "tiktok" || r.channel === "social") facts.reviews[r.channel] += 1;
  }
  if (identity) {
    facts.what = identity.what || null;
    facts.claims = identity.claims.slice(0, 4);
    facts.category = identity.category || facts.category;
  }
  return facts;
}

export async function savedBriefs(brandId: string): Promise<BrokerBrief[]> {
  const was = await read<{ briefs?: BrokerBrief[] }>(brandId, KEY);
  return (was?.briefs ?? []).filter((b) => b && typeof b.id === "string" && typeof b.body === "string");
}

export async function saveBrief(brandId: string, brief: BrokerBrief): Promise<BrokerBrief[]> {
  const briefs = await savedBriefs(brandId);
  const next = [brief, ...briefs.filter((b) => b.id !== brief.id)].slice(0, 20);
  await write(brandId, KEY, { briefs: next } as unknown as Record<string, unknown>);
  return next;
}

const Draft = z.object({
  title: z.string(),
  body: z.string().describe("The brief, with short headings, using only the numbers given"),
});

const who = { brokers: "wholesale brokers who place brands into stores", buyers: "retail buyers who decide what goes on a shelf", both: "wholesale brokers and retail buyers" };

/** A brief a broker or buyer can read, written only from the brand's own metrics. */
export async function draftBrief(facts: OfflineFacts, input: { kind: BriefKind; audience: BriefAudience; product: string }): Promise<{ title: string; body: string } | { error: string }> {
  const product = input.kind === "product" ? input.product.trim() : "";
  const focus = product ? facts.products.find((p) => p.title === product) ?? { title: product, price: null, sold30: 0 } : null;
  const out = await ask("remy", {
    system: `You write a short wholesale brief for ${who[input.audience]}. Use only the numbers and words given. If a figure is zero or missing, say it is not in yet — never invent sales, reviews, margins, or distribution. Plain sentences a buyer can forward. No slogans.`,
    content: JSON.stringify({
      brand: facts.brand,
      category: facts.category,
      about: facts.what,
      claims: facts.claims,
      kind: input.kind,
      focus,
      last90Days: {
        revenue: money(facts.revenue90, facts.currency),
        orders: facts.orders90,
        adSpend: money(facts.spend90, facts.currency),
        verifiedRoas: facts.roas == null ? null : roas(facts.roas),
        newCustomers: facts.newCustomers,
        returningShare: facts.returning == null ? null : `${Math.round(facts.returning * 100)}%`,
      },
      creators: { posts: facts.posts, views: num(facts.views), likes: num(facts.likes) },
      reviews: facts.reviews,
      otherProducts: facts.products.slice(0, 5).map((p) => ({ title: p.title, price: p.price == null ? null : money(p.price, facts.currency), sold30: p.sold30 })),
    }),
    schema: Draft,
    maxTokens: 1800,
  });
  if (!out) return { error: "The brief couldn’t be written right now. Try again." };
  return { title: out.title.replace(/\s+/g, " ").trim().slice(0, 120), body: out.body.trim().slice(0, 6000) };
}
