import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { campaignProducts } from "@/lib/creators/data";
import { listKayCampaigns } from "@/lib/creators/kay";
import { CampaignComposer } from "../composer";

export const metadata = { title: "New creator campaign" };
export const instant = false;

export default async function NewCampaignPage({ params }: PageProps<"/brands/[slug]/creators/campaigns/new">) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug);
  const [products, briefs] = await Promise.all([campaignProducts(brand.id), listKayCampaigns(brand.id)]);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Creators", href: `/brands/${slug}/creators` }, { label: "Creator Campaigns", href: `/brands/${slug}/creators/campaigns` }, { label: "New" }]} />
      <CampaignComposer slug={slug} products={products} existing={briefs.map((b) => ({ id: b.id, title: b.title }))} />
    </>
  );
}
