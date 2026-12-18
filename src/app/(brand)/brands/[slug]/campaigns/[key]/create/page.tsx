import { notFound } from "next/navigation";
import { getBrand } from "@/lib/queries/brands";
import { getPlans } from "@/lib/growth/plans";
import { mixInputs } from "@/lib/growth/mix";
import { getIdentity } from "@/lib/brand/identity";
import { hfPrices } from "@/lib/creative/higgsfield";
import { aiReady } from "@/lib/ai/client";
import { read } from "@/lib/seo/run";
import { getCompete } from "@/lib/seo/bench";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { signalData } from "@/lib/queries/signals";
import { getNotes } from "@/lib/ai/notes";
import { buildSignals } from "@/lib/signals/build";
import { researchSignals } from "@/lib/research/context";
import { Bar } from "@/components/shell/parts";
import { CreateAds } from "./view";

export const metadata = { title: "Create ads" };
export const maxDuration = 300; // Remy writes the ads and Iris plans their pictures while the brand waits on this page
// The data signals an ad can aim at: who the number is about, from the brand's own Shopify and Meta data.
const AIM_SIGNALS = ["lapsed", "reorder", "best-sellers", "top-customers", "repeat", "bundles", "consented"];

/**
 * Create ads for one campaign, as a pipeline on a canvas: the data sources (the product, competitor ads that kept running, what customers
 * say, the brand's pictures, its Brand page, its own results) wired into the creative director (Iris and Remy), wired into the ads.
 */
export default async function CreateAdsPage({ params, searchParams }: PageProps<"/brands/[slug]/campaigns/[key]/create">) {
  const { slug, key } = await params;
  // ?kind=video — the kind of ad asked for in the chat, for this visit only (the campaign keeps its own choice).
  const sp = await searchParams, k = sp.kind, kind = k === "static" || k === "carousel" || k === "video" ? k : null;
  const addPerson = sp.add === "character"; // the chat was told: a new person, like the winning ads
  const brand = await getBrand(slug);
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const p = plans.list.find((x) => x.key === decodeURIComponent(key));
  if (!p) notFound();
  const A = schema.brandAssets;
  const [inputs, prices, identity, notes, compete, people, d, aiNotes, research] = await Promise.all([
    mixInputs(brand.id, p.c.product, p.key), hfPrices().catch(() => null), getIdentity(brand.id),
    read<{ lessons?: { dimension: string; lesson: string; strength: string }[] }>(brand.id, "insights").catch(() => null),
    getCompete(brand.id).catch(() => null),
    db.select({ id: A.id, name: A.name, meta: A.meta }).from(A).where(and(eq(A.brandId, brand.id), eq(A.kind, "character"))).orderBy(desc(A.createdAt)).limit(24),
    signalData(brand.id, brand.timezone).catch(() => null), getNotes(brand.id).catch(() => null), researchSignals(brand.id).catch(() => []),
  ]);
  const signals = (d && aiNotes ? buildSignals(`/brands/${slug}`, brand, d, aiNotes) : []).filter((r) => (r.status === "ready" || r.status === "in-use") && AIM_SIGNALS.includes(r.key))
    .sort((a, b) => AIM_SIGNALS.indexOf(a.key) - AIM_SIGNALS.indexOf(b.key))
    .map((r) => ({ key: r.key, data: r.data, value: r.value, group: r.group, evidence: r.evidence.slice(0, 3) }))
    .concat(research.map((r) => ({ key: r.key, data: r.data, value: r.value, group: r.group, evidence: r.evidence.slice(0, 3) })));
  const competitors = [...new Set([...(compete?.rivals ?? []).map((r) => r.name), ...inputs.rivals.filter((r) => !r.id.startsWith("asset:")).map((r) => r.page)])].slice(0, 8);
  const page = `/brands/${slug}/campaigns/${encodeURIComponent(p.key)}`;
  const audience = p.c.kind === "warm" ? "Your buyers" : p.c.kind === "lookalike" ? "People like your buyers" : p.reason === "own" ? p.c.why : "New people";
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Ad Campaigns", href: `/brands/${slug}/campaigns` }, { label: p.title, href: page }, { label: "Create ads" }]} />
      <CreateAds slug={slug} planKey={p.key} title={p.title} product={p.c.product} price={p.c.price} image={p.image} back={page} ai={aiReady()} audience={audience} currency={brand.currency ?? "USD"}
        rivals={inputs.rivals} pictures={inputs.pictures} saved={inputs.saved} kind={kind} addPerson={addPerson} note={inputs.note} each={prices?.photos.ads ?? null}
        identity={identity ? { filled: [identity.what, identity.tone, identity.category, identity.audiences.length, identity.colors.length].filter(Boolean).length, colors: identity.colors.map((c) => c.hex), words: identity.use.slice(0, 8), avoid: identity.avoid.slice(0, 8), audiences: identity.audiences.slice(0, 5) } : null}
        lessons={(notes?.lessons ?? []).filter((l) => l.strength !== "Weak").map((l) => l.lesson).slice(0, 3)} competitors={competitors}
        characters={people.map((c) => { const m = (c.meta ?? {}) as { character?: { description?: string; uploaded?: boolean } }; return { id: c.id, name: c.name, description: m.character?.description ?? "", uploaded: Boolean(m.character?.uploaded) }; })}
        signals={signals} sheetPrice={prices?.character ?? prices?.photo ?? null}
        frame={prices?.photos.sunburst ?? null} clipSecond={prices ? (prices.video.wan ? prices.video.wan.second * (prices.video.wan.res["720p"] ?? 1) : prices.videoSecond) : null} />
    </>
  );
}
