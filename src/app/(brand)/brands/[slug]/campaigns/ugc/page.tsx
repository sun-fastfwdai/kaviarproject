import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { brandLiveVideos } from "@/lib/creators/brand-view";
import { ugcAds, ugcJobs } from "@/lib/creators/variants";
import { UgcView } from "./view";

export const metadata = { title: "UGC ads" };

/** Ad Campaigns › UGC ads: the brand's live creator videos, and the ads cut from them. Made ads are ordinary ads: they go into campaigns from Ads. */
export default async function UgcAdsPage({ params }: PageProps<"/brands/[slug]/campaigns/ugc">) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug), base = `/brands/${slug}`;
  const [posts, ads, jobs] = await Promise.all([brandLiveVideos(brand.id), ugcAds(brand.id), ugcJobs(brand.id)]);
  const videos = posts.map((p) => ({ id: p.id, creator: p.creator, handle: p.handle, url: p.url, campaign: p.campaign, cover: p.stat?.cover ?? null, views: p.stat?.views ?? null }))
    .sort((a, b) => (b.views ?? -1) - (a.views ?? -1));
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: base }, { label: "Ad Campaigns", href: `${base}/campaigns` }, { label: "UGC ads" }]} />
      <UgcView slug={slug} videos={videos} ads={ads} jobs={jobs} />
    </>
  );
}
