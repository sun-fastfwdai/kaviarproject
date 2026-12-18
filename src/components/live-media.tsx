"use client";
/* eslint-disable @next/next/no-img-element -- pictures and videos shown from where they live */
import { useCallback, useState, type ReactNode } from "react";

/** Where a TikTok video's picture or file can be had once its own link has ended (they last hours). Null for any other ad. */
export const freshTikTok = (ad: { id?: string; source?: string }, part: "cover" | "video") => (ad.source === "tiktok" && ad.id && /^tt-\d+$/.test(ad.id) ? `/api/creator/media/${ad.id.slice(3)}?part=${part}` : null);
/** The same for a creator's post, by the post's own id: a brand's page never holds the link to the post. */
export const freshPost = (postId: string, part: "cover" | "video") => `/api/creator/media/${postId}?part=${part}`;

/**
 * A link that may have ended. Shows `src`; when that doesn't load, `fresh`; when that doesn't either, nothing (`src` is null).
 * Spread `watch` on the picture or video. It also notices one that failed before the page came alive, whose error event is long gone.
 */
export function useLive(src: string | null, fresh: string | null) {
  const [was, setWas] = useState({ of: src, at: 0 }), at = was.of === src ? was.at : 0; // a new link starts again
  const failed = useCallback(() => setWas((w) => ((w.of === src ? w.at : 0) === at ? { of: src, at: at === 0 && fresh ? 1 : 2 } : w)), [src, fresh, at]);
  const ref = useCallback((el: HTMLImageElement | HTMLVideoElement | null) => {
    if (el instanceof HTMLVideoElement) { if (el.error) failed(); }
    else if (el?.complete && el.currentSrc && !el.naturalWidth) el.decode().catch(() => { if (el.isConnected) failed(); });
  }, [failed]);
  return { src: at === 0 ? src : at === 1 ? fresh : null, retried: at === 1, watch: { ref, onError: failed } };
}

type Style = React.CSSProperties;
/** A picture whose link may have ended, and what to show when there is none. */
export function LivePic({ src, fresh, style, lazy = true, children }: { src: string | null; fresh: string | null; style?: Style; lazy?: boolean; children?: ReactNode }) {
  const pic = useLive(src, fresh);
  return pic.src ? <img key={pic.src} src={pic.src} alt="" loading={lazy ? "lazy" : undefined} style={style} {...pic.watch} /> : <>{children}</>;
}
/** A video player whose links may have ended. Its picture is renewed along with it. */
export function LiveVideo({ src, fresh, poster, freshPoster, autoPlay, style, children }: { src: string | null; fresh: string | null; poster: string | null; freshPoster: string | null; autoPlay?: boolean; style?: Style; children?: ReactNode }) {
  const vid = useLive(src, fresh);
  return vid.src ? <video key={vid.src} src={vid.src} poster={(vid.retried ? freshPoster : poster) ?? undefined} controls autoPlay={autoPlay} playsInline preload="metadata" style={style} {...vid.watch} /> : <>{children}</>;
}
