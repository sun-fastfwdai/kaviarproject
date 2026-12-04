"use client";
/* eslint-disable @next/next/no-img-element -- the two pictures being compared */
import { useState } from "react";
import { Icon } from "./icon";

/**
 * Before and after, on one picture: drag across it (or use the arrow keys) to show more of one or the other — e.g. the style an ad was
 * recreated from, and the ad. Both fill the same frame.
 */
export function Compare({ before, after, labels = ["Before", "After"], ratio = "4 / 5" }: { before: string; after: string; labels?: [string, string]; ratio?: string }) {
  const [pos, setPos] = useState(50);
  return (
    <div className="cmp" style={{ aspectRatio: ratio }}>
      <img src={after} alt={labels[1]} className="cmp-img" />
      <img src={before} alt={labels[0]} className="cmp-img" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }} />
      <span className="cmp-line" style={{ left: `${pos}%` }}><span className="cmp-knob"><Icon name="split" size={13} /></span></span>
      <span className="cmp-tag" style={{ left: 10, opacity: pos > 12 ? 1 : 0 }}>{labels[0]}</span>
      <span className="cmp-tag" style={{ right: 10, opacity: pos < 88 ? 1 : 0 }}>{labels[1]}</span>
      <input type="range" min={0} max={100} value={pos} onChange={(e) => setPos(Number(e.target.value))} aria-label={`${labels[0]} and ${labels[1]}`} className="cmp-range" />
    </div>
  );
}
