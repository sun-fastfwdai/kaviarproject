"use client";
import { useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { SocialMark } from "@/app/portal/[slug]/social-mark";
import type { Platform } from "@/lib/portal/socials";
import type { CreatorDetail, PoolBrowse, PoolRow as CreatorRow, PoolSource } from "@/lib/creators/pool";
import { followersShort, maskEmail } from "@/lib/creators/types";
import { addCreatorAction, assignPoolCampaignAction, creatorCampaignsAction, poolDetailAction, resetLoginAction } from "../actions";
import type { AssignableCampaign } from "@/lib/creators/kay";

const COLS = "minmax(220px, 1.8fr) 110px 70px minmax(180px, 1.4fr) 70px 70px 80px 90px 112px";
const RICH = "minmax(240px, 2fr) 130px minmax(120px, 1fr) minmax(120px, 1fr) 90px 80px 90px";
const AFF = "minmax(240px, 2fr) 80px minmax(100px, 1fr) minmax(120px, 1fr) 120px";
const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
const HUES = ["#3D5A80", "#9C6644", "#52796F", "#6D597A", "#8A5A44", "#4A6C6F"];
const KNOWN = ["instagram", "tiktok", "youtube", "facebook"];
const SOURCE_LABEL: Record<PoolSource, string> = { crawl: "Own", affiliate: "Affiliate", roster: "Roster" };
const CRAWL_TAGS = [{ value: "", label: "Any" }, { value: "ugc", label: "UGC" }, { value: "beauty", label: "Beauty" }, { value: "other", label: "Other" }];
const LEVELS = [{ value: "", label: "Any" }, ...Array.from({ length: 8 }, (_, n) => ({ value: String(n), label: `L${n}` }))];

export function RosterView({ slug, pool, source, sources, q, tag, email, country, category }: { slug: string; pool: PoolBrowse; source: PoolSource; sources: PoolSource[]; q: string; tag: string; email: boolean; country: string; category: string }) {
  const router = useRouter();
  const creators = pool.rows;
  const [draft, setDraft] = useState(q);
  const [draftFor, setDraftFor] = useState(q);
  if (q !== draftFor) {
    setDraftFor(q);
    setDraft(q);
  }
  const href = (page: number) => {
    const p = new URLSearchParams();
    p.set("source", source);
    if (q) p.set("q", q);
    if (tag) p.set("tag", tag);
    if (country) p.set("country", country);
    if (category) p.set("category", category);
    if (email) p.set("email", "1");
    if (page > 1) p.set("page", String(page));
    return `/brands/${slug}/creators/roster?${p}`;
  };
  const [adding, setAdding] = useState(false);
  const [opened, setOpened] = useState<CreatorRow | null>(null);
  const [detail, setDetail] = useState<CreatorDetail | null | "loading">(null);
  const open = (c: CreatorRow) => {
    setErr(null);
    setOpened(c);
    if (!c.id.startsWith("own:") && !c.id.startsWith("aff:")) { setDetail(null); return; }
    setDetail("loading");
    void poolDetailAction(c.id).then((r) => setDetail("error" in r ? null : r));
  };
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [reset, setReset] = useState<{ c: CreatorRow; made?: { email: string; password: string } } | null>(null);
  const makeLogin = () => start(async () => { if (!reset) return; setErr(null); const r = await resetLoginAction(slug, reset.c.id); if ("error" in r) setErr(r.error); else setReset({ c: reset.c, made: r }); });
  const [v, setV] = useState({ name: "", email: "", niche: "", country: "", instagram: "", tiktok: "" });
  const go = (next: { source?: PoolSource; q?: string; tag?: string; email?: boolean; country?: string; category?: string; page?: number }) => {
    const p = new URLSearchParams();
    p.set("source", next.source ?? source);
    const query = (next.q !== undefined ? next.q : q).trim();
    const picked = next.tag !== undefined ? next.tag : tag;
    const hasEmail = next.email !== undefined ? next.email : email;
    const where = next.country !== undefined ? next.country : country;
    const kind = next.category !== undefined ? next.category : category;
    const page = next.page ?? (next.q !== undefined || next.tag !== undefined || next.email !== undefined || next.country !== undefined || next.category !== undefined || next.source ? 1 : pool.page);
    if (query) p.set("q", query);
    if (picked) p.set("tag", picked);
    if (where) p.set("country", where);
    if (kind) p.set("category", kind);
    if (hasEmail) p.set("email", "1");
    if (page > 1) p.set("page", String(page));
    router.push(`/brands/${slug}/creators/roster?${p}`);
  };
  const tags = source === "crawl" ? CRAWL_TAGS : source === "affiliate" ? LEVELS : [{ value: "", label: "Any" }, ...pool.tags.map((n) => ({ value: n, label: n }))];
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
              {([[pool.total, "creators"], [pool.withEmail, "with email"], [pool.onBrief, "on a brief"], [pool.signedIn, "with a sign-in"]] as [number, string][]).map(([n, l], i) => (
                <span key={l} style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined }}><span className="tnum" style={{ fontSize: 15, fontWeight: 600 }}>{n.toLocaleString("en-US")}</span><span className="xs i3">{l}</span></span>))}
            </div>
          </div>
          <span className="row g8" style={{ alignItems: "center" }}>
            {sources.length > 1 && (
              <span className="seg" role="tablist" aria-label="Creator database">
                {sources.map((s) => (
                  <Link key={s} href={`/brands/${slug}/creators/roster?source=${s}`} role="tab" aria-selected={source === s} className={`o${source === s ? " on" : ""}`}>{SOURCE_LABEL[s]}</Link>
                ))}
              </span>
            )}
            <button type="button" className="btn dark" onClick={() => { setErr(null); setAdding(true); }}><Icon name="plus" size={13} color="#fff" />Add creator</button>
          </span>
        </div>
        <div className="card" style={{ overflow: "hidden" }}>
          <form className="row g8" style={{ padding: "10px 12px", borderBottom: "1px solid var(--line)", flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); go({ q: draft }); }}>
            <label className="input sm" style={{ width: 240 }}><Icon name="search" size={13} color="#8B8883" /><input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Search name, handle, email" aria-label="Search creators" /></label>
            <Select size="sm" variant="chip" label={source === "affiliate" ? "Level" : "Tag"} prefix={source === "affiliate" ? "Level" : "Tag"} value={tag} onChange={(v) => go({ tag: v })} items={tags} />
            {source !== "roster" && <Select size="sm" variant="chip" label="Category" prefix="Category" value={category} onChange={(v) => go({ category: v })} items={[{ value: "", label: "Any" }, ...pool.categories]} />}
            {source !== "roster" && <Select size="sm" variant="chip" label="City" prefix="City" value={country} onChange={(v) => go({ country: v })} items={[{ value: "", label: "Any" }, ...pool.countries]} />}
            <Select size="sm" variant="chip" label="Email" prefix="Email" value={email ? "1" : ""} onChange={(v) => go({ email: v === "1" })} items={[{ value: "", label: "Any" }, { value: "1", label: "Has email" }]} />
            <button type="submit" className="btn sm">Search</button>
          </form>
          <div style={{ overflowX: "auto" }}><div style={{ minWidth: 980 }}>
            <div style={{ display: "grid", gridTemplateColumns: source === "roster" ? COLS : source === "affiliate" ? AFF : RICH, gap: 10, padding: "0 12px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
              {(source === "roster" ? ["Creator", "Niche", "City", "Followers", "Rate", "On briefs", "Approved", "Sign-in", ""] : source === "affiliate" ? ["Creator", "Level", "City", "Followers", "GMV"] : ["Creator", "Niche", "City", "Followers", "Engagement", "Videos", "Following"]).map((h, i) => <span key={i} className="xs i3" style={{ textAlign: i >= 4 ? "right" : "left" }}>{h}</span>)}
            </div>
            {!creators.length && <div className="sm i2" style={{ padding: "36px 16px", textAlign: "center" }}>No creators match</div>}
            {creators.map((c, i) => (
              <div key={c.id} className="hv" role="button" tabIndex={0} onClick={() => open(c)} onKeyDown={(e) => { if (e.key === "Enter") open(c); }} style={{ display: "grid", gridTemplateColumns: source === "roster" ? COLS : source === "affiliate" ? AFF : RICH, gap: 10, padding: "0 12px", minHeight: 56, alignItems: "center", borderBottom: "1px solid var(--line)", cursor: "pointer" }}>
                <span className="row g10" style={{ minWidth: 0 }}>
                  <span className="av l" style={{ background: HUES[i % HUES.length] }}>{initials(c.name)}</span>
                  <span className="col" style={{ minWidth: 0 }}><span className="row g6"><span className="sm w5 i1 ell">{c.name}</span>{c.sample && <span className="pill" style={{ height: 18, fontSize: 10.5 }}>Sample</span>}{c.applied && !c.active && !c.approved && <span className="pill blue" style={{ height: 18, fontSize: 10.5 }}>Applied</span>}</span><span className="xs i3 ell">{c.handles[0] ? `@${c.handles[0].handle}` : c.email ? maskEmail(c.email) : "No email"}</span></span>
                </span>
                <span className="sm i2 ell">{c.niche ?? "—"}</span>
                <span className="sm i2 ell">{c.place || c.country || "—"}</span>
                <span className="row g10" style={{ minWidth: 0 }}>{c.handles.length ? c.handles.slice(0, 3).map((h) => (
                  <span key={h.platform + h.handle} className="row g4 xs i2 tnum" title={`@${h.handle}`}>{KNOWN.includes(h.platform) ? <SocialMark platform={h.platform as Platform} size={16} /> : null}{followersShort(h.followers)}</span>)) : <span className="sm i3">—</span>}</span>
                {source === "roster" ? (
                  <>
                    <span className="sm tnum i1" style={{ textAlign: "right" }}>{c.rate != null ? `$${c.rate}` : "—"}</span>
                    <span className="sm tnum" style={{ textAlign: "right", color: c.active ? "var(--ink)" : "var(--ink-3)" }}>{c.active || "—"}</span>
                    <span className="sm tnum" style={{ textAlign: "right", color: c.approved ? "var(--green)" : "var(--ink-3)" }}>{c.approved || "—"}</span>
                    <span className="xs" style={{ color: c.seenAt ? "var(--green)" : "var(--ink-3)" }}>{c.seenAt ? "Signed in" : c.invited ? "Invited" : "—"}</span>
                    <span className="row" style={{ justifyContent: "flex-end" }}>{!c.sample && c.invited && <button type="button" className="btn quiet sm" onClick={(e) => { e.stopPropagation(); setErr(null); setReset({ c }); }}>New sign-in</button>}</span>
                  </>
                ) : source === "affiliate" ? (
                  <span className="sm tnum i1" style={{ textAlign: "right" }}>{c.rate != null ? `$${c.rate.toLocaleString("en-US")}` : "—"}</span>
                ) : (
                  <>
                    <span className="sm tnum" style={{ textAlign: "right" }}>{c.engagement != null ? `${c.engagement.toFixed(2)}%` : "—"}</span>
                    <span className="sm tnum" style={{ textAlign: "right" }}>{c.videos != null ? c.videos.toLocaleString("en-US") : "—"}</span>
                    <span className="sm tnum" style={{ textAlign: "right" }}>{c.following != null ? c.following.toLocaleString("en-US") : "—"}</span>
                  </>
                )}
              </div>))}
            <div className="row between" style={{ padding: "10px 14px" }}>
              <span className="xs i3 tnum">Page {pool.page} of {pool.pages.toLocaleString("en-US")} · {pool.total.toLocaleString("en-US")}</span>
              <span className="row g6">
                {pool.page > 1 ? <Link className="btn sm" href={href(pool.page - 1)}>Previous</Link> : <span className="btn sm" aria-disabled="true">Previous</span>}
                {pool.page < pool.pages ? <Link className="btn sm" href={href(pool.page + 1)}>Next</Link> : <span className="btn sm" aria-disabled="true">Next</span>}
              </span>
            </div>
          </div></div>
        </div>
      </div>

      {opened && (
        <Drawer title={opened.name} sub={opened.handles[0] ? `@${opened.handles[0].handle}` : opened.email ? maskEmail(opened.email) : undefined} onClose={() => { setOpened(null); setDetail(null); }} footer={<DrawerFoot row={opened} onClose={() => { setOpened(null); setDetail(null); }} />}>
          <div className="col g16">
            {detail === "loading" ? <span className="sm i3">Loading…</span> : detail ? <Detail d={detail} /> : (
              <div className="col g10">
                <span className="sm i2">{opened.email ? maskEmail(opened.email) : "No email"}</span>
                <div className="row g16" style={{ flexWrap: "wrap" }}>
                  {[["Niche", opened.niche ?? "—"], ["City", opened.country ?? "—"], ["Rate", opened.rate != null ? `$${opened.rate}` : "—"], ["On briefs", String(opened.active || "—")], ["Approved", String(opened.approved || "—")]].map(([k, val]) => (
                    <span key={k} className="col g2" style={{ minWidth: 88 }}><span className="xs i3">{k}</span><span className="sm w5">{val}</span></span>
                  ))}
                </div>
              </div>
            )}
            <CampaignAssign slug={slug} poolId={opened.id} />
          </div>
        </Drawer>
      )}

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
            <div className="row g10">{f("niche", "Niche", "Skincare")}{f("country", "City", "Los Angeles")}</div>
            <div className="row g10">{f("instagram", "Instagram", "@handle")}{f("tiktok", "TikTok", "@handle")}</div>
            {err && <div className="notice red" role="alert">{err}</div>}
          </div>
        </Modal>)}
    </div>
  );
}

