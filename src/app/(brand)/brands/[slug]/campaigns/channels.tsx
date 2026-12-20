"use client";
import Link from "next/link";
import { Icon } from "@/components/icon";
import { MetaLogo } from "@/components/logos";

export type AdNet = "meta" | "amazon" | "tiktok";
export const AD_NETS: { id: AdNet; name: string }[] = [
  { id: "meta", name: "Meta Ads" },
  { id: "amazon", name: "Amazon Ads" },
  { id: "tiktok", name: "TikTok Ads" },
];

function Logo({ id, size = 16 }: { id: AdNet; size?: number }) {
  if (id === "meta") return <MetaLogo size={size} />;
  if (id === "amazon") return <Icon name="amazon" size={size} weight="fill" color="#FF9900" />;
  return <Icon name="tiktok" size={size} weight="fill" />;
}

/** The three ad accounts. A connected one can be chosen for a new campaign. One that is not connected cannot. */
export function AdNets({ slug, connected, value, onChange }: {
  slug: string; connected: Record<AdNet, boolean>; value?: AdNet | null; onChange?: (id: AdNet) => void;
}) {
  return (
    <div className="row g8" style={{ flexWrap: "wrap" }} role={onChange ? "radiogroup" : "list"} aria-label="Ad accounts">
      {AD_NETS.map((n) => {
        const on = connected[n.id];
        const picked = value === n.id;
        const body = (
          <>
            <span style={{ width: 28, height: 28, borderRadius: 8, background: "#fff", border: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Logo id={n.id} /></span>
            <span className="col" style={{ lineHeight: 1.2, minWidth: 0 }}>
              <span className="sm w5">{n.name}</span>
              <span className="xs i3">{on ? "Connected" : "Not connected"}</span>
            </span>
          </>
        );
        const box = { minHeight: 52, padding: "6px 14px 6px 8px", borderRadius: 12, background: picked ? "var(--tray)" : "#fff", boxShadow: picked ? "inset 0 0 0 1px var(--ink)" : "0 0 0 1px var(--line)", opacity: on || !onChange ? 1 : 0.55, textAlign: "left" as const };
        if (onChange) return <button key={n.id} type="button" role="radio" aria-checked={picked} disabled={!on} onClick={() => onChange(n.id)} className="row g8" style={{ ...box, cursor: on ? "pointer" : "not-allowed" }}>{body}</button>;
        if (!on) return <Link key={n.id} href={n.id === "amazon" ? `/api/amazon/ads/connect?brand=${encodeURIComponent(slug)}&from=admin` : `/brands/${slug}/integrations`} className="row g8" style={box}>{body}</Link>;
        return <span key={n.id} className="row g8" style={box}>{body}</span>;
      })}
    </div>
  );
}
