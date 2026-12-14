import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { discover } from "@/lib/creators/discover";
import { savedIds } from "@/lib/creators/data";
import { DiscoverView } from "./discover-view";

export const metadata = { title: "Discover" };
export const maxDuration = 120; // Remy writes a brief from here

/** Creators · Discover: competitor ads that have run a long time. Save one to a board, or turn it into a brief for creators. */
export default async function DiscoverPage({ params, searchParams }: PageProps<"/brands/[slug]/creators">) {
  const { slug } = await params, sp = await searchParams;
  await requireTeam();
  const brand = await getBrand(slug);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const f = { q: one(sp.q).slice(0, 80), format: (["video", "image", "carousel"].includes(one(sp.format)) ? one(sp.format) : null) as "video" | "image" | "carousel" | null, platform: one(sp.platform) || null, minDays: Number(one(sp.days)) || null };
  const [found, saved] = await Promise.all([discover(brand, f), savedIds(brand.id)]);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Creators" }, { label: "Discover" }]} />
      <DiscoverView key={`${f.q}|${f.format ?? ""}|${f.platform ?? ""}|${f.minDays ?? ""}`} slug={slug} ads={found.ads} more={found.more} connected={found.connected} source={found.source} credits={found.credits} saved={saved} filters={{ q: f.q, format: f.format ?? "", platform: f.platform ?? "", days: f.minDays ? String(f.minDays) : "" }} />
    </>
  );
}
