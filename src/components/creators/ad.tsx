"use client";
/* eslint-disable @next/next/no-img-element -- competitor ad pictures, shown from where they live */
import { useState } from "react";
import { Icon } from "@/components/icon";
import { freshTikTok, useLive } from "@/components/live-media";
import { clock, type AdRead, type RefAd } from "@/lib/creators/types";

type Ref = Pick<RefAd, "format" | "image" | "video" | "hook"> & { id?: string; source?: RefAd["source"]; tone?: string | null; text?: string };
/**
 * An ad's picture. With a real picture or video, that; without one (an ad read as words only, or an example ad) its opening line set
 * on a plain tile, so every ad on a board has a face.
 */
export function AdFace({ ad, play, radius = 10, controls, ratio = "4 / 5" }: { ad: Ref; play?: boolean; radius?: number; controls?: boolean; ratio?: string }) {
  const vid = useLive(controls ? ad.video : null, freshTikTok(ad, "video")), pic = useLive(ad.image, freshTikTok(ad, "cover"));
  const box = { position: "relative", width: "100%", aspectRatio: ratio, borderRadius: radius, overflow: "hidden", background: ad.tone ?? "var(--tray-2)" } as const;
  if (vid.src) return <div style={{ ...box, aspectRatio: "9 / 16", background: "#111" }}><video key={vid.src} src={vid.src} {...vid.watch} poster={(vid.retried ? freshTikTok(ad, "cover") : ad.image) ?? undefined} controls playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "contain" }} /></div>;
  if (pic.src) return (
    <div style={box}>
      <img key={pic.src} src={pic.src} alt="" loading="lazy" {...pic.watch} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      {ad.format === "video" && play !== false && <span style={{ position: "absolute", left: 8, bottom: 8, width: 26, height: 26, borderRadius: 99, background: "rgba(18,18,18,.6)", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="play" size={11} color="#fff" weight="fill" /></span>}
    </div>);
  const dark = Boolean(ad.tone);
  return (
    <div style={{ ...box, display: "flex", flexDirection: "column", justifyContent: "flex-end", padding: 12, background: ad.tone ? `linear-gradient(180deg, ${ad.tone} 30%, rgba(18,18,18,.55) 140%), ${ad.tone}` : "var(--tray-2)" }}>
      {ad.format === "video" && <span style={{ position: "absolute", left: 10, top: 10, width: 24, height: 24, borderRadius: 99, background: dark ? "rgba(255,255,255,.9)" : "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="play" size={10} color="#121212" weight="fill" /></span>}
      <span style={{ fontFamily: "Georgia, 'Times New Roman', serif", fontSize: 15, lineHeight: "19px", color: dark ? "#fff" : "var(--ink-2)", display: "-webkit-box", WebkitLineClamp: 6, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{ad.hook ?? ad.text ?? ""}</span>
    </div>);
}

/** How the ad library reads an ad, as a few plain facts: who is on camera, the feelings it plays on, when the product shows. */
export function ReadFacts({ read }: { read?: AdRead | null }) {
  if (!read) return null;
  const facts: [string, string][] = [
    ...(read.emotions.length ? [["Plays on", read.emotions.join(" · ")] as [string, string]] : []), ...(read.persona ? [["On camera", read.persona] as [string, string]] : []),
    ...(read.productAt != null ? [["Product at", clock(read.productAt)] as [string, string]] : []), ...(read.seconds ? [["Length", clock(read.seconds)] as [string, string]] : []),
  ];
  if (!facts.length) return null;
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(facts.length, 4)}, minmax(0, 1fr))`, border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
      {facts.map(([k, v], i) => <div key={k} className="col g2" style={{ padding: "8px 10px", borderLeft: i ? "1px solid var(--line)" : undefined, minWidth: 0 }}><span className="xs i3">{k}</span><span className="sm w5 i1 ell tnum" title={v}>{v}</span></div>)}
    </div>);
}

export const daysLabel = (d: number | null) => (d == null ? null : d >= 60 ? `${Math.round(d / 30)} months` : `${d} days`);

/** Caption files cut speech into scraps. Joined back into sentences, each with the second it starts at. */
export function spoken(transcript: string | null): { at: number | null; text: string }[] {
  const out: { at: number | null; text: string }[] = [];
  let open = false;
  for (const raw of (transcript ?? "").split("\n")) {
    const l = raw.trim(); if (!l) continue;
    const m = l.match(/^([\d.]+)s:\s*(.*)$/), text = m ? m[2] : l, last = out[out.length - 1];
    if (open && last && m && last.text.length + text.length < 170) last.text += ` ${text}`; else out.push({ at: m ? Number(m[1]) : null, text });
    open = Boolean(m) && !/[.!?…]["”’)]*$/.test(text);
  }
  return out;
}
const SHORT = 4;
/** What an ad says: the first few sentences, and the rest on a press. */
export function Said({ transcript }: { transcript: string | null }) {
  const [all, setAll] = useState(false);
  const lines = spoken(transcript), seen = all ? lines : lines.slice(0, SHORT);
  if (!lines.length) return null;
  return (
    <div className="col" style={{ border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
      <div className="col" style={{ maxHeight: 300, overflowY: "auto" }}>
        {seen.map((l, i) => (
          <div key={i} className="row top g10 sm" style={{ padding: "8px 12px", borderTop: i ? "1px solid var(--line)" : undefined }}>
            {l.at != null && <span className="tnum xs i3" style={{ width: 30, flexShrink: 0, paddingTop: 2 }}>{clock(l.at)}</span>}
            <span className="i1" style={{ lineHeight: "19px" }}>{l.text}</span>
          </div>))}
      </div>
      {lines.length > SHORT && <button type="button" className="sm w5 i2 hv" aria-expanded={all} onClick={() => setAll(!all)} style={{ padding: "9px 12px", borderTop: "1px solid var(--line)", textAlign: "left", width: "100%" }}>{all ? "Show less" : `Show all ${lines.length} lines`}</button>}
    </div>);
}
