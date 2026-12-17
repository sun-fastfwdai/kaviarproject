"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A wall of cards that each keep their own height. Each card goes to the column that is shortest so far, so the columns end close
 * together, and a later batch lands underneath without moving anything already on screen. `tall` is a card's height for a width of 1.
 */
export function Masonry<T>({ items, id, render, tall, min = 224, gap = 14 }: { items: T[]; id: (t: T) => string; render: (t: T) => ReactNode; tall?: (t: T) => number; min?: number; gap?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [n, setN] = useState(5);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setN(Math.max(2, Math.floor((el.clientWidth + gap) / (min + gap)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [min, gap]);
  const cols: T[][] = Array.from({ length: n }, () => []), sum = Array<number>(n).fill(0);
  for (const t of items) { const i = sum.indexOf(Math.min(...sum)); cols[i].push(t); sum[i] += (tall?.(t) ?? 1.25) + 0.2; }
  return (
    <div ref={ref} style={{ display: "flex", alignItems: "flex-start", gap }}>
      {cols.map((c, i) => <div key={i} className="col" style={{ flex: "1 1 0", minWidth: 0, gap: gap + 4 }}>{c.map((t) => <div key={id(t)}>{render(t)}</div>)}</div>)}
    </div>);
}
