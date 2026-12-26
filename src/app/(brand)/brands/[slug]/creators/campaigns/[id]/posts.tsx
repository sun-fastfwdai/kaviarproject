"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { LivePic, LiveVideo, freshPost } from "@/components/live-media";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { refreshPostsAction } from "../../actions";
import type { PostSnapshot } from "@/lib/tikhub/read-post";

/** `platform` stands in for `url` where the viewer must not get the post’s link (a brand never sees who the creators are). */
export type LivePost = { id: string; postId: string | null; creator: string; handle: string; url: string | null; platform?: string; campaignId?: string; campaign?: string; stat: PostSnapshot | null };
export type CampaignChoice = { id: string; name: string };
type SortKey = "views" | "likes" | "comments" | "shares" | "newest" | "creator";
const SORTS: { value: SortKey; label: string }[] = [
  { value: "views", label: "Most views" }, { value: "likes", label: "Most likes" }, { value: "comments", label: "Most comments" },
  { value: "shares", label: "Most shares" }, { value: "newest", label: "Newest" }, { value: "creator", label: "Creator" },
];

const count = (n: number | null) => (n == null ? "—" : new Intl.NumberFormat("en-US").format(n));
const when = (iso: string) => iso.slice(0, 16).replace("T", " ");
const sum = (rows: LivePost[], key: "views" | "likes" | "comments" | "shares") => rows.reduce((n, row) => n + (row.stat?.[key] ?? 0), 0);

const platformOf = (url: string | null) => !url ? "" : /instagram\.com/i.test(url) ? "instagram" : /tiktok\.com/i.test(url) ? "tiktok" : "other";
const isLive = (row: LivePost) => Boolean(row.url || row.platform);
const PLATFORM: Record<string, string> = { tiktok: "TikTok", instagram: "Instagram" };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const metric = (row: LivePost, key: "views" | "likes" | "comments" | "shares") => row.stat?.[key] ?? -1;

/** The campaign's live videos, and the counts TikHub last read. Refresh reads them again, a few at a time. `liveOnly` hides creators who have not posted. */
export function CampaignPosts({ slug, campaignId, posts, liveOnly }: { slug: string; campaignId: string; posts: LivePost[]; liveOnly?: boolean }) {
  return <VideoLibrary posts={posts} showQuiet={!liveOnly} onRefresh={(ids) => refreshPostsAction(slug, campaignId, ids)} />;
}

/**
 * A grid of live videos: totals, refresh, and sort and filter. `onRefresh` reads the current counts.
 * `anonymous`: the brand's view. The creator list is internal (Sun, Dec 18 2026), so no names, handles or post links; the server sends none either.
 */
