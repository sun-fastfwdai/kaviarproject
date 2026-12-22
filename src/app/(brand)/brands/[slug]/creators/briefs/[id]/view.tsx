"use client";
import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import type { BriefView as Brief, SendView, Sent } from "@/lib/creators/data";
import type { UgcAd, UgcSource } from "@/lib/creators/ugc";
import type { PoolRow as CreatorRow } from "@/lib/creators/pool";
import type { BriefCampaign } from "@/lib/creators/brief-campaigns";
import { CARRIERS, SEND, SHIP, STAGES, STEPS, agreementLines, followersShort, maskEmail, stepIndex, trackUrl, type BriefBody, type BriefTerms, type ShipStatus, type Shot } from "@/lib/creators/types";
import { AdFace, Said, daysLabel } from "@/components/creators/ad";
import { Platforms } from "../../discover-view";
import { assignBriefAction, deleteBriefAction, remindAction, rewriteBrief, saveBrief, sendAction, shippingAction, startCampaignAction } from "../../actions";
import { Ads } from "./ads";

const area = { height: "auto", padding: "8px 10px", resize: "vertical", lineHeight: "20px", width: "100%" } as const;
const initials = (n: string) => n.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const Card = ({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) => (
  <section className="card col" style={{ overflow: "hidden" }}>
    <div className="row between g8" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}><span className="sm w5 i1">{title}</span>{right}</div>
    <div className="col g12" style={{ padding: 14 }}>{children}</div>
  </section>);
const Field = ({ label, children, width }: { label: string; children: React.ReactNode; width?: number | string }) => <label className="col g6" style={{ width, minWidth: 0, flex: width ? undefined : 1 }}><span className="xs i3">{label}</span>{children}</label>;

