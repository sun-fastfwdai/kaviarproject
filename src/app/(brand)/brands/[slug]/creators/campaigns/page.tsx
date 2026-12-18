import Link from "next/link";
import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { Icon } from "@/components/icon";
import { listKayCampaigns } from "@/lib/creators/kay";
import { NewCampaignButton } from "./new-button";
import { DeleteCampaign } from "./delete-button";

export const metadata = { title: "Creator Campaigns" };
export const instant = false;

const usd = (v: number | null) => (v == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(v));

/** Every creator campaign for this brand. Open one to run it. */
export default async function CampaignsPage({ params }: PageProps<"/brands/[slug]/creators/campaigns">) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug);
  const briefs = await listKayCampaigns(brand.id);
  const total = briefs.length;
  const base = `/brands/${slug}/creators`;
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "UGC", href: base }, { label: "Creator Campaigns" }]} />
      <div className="scroll" style={{ padding: "22px 24px 48px" }}>
        <div className="col g16">
          <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
            <div className="col g4">
              <h1 className="h2" style={{ fontWeight: 600 }}>Creator campaigns</h1>
              <span className="sm i3">{total ? `${total} campaign${total === 1 ? "" : "s"}` : "No campaigns yet"}</span>
            </div>
            <NewCampaignButton slug={slug} label="New campaign" />
          </div>
          {!total ? (
            <div className="card col g8" style={{ padding: "48px 16px", alignItems: "center" }}>
              <span className="sm i2">Nothing here yet</span>
              <NewCampaignButton slug={slug} label="Create the first one" small />
            </div>
          ) : (
            <div className="card" style={{ overflow: "hidden" }}>
              {briefs.map((b) => (
                <div key={b.id} className="row g16" style={{ padding: "14px 16px", borderBottom: "1px solid var(--line)", alignItems: "center" }}>
                  <Link href={`${base}/campaigns/${b.id}`} className="hv row g16 fill" style={{ alignItems: "center", minWidth: 0, margin: "-14px -8px", padding: "14px 8px" }}>
                    <span className="col fill" style={{ minWidth: 0, gap: 2 }}>
                      <span className="sm w5 ell">{b.title}</span>
                      <span className="xs i3 ell">{b.product ?? "No product"} · {b.creators ? `${b.creators} creators` : "No creators yet"}</span>
                    </span>
                    <span className="sm i2" style={{ width: 110, textTransform: "capitalize" }}>{b.stage}</span>
                    <span className="sm tnum i2" style={{ width: 88, textAlign: "right" }}>{b.due ?? "—"}</span>
                    <span className="sm tnum i2" style={{ width: 72, textAlign: "right" }}>{usd(b.budget)}</span>
                    <Icon name="chev-r" size={13} color="#B5B2AC" />
                  </Link>
                  <DeleteCampaign slug={slug} id={b.id} name={b.title} people={b.creators} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
