import { notFound } from "next/navigation";
import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { getBrief } from "@/lib/creators/data";
import { listPool } from "@/lib/creators/pool";
import { listUgcAds, ugcSources } from "@/lib/creators/ugc";
import { briefCampaigns } from "@/lib/creators/brief-campaigns";
import { BriefView } from "./view";

export const metadata = { title: "Brief" };
export const maxDuration = 120;

/** One brief: the ad it is modelled on, what the creator films, who it went to and how far each of them is, and the ads made from their videos. */
export default async function BriefPage({ params, searchParams }: PageProps<"/brands/[slug]/creators/briefs/[id]">) {
  const { slug, id } = await params, sp = await searchParams;
  await requireTeam();
  const brand = await getBrand(slug);
  const [brief, creators] = await Promise.all([getBrief(brand.id, id), listPool({ emailOnly: true })]);
  if (!brief) notFound();
  const [ads, sources, campaigns] = await Promise.all([listUgcAds(brand.id, brief.id), ugcSources(brand.id, brief.id), briefCampaigns(brand.id)]);
  const tab = sp.tab === "creators" ? "creators" : sp.tab === "ads" ? "ads" : "brief";
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "UGC", href: `/brands/${slug}/creators` }, { label: "Briefs", href: `/brands/${slug}/creators/briefs` }, { label: brief.title }]} />
      <BriefView key={`${brief.id}:${brief.updatedAt.getTime()}`} slug={slug} brand={brand.name} brief={brief} creators={creators} ads={ads} sources={sources} campaigns={campaigns} from={typeof sp.from === "string" ? sp.from : null} tab={tab} />
    </>
  );
}
