import { notFound } from "next/navigation";
import { getBrand } from "@/lib/queries/brands";
import { getPlans } from "@/lib/growth/plans";
import { mixInputs } from "@/lib/growth/mix";
import { getIdentity } from "@/lib/brand/identity";
import { hfPrices } from "@/lib/creative/higgsfield";
import { aiReady } from "@/lib/ai/client";
import { read } from "@/lib/seo/run";
import { getCompete } from "@/lib/seo/bench";
import { Bar } from "@/components/shell/parts";
import { CreateAds } from "./view";

export const metadata = { title: "Create ads" };
export const maxDuration = 300; // Remy writes the ads and Iris plans their pictures while the brand waits on this page

/**
 * Create ads for one campaign, as a pipeline on a canvas: the data sources (the product, competitor ads that kept running, what customers
 * say, the brand's pictures, its Brand page, its own results) wired into the creative director (Iris and Remy), wired into the ads.
 */
export default async function CreateAdsPage({ params }: PageProps<"/brands/[slug]/campaigns/[key]/create">) {
  const { slug, key } = await params;
  const brand = await getBrand(slug);
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const p = plans.list.find((x) => x.key === decodeURIComponent(key));
  if (!p) notFound();
  const [inputs, prices, identity, notes, compete] = await Promise.all([
    mixInputs(brand.id, p.c.product, p.key), hfPrices().catch(() => null), getIdentity(brand.id),
    read<{ lessons?: { dimension: string; lesson: string; strength: string }[] }>(brand.id, "insights").catch(() => null),
    getCompete(brand.id).catch(() => null),
  ]);
  const competitors = [...new Set([...(compete?.rivals ?? []).map((r) => r.name), ...inputs.rivals.filter((r) => !r.id.startsWith("asset:")).map((r) => r.page)])].slice(0, 8);
  const page = `/brands/${slug}/campaigns/${encodeURIComponent(p.key)}`;
  const audience = p.c.kind === "warm" ? "Your buyers" : p.c.kind === "lookalike" ? "People like your buyers" : p.reason === "own" ? p.c.why : "New people";
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Campaigns", href: `/brands/${slug}/campaigns` }, { label: p.title, href: page }, { label: "Create ads" }]} />
      <CreateAds slug={slug} planKey={p.key} title={p.title} product={p.c.product} price={p.c.price} image={p.image} back={page} ai={aiReady()} audience={audience} currency={brand.currency ?? "USD"}
        rivals={inputs.rivals} pictures={inputs.pictures} saved={inputs.saved} note={inputs.note} each={prices?.photos.ads ?? null}
        identity={identity ? { filled: [identity.what, identity.tone, identity.category, identity.audiences.length, identity.colors.length].filter(Boolean).length, colors: identity.colors.map((c) => c.hex), words: identity.use.slice(0, 8), avoid: identity.avoid.slice(0, 8), audiences: identity.audiences.slice(0, 5) } : null}
        lessons={(notes?.lessons ?? []).filter((l) => l.strength !== "Weak").map((l) => l.lesson).slice(0, 3)} competitors={competitors} />
    </>
  );
}
