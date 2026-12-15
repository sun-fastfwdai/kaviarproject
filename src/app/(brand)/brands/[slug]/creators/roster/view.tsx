"use client";
import { useState, useTransition } from "react";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { SocialMark } from "@/app/portal/[slug]/social-mark";
import type { Platform } from "@/lib/portal/socials";
import type { PoolRow as CreatorRow } from "@/lib/creators/pool";
import { followersShort } from "@/lib/creators/types";
import { addCreatorAction, resetLoginAction } from "../actions";

const COLS = "minmax(220px, 1.8fr) 110px 70px minmax(180px, 1.4fr) 70px 70px 80px 90px 112px";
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
  const [reset, setReset] = useState<{ c: CreatorRow; made?: { email: string; password: string } } | null>(null);
  const makeLogin = () => start(async () => { if (!reset) return; setErr(null); const r = await resetLoginAction(slug, reset.c.id); if ("error" in r) setErr(r.error); else setReset({ c: reset.c, made: r }); });
  const [v, setV] = useState({ name: "", email: "", niche: "", country: "", instagram: "", tiktok: "" });
  const niches = [...new Set(creators.map((c) => c.niche).filter(Boolean))] as string[];
  const shown = creators.filter((c) => (!niche || c.niche === niche) && (!q || `${c.name} ${c.email} ${c.handles.map((h) => h.handle).join(" ")}`.toLowerCase().includes(q.toLowerCase())));
  const visible = shown.slice(0, SHOW);
  const sample = creators.filter((c) => c.sample).length;
  const add = () => start(async () => { setErr(null); const r = await addCreatorAction(slug, { ...v, rate: null }); if (r.error) setErr(r.error); else { setAdding(false); setV({ name: "", email: "", niche: "", country: "", instagram: "", tiktok: "" }); } });
  const canAdd = Boolean(v.name.trim() && v.email.trim() && (v.instagram.trim() || v.tiktok.trim()));
  const f = (k: keyof typeof v, label: string, ph: string, type = "text") => <label className="col g6 fill" style={{ minWidth: 0 }}><span className="label">{label}</span><div className="input"><input type={type} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} placeholder={ph} /></div></label>;

  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <div className="row between g12" style={{ flexWrap: "wrap" }}>
          <div className="col g2">
            <h1 className="h2" style={{ fontWeight: 600 }}>Creator Pool</h1>
            <div className="row" style={{ marginTop: 6, flexWrap: "wrap", rowGap: 6 }}>
              {([[creators.length, "creators"], [creators.filter((c) => c.email).length, "with email"], [creators.filter((c) => c.active).length, "on a brief"], [creators.filter((c) => c.invited).length, "with a sign-in"]] as [number, string][]).map(([n, l], i) => (
                <span key={l} style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined }}><span className="tnum" style={{ fontSize: 15, fontWeight: 600 }}>{n.toLocaleString("en-US")}</span><span className="xs i3">{l}</span></span>))}
            </div>
          </div>
          <button type="button" className="btn dark" onClick={() => { setErr(null); setAdding(true); }}><Icon name="plus" size={13} color="#fff" />Add creator</button>
        </div>
        {sample > 0 && <div className="notice" style={{ alignItems: "center" }}><Icon name="info" size={15} color="#8B8883" /><span className="fill">{sample} example creators. They can be put on a brief; they can’t sign in.</span><span className="pill" style={{ height: 22 }}>Sample</span></div>}

        <div className="card" style={{ overflow: "hidden" }}>
          <div className="row g8" style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)", flexWrap: "wrap" }}>
            <label className="input sm" style={{ width: 240 }}><Icon name="search" size={13} color="#8B8883" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search creators" aria-label="Search creators" /></label>
            <Select size="sm" variant="chip" label="Niche" prefix="Niche" value={niche} onChange={setNiche} items={[{ value: "", label: "Any" }, ...niches.map((n) => ({ value: n, label: n }))]} />
          </div>
          <div style={{ overflowX: "auto" }}><div style={{ minWidth: 980 }}>
            <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
              {["Creator", "Niche", "Country", "Followers", "Rate", "On briefs", "Approved", "Sign-in", ""].map((h, i) => <span key={i} className="xs i3" style={{ textAlign: i >= 4 && i <= 6 ? "right" : "left" }}>{h}</span>)}
            </div>
            {!shown.length && <div className="sm i2" style={{ padding: "36px 16px", textAlign: "center" }}>No creators match</div>}
            {visible.map((c, i) => (
              <div key={c.id} className="hv" style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 56, alignItems: "center", borderBottom: "1px solid var(--line)" }}>
                <span className="row g10" style={{ minWidth: 0 }}>
                  <span className="av l" style={{ background: HUES[i % HUES.length] }}>{initials(c.name)}</span>
                  <span className="col" style={{ minWidth: 0 }}><span className="row g6"><span className="sm w5 i1 ell">{c.name}</span>{c.sample && <span className="pill" style={{ height: 18, fontSize: 10.5 }}>Sample</span>}</span><span className="xs i3 ell">{c.email || "No email"}</span></span>
                </span>
                <span className="sm i2 ell">{c.niche ?? "—"}</span>
                <span className="sm i2">{c.country ?? "—"}</span>
                <span className="row g10" style={{ minWidth: 0 }}>{c.handles.length ? c.handles.slice(0, 3).map((h) => (
                  <span key={h.platform + h.handle} className="row g4 xs i2 tnum" title={`@${h.handle}`}>{KNOWN.includes(h.platform) ? <SocialMark platform={h.platform as Platform} size={16} /> : null}{followersShort(h.followers)}</span>)) : <span className="sm i3">—</span>}</span>
                <span className="sm tnum i1" style={{ textAlign: "right" }}>{c.rate != null ? `$${c.rate}` : "—"}</span>
                <span className="sm tnum" style={{ textAlign: "right", color: c.active ? "var(--ink)" : "var(--ink-3)" }}>{c.active || "—"}</span>
                <span className="sm tnum" style={{ textAlign: "right", color: c.approved ? "var(--green)" : "var(--ink-3)" }}>{c.approved || "—"}</span>
                <span className="xs" style={{ color: c.seenAt ? "var(--green)" : "var(--ink-3)" }}>{c.seenAt ? "Signed in" : c.invited ? "Invited" : "—"}</span>
                <span className="row" style={{ justifyContent: "flex-end" }}>{!c.sample && c.invited && <button type="button" className="btn quiet sm" onClick={() => { setErr(null); setReset({ c }); }}>New sign-in</button>}</span>
              </div>))}
            {shown.length > visible.length && <div className="xs i3 tnum" style={{ padding: "12px 14px" }}>{visible.length.toLocaleString("en-US")} of {shown.length.toLocaleString("en-US")} · search to narrow</div>}
          </div></div>
        </div>
      </div>

      {reset && (
        <Modal icon={<Icon name="user" size={16} />} title={reset.made ? "New sign-in" : "Make a new sign-in?"} sub={reset.c.name} onClose={() => setReset(null)} width={460}
          footer={reset.made ? <><span className="fill" /><button type="button" className="btn dark" onClick={() => setReset(null)}>Done</button></> : <><span className="fill" /><button type="button" className="btn" onClick={() => setReset(null)}>Cancel</button><button type="button" className="btn dark" disabled={busy} onClick={makeLogin}>{busy ? "Making…" : "Make new sign-in"}</button></>}>
          {reset.made ? (
            <div className="col g8">
              <span className="xs i3">Shown once. Send it to the creator.</span>
              <div className="row g8" style={{ flexWrap: "wrap" }}><code className="mono sm" style={{ padding: "4px 8px", borderRadius: 6, background: "var(--tray-2)" }}>{reset.made.email}</code><code className="mono sm" style={{ padding: "4px 8px", borderRadius: 6, background: "var(--tray-2)" }}>{reset.made.password}</code></div>
            </div>
          ) : <span className="sm i2">The current password stops working and {reset.c.name.split(" ")[0]} is signed out.</span>}
          {err && <div className="notice red" role="alert" style={{ marginTop: 10 }}>{err}</div>}
        </Modal>)}

      {adding && (
        <Modal icon={<Icon name="user" size={16} />} title="Add creator" sub="They get a sign-in when you send them a brief." onClose={() => setAdding(false)} width={520}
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
