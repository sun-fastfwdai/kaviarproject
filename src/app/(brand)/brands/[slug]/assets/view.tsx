"use client";
/* eslint-disable @next/next/no-img-element -- brand files served from /api/assets */
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/icon";
import type { IgPost, IgAudience, Split } from "@/lib/meta/instagram-rules";
import { keepPost, refreshInstagram } from "./actions";

export type AssetRow = {
  id: string; kind: string; name: string; mime: string; size: number; at: string; by: string | null;
  ai: boolean; engine: string | null; prompt: string | null; product: string | null; seconds: number | null; cost: number | null; edit: string | null; width: number | null; height: number | null;
  url: string | null; // a picture that lives on Shopify or Instagram, not in Kaviar
  ig?: IgPost & { kept: string | null }; // one of the brand's Instagram posts, and its copy in Kaviar once kept
};
/** The brand's Instagram account and what Instagram shared about it. */
export type Insta = { username: string | null; followers: number | null; picture: string | null; problem: string | null; insights: boolean; audience: IgAudience | null; at: string };

type Cat = "all" | "shopify" | "instagram" | "photos" | "cards" | "video" | "people" | "logos" | "uploads" | "voice";
const CATS: [Cat, string, IconName, (a: AssetRow) => boolean][] = [
  ["all", "All assets", "squares", () => true],
  ["shopify", "Shopify", "bag", (a) => a.kind === "shopify"],
  ["instagram", "Instagram", "instagram", (a) => a.kind === "instagram"],
  ["photos", "AI photos", "image", (a) => a.kind === "imagery" && a.ai && a.edit !== "card"],
  ["cards", "Ad cards", "layers", (a) => a.kind === "imagery" && a.edit === "card"],
  ["video", "Videos", "video", (a) => a.kind === "video"],
  ["people", "Characters", "user", (a) => a.kind === "character"],
  ["logos", "Logos", "palette", (a) => a.kind === "logo"],
  ["uploads", "Uploads", "upload", (a) => !a.ai && ["imagery", "deck", "guidelines"].includes(a.kind)],
  ["voice", "Voices", "music", (a) => a.kind === "voice"],
];
const mb = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const when = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
// Instagram's file links are signed: used exactly as given. Shopify's take a width.
const src = (a: AssetRow, w?: number) => (a.url ? (w && a.kind !== "instagram" ? `${a.url}${a.url.includes("?") ? "&" : "?"}width=${w}` : a.url) : `/api/assets/${a.id}${w ? `?w=${w}` : ""}`);
const k = (n: number | null | undefined) => (n == null ? "—" : n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : n.toLocaleString("en-US"));
const pc = (x: number) => `${Math.round(x * 100)}%`;
const GENDER: Record<string, string> = { F: "Women", M: "Men", U: "Unknown" };
const top = (s: Split | undefined, name = (x: string) => x) => (s?.length ? `${name(s[0].key)} ${pc(s[0].share)}` : null);

