"use client";
/* eslint-disable @next/next/no-img-element -- competitor ad pictures, shown from where they live */
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { SocialMark } from "@/app/portal/[slug]/social-mark";
import type { Platform } from "@/lib/portal/socials";
import { adKeys, uniqueAds, type RefAd } from "@/lib/creators/types";
import { AdFace, ReadFacts, Said, daysLabel } from "@/components/creators/ad";
import { freshTikTok, useLive } from "@/components/live-media";
import { Masonry } from "@/components/creators/masonry";
import type { More } from "@/lib/creators/discover";
import { makeBrief, moreAdsAction, saveAdAction } from "./actions";
import { StudioTabs } from "./studio-tabs";

const MARKS = ["instagram", "tiktok", "facebook", "youtube"];
export function Platforms({ list, size = 16 }: { list: string[]; size?: number }) {
  const known = [...new Set(list.map((p) => p.toLowerCase()).map((p) => MARKS.find((m) => p.includes(m))).filter(Boolean))] as Platform[];
  return known.length ? <span className="row g4">{known.map((p) => <SocialMark key={p} platform={p} size={size} />)}</span> : null;
}

/** 1,234,567 → 1.2M */
/** "Nov 28", with the year when it is not this year. Read in UTC, so the server and the browser agree. */
const postedOn = (iso: string | null | undefined) => { const d = iso ? new Date(iso) : null; if (!d || Number.isNaN(d.getTime())) return null; return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC", ...(d.getUTCFullYear() !== new Date().getUTCFullYear() ? { year: "numeric" } : {}) }); };
const count = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K` : String(n));
const seed = (id: string) => [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7);
/** TikTok videos are all one shape, so the wall crops them to a few, the same one for the same video. The video itself plays whole. */
const CROPS = [[9, 16], [4, 5], [2, 3], [1, 1], [9, 14], [3, 4]], SHAPES = ["4 / 5", "3 / 4", "9 / 14", "1 / 1"];
const cropOf = (id: string) => CROPS[seed(id) % CROPS.length];
const tallOf = (ad: RefAd) => (ad.source === "tiktok" ? cropOf(ad.id)[1] / cropOf(ad.id)[0] : ad.format === "video" ? 1.5 : 1.15);
/** What we know it did: a TikTok video's views and likes; for an ad, how long it has run (the ad library has no view counts). */
function Seen({ ad }: { ad: RefAd }) {
  const v = ad.stats?.views, l = ad.stats?.likes, play = ad.format === "video" && <Icon name="play" size={12} color="#fff" weight="fill" />;
  if (v == null && l == null && ad.days == null && !play) return null;
  return (
    <span className="as-seen">
      {v != null ? <span title="Views">{play}{count(v)}</span> : ad.days != null ? <span title="Running">{play}{daysLabel(ad.days)}</span> : play}
      {l != null && <span title="Likes"><Icon name="heart" size={12} color="#fff" weight="fill" />{count(l)}</span>}
    </span>);
}
/** One ad or video on the wall: its picture, what it did, and who made it. */
function AdCard({ ad, saved, onOpen, onGone }: { ad: RefAd; saved: boolean; onOpen: () => void; onGone: () => void }) {
  const [noFrame, setNoFrame] = useState(false);
  const cover = useLive(ad.image, freshTikTok(ad, "cover")), pic = Boolean(cover.src), frame = !pic && Boolean(ad.video) && !noFrame, // a video with no thumbnail shows its own first frame
    media = ad.source === "tiktok" ? { width: "100%", height: "auto", aspectRatio: cropOf(ad.id).join(" / "), objectFit: "cover", objectPosition: "50% 35%", display: "block" } as const
      : { width: "100%", height: "auto", minHeight: 140, maxHeight: 460, objectFit: "cover", display: "block" } as const;
  const gone = Boolean(ad.image) && !pic && !frame; // it had a picture, and neither that nor a video loads any more
  useEffect(() => { if (gone) onGone(); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps -- told once, when it happens
  return (
    <div className="col g4">
      <button type="button" className="as-card" onClick={onOpen} aria-label={`Open ${ad.brand || "ad"}`}>
        {pic ? <img key={cover.src} src={cover.src!} alt="" loading="lazy" {...cover.watch} style={media} />
          : frame ? <video src={`${ad.video}#t=0.5`} preload="metadata" muted playsInline tabIndex={-1} onError={() => setNoFrame(true)} style={media} />
          : <AdFace ad={{ ...ad, image: null }} radius={0} ratio={SHAPES[seed(ad.id) % SHAPES.length]} />}
        {(pic || frame) && <Seen ad={ad} />}
        {saved && <span title="Saved" style={{ position: "absolute", right: 10, top: 10, width: 22, height: 22, borderRadius: 99, background: "var(--green)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="check" size={11} color="#fff" weight="bold" /></span>}
      </button>
      <span className="row g6" style={{ paddingTop: 4 }}><span className="sm w5 i1 ell fill">{ad.brand || ad.hook || ad.headline || "Ad"}</span>{!(pic || frame) && ad.days != null && <span className="xs i3 tnum" style={{ flexShrink: 0 }}>{daysLabel(ad.days)}</span>}<Platforms list={ad.platforms} size={14} /></span>
      {ad.source === "tiktok" && <span className="row g6 xs"><span className="i3 tnum">{postedOn(ad.stats?.posted) ? `Posted ${postedOn(ad.stats?.posted)}` : "Date unknown"}</span><span className="i3">·</span><span style={{ color: ad.script ? "var(--green)" : "var(--ink-3)" }}>{ad.script ? "Script" : "No script"}</span></span>}
    </div>);
}

const STEP = 60; // ads put on the wall at a time
let refocus = false; // the search box was emptied: the list reloads, and the box keeps the cursor
type Filters = { q: string; format: string; platform: string; days: string; source: string; lang: string; script: string };
export function DiscoverView({ slug, ads: first, more: firstMore, source, total, topic, about, credits: firstCredits, saved, filters }: { slug: string; ads: RefAd[]; more: More; connected: boolean; total: number | null; topic: string | null; tiktok: boolean; about: string[]; source: RefAd["source"]; credits: number | null; saved: string[]; filters: Filters }) {
  const base = `/brands/${slug}/creators`, router = useRouter();
  const [open, setOpen] = useState<RefAd | null>(null);
  const [kept, setKept] = useState<Record<string, string>>({}); // ad id → the board it was just saved to
  const [busy, start] = useTransition();
  const [writing, setWriting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState(filters.q);
  const [ads, setAds] = useState(first);
  const [gone, setGone] = useState<string[]>([]); // ads whose picture no longer loads
  const [more, setMore] = useState<More>(firstMore);
  const [shown, setShown] = useState(STEP);
  const [credits, setCredits] = useState(firstCredits);
  const [loading, startMore] = useTransition();
  const [moreErr, setMoreErr] = useState<string | null>(null);
  // First the ads already read, then the next page from the ad library.
  // TikTok videos run from most viewed to least across everything loaded, so a later page never leaves a bigger video below a smaller one.
  // Ads have no view count: they keep the ad library's order (longest running first), taking turns with the videos on "All".
  // An ad whose picture is gone for good is left out. When many fail at once it is the connection, so they stay, as their words.
  const there = gone.length <= 6 ? ads.filter((a) => !gone.includes(a.id)) : ads;
  const vids = there.filter((a) => a.source === "tiktok").sort((a, b) => (b.stats?.views ?? -1) - (a.stats?.views ?? -1)), rest = there.filter((a) => a.source !== "tiktok");
  const wall: RefAd[] = [];
  for (let i = 0; i < Math.max(vids.length, rest.length); i++) { if (i < rest.length) wall.push(rest[i]); if (i < vids.length) wall.push(vids[i]); }
  const showMore = () => {
    if (shown < ads.length) { setShown(shown + STEP); return; }
    if (!more) return;
    startMore(async () => {
      setMoreErr(null);
      const r = await moreAdsAction(slug, filters, more);
      if ("error" in r) { setMoreErr(r.error); return; }
      const add = uniqueAds(r.ads, new Set(ads.flatMap(adKeys))); // the same creative again, under another ad, is left out
      setAds([...ads, ...add]); setShown(ads.length + Math.min(STEP, add.length)); setMore(r.more);
      if (r.credits != null) setCredits(r.credits);
    });
  };
  const go = (next: Partial<Filters>) => {
    const f = { ...filters, q, ...next }, p = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
    router.push(`${base}${p.size ? `?${p}` : ""}`);
  };
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (refocus) { refocus = false; box.current?.focus(); } }, []);
  // Emptying the box goes back to the competitors' ads, the same as Clear.
  const typed = (v: string) => { setQ(v); if (!v.trim() && filters.q) { refocus = true; go({ q: "" }); } };
  const isSaved = (a: RefAd) => saved.includes(a.id) || a.id in kept;
  const save = (a: RefAd) => start(async () => { setErr(null); const r = await saveAdAction(slug, a); if ("error" in r) setErr(r.error); else setKept((k) => ({ ...k, [a.id]: r.board })); });
  const brief = (a: RefAd) => {
    setErr(null);
    setWriting(true);
    start(async () => {
      try {
        const r = await makeBrief(slug, a);
        if ("error" in r) setErr(r.error);
        else router.push(`${base}/briefs/${r.id}`);
      } catch {
        setErr("The brief couldn’t be written. Try again.");
      } finally {
        setWriting(false);
      }
    });
  };
  // The ad library says how many ads match across every page; TikTok only says whether there are more.
  const shownAds = ads.filter((a) => a.source !== "tiktok").length, shownVids = ads.length - shownAds, n = (v: number) => v.toLocaleString("en-US");
  const stats: [string, string][] = [
    ...(filters.source === "tt" ? [] : [[total != null && total >= shownAds ? n(total) : `${n(shownAds)}${more?.lib ? "+" : ""}`, "ads"] as [string, string]]),
    ...(filters.source !== "tt" && total != null && total > shownAds ? [[n(shownAds), "shown"] as [string, string]] : []),
    ...(shownVids || filters.source === "tt" ? [[`${n(shownVids)}${more?.ttv ? "+" : ""}`, "TikTok videos"] as [string, string]] : []),
  ];

  return (
    <div className="scroll" style={{ padding: "22px 24px 48px" }}>
      <div className="col g16">
        <StudioTabs slug={slug} tab="discover" />
        <div className="row between g12" style={{ flexWrap: "wrap" }}>
          <div className="col g2">
            <h1 className="h2" style={{ fontWeight: 600 }}>Discover</h1>
            <div className="row" style={{ marginTop: 6, flexWrap: "wrap", rowGap: 6 }}>
              {([...stats, [String(saved.length + Object.keys(kept).filter((k) => !saved.includes(k)).length), "saved"], ...(credits != null ? [[credits.toLocaleString("en-US"), "credits left"]] : [])] as [string, string][]).map(([v, l], i) => (
                <span key={l} style={{ display: "inline-flex", alignItems: "baseline", gap: 6, padding: i ? "0 14px" : "0 14px 0 0", borderLeft: i ? "1px solid var(--line)" : undefined }}><span className="tnum" style={{ fontSize: 15, fontWeight: 600 }}>{v}</span><span className="xs i3">{l}</span></span>))}
            </div>
          </div>
        </div>

        {filters.source === "tt" && <span className="xs i3">TikTok videos, most views first{about.length > 0 && !topic && <>{" "}about {about.map((a, i) => <span key={a}>{i ? (i === about.length - 1 ? " and " : ", ") : ""}<b className="w5 i2">{a}</b></span>)}</>}{filters.lang === "en" && " · English only"}</span>}
        {topic && <div className="notice" style={{ alignItems: "center" }}><Icon name="info" size={15} color="#8B8883" /><span className="fill">No competitors yet. Top ads in <b className="w6">{topic}</b>.</span><Link className="btn sm" href={`/brands/${slug}/competitors`}><Icon name="plus" size={13} />Add competitors</Link></div>}
        {source === "library" && <div className="notice" style={{ alignItems: "center" }}><Icon name="info" size={15} color="#8B8883" /><span className="fill">From this brand’s market research: words only. Pictures and videos come with the ad library.</span><span className="pill" style={{ height: 22 }}>Words only</span></div>}

        <div className="row g8" style={{ flexWrap: "wrap" }}>
          <form onSubmit={(e) => { e.preventDefault(); go({}); }} className="row g8">
            <label className="input sm" style={{ width: 260 }}><Icon name="search" size={13} color="#8B8883" /><input ref={box} value={q} onChange={(e) => typed(e.target.value)} placeholder="Search: serum, before and after…" aria-label="Search ads and videos" /></label>
          </form>
          <Select size="sm" variant="chip" label="Source" prefix="Source" value={filters.source} onChange={(v) => go(v === "tt" ? { source: v, format: "", platform: "", days: "", lang: "en", script: "" } : { source: v, lang: "", script: "" })} items={[{ value: "", label: "All" }, { value: "library", label: "Ads" }, { value: "tt", label: "TikTok videos" }]} />
          {filters.source === "tt" && <>
            <Select size="sm" variant="chip" label="Language" prefix="Language" value={filters.lang || "any"} onChange={(v) => go({ lang: v === "en" ? "en" : "any" })} items={[{ value: "en", label: "English" }, { value: "any", label: "Any language" }]} />
            <Select size="sm" variant="chip" label="Script" prefix="Script" value={filters.script} onChange={(v) => go({ script: v })} items={[{ value: "", label: "Any" }, { value: "yes", label: "Has script" }, { value: "no", label: "No script" }]} />
          </>}
          {filters.source !== "tt" && <>
            <Select size="sm" variant="chip" label="Format" prefix="Format" value={filters.format} onChange={(v) => go({ format: v })} items={[{ value: "", label: "Any" }, { value: "video", label: "Video" }, { value: "image", label: "Image" }, { value: "carousel", label: "Carousel" }]} />
            <Select size="sm" variant="chip" label="Platform" prefix="Platform" value={filters.platform} onChange={(v) => go({ platform: v })} items={[{ value: "", label: "Any" }, { value: "instagram", label: "Instagram" }, { value: "tiktok", label: "TikTok" }, { value: "facebook", label: "Facebook" }]} />
            <Select size="sm" variant="chip" label="Running" prefix="Running" value={filters.days} onChange={(v) => go({ days: v })} items={[{ value: "", label: "Any time" }, { value: "30", label: "30 days+" }, { value: "90", label: "3 months+" }, { value: "180", label: "6 months+" }]} />
          </>}
          {(filters.q || filters.format || filters.platform || filters.days || filters.source || filters.script || (filters.lang && filters.lang !== "en")) && <button type="button" className="btn quiet sm" onClick={() => { setQ(""); router.push(base); }}>Clear</button>}
        </div>

        {!ads.length ? <div className="card col g8" style={{ padding: "48px 16px", alignItems: "center" }}>{filters.q || filters.format || filters.platform || filters.days || filters.source ? <><span className="sm i2">{filters.source === "tt" ? "No videos found" : "No ads match"}</span><button type="button" className="btn sm" onClick={() => { setQ(""); router.push(base); }}>Clear filters</button></> : <><span className="sm i2">No ads yet</span><span className="xs i3">Add this brand’s competitors, or search.</span><Link className="btn sm" href={`/brands/${slug}/competitors`} style={{ marginTop: 6 }}><Icon name="plus" size={13} />Add competitors</Link></>}</div> : (
          <>
            <Masonry items={wall.slice(0, shown)} id={(a) => a.id} tall={tallOf} render={(a) => <AdCard ad={a} saved={isSaved(a)} onOpen={() => { setErr(null); setOpen(a); }} onGone={() => setGone((g) => (g.includes(a.id) ? g : [...g, a.id]))} />} />
            {(shown < ads.length || more) && (
              <div className="col g8" style={{ alignItems: "center", paddingTop: 8 }}>
                {moreErr && <div className="notice red" role="alert">{moreErr}</div>}
                <button type="button" className="btn" disabled={loading} onClick={showMore} style={{ minWidth: 132, justifyContent: "center" }}>{loading ? <><Icon name="spinner" size={13} className="spin" />Loading</> : <><Icon name="plus" size={13} />Show more</>}</button>
              </div>)}
          </>)}
      </div>

      {open && (
        <Modal icon={<Icon name="megaphone" size={16} />} title={open.brand || "Ad"} sub={[open.kinds.join(" · "), open.days != null ? `Running ${daysLabel(open.days)}` : null, open.stats?.views != null ? `${count(open.stats.views)} views` : null, open.stats?.likes != null ? `${count(open.stats.likes)} likes` : null, postedOn(open.stats?.posted) ? `Posted ${postedOn(open.stats?.posted)}` : null, open.source === "tiktok" ? (open.script ? "Script" : "No script") : null, open.lang === "en" ? "English" : null].filter(Boolean).join(" · ") || undefined} onClose={() => { setWriting(false); setOpen(null); }} width={760}
          footer={writing ? <span className="row g8 sm i2"><Icon name="spinner" size={14} className="spin" />Remy is writing the brief…</span> : <>
            {isSaved(open) ? <Link className="btn" href={`${base}/boards`}><Icon name="check" size={13} color="var(--green)" />Saved{kept[open.id] ? ` · ${kept[open.id]}` : ""}</Link> : <button type="button" className="btn" disabled={busy} onClick={() => save(open)}><Icon name="plus" size={13} />Save to board</button>}
            <span className="fill" />
            <button type="button" className="btn dark" disabled={busy} onClick={() => brief(open)}><Icon name="pen" size={13} color="#fff" />Make brief</button>
          </>}>
          <div className="row top g16" style={{ flexWrap: "wrap" }}>
            <div style={{ width: 240, flexShrink: 0 }}><AdFace ad={open} controls /></div>
            <div className="col g12 fill" style={{ minWidth: 260 }}>
              {open.hook && <div className="col g4"><span className="xs i3">Opens with</span><span className="i1" style={{ fontSize: 16, lineHeight: "22px", fontWeight: 500 }}>{open.hook}</span></div>}
              <ReadFacts read={open.read} />
              {open.transcript && <div className="col g6"><span className="xs i3">What it says</span><Said transcript={open.transcript} /></div>}
              {open.text && <div className="col g4"><span className="xs i3">Caption</span><span className="sm i2" style={{ lineHeight: "20px", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{open.text}</span></div>}
              <div className="row g8" style={{ flexWrap: "wrap" }}><Platforms list={open.platforms} size={20} />{open.cta && <span className="pill" style={{ height: 22 }}>{open.cta}</span>}{open.source === "sample" && <span className="pill" style={{ height: 22 }}>Sample</span>}{open.source === "tiktok" && open.link && <a className="btn sm" href={open.link} target="_blank" rel="noreferrer">Open on TikTok<Icon name="arrow-ur" size={12} /></a>}</div>
              {err && <div className="notice red" role="alert">{err}</div>}
            </div>
          </div>
        </Modal>)}
    </div>
  );
}
