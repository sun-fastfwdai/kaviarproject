"use client";

import { useEffect, useRef, useState } from "react";

const hostOf = (website?: string | null) => website?.replace(/^https?:\/\//, "").replace(/\/.*$/, "") || null;

/** Square retailer mark. Uses the store logo when we have one, otherwise the same letter tile as brand thumbs. */
export function RetailerMark({ name, website, size = 28 }: { name: string; website?: string | null; size?: number }) {
  const host = hostOf(website);
  const img = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  const [seen, setSeen] = useState(website);
  const radius = Math.round(size / 4);
  if (seen !== website) {
    setSeen(website);
    setFailed(false);
  }
  useEffect(() => {
    const node = img.current;
    if (node?.complete && node.naturalWidth === 0) setFailed(true);
  }, [website]);
  if (!host || failed) {
    return (
      <div className="thumb" style={{ width: size, height: size, borderRadius: radius, display: "flex", alignItems: "center", justifyContent: "center", fontSize: size * 0.42, fontWeight: 600, color: "var(--ink-2)" }}>
        {name.slice(0, 1).toUpperCase()}
      </div>
    );
  }
  return (
    <div className="thumb" style={{ width: size, height: size, borderRadius: radius, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--sheet)" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={img} src={`/api/retailer-logo?host=${encodeURIComponent(host)}`} alt="" width={size} height={size} onError={() => setFailed(true)} onLoad={(e) => { if (e.currentTarget.naturalWidth === 0) setFailed(true); }} style={{ width: "100%", height: "100%", objectFit: "contain", padding: 3 }} />
    </div>
  );
}