export function BriefView({ slug, brand, brief, creators, ads, sources, campaigns, from, tab: tab0 }: { slug: string; brand: string; brief: Brief; creators: CreatorRow[]; ads: UgcAd[]; sources: UgcSource[]; campaigns: BriefCampaign[]; from: string | null; tab: "brief" | "creators" | "ads" }) {
  const base = `/brands/${slug}/creators`, router = useRouter();
  const [busy, start] = useTransition();
  const [tab, setTab] = useState(tab0);
  const [title, setTitle] = useState(brief.title);
  const [body, setBody] = useState<BriefBody>(brief.body);
  const [terms, setTerms] = useState<BriefTerms>(brief.terms);
  const [err, setErr] = useState<string | null>(null);
  const [rewriting, setRewriting] = useState(false);
  const [sending, setSending] = useState(false);
  const [del, setDel] = useState(false);
  const [picking, setPicking] = useState(false);
  const dirty = useMemo(() => title !== brief.title || JSON.stringify(body) !== JSON.stringify(brief.body) || JSON.stringify(terms) !== JSON.stringify(brief.terms), [title, body, terms, brief]);
  const stage = STAGES.find((s) => s.key === brief.stage)!;
  const set = <K extends keyof BriefBody>(k: K, v: BriefBody[K]) => setBody((b) => ({ ...b, [k]: v }));
  const shot = (i: number, v: Partial<Shot>) => set("shots", body.shots.map((s, k) => (k === i ? { ...s, ...v } : s)));
  const total = body.shots.reduce((n, s) => n + (Number(s.seconds) || 0), 0);
  const save = () => start(async () => { setErr(null); const r = await saveBrief(slug, brief.id, { title, body, terms }); if (r.error) setErr(r.error); else router.refresh(); });
  const rewrite = () => { setErr(null); setRewriting(true); start(async () => { const r = await rewriteBrief(slug, brief.id); setRewriting(false); if ("error" in r) setErr(r.error); else { setTitle(r.title); setBody(r.body); } }); };
  const lines = (v: string) => v.split("\n").map((l) => l.replace(/^[-•]\s*/, ""));
  const review = brief.sends.filter((s) => s.status === "submitted").length;
  const ready = Boolean(brief.ad) && brief.body.hooks.some((h) => h.trim()) && brief.body.shots.some((s) => s.see.trim() || s.say.trim());
  const on = campaigns.filter((c) => c.briefId === brief.id);

  return (
    <div className="scroll" style={{ padding: "22px 24px 96px" }}>
      <div className="col g16" style={{ maxWidth: 1180 }}>
        <div className="row between top g12" style={{ flexWrap: "wrap" }}>
          <div className="col g6 fill" style={{ minWidth: 260 }}>
            <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Brief title" maxLength={80} className="h2" style={{ fontWeight: 600, border: 0, outline: 0, background: "transparent", padding: 0, width: "100%" }} />
            <div className="row g10" style={{ flexWrap: "wrap" }}>
              <span className="row g6 sm" style={{ color: stage.color, fontWeight: 500 }}><span style={{ width: 7, height: 7, borderRadius: 99, background: stage.dot }} />{stage.label}</span>
              <span className="xs i3">{brand}{body.product ? ` · ${body.product.name}` : ""}</span>
            </div>
          </div>
          <div className="row g8">
            {on[0] && <Link className="btn" href={campaignHref(slug, on[0])}><Icon name="megaphone" size={13} />In {on[0].title}{on.length > 1 ? ` +${on.length - 1}` : ""}<Icon name="arrow-r" size={12} /></Link>}
            <button type="button" className={`btn${on.length ? "" : " dark"}`} disabled={!ready} title={ready ? undefined : "Needs an ad, an opening line and a shot"} onClick={() => setPicking(true)}>
              {on.length ? "Add to a campaign" : "Send with a campaign"}{!on.length && <Icon name="arrow-r" size={12} color="#fff" />}
            </button>
            <button type="button" className="btn quiet ic" title="Delete brief" aria-label="Delete brief" onClick={() => setDel(true)}><Icon name="trash" size={14} /></button>
          </div>
        </div>

        <div className="tabs">
          <button type="button" className={`tab${tab === "brief" ? " on" : ""}`} onClick={() => setTab("brief")}>Brief</button>
          <button type="button" className={`tab${tab === "creators" ? " on" : ""}`} onClick={() => setTab("creators")}>Creators<span className="n">{brief.sends.length}</span>{review > 0 && <span className="pill amber" style={{ height: 18, fontSize: 11 }}>{review} to review</span>}</button>
          <button type="button" className={`tab${tab === "ads" ? " on" : ""}`} onClick={() => setTab("ads")}>Ads<span className="n">{ads.length}</span></button>
        </div>
        {!ready && (
          <div className="notice" style={{ alignItems: "center" }}>
            <Icon name="info" size={15} color="#8B8883" />
            <span className="fill">Needs an ad, an opening line and a shot before it can be sent.</span>
            <Link className="btn sm" href={base}>Discover</Link>
          </div>
        )}
        {err && <div className="notice red" role="alert">{err}</div>}

        {tab === "brief" ? (
          <div className="row top g16" style={{ flexWrap: "wrap" }}>
            {brief.ad && (
              <aside className="col g10" style={{ width: 260, flexShrink: 0, position: "sticky", top: 0 }}>
                <span className="xs i3">Modelled on</span>
                <AdFace ad={brief.ad} controls />
                <div className="col g2"><span className="sm w5 i1">{brief.ad.brand}</span><span className="row g6 xs i3">{brief.ad.kinds.join(" · ")}{brief.ad.days != null && <span>· {daysLabel(brief.ad.days)}</span>}<Platforms list={brief.ad.platforms} size={14} /></span></div>
                <Said transcript={brief.ad.transcript} />
              </aside>)}
            <div className="col g14 fill" style={{ minWidth: 340, gap: 14, opacity: rewriting ? 0.5 : 1 }}>
              <Card title="The idea" right={<button type="button" className="btn quiet sm" disabled={busy || !brief.ad} onClick={rewrite}>{rewriting ? <><Icon name="spinner" size={12} className="spin" />Remy is writing…</> : <><Icon name="refresh" size={12} />Write again</>}</button>}>
                <Field label="Product"><div className="input"><input value={body.product?.name ?? ""} onChange={(e) => set("product", e.target.value ? { name: e.target.value, image: body.product?.image ?? null } : null)} placeholder="Which product is filmed" /></div></Field>
                <Field label="Goal"><textarea className="input" rows={2} value={body.goal} onChange={(e) => set("goal", e.target.value)} style={area} /></Field>
                <Field label="The video in one line"><textarea className="input" rows={2} value={body.angle} onChange={(e) => set("angle", e.target.value)} style={area} /></Field>
                <Field label="Keep from the reference · one a line"><textarea className="input" rows={3} value={(body.keep ?? []).join("\n")} onChange={(e) => set("keep", lines(e.target.value))} style={area} /></Field>
              </Card>

              <Card title="Opening lines" right={<span className="xs i3">First 3 seconds · the creator picks one</span>}>
                {body.hooks.map((h, i) => (
                  <div key={i} className="row g8"><span className="tnum xs i3" style={{ width: 14 }}>{i + 1}</span><div className="input fill"><input value={h} onChange={(e) => set("hooks", body.hooks.map((x, k) => (k === i ? e.target.value : x)))} aria-label={`Opening line ${i + 1}`} /></div></div>))}
              </Card>

              <Card title="Shot list" right={<span className="xs i3 tnum">{body.shots.length} shots · {total}s</span>}>
                <div style={{ overflowX: "auto" }}><div className="col" style={{ minWidth: 680, border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
                  <div style={{ display: "grid", gridTemplateColumns: "26px 120px 1.2fr 1.2fr 1fr 56px 28px", gap: 8, padding: "6px 10px", background: "var(--tray)" }}>
                    {["", "Scene", "What we see", "What is said", "On-screen text", "Sec", ""].map((h, i) => <span key={i} className="xs i3">{h}</span>)}
                  </div>
                  {body.shots.map((s, i) => (
                    <div key={i} style={{ display: "grid", gridTemplateColumns: "26px 120px 1.2fr 1.2fr 1fr 56px 28px", gap: 8, padding: "8px 10px", borderTop: "1px solid var(--line)", alignItems: "start" }}>
                      <span className="tnum xs i3" style={{ paddingTop: 9 }}>{i + 1}</span>
                      <input className="input sm" value={s.scene} onChange={(e) => shot(i, { scene: e.target.value })} aria-label="Scene" style={{ padding: "0 8px" }} />
                      <textarea className="input" rows={2} value={s.see} onChange={(e) => shot(i, { see: e.target.value })} aria-label="What we see" style={{ ...area, padding: "6px 8px", lineHeight: "18px" }} />
                      <textarea className="input" rows={2} value={s.say} onChange={(e) => shot(i, { say: e.target.value })} aria-label="What is said" style={{ ...area, padding: "6px 8px", lineHeight: "18px" }} />
                      <textarea className="input" rows={2} value={s.text} onChange={(e) => shot(i, { text: e.target.value })} aria-label="On-screen text" style={{ ...area, padding: "6px 8px", lineHeight: "18px" }} />
                      <input className="input sm tnum" type="number" min={1} max={120} value={s.seconds} onChange={(e) => shot(i, { seconds: Number(e.target.value) || 1 })} aria-label="Seconds" style={{ padding: "0 6px" }} />
                      <button type="button" className="btn quiet sm ic" aria-label={`Remove shot ${i + 1}`} disabled={body.shots.length <= 1} onClick={() => set("shots", body.shots.filter((_, k) => k !== i))}><Icon name="x" size={12} /></button>
                    </div>))}
                </div></div>
                <div><button type="button" className="btn sm" disabled={body.shots.length >= 12} onClick={() => set("shots", [...body.shots, { scene: "", see: "", say: "", text: "", seconds: 4 }])}><Icon name="plus" size={12} />Add shot</button></div>
              </Card>

              <div className="row top g14" style={{ gap: 14, flexWrap: "wrap" }}>
                <div className="fill" style={{ minWidth: 260 }}><Card title="Do"><textarea className="input" rows={Math.max(4, body.dos.length)} value={body.dos.join("\n")} onChange={(e) => set("dos", lines(e.target.value))} aria-label="Do, one a line" style={area} /></Card></div>
                <div className="fill" style={{ minWidth: 260 }}><Card title="Don’t"><textarea className="input" rows={Math.max(4, body.donts.length)} value={body.donts.join("\n")} onChange={(e) => set("donts", lines(e.target.value))} aria-label="Don’t, one a line" style={area} /></Card></div>
              </div>

              <Card title="What the creator sends">
                {body.deliverables.map((d, i) => (
                  <div key={i} className="row g8" style={{ flexWrap: "wrap" }}>
                    <div className="input fill" style={{ minWidth: 160 }}><input value={d.label} onChange={(e) => set("deliverables", body.deliverables.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} aria-label="What" /></div>
                    <label className="input" style={{ width: 96 }}><input type="number" min={3} max={600} value={d.seconds} onChange={(e) => set("deliverables", body.deliverables.map((x, k) => (k === i ? { ...x, seconds: Number(e.target.value) || 3 } : x)))} aria-label="Seconds" className="tnum" /><span className="xs i3">sec</span></label>
                    <Select label="Shape" width={104} value={d.ratio} onChange={(v) => set("deliverables", body.deliverables.map((x, k) => (k === i ? { ...x, ratio: v as typeof d.ratio } : x)))} items={[{ value: "9:16", label: "9:16" }, { value: "1:1", label: "1:1" }, { value: "16:9", label: "16:9" }]} />
                    <button type="button" className="btn quiet ic" aria-label="Remove" disabled={body.deliverables.length <= 1} onClick={() => set("deliverables", body.deliverables.filter((_, k) => k !== i))}><Icon name="x" size={13} /></button>
                  </div>))}
                <div className="row between g12" style={{ flexWrap: "wrap" }}>
                  <button type="button" className="btn sm" disabled={body.deliverables.length >= 5} onClick={() => set("deliverables", [...body.deliverables, { label: `Version ${body.deliverables.length + 1}`, seconds: 30, ratio: "9:16" }])}><Icon name="plus" size={12} />Add a video</button>
                  <button type="button" className="row g8 sm i2" onClick={() => set("raw", !body.raw)} style={{ background: "none", border: 0, cursor: "pointer" }}><span role="switch" aria-checked={body.raw} className={`switch${body.raw ? " on" : ""}`}><span className="k" /></span>Raw footage too</button>
                </div>
                <Field label="Caption to post with it"><div className="input"><input value={body.caption} onChange={(e) => set("caption", e.target.value)} /></div></Field>
              </Card>

              <Card title="Terms">
                <div className="row g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
                  <Field label="Fee · USD" width={130}><div className="input"><span className="i3">$</span><input type="number" min={0} value={terms.fee ?? ""} onChange={(e) => setTerms({ ...terms, fee: e.target.value === "" ? null : Number(e.target.value) })} placeholder="—" className="tnum" /></div></Field>
                  <Field label="Due" width={170}><div className="input"><input type="date" value={terms.due ?? ""} onChange={(e) => setTerms({ ...terms, due: e.target.value || null })} /></div></Field>
                  <Field label="Used for" width={170}><Select label="Used for" value={terms.usage} onChange={(v) => setTerms({ ...terms, usage: v as BriefTerms["usage"] })} items={[{ value: "ads", label: "Paid ads + social" }, { value: "organic", label: "Social only" }]} /></Field>
                  <Field label="For" width={120}><label className="input"><input type="number" min={1} value={terms.usageDays ?? ""} onChange={(e) => setTerms({ ...terms, usageDays: e.target.value === "" ? null : Number(e.target.value) })} className="tnum" /><span className="xs i3">days</span></label></Field>
                  <button type="button" className="row g8 sm i2" onClick={() => setTerms({ ...terms, ships: !terms.ships })} style={{ background: "none", border: 0, cursor: "pointer", height: 36 }}><span role="switch" aria-checked={terms.ships} className={`switch${terms.ships ? " on" : ""}`}><span className="k" /></span>Product is shipped</button>
                </div>
              </Card>

              <Card title="Agreement" right={<span className="xs i3">Signed when a creator accepts</span>}>
                <div className="col g6">{agreementLines(brand, title, body, { ...terms, extra: "" }, terms.fee).map((l, i) => <span key={i} className="row top g8 sm i1" style={{ lineHeight: "20px" }}><span className="xs i3 tnum" style={{ width: 14, flexShrink: 0, paddingTop: 1 }}>{i + 1}</span>{l}</span>)}</div>
                <Field label="Your own terms · one a line"><textarea className="input" rows={3} value={terms.extra ?? ""} maxLength={1200} onChange={(e) => setTerms({ ...terms, extra: e.target.value })} placeholder="Payment within 14 days of approval" style={area} /></Field>
              </Card>
            </div>
          </div>
        ) : tab === "ads" ? <Ads slug={slug} briefId={brief.id} ads={ads} sources={sources} from={from} />
          : <Creators slug={slug} brand={brand} brief={brief} onSend={() => setSending(true)} canSend={!dirty && ready} />}
      </div>

      {dirty && (
        <div className="row g10" style={{ position: "fixed", right: 28, bottom: 24, padding: "8px 8px 8px 14px", borderRadius: 12, background: "#fff", border: "1px solid var(--line-2)", boxShadow: "0 10px 30px rgba(18,18,18,.14)", zIndex: 5 }}>
          <span className="sm i2">Unsaved changes</span>
          <button type="button" className="btn sm" disabled={busy} onClick={() => { setTitle(brief.title); setBody(brief.body); setTerms(brief.terms); }}>Discard</button>
          <button type="button" className="btn dark sm" disabled={busy} onClick={save}>{busy && !rewriting ? "Saving…" : "Save"}</button>
        </div>)}

      {picking && <CampaignPick slug={slug} brief={brief} campaigns={campaigns} save={dirty ? async () => (await saveBrief(slug, brief.id, { title, body, terms })).error ?? null : null} onClose={() => setPicking(false)} />}
      {sending && <SendModal slug={slug} brief={brief} creators={creators} onClose={() => setSending(false)} onDone={() => { setTab("creators"); router.refresh(); }} />}
      {del && (
        <Modal icon={<Icon name="trash" size={16} />} title="Delete this brief?" sub={brief.sends.length ? `${brief.sends.length} creator${brief.sends.length === 1 ? "" : "s"} will lose it, with what they uploaded.` : undefined} onClose={() => setDel(false)} width={420}
          footer={<><span className="fill" /><button type="button" className="btn" onClick={() => setDel(false)}>Keep</button><button type="button" className="btn dark" disabled={busy} onClick={() => start(async () => { await deleteBriefAction(slug, brief.id); router.push(`${base}/briefs`); })}>Delete</button></>}>
          <span className="sm i2">{brief.title}</span>
        </Modal>)}
    </div>
  );
}

/** Every creator on the brief: a line of steps, what happened last, and the emails written to them. */
function Creators({ slug, brand, brief, onSend, canSend }: { slug: string; brand: string; brief: Brief; onSend: () => void; canSend: boolean }) {
  const base = `/brands/${slug}/creators`;
  const [busy, start] = useTransition();
  const [mail, setMail] = useState<SendView | null>(null);
  const [ship, setShip] = useState<SendView | null>(null);
  const [signed, setSigned] = useState<SendView | null>(null);
  const ships = brief.terms.ships, cols = `minmax(200px, 1.3fr) minmax(280px, 2fr) 120px 96px${ships ? " 116px" : ""} 150px`;
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  if (!brief.sends.length) return (
    <div className="card col g10" style={{ padding: "44px 16px", alignItems: "center" }}>
      <span className="sm i2">Not sent to anyone yet</span>
      <button type="button" className="btn sm" disabled={!canSend} onClick={onSend}><Icon name="plus" size={12} />Add creators</button>
    </div>);
  return (
    <>
      <div className="card" style={{ overflow: "hidden" }}>
        <div style={{ overflowX: "auto" }}><div style={{ minWidth: ships ? 1040 : 920 }}>
          <div style={{ display: "grid", gridTemplateColumns: cols, gap: 12, padding: "0 14px", minHeight: 36, alignItems: "center", borderBottom: "1px solid var(--line)", background: "var(--tray)" }}>
            {["Creator", "Progress", "Status", "Agreement", ...(ships ? ["Product"] : []), ""].map((h, i) => <span key={i} className="xs i3">{h}</span>)}
          </div>
          {brief.sends.map((s) => { const at = stepIndex(s.status), last = s.events[s.events.length - 1], st = SEND[s.status], mailed = s.emails.some((m) => m.status !== "held"); return (
            <div key={s.id} style={{ display: "grid", gridTemplateColumns: cols, gap: 12, padding: "10px 14px", minHeight: 64, alignItems: "center", borderBottom: "1px solid var(--line)" }}>
              <span className="row g10" style={{ minWidth: 0 }}>
                <span className="av l" style={{ background: "#6B6862" }}>{initials(s.creator.name)}</span>
                <span className="col" style={{ minWidth: 0 }}><span className="row g6"><span className="sm w5 i1 ell">{s.creator.name}</span>{s.creator.sample && <span className="pill" style={{ height: 18, fontSize: 10.5 }}>Sample</span>}</span><span className="xs i3 ell">{maskEmail(s.creator.email)}</span></span>
              </span>
              <span className="row" aria-label={`Step ${at + 1} of ${STEPS.length}`}>
                {STEPS.map((p, i) => { const done = i <= at && s.status !== "declined", cur = i === at; return (
                  <span key={p.key} className="col g4 fill" style={{ minWidth: 0 }}>
                    <span className="row" style={{ alignItems: "center" }}>
                      <span style={{ width: 9, height: 9, borderRadius: 99, flexShrink: 0, background: done ? (s.status === "approved" ? "var(--green)" : "var(--ink)") : "#fff", border: `1.5px solid ${done ? (s.status === "approved" ? "var(--green)" : "var(--ink)") : "var(--line-2)"}` }} />
                      {i < STEPS.length - 1 && <span className="fill" style={{ height: 1.5, background: i < at && s.status !== "declined" ? "var(--ink)" : "var(--line-2)" }} />}
                    </span>
                    <span className="xs ell" style={{ color: cur ? "var(--ink)" : "var(--ink-3)", fontWeight: cur ? 500 : 400 }}>{p.label}</span>
                  </span>); })}
              </span>
              <span className="col g2"><span><span className={`pill ${st.tone}`} style={{ height: 22 }}>{st.label}</span></span><span className="xs i3">{last ? when(last.at) : ""}</span></span>
              <span>{s.agreement ? <button type="button" className="btn quiet sm" onClick={() => setSigned(s)} style={{ paddingLeft: 6 }}><Icon name="check" size={12} color="var(--green)" weight="bold" />{day(s.agreement.at)}</button> : <span className="xs i4">—</span>}</span>
              {ships && <span>{working(s.status) ? <button type="button" className="btn quiet sm" onClick={() => setShip(s)} style={{ paddingLeft: 6 }}><Icon name="box" size={12} color={s.shipping?.status === "delivered" ? "var(--green)" : undefined} />{SHIP[s.shipping?.status ?? "preparing"].label}</button> : <span className="xs i4">—</span>}</span>}
              <span className="row g6" style={{ justifyContent: "flex-end" }}>
                {s.status === "submitted" ? <Link className="btn dark sm" href={`${base}/content?brief=${brief.id}`}>Review</Link>
                  : ["sent", "opened", "accepted", "changes"].includes(s.status) ? <button type="button" className="btn sm" disabled={busy} onClick={() => start(() => remindAction(slug, s.id))}>Remind</button> : null}
                <button type="button" className="btn quiet sm" onClick={() => setMail(s)} title={mailed ? undefined : "Written, not sent yet"}><Icon name="msg" size={12} />{s.emails.length}</button>
              </span>
            </div>); })}
        </div></div>
      </div>
      <div><button type="button" className="btn sm" disabled={!canSend} onClick={onSend}><Icon name="plus" size={12} />Add creators</button></div>

      {ship && <ShipModal key={ship.id} slug={slug} send={ship} onClose={() => setShip(null)} />}
      {signed?.agreement && (
        <Modal icon={<Icon name="pen" size={16} />} title="Agreement" sub={`${signed.creator.name} · ${brand}`} onClose={() => setSigned(null)} width={560}>
          <div className="col g12">
            <div className="col g8">{signed.agreement.lines.map((l, i) => <span key={i} className="row top g8 sm i1" style={{ lineHeight: "20px" }}><span className="xs i3 tnum" style={{ width: 14, flexShrink: 0, paddingTop: 1 }}>{i + 1}</span>{l}</span>)}</div>
            <div className="row between g10" style={{ padding: "10px 12px", borderRadius: 10, background: "var(--tray)", flexWrap: "wrap" }}>
              <span className="col"><span className="xs i3">Signed by</span><span className="w5 i1" style={{ fontSize: 15 }}>{signed.agreement.name}</span></span>
              <span className="sm i2 tnum">{when(signed.agreement.at)}</span>
            </div>
          </div>
        </Modal>)}
      {mail && (
        <Modal icon={<Icon name="msg" size={16} />} title={mail.creator.name} sub={maskEmail(mail.creator.email)} onClose={() => setMail(null)} width={620}>
          <div className="col g14" style={{ gap: 14 }}>
            <div className="col g6">
              <span className="xs i3">What happened</span>
              <div className="col" style={{ border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
                {mail.events.map((e, i) => <div key={i} className="row between g10 sm" style={{ padding: "7px 12px", borderTop: i ? "1px solid var(--line)" : undefined }}><span className="i1">{e.kind === "reminder" ? "Reminder written" : e.kind === "resubmitted" ? "Sent a new version" : e.kind === "changes" ? "Changes asked" : e.kind === "opened" ? "Opened the brief" : e.kind === "accepted" ? "Accepted and signed" : e.kind === "signed" ? "Signed the agreement" : e.kind === "shipped" ? "Product shipped" : e.kind === "delivered" ? "Product delivered" : e.kind[0].toUpperCase() + e.kind.slice(1)}{e.note ? <span className="i3"> · {e.note}</span> : null}</span><span className="xs i3 tnum">{when(e.at)}</span></div>)}
              </div>
            </div>
            <div className="col g6">
              <span className="xs i3">Emails</span>
              {mail.emails.map((m) => (
                <details key={m.id} style={{ border: "1px solid var(--line)", borderRadius: 10 }}>
                  <summary className="row between g10 sm" style={{ padding: "8px 12px", cursor: "pointer", listStyle: "none" }}><span className="i1 ell">{m.subject}</span><span className={`pill ${m.status === "held" ? "amber" : "green"}`} style={{ height: 20, fontSize: 11, flexShrink: 0 }}>{m.status === "held" ? "Not sent yet" : m.status[0].toUpperCase() + m.status.slice(1)}</span></summary>
                  <pre className="sm i2" style={{ margin: 0, padding: "10px 12px", borderTop: "1px solid var(--line)", whiteSpace: "pre-wrap", fontFamily: "inherit", lineHeight: "20px" }}>{m.body}</pre>
                </details>))}
            </div>
          </div>
        </Modal>)}
    </>
  );
}

const working = (s: SendView["status"]) => s === "accepted" || s === "changes" || s === "submitted" || s === "approved";

/** Where one creator's product is: the address to send it to, the carrier, the tracking number. Marking it shipped emails the creator. */
function ShipModal({ slug, send, onClose }: { slug: string; send: SendView; onClose: () => void }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [status, setStatus] = useState<ShipStatus>(send.shipping?.status ?? "preparing");
  const [carrier, setCarrier] = useState(send.shipping?.carrier ?? "");
  const [tracking, setTracking] = useState(send.shipping?.tracking ?? "");
  const [err, setErr] = useState<string | null>(null);
  const link = trackUrl(carrier || null, tracking);
  const first = status === "shipped" && (send.shipping?.status ?? "preparing") === "preparing";
  const save = () => start(async () => {
    setErr(null);
    const r = await shippingAction(slug, send.id, { status, carrier: (carrier || null) as (typeof CARRIERS)[number] | null, tracking: tracking.trim() || null });
    if (r.error) setErr(r.error); else { router.refresh(); onClose(); }
  });
  return (
    <Modal icon={<Icon name="box" size={16} />} title="Product" sub={send.creator.name} onClose={onClose} width={480}
      footer={<><span className="sm i3">{first ? "The creator is emailed" : ""}</span><span className="fill" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn dark" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></>}>
      <div className="col g12">
        <div className="col g4" style={{ padding: "10px 12px", borderRadius: 10, background: "var(--tray)" }}>
          <span className="xs i3">Ship to</span>
          {send.creator.address ? <span className="sm i1" style={{ whiteSpace: "pre-wrap", lineHeight: "20px" }}>{send.creator.address}</span> : <span className="sm" style={{ color: "var(--amber)" }}>No address yet</span>}
        </div>
        <div className="row g12" style={{ flexWrap: "wrap" }}>
          <div className="col g6" style={{ width: 150 }}><span className="xs i3">Status</span><Select label="Status" value={status} onChange={(v) => setStatus(v as ShipStatus)} items={(Object.keys(SHIP) as ShipStatus[]).map((k) => ({ value: k, label: SHIP[k].label }))} /></div>
          <div className="col g6" style={{ width: 130 }}><span className="xs i3">Carrier</span><Select label="Carrier" value={carrier} onChange={setCarrier} placeholder="—" items={CARRIERS.map((c) => ({ value: c, label: c }))} /></div>
        </div>
        <label className="col g6"><span className="xs i3">Tracking number</span><div className="input"><input value={tracking} onChange={(e) => setTracking(e.target.value)} maxLength={60} className="tnum" />{link && <a className="lnk xs" href={link} target="_blank" rel="noreferrer">Track</a>}</div></label>
        {err && <div className="notice red" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}

function SendModal({ slug, brief, creators, onClose, onDone }: { slug: string; brief: Brief; creators: CreatorRow[]; onClose: () => void; onDone: () => void }) {
  const [busy, start] = useTransition();
  const [q, setQ] = useState("");
  const [niche, setNiche] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [sent, setSent] = useState<Sent[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const on = new Set(brief.sends.map((s) => s.creator.id));
  const niches = [...new Set(creators.map((c) => c.niche).filter(Boolean))] as string[];
  const shown = creators.filter((c) => (!niche || c.niche === niche) && (!q || `${c.name} ${c.email} ${c.handles.map((h) => h.handle).join(" ")}`.toLowerCase().includes(q.toLowerCase())));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const send = () => start(async () => { setErr(null); const r = await sendAction(slug, brief.id, picked); if ("error" in r) setErr(r.error); else { setSent(r.sent); onDone(); } });
  const total = picked.length * (brief.terms.fee ?? 0);

  if (sent) return (
    <Modal icon={<Icon name="check" size={16} color="var(--green)" />} title={`On the brief: ${sent.filter((s) => !s.again).length}`} sub={sent.some((s) => s.mail === "sent") ? `Emailed: ${sent.filter((s) => s.mail === "sent").length}` : "Emails are kept on the brief until email sending is connected."} onClose={onClose} width={560}
      footer={<><span className="fill" /><button type="button" className="btn dark" onClick={onClose}>Done</button></>}>
      <div className="col" style={{ border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
        {sent.map((s, i) => (
          <div key={s.email} className="col g4" style={{ padding: "10px 12px", borderTop: i ? "1px solid var(--line)" : undefined }}>
            <div className="row between g8"><span className="sm w5 i1">{s.name}</span><span className="xs" style={{ color: s.mail === "sent" ? "var(--green)" : s.mail === "failed" ? "var(--red)" : "var(--ink-3)" }}>{s.again ? "Already on this brief" : s.sample ? "Sample · can’t sign in" : s.mail === "sent" ? `Emailed · ${maskEmail(s.email)}` : s.mail === "failed" ? "Email didn’t send · use Remind" : s.password ? "New sign-in" : "Has a sign-in"}</span></div>
            {s.password && <div className="row g8 xs" style={{ flexWrap: "wrap" }}><span className="i3">Sign-in, shown once:</span><code className="mono" style={{ padding: "2px 6px", borderRadius: 5, background: "var(--tray-2)" }}>{s.email}</code><code className="mono" style={{ padding: "2px 6px", borderRadius: 5, background: "var(--tray-2)" }}>{s.password}</code></div>}
          </div>))}
      </div>
      <span className="xs i3" style={{ marginTop: 10, display: "block" }}>Creators sign in at <Link className="lnk i1" href="/creator/login" target="_blank">/creator/login</Link></span>
    </Modal>);

  return (
    <Modal icon={<Icon name="arrow-ur" size={16} />} title="Send to creators" sub={brief.title} onClose={onClose} width={640}
      footer={<><span className="sm i2 tnum">{picked.length} picked{brief.terms.fee != null && picked.length ? ` · $${total.toLocaleString("en-US")}` : ""}</span><span className="fill" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn dark" disabled={busy || !picked.length} onClick={send}>{busy ? "Sending…" : `Send to ${picked.length || ""}`.trim()}</button></>}>
      <div className="col g10">
        <div className="row g8">
          <label className="input sm fill"><Icon name="search" size={13} color="#8B8883" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search creators" aria-label="Search creators" /></label>
          <Select size="sm" variant="chip" label="Niche" prefix="Niche" value={niche} onChange={setNiche} items={[{ value: "", label: "Any" }, ...niches.map((n) => ({ value: n, label: n }))]} />
        </div>
        <div className="col" style={{ border: "1px solid var(--line)", borderRadius: 10, overflow: "auto", maxHeight: 360 }}>
          {shown.slice(0, 100).map((c, i) => { const there = on.has(c.id), sel = picked.includes(c.id), top = [...c.handles].sort((a, b) => (b.followers ?? 0) - (a.followers ?? 0))[0]; return (
            <button key={c.id} type="button" disabled={there} onClick={() => toggle(c.id)} className="row g10 hv" style={{ padding: "8px 12px", borderTop: i ? "1px solid var(--line)" : undefined, textAlign: "left", background: sel ? "var(--tray)" : "none", border: 0, borderTopStyle: "solid", cursor: there ? "default" : "pointer", opacity: there ? 0.5 : 1 }}>
              <span className={`check${sel || there ? " on" : ""}`}>{(sel || there) && <Icon name="check" size={10} color="#fff" weight="bold" />}</span>
              <span className="col fill" style={{ minWidth: 0 }}><span className="row g6"><span className="sm w5 i1 ell">{c.name}</span>{c.sample && <span className="pill" style={{ height: 18, fontSize: 10.5 }}>Sample</span>}</span><span className="xs i3 ell">{[c.niche, c.country].filter(Boolean).join(" · ")}{there ? " · on this brief" : ""}</span></span>
              <span className="row g6 xs i2 tnum"><Platforms list={c.handles.map((h) => h.platform)} size={15} />{followersShort(top?.followers)}</span>
              <span className="sm tnum i2" style={{ width: 54, textAlign: "right" }}>{c.rate != null ? `$${c.rate}` : "—"}</span>
            </button>); })}
          {!shown.length && <span className="sm i3" style={{ padding: 16, textAlign: "center" }}>No creators match</span>}
          {shown.length > 100 && <span className="xs i3 tnum" style={{ padding: "10px 12px", borderTop: "1px solid var(--line)" }}>100 of {shown.length.toLocaleString("en-US")} · search to narrow</span>}
        </div>
        {err && <div className="notice red" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}

const campaignHref = (slug: string, c: BriefCampaign, fresh = false) => `/brands/${slug}/creators/campaigns/${c.id}?tab=${fresh ? "overview" : c.live ? "people" : "creator"}`;

/** Pick the campaign this brief goes out with. The campaign holds the creators, the emails and the launch; creators already on it get the brief now. */
function CampaignPick({ slug, brief, campaigns, save, onClose }: { slug: string; brief: Brief; campaigns: BriefCampaign[]; save: (() => Promise<string | null>) | null; onClose: () => void }) {
  const router = useRouter();
  const [pick, setPick] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const chosen = campaigns.find((c) => c.id === pick) ?? null, fresh = pick === "new";
  const go = () => start(async () => {
    setErr(null);
    if (save) { const e = await save(); if (e) { setErr(e); return; } }
    let target = chosen;
    if (fresh) {
      const r = await startCampaignAction(slug, name);
      if ("error" in r) { setErr(r.error); return; }
      target = { id: r.id, title: name.trim(), stage: "draft", live: false, creators: 0, briefId: null, briefTitle: null };
    }
    if (!target) return;
    const r = await assignBriefAction(slug, target.id, brief.id);
    if (r.error) { setErr(r.error); return; }
    router.push(campaignHref(slug, target, fresh));
  });
  const row = (key: string, selected: boolean, disabled: boolean, onClick: () => void, body: React.ReactNode, i: number) => (
    <div key={key} style={{ borderTop: i ? "1px solid var(--line)" : undefined }}>
      <button type="button" disabled={disabled} onClick={onClick} className="row g10" style={{ width: "100%", padding: "10px 12px", border: "none", textAlign: "left", background: selected ? "var(--tray)" : "#fff", cursor: disabled ? "default" : "pointer" }}>
        <Icon name={selected ? "check-circle" : "circle"} size={16} color={selected ? "var(--ink)" : "#C9C6C1"} />
        {body}
      </button>
    </div>);
  return (
    <Modal icon={<Icon name="megaphone" size={16} />} title="Send with a campaign" sub={brief.title} onClose={onClose} width={520}
      footer={<>
        <span className="xs i3 fill">{[chosen?.briefId ? `Replaces ${chosen.briefTitle ?? "its brief"}` : "", chosen?.creators ? "creators on it get this one now" : ""].filter(Boolean).join(" · ").replace(/^c/, "C")}</span>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn dark" disabled={busy || !pick || (fresh && !name.trim())} onClick={go}>
          {busy ? "Adding…" : fresh ? "Create and add" : "Add brief"}<Icon name="arrow-r" size={12} color="#fff" />
        </button>
      </>}>
      <div className="col g10">
        <div className="col" style={{ border: "1px solid var(--line)", borderRadius: 12, overflow: "hidden", maxHeight: 380, overflowY: "auto" }}>
          {campaigns.map((c, i) => {
            const here = c.briefId === brief.id;
            return row(c.id, pick === c.id, here || busy, () => setPick(c.id), <>
              <span className="col g2 fill" style={{ minWidth: 0 }}>
                <span className="sm w5 i1 ell">{c.title}</span>
                <span className="xs i3 ell">{c.creators} {c.creators === 1 ? "creator" : "creators"}{c.briefTitle && !here ? ` · ${c.briefTitle}` : ""}</span>
              </span>
              {here ? <span className="pill green">This brief</span> : <span className={`pill${c.live ? " green" : ""}`} style={{ textTransform: "capitalize" }}>{c.stage}</span>}
            </>, i);
          })}
          {row("new", fresh, busy, () => setPick("new"), <span className="sm w5 i1 fill row g6"><Icon name="plus" size={13} />New campaign</span>, campaigns.length)}
        </div>
        {fresh && <div className="input"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Campaign name" aria-label="Campaign name" maxLength={80} autoFocus /></div>}
        {err && <div className="notice red" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}
