import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { listInfluencers } from "@/lib/creators/kay";
import { RosterView } from "./view";

export const metadata = { title: "Creator Pool" };
export const instant = false;

/** Creators · Creators: everyone a brief can go to. Example people until the real creator list is connected. */
export default async function RosterPage({ params }: PageProps<"/brands/[slug]/creators/roster">) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug), creators = await listInfluencers();
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Creators", href: `/brands/${slug}/creators` }, { label: "Creator Pool" }]} />
      <RosterView slug={slug} creators={creators} />
    </>
  );
}