function CampaignAssign({ slug, poolId }: { slug: string; poolId: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<AssignableCampaign[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => {
    let live = true;
    setRows(null);
    setErr(null);
    void creatorCampaignsAction(slug, poolId).then((r) => { if (!live) return; if ("error" in r) setErr(r.error); else setRows(r.campaigns); });
    return () => { live = false; };
  }, [slug, poolId]);
  const assign = (id: string) => start(async () => {
    setErr(null);
    const r = await assignPoolCampaignAction(slug, poolId, id);
    if (r.error) { setErr(r.error); return; }
    setRows((list) => list?.map((c) => c.id === id ? { ...c, on: true } : c) ?? list);
    router.refresh();
  });
  return (
    <div className="col g8">
      <span className="xs i3">Creator campaigns</span>
      {rows === null && <span className="sm i3">Loading campaigns…</span>}
      {rows?.length === 0 && <span className="sm i2">No creator campaigns yet.</span>}
      {rows?.map((c) => (
        <div key={c.id} className="row between g10" style={{ padding: "10px 0", borderTop: "1px solid var(--line)", alignItems: "center" }}>
          <span className="col" style={{ minWidth: 0 }}>
            <Link className="sm w5 ell" href={`/brands/${slug}/creators/campaigns/${c.id}`}>{c.title}</Link>
            <span className="xs i3 ell">{c.product ?? "No product"}{c.briefId ? " · " : ""}{c.briefId ? <Link href={`/brands/${slug}/creators/briefs/${c.briefId}`}>{c.briefTitle ?? "Brief"}</Link> : " · No brief yet"}</span>
          </span>
          {c.on ? <span className="pill green" style={{ height: 22 }}>Assigned</span> : <button type="button" className="btn sm" disabled={busy} onClick={() => assign(c.id)}>Assign</button>}
        </div>
      ))}
      {err && <div className="notice red" role="alert">{err}</div>}
    </div>
  );
}

function DrawerFoot({ row, onClose }: { row: CreatorRow; onClose: () => void }) {
  const handle = row.handles[0]?.handle;
  return (
    <span className="row g8 fill">
      {handle && <a className="btn" href={`https://www.tiktok.com/@${handle}`} target="_blank" rel="noreferrer">TikTok</a>}
      <span className="fill" />
      <button type="button" className="btn dark" onClick={onClose}>Done</button>
    </span>
  );
}

function Drawer({ title, sub, onClose, children, footer }: { title: string; sub?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="scrim fx end" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-h">
          <span className="modal-ic"><Icon name="user" size={16} /></span>
          <div className="col g2 fill"><span className="h3">{title}</span>{sub && <span className="sm i3">{sub}</span>}</div>
          <button type="button" className="btn quiet sm ic" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

function Detail({ d }: { d: CreatorDetail }) {
  const facts = [
    ["Followers", followersShort(d.followers)],
    ["Following", d.following != null ? d.following.toLocaleString("en-US") : ""],
    ["Videos", d.videos != null ? d.videos.toLocaleString("en-US") : ""],
    [d.level ? "Views" : "Hearts", d.hearts != null ? followersShort(d.hearts) : ""],
    [d.level ? "Growth" : "Engagement", d.engagement != null ? (d.level ? d.engagement.toFixed(2) : `${d.engagement.toFixed(2)}%`) : ""],
    ["Place", d.place ?? ""],
    ["Email", d.email ? maskEmail(d.email) : ""],
    ["Shop GMV", d.gmv ?? ""],
    ["Units", d.revenue ?? ""],
    ["Level", d.level ?? ""],
  ].filter(([, v]) => v);
  return (
    <div className="col g12">
      {d.bio && <span className="sm" style={{ whiteSpace: "pre-wrap" }}>{d.bio}</span>}
      {!!d.flags.length && <span className="row g6" style={{ flexWrap: "wrap" }}>{d.flags.map((f) => <span key={f} className="pill">{f}</span>)}</span>}
      <div className="row g16" style={{ flexWrap: "wrap" }}>
        {facts.map(([k, val]) => <span key={k} className="col g2" style={{ minWidth: 96 }}><span className="xs i3">{k}</span><span className="sm w5">{val}</span></span>)}
      </div>
      {d.link && <a className="sm" href={d.link} target="_blank" rel="noreferrer">{d.link}</a>}
      {!!d.topics.length && <span className="row g6" style={{ flexWrap: "wrap" }}>{d.topics.map((t) => <span key={t} className="pill">{t}</span>)}</span>}
    </div>
  );
}