/** Who follows the brand and who engaged this month, in one line each: the biggest group of each kind. */
function Audience({ i, slug, busy, onRefresh, portal }: { i: Insta; slug: string; busy: boolean; onRefresh: () => void; portal: boolean }) {
  const line = (label: string, a: IgAudience["followers"] | undefined) => {
    const parts = [top(a?.gender, (x) => GENDER[x] ?? x), a?.age?.[0] ? `${a.age[0].key} ${pc(a.age[0].share)}` : null, top(a?.country), top(a?.city)].filter(Boolean);
    return parts.length ? <div className="row g8" style={{ flexWrap: "wrap" }}><span className="xs i3" style={{ width: 120 }}>{label}</span><span className="xs i1">{parts.join(" · ")}</span></div> : null;
  };
  const fix = i.problem === "meta" ? { text: "Connect Meta to bring in the brand’s Instagram", href: portal ? `/api/meta/connect?brand=${slug}&portal=1` : `/brands/${slug}/integrations`, cta: "Connect Meta" }
    : i.problem === "account" ? { text: "No Instagram account is linked to the brand’s Facebook Page or ad account", href: "https://business.facebook.com/settings", cta: "Link it in Meta" }
    : i.problem === "permission" ? { text: "Meta hasn’t let Kaviar read Instagram yet", href: `/api/meta/connect?brand=${slug}`, cta: "Reconnect Meta" } : null;
  return (
    <div className="col g8" style={{ padding: "12px 14px", borderRadius: 12, background: "#fff", boxShadow: "0 0 0 1px var(--line)" }}>
      <div className="row g10">
        {i.picture ? <img src={i.picture} alt="" style={{ width: 34, height: 34, borderRadius: 99, objectFit: "cover" }} /> : <span style={{ width: 34, height: 34, borderRadius: 99, background: "var(--tray-2)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="instagram" size={16} color="#8B8883" /></span>}
        <span className="col fill" style={{ minWidth: 0 }}><span className="sm w5 i1">{i.username ? `@${i.username}` : "Instagram"}</span><span className="xs i3">{i.followers != null ? `${k(i.followers)} followers · ` : ""}read {when(i.at)}</span></span>
        {fix && <a className="btn dark sm" href={fix.href} target={fix.href.startsWith("https://") ? "_blank" : undefined} rel="noreferrer">{fix.cta}</a>}
        <button type="button" className="btn sm" disabled={busy} onClick={onRefresh}>{busy ? <Icon name="spinner" size={12} className="spin" /> : <Icon name="refresh" size={12} />}{fix ? "Check again" : "Read again"}</button>
      </div>
      {fix && <span className="xs c-amber">{fix.text}</span>}
      {line("Followers", i.audience?.followers)}
      {line("Engaged this month", i.audience?.engaged)}
      {!fix && !i.insights && <span className="xs i3">Reach, saves and who follows come with Instagram’s insights — <a className="lnk" href={`/api/meta/connect?brand=${slug}${portal ? "&portal=1" : ""}`}>reconnect Meta</a> and allow them.</span>}
    </div>
  );
}
const isImg = (a: AssetRow) => a.mime.startsWith("image/");
const isVid = (a: AssetRow) => a.mime.startsWith("video/");

function Thumb({ a }: { a: AssetRow }) {
  if (isImg(a)) return <img src={a.mime === "image/svg+xml" ? src(a) : src(a, 480)} alt={a.name} loading="lazy" style={{ width: "100%", height: "100%", objectFit: a.kind === "logo" ? "contain" : "cover", padding: a.kind === "logo" ? 18 : 0 }} />;
  if (isVid(a)) return (
    <>
      <img src={src(a, 480)} alt={a.name} loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      <span style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}><span style={{ width: 34, height: 34, borderRadius: 99, background: "rgba(0,0,0,.45)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="play" size={15} color="#fff" /></span></span>
    </>
  );
  return <span className="col g4" style={{ alignItems: "center", justifyContent: "center", height: "100%", color: "#8B8883" }}><Icon name={a.kind === "voice" ? "music" : "file"} size={22} /><span className="xs">{a.mime.split("/")[1]?.toUpperCase()}</span></span>;
}

/** Board 07a · Brand assets: every file in one place — filter, preview, download. */
export function AssetsView({ slug, brand, assets, initial, moving = 0, insta, portal = false }: { slug: string; brand: string; assets: AssetRow[]; initial: string | null; moving?: number; insta?: Insta | null; portal?: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [cat, setCat] = useState<Cat>("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(initial ?? assets[0]?.id ?? null);
  const counts = useMemo(() => Object.fromEntries(CATS.map(([k, , , f]) => [k, assets.filter(f).length])) as Record<Cat, number>, [assets]);
  const test = CATS.find(([k]) => k === cat)![3];
  const shown = assets.filter(test).filter((a) => !q.trim() || `${a.name} ${a.product ?? ""} ${a.prompt ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const a = assets.find((x) => x.id === sel) ?? shown[0] ?? null;

  return (
    <div className="row fill stretch" style={{ minHeight: 0 }}>
      <aside className="col" style={{ width: 210, flexShrink: 0, borderRight: "1px solid var(--line)", padding: "18px 10px", gap: 2, overflowY: "auto" }}>
        <span className="xs w5 i3" style={{ padding: "0 8px 6px" }}>Categories</span>
        {CATS.filter(([k]) => k === "all" || counts[k] > 0 || (k === "instagram" && insta)).map(([k, label, icon]) => (
          <button key={k} type="button" onClick={() => setCat(k)} className="row g8 ni" style={{ height: 32, padding: "0 8px", borderRadius: 8, textAlign: "left", background: cat === k ? "#fff" : undefined, boxShadow: cat === k ? "0 0 0 1px var(--line)" : undefined, color: cat === k ? "var(--ink)" : undefined }}>
            <Icon name={icon} size={14} /><span className="sm fill">{label}</span><span className="xs i3 tnum">{counts[k]}</span>
          </button>
        ))}
      </aside>

      <section className="scroll col" style={{ padding: "20px 24px", gap: 14 }}>
        <div className="col g4">
          <h1 className="h1">Brand Assets</h1>
          <p className="sm i3">{assets.length} files for {brand} — your Shopify product pictures, uploads, photos and clips from Shoots, and ad cards</p>
        </div>
        <div className="row g8">
          <div className="input" style={{ width: 280, height: 32 }}><Icon name="search" size={13} color="#8B8883" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search assets" aria-label="Search assets" style={{ border: 0, outline: 0, background: "transparent", flex: 1, font: "inherit", fontSize: 13 }} /></div>
          <span className="fill" />
          {moving > 0 && <span className="row g6 xs i3"><Icon name="spinner" size={12} className="spin" />Moving {moving} older file{moving === 1 ? "" : "s"} to storage</span>}
          <span className="xs i3">{shown.length} shown · newest first</span>
        </div>
        {cat === "instagram" && insta && <Audience i={insta} slug={slug} portal={portal} busy={busy} onRefresh={() => start(async () => { const r = await refreshInstagram(slug); setNote(r.error ? { text: r.error, bad: true } : null); router.refresh(); })} />}
        {note && <span className={`xs ${note.bad ? "c-amber" : "i2"}`}>{note.text}</span>}
        {shown.length ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 14 }}>
            {shown.map((x) => (
              <button key={x.id} type="button" onClick={() => setSel(x.id)} className="col g6" style={{ textAlign: "left", padding: 0, minWidth: 0 }}>
                <span style={{ position: "relative", display: "block", aspectRatio: "4 / 5", borderRadius: 10, overflow: "hidden", background: "var(--tray-2)", boxShadow: a?.id === x.id ? "0 0 0 2px var(--ink)" : "0 0 0 1px var(--line)" }}>
                  <Thumb a={x} />
                  {(x.ai || x.url) && <span className="pill" style={{ position: "absolute", left: 6, bottom: 6, height: 18, fontSize: 10, padding: "0 6px" }}>{x.ig ? (x.ig.kind === "reel" ? "Reel" : "Instagram") : x.url ? "Shopify" : x.edit === "card" ? "Ad card" : "AI"}</span>}
                  {x.ig?.video && <span style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}><span style={{ width: 30, height: 30, borderRadius: 99, background: "rgba(0,0,0,.45)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="play" size={13} color="#fff" /></span></span>}
                  {x.ig?.times != null && x.ig.times >= 1.5 && <span className="xs w5" title="Engagement against the account’s usual post" style={{ position: "absolute", right: 6, top: 6, padding: "1px 6px", borderRadius: 6, background: "#1F7A4D", color: "#fff" }}>{x.ig.times}×</span>}
                  {x.ig?.kept && <span style={{ position: "absolute", left: 6, top: 6, width: 18, height: 18, borderRadius: 99, background: "var(--ink)", display: "flex", alignItems: "center", justifyContent: "center" }} title="Kept in Brand assets"><Icon name="check" size={10} color="#fff" /></span>}
                  {x.seconds ? <span className="xs" style={{ position: "absolute", right: 6, bottom: 6, padding: "1px 6px", borderRadius: 6, background: "rgba(0,0,0,.55)", color: "#fff" }}>{x.seconds}s</span> : null}
                </span>
                <span className="col" style={{ minWidth: 0 }}>
                  <span className="xs w5 i1 ell" title={x.name}>{x.name}</span>
                  <span className="xs i3 ell">{x.ig ? `${when(x.at)} · ${k(x.ig.likes)} likes${x.ig.reach != null ? ` · ${k(x.ig.reach)} reached` : ""}` : x.url ? `Shopify${x.product && x.product !== x.name ? ` · ${x.product}` : ""}` : `${when(x.at)} · ${mb(x.size)}`}</span>
                </span>
              </button>
            ))}
          </div>
        ) : <span className="sm i3">{q ? "Nothing matches that search." : "Nothing here yet — photos and clips you make in Shoots land here."}</span>}
      </section>

      {a && (
        <aside className="col" style={{ width: 340, flexShrink: 0, borderLeft: "1px solid var(--line)", background: "var(--tray)", overflowY: "auto" }}>
          <div className="col g12" style={{ padding: 16 }}>
            <div style={{ borderRadius: 12, overflow: "hidden", background: "#fff", boxShadow: "0 0 0 1px var(--line)" }}>
              {isVid(a) ? <video key={a.id} src={src(a)} controls playsInline style={{ width: "100%", display: "block", maxHeight: 460, background: "#000" }} />
                : isImg(a) ? <img src={src(a)} alt={a.name} style={{ width: "100%", display: "block" }} />
                : a.kind === "voice" ? <audio key={a.id} src={src(a)} controls style={{ width: "100%", padding: 12 }} />
                : <div style={{ height: 160, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="file" size={30} color="#8B8883" /></div>}
            </div>
            <div className="col g2">
              <span className="sm w5 i1" style={{ wordBreak: "break-word" }}>{a.name}</span>
              <span className="xs i3">{a.ig ? `On Instagram · ${a.ig.kind}` : a.url ? "On your Shopify store" : `${a.mime.split("/")[1]?.toUpperCase()} · ${mb(a.size)}`}{a.width && a.height ? ` · ${a.width} × ${a.height}` : ""}{a.seconds ? ` · ${a.seconds}s` : ""}</span>
            </div>
            <div className="col" style={{ borderTop: "1px solid var(--line)" }}>
              {a.ig && ([["Posted", when(a.at)], ["Likes", k(a.ig.likes)], ["Comments", k(a.ig.comments)], ["Reached", a.ig.reach != null ? k(a.ig.reach) : null], ["Saves", a.ig.saves != null ? k(a.ig.saves) : null],
                ["Shares", a.ig.shares != null ? k(a.ig.shares) : null], ["Views", a.ig.views != null ? k(a.ig.views) : null], ["Engaged", a.ig.rate != null ? `${(a.ig.rate * 100).toFixed(1)}% of people reached` : null],
                ["Vs usual", a.ig.times != null ? `${a.ig.times}× the account’s usual post` : null], ["As an ad", a.ig.boost ? (a.ig.boost.ok ? "Meta lets it run as an ad" : `Not as an ad: ${(a.ig.boost.why ?? "Meta says no").toLowerCase().replace(/_/g, " ")}`) : null]] as const)
                .filter(([, v]) => v).map(([kk, v]) => (
                <div key={kk} className="row top g10" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}><span className="xs i3" style={{ width: 72, flexShrink: 0 }}>{kk}</span><span className="xs i1 fill" style={{ lineHeight: "16px" }}>{v}</span></div>
              ))}
              {!a.ig && ([["Made with", a.url ? null : a.engine], ["Product", a.product], [a.url ? "Updated" : "Added by", a.url ? (a.at ? when(a.at) : null) : a.by ? `${a.by} · ${when(a.at)}` : when(a.at)], ["Cost", a.cost != null ? `$${a.cost.toFixed(2)}` : null]] as const).filter(([, v]) => v).map(([k, v]) => (
                <div key={k} className="row top g10" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}><span className="xs i3" style={{ width: 72, flexShrink: 0 }}>{k}</span><span className="xs i1 fill" style={{ lineHeight: "16px" }}>{v}</span></div>
              ))}
              {a.prompt && <div className="col g4" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}><span className="xs i3">{a.ig ? "Caption" : "Prompt"}</span><span className="xs i2" style={{ lineHeight: "16px", maxHeight: 112, overflow: "auto" }}>{a.prompt}</span></div>}
            </div>
            {a.ig ? <div className="col g8">
              {a.ig.kept ? <button type="button" className="btn fill" style={{ justifyContent: "center" }} onClick={() => setSel(a.ig!.kept)}><Icon name="check" size={13} />Kept in Brand assets · open it</button>
                : <button type="button" className="btn dark fill" style={{ justifyContent: "center" }} disabled={busy} title="Copy it into Kaviar so it can go on ads"
                    onClick={() => start(async () => { const r = await keepPost(slug, a.ig!.id); if (r.error) setNote({ text: r.error, bad: true }); else { setNote({ text: "Kept — it’s in Uploads and can go on ads" }); router.refresh(); } })}>
                    {busy ? <Icon name="spinner" size={13} className="spin" color="#fff" /> : <Icon name="download" size={13} color="#fff" />}Keep in Brand assets</button>}
              <a className="btn" style={{ justifyContent: "center" }} href={a.ig.permalink} target="_blank" rel="noreferrer"><Icon name="instagram" size={13} />Open on Instagram</a>
            </div> : <div className="row g8">
              <a className="btn dark fill" href={a.url ?? `${src(a)}?download=1`} download={a.name} target={a.url ? "_blank" : undefined} rel="noreferrer" style={{ justifyContent: "center" }}><Icon name="download" size={13} color="#fff" />{a.url ? "Open full size" : "Download"}</a>
              <a className="btn" href={src(a)} target="_blank" rel="noreferrer" title="Open in a new tab"><Icon name="external" size={13} /></a>
            </div>}
          </div>
        </aside>
      )}
    </div>
  );
}
