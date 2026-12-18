import { Suspense } from "react";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { brandLiveVideos } from "@/lib/creators/brand-view";
import { BrandLibrary } from "./library";
import "../../portal.css";

export const metadata = { title: "UGC Creators" };

async function Videos({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireMember("/portal/login");
  const brand = await getBrand(slug);
  const posts = (await brandLiveVideos(brand.id)).map((p) => ({ id: p.id, postId: p.id, creator: p.creator, handle: p.handle, url: p.url, campaign: p.campaign, stat: p.stat }));
  return (
    <div className="scroll">
      <div className="col g24" style={{ padding: "32px 32px 48px" }}>
        <h1 className="h1">UGC Creators</h1>
        <BrandLibrary slug={slug} posts={posts} />
      </div>
    </div>
  );
}

/** Brand portal · Creators: the videos creators posted, and the views, likes, comments and shares they have brought in. */
export default function PortalCreators({ params }: PageProps<"/portal/[slug]/creators">) {
  return <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 200 }} /><div className="skel" style={{ height: 84 }} /><div className="skel" style={{ height: 260 }} /></div></div>}><Videos params={params} /></Suspense>;
}
