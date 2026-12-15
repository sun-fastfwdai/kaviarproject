"use client";
import { useState, useTransition } from "react";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { SocialMark } from "@/app/portal/[slug]/social-mark";
import type { Platform } from "@/lib/portal/socials";
import type { CreatorRow } from "@/lib/creators/roster";
import { followersShort } from "@/lib/creators/types";
import { addCreatorAction } from "../actions";

const COLS = "minmax(220px, 1.8fr) 140px 80px minmax(180px, 1.4fr)";
const SHOW = 200;
const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
const HUES = ["#3D5A80", "#9C6644", "#52796F", "#6D597A", "#8A5A44", "#4A6C6F"];
const KNOWN = ["instagram", "tiktok", "youtube", "facebook"];

export function RosterView({ slug, creators }: { slug: string; creators: CreatorRow[] }) {
  const [q, setQ] = useState("");
  const [niche, setNiche] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [v, setV] = useState({ name: "", email: "", niche: "", country: "", instagram: "", tiktok: "" });
  const niches = [...new Set(creators.map((c) => c.niche).filter(Boolean))] as string[];
  const shown = creators.filter((c) => (!niche || c.niche === niche) && (!q || `${c.name} ${c.email} ${c.handles.map((h) => h.handle).join(" ")}`.toLowerCase().includes(q.toLowerCase())));
  const visible = shown.slice(0, SHOW);
  const sample = creators.filter((c) => c.sample).length;
  const withEmail = creators.filter((c) => c.email).length;
  const tiktok = creators.filter((c) => c.handles.some((h) => h.platform === "tiktok")).length;
  const add = () => start(async () => { setErr(null); const r = await addCreatorAction(slug, { ...v, rate: null }); if (r.error) setErr(r.error); else { setAdding(false); setV({ name: "", email: "", niche: "", country: "", instagram: "", tiktok: "" }); } });
  const canAdd = Boolean(v.name.trim() && v.email.trim() && (v.instagram.trim() || v.tiktok.trim()));
  const f = (k: keyof typeof v, label: string, ph: string, type = "text") => <label className="col g6 fill" style={{ minWidth: 0 }}><span className="label">{label}</span><div className="input"><input type={type} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} placeholder={ph} /></div></label>;

  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <div className="row between g12" style={{ flexWrap: "wrap" }}>
          <div className="col g2">
            <h1 className="h2" style={{ fontWeight: 600 }}>Creator Pool</h1>
            <span className="sm i3">The Kay roster: {creators.length.toLocaleString("en-US")} accounts. A campaign matches from this list.</span>
            <div className="row" style={{ marginTop: 6, flexWrap: "wrap", rowGap: 6 }}>
              {([[creators.length, "creators"], [withEmail, "with email"], [tiktok, "on TikTok"]] as [number, string][]).map(([n, l], i) => (
                <span key={l} style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined }}><span className="tnum" style={{ fontSize: 15, fontWeight: 600 }}>{n.toLocaleString("en-US")}</span><span className="xs i3">{l}</span></span>))}
            </div>
          </div>
          <button type="button" className="btn dark" onClick={() => { setErr(null); setAdding(true); }}><Icon name="plus" size={13} color="#fff" />Add creator</button>
        </div>
        {sample > 0 && <div className="notice" style={{ alignItems: "center" }}><Icon name="info" size={15} color="#8B8883" /><span className="fill">{sample} example creators, until the creator list is connected. They can be put on a brief; they can’t sign in.</span><span className="pill" style={{ height: 22 }}>Sample</span></div>}

        <div className="card" style={{ overflow: "hidden" }}>
          <div className="row g8" style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
            <label className="input sm" style={{ width: 240 }}><Icon name="search" size={13} color="#8B8883" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search creators" aria-label="Search creators" /></label>
            <Select size="sm" variant="chip" label="Niche" prefix="Niche" value={niche} onChange={setNiche} items={[{ value: "", label: "Any" }, ...niches.map((n) => ({ value: n, label: n }))]} />
          </div>
          <div style={{ overflowX: "auto" }}><div style={{ minWidth: 640 }}>
            <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
              {["Creator", "Niche", "Country", "Followers"].map((h) => <span key={h} className="xs i3">{h}</span>)}
            </div>
            {!shown.length && <div className="sm i2" style={{ padding: "36px 16px", textAlign: "center" }}>No creators match</div>}
            {visible.map((c, i) => (
              <div key={c.id} className="hv" style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 56, alignItems: "center", borderBottom: "1px solid var(--line)" }}>
                <span className="row g10" style={{ minWidth: 0 }}>
                  <span className="av l" style={{ background: HUES[i % HUES.length] }}>{initials(c.name)}</span>
                  <span className="col" style={{ minWidth: 0 }}><span className="row g6"><span className="sm w5 i1 ell">{c.name}</span>{c.sample && <span className="pill" style={{ height: 18, fontSize: 10.5 }}>Sample</span>}</span><span className="xs i3 ell">{c.email || "—"}</span></span>
                </span>
                <span className="sm i2 ell">{c.niche ?? "—"}</span>
                <span className="sm i2">{c.country ?? "—"}</span>
                <span className="row g10" style={{ minWidth: 0 }}>{c.handles.length ? c.handles.slice(0, 3).map((h) => (
                  <span key={h.platform + h.handle} className="row g4 xs i2 tnum" title={`@${h.handle}`}>{KNOWN.includes(h.platform) ? <SocialMark platform={h.platform as Platform} size={16} /> : null}{followersShort(h.followers)}</span>)) : <span className="sm i3">—</span>}</span>
              </div>))}
            {shown.length > visible.length && <div className="sm i3" style={{ padding: "12px 16px" }}>Showing {visible.length.toLocaleString("en-US")} of {shown.length.toLocaleString("en-US")}. Search to narrow the list.</div>}
          </div></div>
        </div>
      </div>

      {adding && (
        <Modal icon={<Icon name="user" size={16} />} title="Add creator" sub="They join the roster. A campaign can match them from here." onClose={() => setAdding(false)} width={520}
          footer={<><span className="fill" /><button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button><button type="button" className="btn dark" disabled={busy || !canAdd} onClick={add}>{busy ? "Adding…" : "Add creator"}</button></>}>
          <div className="col g12">
            <div className="row g10">{f("name", "Name", "Full name")}{f("email", "Email", "name@email.com", "email")}</div>
            <div className="row g10">{f("niche", "Niche", "Skincare")}{f("country", "Country", "US")}</div>
            <div className="row g10">{f("instagram", "Instagram", "@handle")}{f("tiktok", "TikTok", "@handle")}</div>
            {err && <div className="notice red" role="alert">{err}</div>}
          </div>
        </Modal>)}
    </div>
  );
}
