import { Suspense } from "react";
import { requireTeam } from "@/lib/auth";
import { getBrand } from "@/lib/queries/brands";
import { Bar } from "@/components/shell/parts";
import { eventLabel, productNeed, profileGaps } from "@/lib/portal/dropship";
import { dropshipProducts } from "@/lib/portal/dropship-data";
import { Approve, Progress } from "./approve";

export const metadata = { title: "Online Retail" };
export const instant = false;

const when = (at: string) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** What this brand has done on Online Retail, what is still missing, and approval. */
async function OnlineRetailAdmin({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug);
  const drop = brand.portal?.dropship ?? null;
  const products = drop ? await dropshipProducts(brand.id) : [];
  const gaps = drop ? profileGaps(brand, drop.profile) : [];
  const rows = products.map((p) => ({ p, need: productNeed(p) })).filter((r) => r.need.length);
  const status = !drop ? "Not started" : drop.status === "draft" ? "In progress" : drop.status === "submitted" ? "Submitted" : "Approved";

  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Online Retail" }]} />
      <div className="scroll">
        <div className="col g20" style={{ padding: "28px 32px 48px", maxWidth: 880 }}>
          <div className="col g6">
            <span className="eyebrow">Online Retail</span>
            <div className="row g10"><h1 className="h1">{brand.name}</h1><span className={`pill${drop?.status === "approved" ? " green" : drop?.status === "submitted" ? " blue" : ""}`}>{status}</span></div>
            <p className="lead">{drop ? "What this brand has done, and what is still missing." : "This brand has not chosen Online Retail."}</p>
          </div>

          {drop && (
            <div className="row g16 stretch" style={{ alignItems: "flex-start" }}>
              <div className="card col fill" style={{ padding: "8px 0", minWidth: 0 }}>
                <span className="sm w5" style={{ padding: "8px 16px" }}>What they did</span>
                {[...drop.events].reverse().map((e, i) => (
                  <div key={`${e.at}${i}`} className="row between" style={{ padding: "8px 16px", borderTop: "1px solid var(--line)" }}>
                    <span className="sm i1">{e.note ?? eventLabel(e.kind)}</span>
                    <span className="xs i3">{e.by} · {when(e.at)}</span>
                  </div>
                ))}
                {!drop.events.length && <span className="xs i3" style={{ padding: "8px 16px" }}>No activity yet.</span>}
              </div>
              <div className="card col fill" style={{ padding: 16, minWidth: 0, gap: 10 }}>
                <span className="sm w5">Still needed</span>
                {!gaps.length && !rows.length ? <span className="xs i2">Nothing missing.</span> : null}
                {gaps.map((g) => <span key={g} className="xs i2">{g}</span>)}
                <span className="xs i3">{products.length} products · {rows.length} still missing a retailer field</span>
                {rows.slice(0, 8).map(({ p, need }) => <span key={p.id} className="xs i2 ell">{p.name}: {need.join(", ")}</span>)}
                {drop.status === "approved" ? <>
                  <span className="xs i2">Approved by {drop.approvedBy}{drop.approvedAt ? ` · ${when(drop.approvedAt)}` : ""}</span>
                  <Progress slug={slug} stage={drop.stage ?? "approved"} />
                </> : <Approve slug={slug} ready={drop.status === "submitted"} />}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <Suspense fallback={<div className="scroll"><div className="skel" style={{ margin: 32, height: 240 }} /></div>}><OnlineRetailAdmin params={params} /></Suspense>;
}
