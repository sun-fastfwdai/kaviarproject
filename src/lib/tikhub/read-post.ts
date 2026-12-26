/** What a live post looks like after TikHub has read it. Counts stay null when that platform did not send them. */
export type PostSnapshot = {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  cover: string | null;
  video: string | null;
  caption: string | null;
  postedAt: string | null;
  fetchedAt: string;
  error?: string;
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

function urls(node: unknown): string[] {
  const list = node && typeof node === "object" ? (node as { url_list?: unknown }).url_list : null;
  return Array.isArray(list) ? list.filter((u): u is string => typeof u === "string" && u.startsWith("http")) : [];
}

function posted(sec: unknown): string | null {
  const n = num(sec);
  if (n == null) return null;
  const d = new Date(n > 1e12 ? n : n * 1000);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function failed(message: string, fetchedAt: string): PostSnapshot {
  return { views: null, likes: null, comments: null, shares: null, saves: null, cover: null, video: null, caption: null, postedAt: null, fetchedAt, error: message.slice(0, 180) };
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
}

/** TikHub's share-link response. The playable file is the h264 address; the cover browsers can paint is webp, not heic. */
export function readTikTok(body: unknown, fetchedAt = new Date().toISOString()): PostSnapshot {
  const root = asRecord(body);
  const data = asRecord(root?.data) ?? root;
  const detail = asRecord(data?.aweme_detail) ?? (Array.isArray(data?.aweme_details) ? asRecord(data.aweme_details[0]) : null);
  if (!detail) return failed("This video isn’t available.", fetchedAt);
  const video = asRecord(detail.video);
  const stats = asRecord(detail.statistics);
  const cover = ["dynamic_cover", "ai_dynamic_cover", "animated_cover", "origin_cover", "cover"]
    .map((key) => urls(video?.[key])[0]).find(Boolean) ?? null;
  const file = urls(video?.play_addr_h264)[0] || urls(video?.play_addr)[0] || urls(video?.download_addr)[0] || null;
  return {
    views: num(stats?.play_count),
    likes: num(stats?.digg_count),
    comments: num(stats?.comment_count),
    shares: num(stats?.share_count),
    saves: num(stats?.collect_count),
    cover, video: file, caption: str(detail.desc), postedAt: posted(detail.create_time), fetchedAt,
  };
}

/** TikHub's Instagram post-by-URL response. Views are on this shape; the video file is `video_url`. */
export function readInstagram(body: unknown, fetchedAt = new Date().toISOString()): PostSnapshot {
  const root = asRecord(body);
  const data = asRecord(root?.data) ?? root;
  if (!data || (!str(data.shortcode) && !str(data.id) && !str(data.video_url))) return failed(str(root?.message) || "Instagram didn’t return this video.", fetchedAt);
  const likeEdge = asRecord(data.edge_media_preview_like);
  const commentEdge = asRecord(data.edge_media_to_parent_comment);
  const captionEdge = asRecord(data.edge_media_to_caption);
  const edges = Array.isArray(captionEdge?.edges) ? captionEdge.edges : [];
  const first = asRecord(asRecord(edges[0])?.node);
  return {
    views: num(data.video_play_count) ?? num(data.video_view_count),
    likes: num(likeEdge?.count) ?? num(data.like_count),
    comments: num(commentEdge?.count) ?? num(data.comment_count),
    shares: num(data.reshare_count),
    saves: null,
    cover: str(data.display_url) ?? str(data.thumbnail_src),
    video: str(data.video_url),
    caption: str(first?.text) ?? str(asRecord(data.caption)?.text),
    postedAt: posted(data.taken_at_timestamp ?? data.taken_at),
    fetchedAt,
  };
}

/** Who posted a TikTok video, from the same TikHub body `readTikTok` reads. */
export function authorOfTikTok(body: unknown): { handle: string | null; name: string | null } {
  const root = asRecord(body);
  const data = asRecord(root?.data) ?? root;
  const detail = asRecord(data?.aweme_detail) ?? (Array.isArray(data?.aweme_details) ? asRecord(data.aweme_details[0]) : null);
  const author = asRecord(detail?.author);
  return { handle: str(author?.unique_id)?.replace(/^@/, "") ?? null, name: str(author?.nickname) };
}

/** Who posted an Instagram reel, from the same TikHub body `readInstagram` reads. */
export function authorOfInstagram(body: unknown): { handle: string | null; name: string | null } {
  const root = asRecord(body);
  const data = asRecord(root?.data) ?? root;
  const user = asRecord(data?.user) ?? asRecord(data?.owner);
  return { handle: (str(user?.username) ?? str(data?.username))?.replace(/^@/, "") ?? null, name: str(user?.full_name) ?? str(data?.full_name) };
}

export function snapshotOf(value: unknown): PostSnapshot | null {
  const row = asRecord(value);
  if (!row || typeof row.fetchedAt !== "string") return null;
  return {
    views: num(row.views), likes: num(row.likes), comments: num(row.comments), shares: num(row.shares), saves: num(row.saves),
    cover: str(row.cover), video: str(row.video), caption: str(row.caption), postedAt: str(row.postedAt), fetchedAt: row.fetchedAt,
    ...(str(row.error) ? { error: str(row.error)! } : {}),
  };
}
