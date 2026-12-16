import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { brandCampaign } from "@/lib/creators/brand-view";
import { CampaignView } from "./view";
import "../../../portal.css";

export const metadata = { title: "Creator campaign" };

async function Campaign({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug, id } = await params, t = (await searchParams).tab;
  await requireMember("/portal/login");
  const brand = await getBrand(slug), c = await brandCampaign(brand.id, id);
  if (!c) notFound();
  return <CampaignView slug={slug} c={c} tab={t === "content" ? "content" : t === "ads" ? "ads" : "creators"} />;
}

/** Brand portal · one creator campaign: who was invited and where each is, the videos sent in, and the ads published to the brand. */
export default function PortalCampaign({ params, searchParams }: PageProps<"/portal/[slug]/creators/[id]">) {
  return <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 280 }} /><div className="skel" style={{ height: 84 }} /><div className="skel" style={{ height: 320 }} /></div></div>}><Campaign params={params} searchParams={searchParams} /></Suspense>;
}
