"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { refreshPostsAction } from "../../actions";
import type { PostSnapshot } from "@/lib/tikhub/read-post";

export type LivePost = { id: string; postId: string | null; creator: string; handle: string; url: string | null; stat: PostSnapshot | null };

const count = (n: number | null) => (n == null ? "—" : new Intl.NumberFormat("en-US").format(n));
const when = (iso: string) => iso.slice(0, 16).replace("T", " ");
const sum = (rows: LivePost[], key: "views" | "likes" | "comments" | "shares") => rows.reduce((n, row) => n + (row.stat?.[key] ?? 0), 0);

/** The campaign's live videos, and the counts TikHub last read. Refresh reads them again, a few at a time. */
export function CampaignPosts({ slug, campaignId, posts, ranked }: { slug: string; campaignId: string; posts: LivePost[]; ranked?: boolean }) {
  const router = useRouter();
  const [rows, setRows] = useState(posts);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => { setRows(posts); }, [posts]);

  const run = async (ids: string[]) => {
    if (!ids.length) return;
    setBusy(true);
    setNote(null);
    try {
      for (let i = 0; i < ids.length; i += 4) {
        const r = await refreshPostsAction(slug, campaignId, ids.slice(i, i + 4));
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
    const missing = posts.filter((p) => p.postId && p.url && !p.stat).map((p) => p.postId as string);
    if (!missing.length) return;
    started.current = true;
    void run(missing);
    // The first paint starts the read for posts that have never been fetched.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const live = rows.filter((row) => row.url);
  const ordered = ranked ? [...rows].sort((a, b) => (b.stat?.views ?? -1) - (a.stat?.views ?? -1)) : rows;
  const posted = ordered.filter((row) => row.url);
  const quiet = ordered.filter((row) => !row.url);
  const latest = rows.map((row) => row.stat?.fetchedAt).filter((v): v is string => Boolean(v)).sort().at(-1);
  return (
    <div className="col g16">
      <div className="row between g12" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <div className="row g20" style={{ flexWrap: "wrap" }}>
          {([["Views", "views"], ["Likes", "likes"], ["Comments", "comments"], ["Shares", "shares"]] as const).map(([label, key]) => (
            <span key={key} className="col g2" style={{ minWidth: 72 }}><span className="xs i3">{label}</span><span className="tnum" style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.03em" }}>{count(sum(rows, key))}</span></span>
          ))}
        </div>
        <span className="row g8" style={{ alignItems: "center" }}>
          {latest && <span className="xs i3">Updated {when(latest)} UTC</span>}
          <button type="button" className="btn sm" disabled={busy || !live.length} onClick={() => void run(live.map((row) => row.postId as string))}>{busy ? "Refreshing…" : "Refresh"}</button>
        </span>
      </div>
      {note && <div className="notice red" role="alert">{note}</div>}
      {!posted.length && !quiet.length && <div className="card" style={{ padding: 16 }}><span className="sm i3">No creators yet</span></div>}
      {!!posted.length && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 14 }}>
          {posted.map((post) => <PostCard key={post.id} post={post} busy={busy} />)}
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
    </div>
  );
}

function PostCard({ post, busy }: { post: LivePost; busy: boolean }) {
  const stat = post.stat;
  const waiting = busy && !stat;
  return (
    <div className="col g8" style={{ minWidth: 0 }}>
      <Clip post={post} />
      <div className="col g4" style={{ padding: "0 2px", minWidth: 0 }}>
        <div className="row between g8">
          <span className="col" style={{ minWidth: 0 }}><span className="sm w5 ell">{post.creator}</span><span className="xs i3 ell">{post.handle}</span></span>
          {post.url && <a className="btn quiet ic" href={post.url} target="_blank" rel="noreferrer" aria-label={`Open ${post.creator}’s post`}><Icon name="external" size={13} /></a>}
        </div>
        {stat?.caption && <span className="xs i2" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{stat.caption}</span>}
        <span style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, paddingTop: 2 }}>
          {([["Views", stat?.views ?? null], ["Likes", stat?.likes ?? null], ["Comments", stat?.comments ?? null], ["Shares", stat?.shares ?? null]] as const).map(([label, n]) => (
            <span key={label} className="col g2"><span className="xs i3">{label}</span><span className="xs tnum w5">{stat ? count(n) : waiting ? "…" : "—"}</span></span>
          ))}
        </span>
        {stat?.error && <span className="xs" style={{ color: "var(--red)" }}>{stat.error}</span>}
      </div>
    </div>
  );
}

function Clip({ post }: { post: LivePost }) {
  const stat = post.stat;
  const [on, setOn] = useState(false);
  const frame = { width: "100%", aspectRatio: "9 / 16", borderRadius: 12, background: "#111", overflow: "hidden" } as const;
  if (on && stat?.video) return <video src={stat.video} poster={stat.cover ?? undefined} controls autoPlay playsInline style={{ ...frame, objectFit: "cover", display: "block" }} />;
  return (
    <button type="button" onClick={() => stat?.video && setOn(true)} aria-label={stat?.video ? `Play ${post.creator}` : post.creator} style={{ ...frame, position: "relative", display: "block", padding: 0, cursor: stat?.video ? "pointer" : "default" }}>
      {stat?.cover
        // eslint-disable-next-line @next/next/no-img-element -- the post's cover, from TikTok or Instagram
        ? <img src={stat.cover} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        : <span style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="play" size={18} color="#8B8883" /></span>}
      {stat?.video && <span aria-hidden style={{ position: "absolute", left: "50%", top: "50%", width: 36, height: 36, marginLeft: -18, marginTop: -18, borderRadius: 99, background: "rgba(18,18,18,.55)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="play" size={14} color="#fff" /></span>}
    </button>
  );
}
