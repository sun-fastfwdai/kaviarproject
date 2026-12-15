"use client";
import Link from "next/link";
import { Icon } from "@/components/icon";
import type { BriefRow } from "@/lib/creators/data";
import { StudioTabs } from "../studio-tabs";

type Row = Omit<BriefRow, "updatedAt"> & { updatedAt: string };

/** Briefs written from an ad in Discover. Opening one is for sending it to a creator. */
export function BriefsView({ slug, briefs }: { slug: string; briefs: Row[] }) {
  const base = `/brands/${slug}/creators`;
  const done = briefs.filter((b) => b.ready).length;
  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <StudioTabs slug={slug} tab="briefs" />
        <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          <div className="col g4">
            <h1 className="h2" style={{ fontWeight: 600 }}>Briefs</h1>
            <span className="sm i3">{briefs.length ? `${done} of ${briefs.length} ready to send. Each one is written from an ad in Discover.` : "A brief is written from an ad in Discover. That is what a creator films."}</span>
          </div>
          <Link className="btn dark" href={base}>Make a brief<Icon name="arrow-r" size={12} color="#fff" /></Link>
        </div>
        {!briefs.length ? (
          <div className="card col g8" style={{ padding: "48px 16px", alignItems: "center" }}>
            <span className="sm i2">Nothing ready for a creator yet</span>
            <span className="xs i3" style={{ textAlign: "center", maxWidth: 360 }}>Open an ad in Discover and write the brief from it.</span>
            <Link className="btn sm" href={base}>Find an ad</Link>
          </div>
        ) : (
          <div className="card" style={{ overflow: "hidden" }}>
            {briefs.map((b) => {
              const ok = b.ready;
              return (
                <Link key={b.id} href={`${base}/briefs/${b.id}`} className="hv row g16" style={{ padding: "14px 16px", borderBottom: "1px solid var(--line)", alignItems: "center" }}>
                  <span className="col fill" style={{ minWidth: 0, gap: 2 }}>
                    <span className="sm w5 ell">{b.title}</span>
                    <span className="xs i3 ell">{b.product ?? "No product"} · {b.ad ? b.ad.brand || "Saved ad" : "Not from an ad"}</span>
                  </span>
                  <span className={`pill ${ok ? "green" : ""}`} style={{ height: 22 }}>{ok ? "Ready to send" : "Needs an ad"}</span>
                  <Icon name="chev-r" size={13} color="#B5B2AC" />
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
