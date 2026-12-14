import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { listBriefs } from "@/lib/creators/data";
import { BriefsView } from "./view";

export const metadata = { title: "Briefs" };

/** Creators · Briefs: every brief and where it stands — draft, sent, being shot, waiting for review, approved. */
export default async function BriefsPage({ params }: PageProps<"/brands/[slug]/creators/briefs">) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug), briefs = await listBriefs(brand.id);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Creators", href: `/brands/${slug}/creators` }, { label: "Briefs" }]} />
      <BriefsView slug={slug} briefs={briefs.map((b) => ({ ...b, updatedAt: b.updatedAt.toISOString() }))} />
    </>
  );
}
