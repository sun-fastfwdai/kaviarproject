import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { listCreators } from "@/lib/creators/roster";
import { RosterView } from "./view";

export const metadata = { title: "Creators" };

/** Creators · Creators: everyone a brief can go to. Example people until the real creator list is connected. */
export default async function RosterPage({ params }: PageProps<"/brands/[slug]/creators/roster">) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug), creators = await listCreators();
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Creators", href: `/brands/${slug}/creators` }, { label: "Creators" }]} />
      <RosterView slug={slug} creators={creators} />
    </>
  );
}
