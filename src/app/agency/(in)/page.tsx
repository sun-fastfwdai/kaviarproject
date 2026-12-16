import { Suspense } from "react";
import Link from "next/link";
import { requireAgency } from "@/lib/auth";
import { listBrands } from "@/lib/queries/brands";
import { money } from "@/lib/format";
import { BrandThumb } from "@/components/shell/parts";
import { Icon } from "@/components/icon";
import { AddClient } from "./add";

export const metadata = { title: "Clients" };

const COLS = "minmax(220px, 1fr) 110px 130px 24px";
const site = (u: string | null | undefined) => u?.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") ?? null;

async function Brands() {
  await requireAgency();
  const brands = await listBrands(); // only the brands on this agency's list
  const orders = brands.reduce((n, b) => n + b.orders30, 0);
  const oneCurrency = new Set(brands.map((b) => b.currency)).size === 1;
  const tiles: [string, string][] = [["Clients", String(brands.length)], ["Orders · 30 days", orders.toLocaleString("en-US")]];
  if (oneCurrency) tiles.push(["Sales · 30 days", money(brands.reduce((n, b) => n + b.revenue30, 0), brands[0].currency)]);
  return (
    <>
      <div className="row between g12"><h1 className="h1">Clients</h1>{brands.length > 0 && <AddClient />}</div>
      <div className="card" style={{ overflow: "hidden" }}>
        <div className="pt-tiles" style={{ borderBottom: 0 }}>
          {tiles.map(([label, value]) => <div key={label} className="pt-tile still"><span className="xs i3">{label}</span><span className="pt-tile-v tnum">{value}</span></div>)}
        </div>
      </div>
      {!brands.length ? (
        <div className="card col g16" style={{ padding: "56px 16px", alignItems: "center" }}>
          <span className="w5 i1">No clients yet</span>
          <AddClient first />
        </div>
      ) : (
        <div className="card" style={{ overflow: "hidden" }}>
          <div style={{ overflowX: "auto" }}><div style={{ minWidth: 520 }}>
            <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 12, padding: "0 16px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
              {["Brand", "Orders", "Sales", ""].map((h, i) => <span key={i} className="xs i3" style={{ textAlign: i === 1 || i === 2 ? "right" : undefined }}>{h}</span>)}
            </div>
            {brands.map((b, i) => (
              <Link key={b.id} href={`/portal/${b.slug}`} className="hv-2" style={{ display: "grid", gridTemplateColumns: COLS, gap: 12, padding: "10px 16px", minHeight: 64, alignItems: "center", borderTop: i ? "1px solid var(--line)" : 0 }}>
                <span className="row g12" style={{ minWidth: 0 }}>
                  <BrandThumb name={b.name} imageUrl={b.thumb} size={40} />
                  <span className="col" style={{ minWidth: 0 }}><span className="sm w5 i1 ell">{b.name}</span><span className="xs i3 ell">{site(b.website) ?? b.category ?? "Brand"}</span></span>
                </span>
                <span className="sm tnum" style={{ textAlign: "right", color: b.orders30 ? "var(--ink)" : "var(--ink-4)" }}>{b.orders30.toLocaleString("en-US")}</span>
                <span className="sm tnum" style={{ textAlign: "right", color: b.revenue30 ? "var(--ink)" : "var(--ink-4)", fontWeight: b.revenue30 ? 500 : 400 }}>{money(b.revenue30, b.currency)}</span>
                <Icon name="chev-r" size={13} color="#B5B2AC" />
              </Link>))}
          </div></div>
        </div>
      )}
    </>
  );
}

/** Agency · Brands: every brand this agency looks after, each opening that brand's dashboard. */
export default function AgencyHome() {
  return <Suspense fallback={<><div className="skel" style={{ height: 40, width: 160 }} /><div className="skel" style={{ height: 84 }} /><div className="skel" style={{ height: 220 }} /></>}><Brands /></Suspense>;
}
