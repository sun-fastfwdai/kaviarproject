import { notFound } from "next/navigation";
import { getBrand, getConnections } from "@/lib/queries/brands";
import { getPlans, planExtras } from "@/lib/growth/plans";
import { Bar } from "@/components/shell/parts";
import { ctReady, ctToken } from "@/lib/creative/creatomate";
import { PlanView } from "./view";

export const metadata = { title: "Campaign" };
export const maxDuration = 300; // putting the ads on Meta goes piece by piece from this page

/** One campaign: its settings, what it alone has brought back, and its ads — each with its own results — made and published from here. */
export default async function PlanPage({ params }: PageProps<"/brands/[slug]/campaigns/[key]">) {
  const { slug, key } = await params;
  const brand = await getBrand(slug);
  const plans = await getPlans({ id: brand.id, currency: brand.currency ?? null, timezone: brand.timezone });
  const plan = plans.list.find((p) => p.key === decodeURIComponent(key));
  if (!plan) notFound();
  const [x, conns] = await Promise.all([planExtras({ id: brand.id, timezone: brand.timezone }, plan), getConnections(brand.id)]);
  const site = (conns.shopify?.details as { primaryHost?: string } | undefined)?.primaryHost?.replace(/^www\./, "") ?? null;
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Ad Campaigns", href: `/brands/${slug}/campaigns` }, { label: plan.title }]} />
      <PlanView slug={slug} currency={plans.currency} plan={plan} ads={x.ads} results={x.results} adStats={x.adStats} made={x.made} changes={x.pilot.changes} variants={x.variants} ct={{ ready: ctReady(), editor: Boolean(ctReady() && ctToken()) }} brand={brand.name} site={site} />
    </>
  );
}
