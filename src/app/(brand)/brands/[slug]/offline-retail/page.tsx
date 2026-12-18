import { requireTeam } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { offlineFacts, savedBriefs } from "@/lib/retail/offline-brief";
import { Bar } from "@/components/shell/parts";
import { OfflineRetail } from "./view";

export const metadata = { title: "Offline Retail" };
export const maxDuration = 120;

/** Admin · Offline Retail: a product or brand brief for brokers and buyers, written from the brand's own metrics. */
export default async function OfflineRetailPage({ params }: PageProps<"/brands/[slug]/offline-retail">) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug);
  const [facts, briefs] = await Promise.all([offlineFacts(brand), savedBriefs(brand.id)]);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Offline Retail" }]} />
      <OfflineRetail slug={slug} facts={facts} briefs={briefs} />
    </>
  );
}