export function VideoLibrary({ posts, showQuiet, showCampaign, campaigns: givenCampaigns, anonymous, addTo, onAdd, onDelete, onRefresh }: {
  posts: LivePost[]; showQuiet?: boolean; showCampaign?: boolean; campaigns?: CampaignChoice[]; anonymous?: boolean;
  addTo?: string; onAdd?: (campaignId: string, url: string) => Promise<{ post?: LivePost; error?: string }>;
  onDelete?: (postId: string) => Promise<{ error?: string }>;
  onRefresh: (ids: string[]) => Promise<{ stats: Record<string, PostSnapshot>; error?: string }>;
}) {
  const router = useRouter();
  const [rows, setRows] = useState(posts);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("views");
  const [platform, setPlatform] = useState("");
  const [campaign, setCampaign] = useState("");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<LivePost | null>(null);
  const started = useRef(false);
  // New posts from the server replace the rows (set during render, not in an effect).
  const [given, setGiven] = useState(posts);
  if (posts !== given) { setGiven(posts); setRows(posts); }

  const run = async (ids: string[]) => {
    if (!ids.length) return;
    setBusy(true);
    setNote(null);
    try {
      for (let i = 0; i < ids.length; i += 4) {
        const r = await onRefresh(ids.slice(i, i + 4));
        if (r.error && !Object.keys(r.stats).length) { setNote(r.error); break; }
        if (r.error) setNote(r.error);
        setRows((cur) => cur.map((row) => (row.postId && r.stats[row.postId] ? { ...row, stat: r.stats[row.postId] } : row)));
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (started.current) return;
    const missing = posts.filter((p) => p.postId && isLive(p) && !p.stat).map((p) => p.postId as string);
    if (!missing.length) return;
    started.current = true;
    void Promise.resolve().then(() => run(missing));
    // The first paint starts the read for posts that have never been fetched.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const live = rows.filter(isLive);
  const needle = q.trim().toLowerCase();
  const inCampaign = (row: LivePost) => !campaign || (row.campaignId ?? row.campaign) === campaign;
  const match = (row: LivePost) => {
    if (platform && (row.platform ?? platformOf(row.url)) !== platform) return false;
    if (!inCampaign(row)) return false;
    if (!needle) return true;
    return [row.creator, row.handle, row.campaign, row.stat?.caption].some((v) => (v ?? "").toLowerCase().includes(needle));
  };
  const posted = live.filter(match).sort((a, b) => {
    if (sort === "creator") return a.creator.localeCompare(b.creator);
    if (sort === "newest") return (b.stat?.postedAt ?? "").localeCompare(a.stat?.postedAt ?? "");
    return metric(b, sort) - metric(a, sort);
  });
  const quiet = showQuiet ? rows.filter((row) => !isLive(row) && match(row)) : [];
  const fromPosts = [...new Map(live.flatMap((row) => {
    const id = row.campaignId ?? row.campaign, name = row.campaign;
    return id && name ? [[id, { id, name }] as const] : [];
  })).values()].sort((a, b) => a.name.localeCompare(b.name));
  const campaigns = givenCampaigns?.length ? givenCampaigns : fromPosts;
  const scoped = campaign ? live.filter(inCampaign) : live;
  const latest = scoped.map((row) => row.stat?.fetchedAt).filter((v): v is string => Boolean(v)).sort().at(-1);
  const ranked = [...posted].sort((a, b) => metric(b, "views") - metric(a, "views")).filter((row) => (row.stat?.views ?? 0) > 0).slice(0, 6);
  const peak = ranked.reduce((n, row) => Math.max(n, row.stat?.views ?? 0), 0);
  const canAdd = Boolean(onAdd) && (Boolean(addTo) || campaigns.length > 0);
  return (
    <div className="col g16">
      {showCampaign && campaigns.length > 0 && (
        <div className="seg" role="tablist" aria-label="Campaign" style={{ alignSelf: "flex-start", display: "flex", flexWrap: "wrap", maxWidth: "100%" }}>
          <button type="button" role="tab" aria-selected={!campaign} className={`o${!campaign ? " on" : ""}`} onClick={() => setCampaign("")}>All campaigns</button>
          {campaigns.map((c) => <button key={c.id} type="button" role="tab" aria-selected={campaign === c.id} className={`o${campaign === c.id ? " on" : ""}`} onClick={() => setCampaign(c.id)}>{c.name}</button>)}
        </div>
      )}
      <div className="card" style={{ flexDirection: "row", alignItems: "stretch", flexWrap: "wrap" }}>
        {([["Posted", scoped.length], ["Views", sum(scoped, "views")], ["Likes", sum(scoped, "likes")], ["Comments", sum(scoped, "comments")], ["Shares", sum(scoped, "shares")]] as [string, number][]).map(([label, n], i) => (
          <span key={label} className="stat" style={{ flex: "1 1 110px", borderLeft: i ? "1px solid var(--line)" : undefined }}>
            <span className="xs i3">{label}</span>
            <span className="v">{count(n)}</span>
          </span>
        ))}
        <span className="row g8" style={{ marginLeft: "auto", padding: "12px 16px", alignItems: "center" }}>
          {latest && <span className="xs i3">Updated {when(latest)} UTC</span>}
          {canAdd && <button type="button" className="btn dark sm" onClick={() => setAdding(true)}><Icon name="plus" size={12} color="#fff" />Add video</button>}
          <button type="button" className="btn sm" disabled={busy || !scoped.length} onClick={() => void run(scoped.flatMap((row) => row.postId ? [row.postId] : []))}>{busy ? "Refreshing…" : "Refresh"}</button>
        </span>
      </div>
      <div className="row g8" style={{ flexWrap: "wrap", alignItems: "center" }}>
        <label className="input sm" style={{ width: 240 }}><Icon name="search" size={13} color="#8B8883" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={anonymous ? "Caption" : "Creator, handle, caption"} aria-label="Filter videos" /></label>
        <Select label="Sort" variant="chip" size="sm" value={sort} onChange={(v) => setSort(v as SortKey)} items={anonymous ? SORTS.filter((s) => s.value !== "creator") : SORTS} />
        <Select label="Platform" variant="chip" size="sm" value={platform} onChange={setPlatform} items={[{ value: "", label: "All platforms" }, { value: "tiktok", label: "TikTok" }, { value: "instagram", label: "Instagram" }]} />
        {(needle || platform || campaign) && <span className="xs i3">{posted.length} of {scoped.length}</span>}
      </div>
      {note && <div className="notice red" role="alert">{note}</div>}
      {!anonymous && ranked.length > 1 && (
        <div className="card col g12" style={{ padding: "14px 16px" }}>
          <span className="sm w5">Views by creator</span>
          {ranked.map((post) => {
            const views = post.stat?.views ?? 0;
            return (
              <span key={post.id} className="row g12" style={{ alignItems: "center" }}>
                <span className="sm ell" style={{ width: 140 }}>{post.creator}</span>
                <span style={{ flex: 1, height: 8, borderRadius: 99, background: "var(--tray)", overflow: "hidden" }}>
                  <span style={{ display: "block", width: `${Math.max(6, (views / peak) * 100)}%`, height: "100%", borderRadius: 99, background: "var(--ink)" }} />
                </span>
                <span className="xs tnum" style={{ width: 72, textAlign: "right" }}>{count(views)}</span>
              </span>
            );
          })}
        </div>
      )}
      {!posted.length && !quiet.length && (
        <div className="card col g8" style={{ padding: "48px 16px", alignItems: "center" }}>
          <span style={{ width: 36, height: 36, borderRadius: 10, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="trend-up" size={16} color="#8B8883" /></span>
          <span className="sm i2">{!live.length ? "Nothing posted yet" : !scoped.length ? "No videos on this campaign" : "No videos match"}</span>
          <span className="xs i3">{!live.length ? (canAdd ? "Paste a TikTok or Instagram link to add a video." : "Views, likes and comments show up here after a creator posts.") : !scoped.length ? "Add a video to this campaign, or pick another." : "Try another filter."}</span>
          {canAdd && !scoped.length && <button type="button" className="btn dark sm" onClick={() => setAdding(true)}><Icon name="plus" size={12} color="#fff" />Add video</button>}
        </div>
      )}
      {!!posted.length && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 14 }}>
          {posted.map((post) => <PostCard key={post.id} post={post} busy={busy} anonymous={anonymous} onDelete={onDelete ? () => setRemoving(post) : undefined} />)}
        </div>
      )}
      {!!quiet.length && (
        <div className="card col" style={{ overflow: "hidden" }}>
          <span className="xs i3" style={{ padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>{quiet.length} with no post</span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
            {quiet.map((post) => (
              <span key={post.id} className="col" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)", minWidth: 0 }}>
                <span className="sm w5 ell">{post.creator}</span>
                <span className="xs i3 ell">{post.handle}</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {adding && onAdd && (
        <AddVideo campaigns={campaigns} campaign={addTo || campaign} lockCampaign={Boolean(addTo)} onAdd={onAdd} onClose={() => setAdding(false)}
          onSaved={(post) => { setRows((cur) => cur.some((row) => row.id === post.id) ? cur : [post, ...cur]); if (post.campaignId) setCampaign(post.campaignId); setAdding(false); router.refresh(); }} />
      )}
      {removing && onDelete && (
        <RemoveVideo post={removing} onDelete={onDelete} onClose={() => setRemoving(null)}
          onGone={() => { setRows((cur) => cur.filter((row) => row.id !== removing.id)); setRemoving(null); router.refresh(); }} />
      )}
    </div>
  );
}

function RemoveVideo({ post, onDelete, onClose, onGone }: {
  post: LivePost; onDelete: (postId: string) => Promise<{ error?: string }>; onClose: () => void; onGone: () => void;
}) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setErr(null); setBusy(true);
    try {
      const r = await onDelete(post.postId ?? post.id);
      if (r.error) { setErr(r.error); return; }
      onGone();
    } catch { setErr("That video couldn’t be removed. Try again."); }
    finally { setBusy(false); }
  };
  return (
    <Modal icon={<Icon name="trash" size={16} />} title="Remove this video?" sub={post.campaign || undefined} onClose={onClose} width={420}
      footer={<><span className="fill" /><button type="button" className="btn" onClick={onClose}>Keep</button><button type="button" className="btn dark" disabled={busy} onClick={() => void go()}>{busy ? "Removing…" : "Remove"}</button></>}>
      {err && <div className="notice red" role="alert">{err}</div>}
    </Modal>
  );
}

function AddVideo({ campaigns, campaign, lockCampaign, onAdd, onClose, onSaved }: {
  campaigns: CampaignChoice[]; campaign: string; lockCampaign: boolean;
  onAdd: (campaignId: string, url: string) => Promise<{ post?: LivePost; error?: string }>;
  onClose: () => void; onSaved: (post: LivePost) => void;
}) {
  const [pick, setPick] = useState(campaign || campaigns[0]?.id || "");
  const [url, setUrl] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setErr(null); setBusy(true);
    try {
      const r = await onAdd(pick, url);
      if (r.error || !r.post) { setErr(r.error ?? "That video couldn’t be added. Try again."); return; }
      onSaved(r.post);
    } catch { setErr("That video couldn’t be added. Try again."); }
    finally { setBusy(false); }
  };
  return (
    <Modal icon={<Icon name="link" size={16} />} title="Add a video" sub="Paste the TikTok or Instagram link" onClose={onClose} width={480}
      footer={<><span className="fill" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn dark" disabled={busy || !pick || !url.trim()} onClick={() => void save()}>{busy ? "Adding…" : "Add video"}</button></>}>
      <div className="col g12">
        {!lockCampaign && (
          <label className="col g6"><span className="xs i3">Campaign</span>
            <Select label="Campaign" value={pick} onChange={setPick} items={campaigns.map((c) => ({ value: c.id, label: c.name }))} />
          </label>
        )}
        <label className="col g6"><span className="xs i3">Link</span>
          <div className="input"><Icon name="link" size={14} color="#8B8883" /><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.tiktok.com/@…/video/…" aria-label="Video link" inputMode="url" maxLength={500} autoFocus /></div>
        </label>
        {err && <div className="notice red" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}

function PostCard({ post, busy, anonymous, onDelete }: { post: LivePost; busy: boolean; anonymous?: boolean; onDelete?: () => void }) {
  const stat = post.stat;
  const waiting = busy && !stat;
  return (
    <article className="col" style={{ minWidth: 0, background: "#fff", border: "1px solid var(--line)", borderRadius: 14, overflow: "hidden" }}>
      <Clip post={post} anonymous={anonymous} />
      <div className="col g8" style={{ padding: "10px 12px 12px", minWidth: 0 }}>
        {anonymous ? (
          <div className="row between g8">
            <span className="col" style={{ minWidth: 0 }}><span className="sm w5 ell">{post.campaign || PLATFORM[post.platform ?? ""] || "Video"}</span><span className="xs i3 ell">{[PLATFORM[post.platform ?? ""], stat?.postedAt ? day(stat.postedAt) : null].filter(Boolean).join(" · ") || "—"}</span></span>
            {onDelete && <button type="button" className="btn quiet ic" title="Remove" aria-label="Remove video" onClick={onDelete}><Icon name="trash" size={13} /></button>}
          </div>
        ) : <div className="row between g8">
          <span className="col" style={{ minWidth: 0 }}><span className="sm w5 ell">{post.creator}</span><span className="xs i3 ell">{post.handle}{post.campaign ? ` · ${post.campaign}` : ""}</span></span>
          <span className="row g4">
            {post.url && <a className="btn quiet ic" href={post.url} target="_blank" rel="noreferrer" aria-label={`Open ${post.creator}’s post`}><Icon name="external" size={13} /></a>}
            {onDelete && <button type="button" className="btn quiet ic" title="Remove" aria-label="Remove video" onClick={onDelete}><Icon name="trash" size={13} /></button>}
          </span>
        </div>}
        {stat?.caption && <span className="xs i2" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{stat.caption}</span>}
        <span style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8, padding: "8px 0 0", borderTop: "1px solid var(--line)" }}>
          {([["Views", stat?.views ?? null], ["Likes", stat?.likes ?? null], ["Comments", stat?.comments ?? null], ["Shares", stat?.shares ?? null]] as const).map(([label, n]) => (
            <span key={label} className="col g2"><span className="xs i3">{label}</span><span className="sm tnum w5">{stat ? count(n) : waiting ? "…" : "—"}</span></span>
          ))}
        </span>
        {stat?.error && <span className="xs" style={{ color: "var(--red)" }}>{stat.error}</span>}
      </div>
    </article>
  );
}

function Clip({ post, anonymous }: { post: LivePost; anonymous?: boolean }) {
  const who = anonymous ? "video" : post.creator;
  const stat = post.stat;
  const [on, setOn] = useState(false);
  const frame = { width: "100%", aspectRatio: "9 / 16", background: "#111", overflow: "hidden" } as const;
  const id = post.postId ?? post.id;
  if (on && stat?.video) return <LiveVideo src={stat.video} fresh={freshPost(id, "video")} poster={stat.cover} freshPoster={freshPost(id, "cover")} autoPlay style={{ ...frame, objectFit: "cover", display: "block" }} />;
  return (
    <button type="button" onClick={() => stat?.video && setOn(true)} aria-label={stat?.video ? `Play ${who}` : who} style={{ ...frame, position: "relative", display: "block", padding: 0, cursor: stat?.video ? "pointer" : "default" }}>
      <LivePic src={stat?.cover ?? null} fresh={freshPost(id, "cover")} lazy={false} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}>
        <span style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="play" size={18} color="#8B8883" /></span>
      </LivePic>
      {stat?.video && <span aria-hidden style={{ position: "absolute", left: "50%", top: "50%", width: 36, height: 36, marginLeft: -18, marginTop: -18, borderRadius: 99, background: "rgba(18,18,18,.55)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="play" size={14} color="#fff" /></span>}
    </button>
  );
}
