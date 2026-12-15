import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { listBriefs } from "@/lib/creators/data";
import { BriefsView } from "./view";

export const metadata = { title: "Briefs" };
export const instant = false;

/** Same brief list as Creative Studio. A redirect here used to abort the navigation after a brief was written. */
export default async function BriefsPage({ params }: PageProps<"/brands/[slug]/creators/briefs">) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug);
  const briefs = await listBriefs(brand.id);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Creators", href: `/brands/${slug}/creators` }, { label: "Creative Studio", href: `/brands/${slug}/creators` }, { label: "Briefs" }]} />
      <BriefsView slug={slug} briefs={briefs.map((b) => ({ ...b, updatedAt: b.updatedAt.toISOString() }))} />
    </>
  );
}
