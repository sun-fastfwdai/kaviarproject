import { getBrand } from "@/lib/queries/brands";
import { getPlans } from "@/lib/growth/plans";
import { homesOf, listAds } from "@/lib/growth/your-ads";
import { Bar } from "@/components/shell/parts";
import { AdsView } from "./view";

export const metadata = { title: "Ads" };
export const maxDuration = 120; // Remy reads the ads and sets up a new campaign for them while the brand waits

/**
 * Every ad the brand has: in a campaign, or unassigned — made from a style in the gallery, or left out of a campaign. Ads are added to a
 * campaign or a new one from here; Remy says which campaign fits and sets up the new one.
 */
export default async function AdsPage({ params }: PageProps<"/brands/[slug]/campaigns/ads">) {
  const { slug } = await params;
  const brand = await getBrand(slug), base = `/brands/${slug}`;
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const ads = await listAds(brand.id, plans);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: base }, { label: "Ad Campaigns", href: `${base}/campaigns` }, { label: "Ads" }]} />
      <AdsView slug={slug} currency={brand.currency ?? "USD"} ads={ads} homes={homesOf(plans)} minBudget={plans.minBudget}
        products={plans.options.products.map((p) => ({ title: p.title, image: p.image }))} audiences={plans.options.audiences.map((a) => ({ key: a.key, label: a.label }))} />
    </>
  );
}
