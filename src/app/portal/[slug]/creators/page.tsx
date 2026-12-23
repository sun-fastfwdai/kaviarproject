import { Suspense } from "react";
import Link from "next/link";
import { requireMember } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { brandCampaignChoices, brandLiveVideos, unnamedPost } from "@/lib/creators/brand-view";
import { brandShipping } from "@/lib/creators/parcel";
import { Icon } from "@/components/icon";
import { BrandLibrary } from "./library";
import "../../portal.css";

export const metadata = { title: "UGC" };

async function Videos({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireMember("/portal/login");
  const brand = await getBrand(slug);
  const [videos, parcels, campaigns] = await Promise.all([brandLiveVideos(brand.id), brandShipping(brand.id), brandCampaignChoices(brand.id)]);
  const posts = videos.map(unnamedPost); // no names, handles or links: the creator list stays internal
  return (
    <div className="scroll">
      <div className="col g24" style={{ padding: "32px 32px 48px" }}>
        <h1 className="h1">UGC</h1>
        {parcels.length > 0 && (
          <div className="card" style={{ overflow: "hidden" }}>
            <div className="sm w5 i1" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>Shipping</div>
            {parcels.map((c, i) => (
              <Link key={c.id} href={`/portal/${slug}/creators/${c.id}?tab=shipping`} className="row between g12 hv-2" style={{ padding: "12px 16px", borderTop: i ? "1px solid var(--line)" : undefined }}>
                <span className="sm i1 ell">{c.title}</span>
                <span className="row g12" style={{ flexShrink: 0 }}>
                  <span className="sm i3 tnum">{([["to ship", c.preparing], ["shipped", c.shipped], ["delivered", c.delivered]] as const).filter(([, n]) => n > 0).map(([l, n]) => `${n} ${l}`).join(" · ")}</span>
                  <Icon name="chev-r" size={13} color="#B5B2AC" />
                </span>
              </Link>
            ))}
          </div>
        )}
        <BrandLibrary slug={slug} posts={posts} campaigns={campaigns} />
      </div>
    </div>
  );
}

/** Brand portal · UGC: the videos creators posted and the views, likes, comments and shares they brought in. Never who the creators are. */
export default function PortalCreators({ params }: PageProps<"/portal/[slug]/creators">) {
  return <Suspense fallback={<div className="scroll"><div className="col g16" style={{ padding: 32 }}><div className="skel" style={{ height: 40, width: 200 }} /><div className="skel" style={{ height: 84 }} /><div className="skel" style={{ height: 260 }} /></div></div>}><Videos params={params} /></Suspense>;
}
