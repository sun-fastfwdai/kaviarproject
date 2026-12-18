"use client";
/* eslint-disable @next/next/no-img-element -- creators' own pictures and covers, shown from where they live */
import { useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { LivePic, freshTikTok } from "@/components/live-media";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { SocialMark } from "@/app/portal/[slug]/social-mark";
import type { Platform } from "@/lib/portal/socials";
import type { CreatorDetail, PoolBrowse, PoolRow as CreatorRow, PoolSource } from "@/lib/creators/pool";
import { followersShort, maskEmail } from "@/lib/creators/types";
import { addCreatorAction, assignPoolCampaignAction, creatorCampaignsAction, poolDetailAction, poolVideosAction, resetLoginAction } from "../actions";
import type { AssignableCampaign } from "@/lib/creators/kay";

const COLS = "minmax(220px, 1.8fr) 110px 70px minmax(180px, 1.4fr) 70px 70px 80px 90px 112px";
const initials = (n: string) => (n.match(/(?<![\p{L}\p{N}])[\p{L}\p{N}]/gu) ?? ["?"]).slice(0, 2).join("").toUpperCase();
const HUES = ["#3D5A80", "#9C6644", "#52796F", "#6D597A", "#8A5A44", "#4A6C6F"];
const KNOWN = ["instagram", "tiktok", "youtube", "facebook"];
const SOURCE_LABEL: Record<PoolSource, string> = { crawl: "Own", affiliate: "Affiliate", roster: "Roster" };
const CRAWL_TAGS = [{ value: "", label: "Any" }, { value: "ugc", label: "UGC" }, { value: "beauty", label: "Beauty" }, { value: "other", label: "Other" }];
const LEVELS = [{ value: "", label: "Any" }, ...Array.from({ length: 8 }, (_, n) => ({ value: String(n), label: `L${n}` }))];

export function RosterView({ slug, pool, source, sources, q, tag, email, country, category, size, list }: { slug: string; pool: PoolBrowse; source: PoolSource; sources: PoolSource[]; q: string; tag: string; email: boolean; country: string; category: string; size: string; list: boolean }) {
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
    if (size) p.set("size", size);
    if (list) p.set("view", "list");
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
  const go = (next: { source?: PoolSource; q?: string; tag?: string; email?: boolean; country?: string; category?: string; size?: string; list?: boolean; page?: number }) => {
    const p = new URLSearchParams();
    p.set("source", next.source ?? source);
    const query = (next.q !== undefined ? next.q : q).trim();
    const picked = next.tag !== undefined ? next.tag : tag;
    const hasEmail = next.email !== undefined ? next.email : email;
    const where = next.country !== undefined ? next.country : country;
    const kind = next.category !== undefined ? next.category : category;
    const page = next.page ?? (next.q !== undefined || next.tag !== undefined || next.email !== undefined || next.country !== undefined || next.category !== undefined || next.size !== undefined || next.source ? 1 : pool.page);
    if (query) p.set("q", query);
    if (picked) p.set("tag", picked);
    if (where) p.set("country", where);
    if (kind) p.set("category", kind);
    if (next.size ?? size) p.set("size", next.size ?? size);
    if (next.list ?? list) p.set("view", "list");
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
              {([[pool.total, "creators"], [pool.withEmail, "with email"], ...(source === "roster" ? [[pool.onBrief, "on a brief"], [pool.signedIn, "with a sign-in"]] : [])] as [number, string][]).map(([n, l], i) => (
                <span key={l} style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined }}><span className="tnum" style={{ fontSize: 15, fontWeight: 600 }}>{n.toLocaleString("en-US")}</span><span className="xs i3">{l}</span></span>))}
            </div>
          </div>
          <span className="row g8" style={{ alignItems: "center" }}>
            {sources.length > 1 && (
              <span className="seg" role="tablist" aria-label="Creator database">
                {sources.map((s) => (
                  <Link key={s} href={`/brands/${slug}/creators/roster?source=${s}${list ? "&view=list" : ""}`} role="tab" aria-selected={source === s} className={`o${source === s ? " on" : ""}`}>{SOURCE_LABEL[s]}</Link>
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
            {source !== "roster" && <Select size="sm" variant="chip" label="Followers" prefix="Followers" value={size} onChange={(v) => go({ size: v })} items={[{ value: "", label: "Any" }, { value: "nano", label: "1K to 10K" }, { value: "micro", label: "10K to 100K" }, { value: "mid", label: "100K to 1M" }, { value: "big", label: "1M+" }]} />}
            <Select size="sm" variant="chip" label="Email" prefix="Email" value={email ? "1" : ""} onChange={(v) => go({ email: v === "1" })} items={[{ value: "", label: "Any" }, { value: "1", label: "Has email" }]} />
            <button type="submit" className="btn sm">Search</button>
            {source !== "roster" && (
              <span className="seg" role="group" aria-label="View" style={{ marginLeft: "auto" }}>
                {([[false, "squares", "Cards"], [true, "rows", "List"]] as const).map(([on, icon, label]) => <button key={label} type="button" className={`o${list === on ? " on" : ""}`} aria-pressed={list === on} aria-label={label} title={label} onClick={() => { if (list !== on) go({ list: on, page: pool.page }); }}><Icon name={icon} size={14} /></button>)}
              </span>)}
          </form>
          {source !== "roster" && list ? <PeopleList rows={creators} aff={source === "affiliate"} onOpen={open} /> : source !== "roster" ? (
            <div style={{ padding: 14, background: "var(--tray)" }}>
              {!creators.length && <div className="sm i2" style={{ padding: "36px 16px", textAlign: "center" }}>No creators match</div>}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(250px, 1fr))", gap: 12 }}>{creators.map((c, i) => <ProfileCard key={c.id} c={c} hue={HUES[i % HUES.length]} onOpen={() => open(c)} />)}</div>
            </div>
          ) : (
          <div style={{ overflowX: "auto" }}><div style={{ minWidth: 980 }}>
            <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
              {["Creator", "Niche", "City", "Followers", "Rate", "On briefs", "Approved", "Sign-in", ""].map((h, i) => <span key={i} className="xs i3" style={{ textAlign: i >= 4 ? "right" : "left" }}>{h}</span>)}
            </div>
            {!creators.length && <div className="sm i2" style={{ padding: "36px 16px", textAlign: "center" }}>No creators match</div>}
            {creators.map((c, i) => (
              <div key={c.id} className="hv" role="button" tabIndex={0} onClick={() => open(c)} onKeyDown={(e) => { if (e.key === "Enter") open(c); }} style={{ display: "grid", gridTemplateColumns: COLS, gap: 10, padding: "0 12px", minHeight: 56, alignItems: "center", borderBottom: "1px solid var(--line)", cursor: "pointer" }}>
                <span className="row g10" style={{ minWidth: 0 }}>
                  <span className="av l" style={{ background: HUES[i % HUES.length] }}>{initials(c.name)}</span>
                  <span className="col" style={{ minWidth: 0 }}><span className="row g6"><span className="sm w5 i1 ell">{c.name}</span>{c.sample && <span className="pill" style={{ height: 18, fontSize: 10.5 }}>Sample</span>}{c.applied && !c.active && !c.approved && <span className="pill blue" style={{ height: 18, fontSize: 10.5 }}>Applied</span>}</span><span className="xs i3 ell">{c.handles[0] ? `@${c.handles[0].handle}` : c.email ? maskEmail(c.email) : "No email"}</span></span>
                </span>
                <span className="sm i2 ell">{c.niche ?? "—"}</span>
                <span className="sm i2 ell">{c.place || c.country || "—"}</span>
                <span className="row g10" style={{ minWidth: 0 }}>{c.handles.length ? c.handles.slice(0, 3).map((h) => (
                  <span key={h.platform + h.handle} className="row g4 xs i2 tnum" title={`@${h.handle}`}>{KNOWN.includes(h.platform) ? <SocialMark platform={h.platform as Platform} size={16} /> : null}{followersShort(h.followers)}</span>)) : <span className="sm i3">—</span>}</span>
                    <span className="sm tnum i1" style={{ textAlign: "right" }}>{c.rate != null ? `$${c.rate}` : "—"}</span>
                    <span className="sm tnum" style={{ textAlign: "right", color: c.active ? "var(--ink)" : "var(--ink-3)" }}>{c.active || "—"}</span>
                    <span className="sm tnum" style={{ textAlign: "right", color: c.approved ? "var(--green)" : "var(--ink-3)" }}>{c.approved || "—"}</span>
                    <span className="xs" style={{ color: c.seenAt ? "var(--green)" : "var(--ink-3)" }}>{c.seenAt ? "Signed in" : c.invited ? "Invited" : "—"}</span>
                    <span className="row" style={{ justifyContent: "flex-end" }}>{!c.sample && c.invited && <button type="button" className="btn quiet sm" onClick={(e) => { e.stopPropagation(); setErr(null); setReset({ c }); }}>New sign-in</button>}</span>
              </div>))}
          </div></div>)}
          <div className="row between" style={{ padding: "10px 14px", borderTop: "1px solid var(--line)" }}>
            <span className="xs i3 tnum">Page {pool.page} of {pool.pages.toLocaleString("en-US")} · {pool.total.toLocaleString("en-US")}</span>
            <span className="row g6">
              {pool.page > 1 ? <Link className="btn sm" href={href(pool.page - 1)}>Previous</Link> : <span className="btn sm" aria-disabled="true">Previous</span>}
              {pool.page < pool.pages ? <Link className="btn sm" href={href(pool.page + 1)}>Next</Link> : <span className="btn sm" aria-disabled="true">Next</span>}
            </span>
          </div>
        </div>
      </div>

      {opened && (
        <Drawer photo={<Photo key={opened.id} handle={opened.handles.find((h) => h.platform === "tiktok")?.handle} name={opened.name} size={52} />} title={opened.name} sub={opened.handles[0] ? `@${opened.handles[0].handle}` : opened.email ? maskEmail(opened.email) : undefined} onClose={() => { setOpened(null); setDetail(null); }} footer={<DrawerFoot row={opened} onClose={() => { setOpened(null); setDetail(null); }} />}>
          <div className="col g16">
            {detail === "loading" ? <span className="sm i3">Loading…</span> : detail ? <Detail d={detail} slug={slug} /> : (
              <div className="col g10">
                <span className="sm i2">{opened.email ? maskEmail(opened.email) : "No email"}</span>
                <div className="row g16" style={{ flexWrap: "wrap" }}>
                  {[["Niche", opened.niche ?? "—"], ["City", opened.country ?? "—"], ["Rate", opened.rate != null ? `$${opened.rate}` : "—"], ["On briefs", String(opened.active || "—")], ["Approved", String(opened.approved || "—")]].map(([k, val]) => (
                    <span key={k} className="col g2" style={{ minWidth: 88 }}><span className="xs i3">{k}</span><span className="sm w5">{val}</span></span>
                  ))}
                </div>
              </div>
            )}
            <CampaignAssign key={opened.id} slug={slug} poolId={opened.id} />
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
    // A new creator mounts afresh (keyed by pool id), so there is nothing to reset here.
    let live = true;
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

function Drawer({ photo, title, sub, onClose, children, footer }: { photo: React.ReactNode; title: string; sub?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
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
          {photo}
          <div className="col g2 fill" style={{ alignSelf: "center" }}><span className="h3">{title}</span>{sub && <span className="sm i3">{sub}</span>}</div>
          <button type="button" className="btn quiet sm ic" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

const rate = (n: number | null | undefined) => (n != null && n >= 0 ? `${n.toFixed(n >= 10 ? 0 : 1)}%` : null); // the crawl has a few impossible negative rates
const usd = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}K` : `$${Math.round(n)}`);

/** A creator's TikTok picture, over their initials: the initials show until it loads, or when there is none. A busy TikTok is asked twice more. */
function Photo({ handle, name, size, hue = HUES[0] }: { handle?: string; name: string; size: number; hue?: string }) {
  const [tries, setTries] = useState(0);
  return (
    <span style={{ position: "relative", width: size, height: size, borderRadius: 99, background: hue, color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0, overflow: "hidden", fontSize: size * 0.34, fontWeight: 600 }}>
      {initials(name)}
      {handle && tries < 3 && <img key={tries} src={`/api/pool-photo/${encodeURIComponent(handle)}?v=${2 + tries}`} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; setTimeout(() => setTries((n) => n + 1), 2500 * (tries + 1)); }} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />}
    </span>);
}
const PEOPLE = "minmax(230px, 2fr) 120px minmax(110px, 1fr) 90px 100px 100px 80px minmax(170px, 1.4fr)";
/** The same people as rows, to compare them quickly. */
function PeopleList({ rows, aff, onOpen }: { rows: CreatorRow[]; aff: boolean; onOpen: (c: CreatorRow) => void }) {
  const heads = aff ? ["Creator", "Level", "City", "Followers", "30-day sales", "Views", "", "Email"] : ["Creator", "Niche", "City", "Followers", "Likes", "Engagement", "Videos", "Email"];
  const num = (v: string | null | undefined) => <span className="sm tnum i1" style={{ textAlign: "right" }}>{v ?? "—"}</span>;
  return (
    <div style={{ overflowX: "auto" }}><div style={{ minWidth: 1040 }}>
      <div style={{ display: "grid", gridTemplateColumns: PEOPLE, gap: 10, padding: "0 12px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>{heads.map((h, i) => <span key={i} className="xs i3" style={{ textAlign: i >= 3 && i < 7 ? "right" : "left", paddingLeft: i === 7 ? 14 : 0 }}>{h}</span>)}</div>
      {!rows.length && <div className="sm i2" style={{ padding: "36px 16px", textAlign: "center" }}>No creators match</div>}
      {rows.map((c, i) => { const h = c.handles[0]; return (
        <div key={c.id} className="hv" role="button" tabIndex={0} onClick={() => onOpen(c)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(c); }} style={{ display: "grid", gridTemplateColumns: PEOPLE, gap: 10, padding: "0 12px", minHeight: 56, alignItems: "center", borderBottom: "1px solid var(--line)", cursor: "pointer" }}>
          <span className="row g10" style={{ minWidth: 0 }}><Photo handle={h?.handle} name={c.name} size={36} hue={HUES[i % HUES.length]} /><span className="col" style={{ minWidth: 0 }}><span className="row g4" style={{ minWidth: 0 }}><span className="sm w5 i1 ell">{c.name}</span>{c.verified && <Icon name="seal-check" size={13} color="#3B7DD8" weight="fill" />}</span><span className="xs i3 ell">{h ? `@${h.handle}` : ""}</span></span></span>
          <span className="sm i2 ell">{c.niche ?? "—"}</span>
          <span className="sm i2 ell">{c.place || c.country || "—"}</span>
          {num(h ? followersShort(h.followers) : null)}
          {num(aff ? (c.rate != null ? usd(c.rate) : null) : c.hearts != null ? followersShort(c.hearts) : null)}
          {num(aff ? (c.views != null ? followersShort(c.views) : null) : rate(c.engagement))}
          {aff ? <span /> : num(c.videos != null ? c.videos.toLocaleString("en-US") : null)}
          <span className="sm i2 ell" style={{ paddingLeft: 14 }}>{c.email ? maskEmail(c.email) : "—"}</span>
        </div>); })}
    </div></div>);
}
function Facts({ list }: { list: [string, string | null][] }) {
  const has = list.filter((f): f is [string, string] => Boolean(f[1]));
  return <span style={{ display: "grid", gridTemplateColumns: `repeat(${Math.max(1, has.length)}, 1fr)`, width: "100%" }}>{has.map(([k, v], i) => <span key={k} className="col" style={{ padding: "0 3px", borderLeft: i ? "1px solid var(--line)" : undefined, textAlign: "center", minWidth: 0 }}><span className="tnum i1 ell" style={{ fontSize: 14.5, fontWeight: 600, lineHeight: "19px" }}>{v}</span><span className="xs i3 ell">{k}</span></span>)}</span>;
}
/** One creator as a profile: who they are, what they say about themselves, and the three numbers that matter. */
function ProfileCard({ c, hue, onOpen }: { c: CreatorRow; hue: string; onOpen: () => void }) {
  const h = c.handles[0], aff = c.id.startsWith("aff:"), tags = [...(c.niche && !aff ? c.niche.split(" · ") : [])];
  return (
    <button type="button" className="card hv" onClick={onOpen} style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "center", padding: "18px 14px 14px", textAlign: "center", background: "#fff", cursor: "pointer", minWidth: 0 }}>
      <Photo handle={h?.handle} name={c.name} size={72} hue={hue} />
      <span className="col" style={{ width: "100%", minWidth: 0 }}>
        <span className="row g4" style={{ justifyContent: "center", minWidth: 0 }}><span className="w6 i1 ell" style={{ fontSize: 14.5 }}>{c.name}</span>{c.verified && <Icon name="seal-check" size={14} color="#3B7DD8" weight="fill" />}</span>
        <span className="xs i3 ell">{h ? `@${h.handle}` : ""}{c.place ? ` · ${c.place}` : ""}</span>
      </span>
      {!aff && <span className="xs i2" style={{ lineHeight: "17px", minHeight: 34, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" }}>{c.bio ?? ""}</span>}
      <Facts list={aff ? [["Followers", h ? followersShort(h.followers) : null], ["30-day sales", c.rate != null ? usd(c.rate) : null], ["Views", c.views != null ? followersShort(c.views) : null]] : [["Followers", h ? followersShort(h.followers) : null], ["Likes", c.hearts != null ? followersShort(c.hearts) : null], ["Engagement", rate(c.engagement)]]} />
      <span className="row g6" style={{ minHeight: 20, flexWrap: "wrap", justifyContent: "center" }}>
        {tags.map((t) => <span key={t} className="pill" style={{ height: 20, fontSize: 11 }}>{t}</span>)}
        {c.email && <span className="pill green" style={{ height: 20, fontSize: 11, gap: 4 }}><Icon name="mail" size={11} />Email</span>}
      </span>
    </button>);
}

type Clip = { id: string; cover: string | null; video: string | null; link: string; views: number | null; likes: number | null };
/** Their newest videos, each with its views. */
function Latest({ slug, handle }: { slug: string; handle: string }) {
  const [clips, setClips] = useState<Clip[] | null>(null);
  useEffect(() => { let live = true; void poolVideosAction(slug, handle).then((r) => { if (live) setClips(r); }, () => { if (live) setClips([]); }); return () => { live = false; }; }, [slug, handle]);
  if (clips && !clips.length) return null;
  return (
    <div className="col g8">
      <span className="xs i3">Latest videos</span>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
        {clips ? clips.map((v) => (
          <a key={v.id} className="as-card" href={v.link} target="_blank" rel="noreferrer" aria-label="Open on TikTok" style={{ aspectRatio: "3 / 4", borderRadius: 10 }}>
            {v.cover ? <LivePic src={v.cover} fresh={freshTikTok({ id: `tt-${v.id}`, source: "tiktok" }, "cover")} /> : <video src={`${v.video}#t=0.5`} preload="metadata" muted playsInline tabIndex={-1} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}
            {v.views != null && <span className="as-seen" style={{ padding: "28px 8px 7px", fontSize: 11.5 }}><span><Icon name="play" size={10} color="#fff" weight="fill" />{followersShort(v.views)}</span></span>}
          </a>)) : Array.from({ length: 6 }, (_, i) => <span key={i} style={{ aspectRatio: "3 / 4", borderRadius: 10, background: "var(--tray-2)" }} />)}
      </div>
    </div>);
}

function Detail({ d, slug }: { d: CreatorDetail; slug: string }) {
  const [copied, setCopied] = useState(false);
  const more = [["Following", d.following != null ? d.following.toLocaleString("en-US") : ""], ["Place", d.place ?? ""], ["Shop sales", d.gmv ?? ""], ["Units sold", d.revenue ?? ""], ["Level", d.level ?? ""]].filter(([, v]) => v);
  const tags = [...d.flags.filter((f) => !/^L\d$/.test(f)), ...d.topics];
  return (
    <div className="col g16">
      <Facts list={[["Followers", followersShort(d.followers)], [d.level ? "Views" : "Likes", d.hearts != null ? followersShort(d.hearts) : null], ["Videos", d.videos != null ? d.videos.toLocaleString("en-US") : null], [d.level ? "Growth" : "Engagement", d.level ? (d.engagement != null ? `${Math.round(d.engagement)}%` : null) : rate(d.engagement)]]} />
      {d.bio && <span className="sm i1" style={{ whiteSpace: "pre-wrap", lineHeight: "20px", overflowWrap: "anywhere" }}>{d.bio}</span>}
      {d.link && <a className="sm ell" href={/^https?:\/\//i.test(d.link) ? d.link : `https://${d.link}`} target="_blank" rel="noreferrer">{d.link.replace(/^https?:\/\//, "")}</a>}
      {d.email && <span className="row between g8" style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "8px 8px 8px 12px" }}><span className="row g8 sm i1" style={{ minWidth: 0 }}><Icon name="mail" size={14} color="#8B8883" /><span className="ell">{maskEmail(d.email)}</span></span><button type="button" className="btn sm" onClick={() => { void navigator.clipboard?.writeText(d.email).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</button></span>}
      {!!tags.length && <span className="row g6" style={{ flexWrap: "wrap" }}>{tags.map((t) => <span key={t} className="pill">{t}</span>)}</span>}
      <Latest slug={slug} handle={d.handle} />
      {!!more.length && <div className="row g16" style={{ flexWrap: "wrap" }}>{more.map(([k, val]) => <span key={k} className="col g2" style={{ minWidth: 96 }}><span className="xs i3">{k}</span><span className="sm w5">{val}</span></span>)}</div>}
    </div>
  );
}
