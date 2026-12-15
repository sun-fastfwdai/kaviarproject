import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { listPool } from "@/lib/creators/pool";
import { RosterView } from "./view";

export const metadata = { title: "Creator Pool" };
export const instant = false;

/** Creators · Creator Pool: everyone a brief can go to — the roster and the creators who already have a sign-in, each person once. */
export default async function RosterPage({ params }: PageProps<"/brands/[slug]/creators/roster">) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug), creators = await listPool();
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Creators", href: `/brands/${slug}/creators` }, { label: "Creator Pool" }]} />
      <RosterView slug={slug} creators={creators} />
    </>
  );
}
