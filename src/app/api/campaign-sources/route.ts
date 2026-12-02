import { NextResponse, type NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { getPlans } from "@/lib/growth/plans";
import { mixInputs, type RivalPick } from "@/lib/growth/mix";
import { findReviews } from "@/lib/growth/reviews";
import { getIdentity } from "@/lib/brand/identity";
import { fpReady } from "@/lib/research/foreplay";
import { read } from "@/lib/seo/run";
import { db } from "@/lib/db";

export const maxDuration = 300; // reviews are read from the product page and the web

/**
 * What a new campaign's ads are built from, brought in one source at a time — the New campaign chat asks for every part at once and
 * shows each as it arrives: the product from Shopify, competitor ads (Meta's Ad Library and Foreplay), what customers say (the product
 * page, the web, Trustpilot), the Brand kit and the brand's own results. Each part also says what to pick first, so the ads pipeline opens
 * wired. Nothing here is saved; the chat saves the picks once.
 */
export type SourcePart = "product" | "ads" | "reviews" | "brand" | "results";
const PARTS: SourcePart[] = ["product", "ads", "reviews", "brand", "results"];

export async function POST(req: NextRequest) {
  await requireMember();
  const body = (await req.json().catch(() => null)) as { slug?: string; key?: string; part?: string } | null;
  const part = PARTS.find((x) => x === body?.part);
  if (!body?.slug || !body.key || !part) return NextResponse.json({ error: "Missing campaign." }, { status: 400 });
  const brand = await getBrand(String(body.slug));
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const p = plans.list.find((x) => x.key === body.key);
  if (!p) return NextResponse.json({ error: "That campaign is no longer there." }, { status: 404 });
  try {
    if (part === "product") return NextResponse.json({ product: { title: p.c.product, price: p.c.price, stock: p.c.stock, image: p.image } });
    if (part === "ads") {
      const inputs = await mixInputs(brand.id, p.c.product, p.key);
      const ads = inputs.rivals.filter((r) => !r.id.startsWith("asset:"));
      const fp = ads.filter((r) => r.id.startsWith("fp:")), lib = ads.filter((r) => !r.id.startsWith("fp:"));
      // Three to start from: the longest-running ads with a picture, one a competitor where there are three.
      const seen = new Set<string>(), shown = ads.filter((r) => r.image || r.video);
      const pick: RivalPick[] = [];
      for (const r of shown) if (pick.length < 3 && !seen.has(r.page)) { pick.push(r); seen.add(r.page); }
      for (const r of shown) if (pick.length < 3 && !pick.includes(r)) pick.push(r);
      return NextResponse.json({
        ads: { lib: lib.length, fp: fp.length, fpOn: fpReady(), withPictures: shown.length, competitors: [...new Set(ads.map((r) => r.page))].slice(0, 6),
          picked: pick.map((r) => ({ id: r.id, page: r.page, image: r.image ?? null, days: r.days })), photos: inputs.pictures.filter((x) => x.mine).length },
      });
    }
    if (part === "reviews") {
      const r = await findReviews(brand.id, p.c.product);
      const pick = [...r.store.filter((q) => q.quotable), ...r.web].slice(0, 3);
      return NextResponse.json({ reviews: { store: r.store.length, web: r.web.length, app: r.app, trustpilot: r.trustpilot, picked: pick } });
    }
    if (part === "brand") {
      const id = await getIdentity(brand.id);
      return NextResponse.json({ brand: id ? { filled: [id.what, id.tone, id.category, id.audiences.length, id.colors.length].filter(Boolean).length, colors: id.colors.map((c) => c.hex).slice(0, 5), words: id.use.slice(0, 3) } : null });
    }
    const [notes, own] = await Promise.all([
      read<{ lessons?: { lesson: string; strength: string }[] }>(brand.id, "insights").catch(() => null),
      db.execute(sql`select count(*)::int as n from meta_ads where brand_id = ${brand.id}`).then((x) => (x.rows[0] as { n: number }).n).catch(() => 0),
    ]);
    const lessons = (notes?.lessons ?? []).filter((l) => l.strength !== "Weak");
    return NextResponse.json({ results: { lessons: lessons.length, first: lessons[0]?.lesson ?? null, ads: own, spend: plans.shop.adSpend, days: plans.shop.adDays } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message.slice(0, 200) }, { status: 500 });
  }
}
