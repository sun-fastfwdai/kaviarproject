import { notFound } from "next/navigation";
import { getBrand } from "@/lib/queries/brands";
import { getPlans } from "@/lib/growth/plans";
import { mixInputs } from "@/lib/growth/mix";
import { hfPrices } from "@/lib/creative/higgsfield";
import { aiReady } from "@/lib/ai/client";
import { Bar } from "@/components/shell/parts";
import { CreateAds } from "./view";

export const metadata = { title: "Create ads" };
export const maxDuration = 300; // Remy writes the ads and Iris plans their pictures while the brand waits on this page

/**
 * Create ads for one campaign, the way Sun drew it: what goes in (winning competitor ads, what customers say, the brand's pictures and
 * guidelines) → the creative director (Iris and Remy: audience, angle, hook, words, layout) → several ads to test against each other.
 */
export default async function CreateAdsPage({ params }: PageProps<"/brands/[slug]/campaigns/[key]/create">) {
  const { slug, key } = await params;
  const brand = await getBrand(slug);
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const p = plans.list.find((x) => x.key === decodeURIComponent(key));
  if (!p) notFound();
  const [inputs, prices] = await Promise.all([mixInputs(brand.id, p.c.product, p.key), hfPrices().catch(() => null)]);
  const page = `/brands/${slug}/campaigns/${encodeURIComponent(p.key)}`;
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Campaigns", href: `/brands/${slug}/campaigns` }, { label: p.title, href: page }, { label: "Create ads" }]} />
      <CreateAds slug={slug} planKey={p.key} title={p.title} product={p.c.product} image={p.image} back={page} ai={aiReady()}
        rivals={inputs.rivals} pictures={inputs.pictures} saved={inputs.saved} note={inputs.note} each={prices?.photos.ads ?? null} />
    </>
  );
}
