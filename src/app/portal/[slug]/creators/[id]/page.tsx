import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { brandCampaign, brandLiveVideos, shownToBrand, unnamedPost } from "@/lib/creators/brand-view";
import { brandParcels } from "@/lib/creators/parcel";
import { CampaignView } from "./view";
import "../../../portal.css";

export const metadata = { title: "Creator campaign" };

async function Campaign({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug, id } = await params, t = (await searchParams).tab;
  await requireMember("/portal/login");
  const brand = await getBrand(slug);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [c, videos, parcels] = await Promise.all([brandCampaign(brand.id, id), brandLiveVideos(brand.id), brandParcels(brand.id, id)]);
  if (!c) notFound();
  const posts = videos.filter((p) => p.campaignId === id).map(unnamedPost);
  return <CampaignView slug={slug} id={id} c={shownToBrand(c, posts.length)} posts={posts} parcels={parcels} tab={t === "ads" ? "ads" : t === "shipping" && parcels ? "shipping" : "content"} />;
}

/** Brand portal · one creator campaign: how far it has got (numbers only), the videos posted and the ads published to the brand. */
export default function PortalCampaign({ params, searchParams }: PageProps<"/portal/[slug]/creators/[id]">) {
  return <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 280 }} /><div className="skel" style={{ height: 84 }} /><div className="skel" style={{ height: 320 }} /></div></div>}><Campaign params={params} searchParams={searchParams} /></Suspense>;
}
