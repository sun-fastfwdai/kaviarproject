import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { brandCampaign, brandLiveVideos } from "@/lib/creators/brand-view";
import { CampaignView } from "./view";
import "../../../portal.css";

export const metadata = { title: "Creator campaign" };

async function Campaign({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug, id } = await params, t = (await searchParams).tab;
  await requireMember("/portal/login");
  const brand = await getBrand(slug);
  const [c, videos] = await Promise.all([brandCampaign(brand.id, id), brandLiveVideos(brand.id)]);
  if (!c) notFound();
  const posts = videos.filter((p) => p.campaignId === id).map((p) => ({ id: p.id, postId: p.id, creator: p.creator, handle: p.handle, url: p.url, campaign: p.campaign, stat: p.stat }));
  return <CampaignView slug={slug} c={c} posts={posts} tab={t === "creators" ? "creators" : t === "ads" ? "ads" : "content"} />;
}

/** Brand portal · one creator campaign: who was invited and where each is, the videos sent in, and the ads published to the brand. */
export default function PortalCampaign({ params, searchParams }: PageProps<"/portal/[slug]/creators/[id]">) {
  return <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 280 }} /><div className="skel" style={{ height: 84 }} /><div className="skel" style={{ height: 320 }} /></div></div>}><Campaign params={params} searchParams={searchParams} /></Suspense>;
}
