import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { discover } from "@/lib/creators/discover";
import { savedIds } from "@/lib/creators/data";
import { DiscoverView } from "./discover-view";

export const metadata = { title: "Creative Studio" };
export const maxDuration = 120;
export const instant = false;

/** Creative Studio opens on Discover. Boards and Briefs are the next tabs. */
export default async function StudioPage({ params, searchParams }: PageProps<"/brands/[slug]/creators">) {
  const { slug } = await params;
  const sp = await searchParams;
  await requireTeam();
  const brand = await getBrand(slug);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const f = { q: one(sp.q).slice(0, 80), format: (["video", "image", "carousel"].includes(one(sp.format)) ? one(sp.format) : null) as "video" | "image" | "carousel" | null, platform: one(sp.platform) || null, minDays: Number(one(sp.days)) || null };
  const [found, saved] = await Promise.all([discover(brand, f), savedIds(brand.id)]);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Creators", href: `/brands/${slug}/creators` }, { label: "Creative Studio" }]} />
      <DiscoverView key={`${f.q}|${f.format ?? ""}|${f.platform ?? ""}|${f.minDays ?? ""}`} slug={slug} ads={found.ads} more={found.more} source={found.source} credits={found.credits} saved={saved} filters={{ q: f.q, format: f.format ?? "", platform: f.platform ?? "", days: f.minDays ? String(f.minDays) : "" }} />
    </>
  );
}
