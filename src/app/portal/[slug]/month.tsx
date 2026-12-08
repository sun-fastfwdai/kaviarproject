"use client";
import { useMemo, useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Icon } from "@/components/icon";
import type { Day } from "@/lib/portal/setup";

type Metric = "sales" | "orders" | "spend" | "adSales";
type Props = {
  name: string; lastName: string; today: number; days: number; now: Day[]; last: Day[]; meta: boolean;
  currency: string; goal: number | null; budget: number | null; keyDate: { label: string; date: string; days: number } | null;
};

const NOW = "#2563EB", LAST = "#8B8883";
const LABEL: Record<Metric, string> = { sales: "Sales", orders: "Orders", spend: "Ad spend", adSales: "Sales from ads" };

/** A round top for the axis: 714 → 800, 1,320 → 1,500. */
const nice = (v: number) => {
  if (v <= 0) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((m) => m >= v)!;
};
const sum = (list: Day[], k: Metric, upTo = list.length) => list.slice(0, upTo).reduce((a, d) => a + d[k], 0);
const short = (n: number) => (Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(n % 1e6 ? 1 : 0)}M` : Math.abs(n) >= 1e3 ? `${(n / 1e3).toFixed(n % 1e3 && n < 1e4 ? 1 : 0)}k` : `${Math.round(n)}`);

/** This month: tiles that pick the line, and the running total against the same days last month (and the goal, when there is one). */
export function MonthChart(p: Props) {
  const [metric, setMetric] = useState<Metric>("sales");
  const money = (v: number, digits = 0) => new Intl.NumberFormat("en-US", { style: "currency", currency: p.currency, maximumFractionDigits: digits }).format(v);
  const fmt = (k: Metric, v: number) => (k === "orders" ? Math.round(v).toLocaleString("en-US") : money(v));
  const sym = useMemo(() => new Intl.NumberFormat("en-US", { style: "currency", currency: p.currency }).formatToParts(0).find((x) => x.type === "currency")?.value ?? "", [p.currency]);
  const axis = (v: number) => (metric === "orders" ? short(v) : `${sym}${short(v)}`);
  const sameDays = Math.min(p.today, p.last.length);
  const tiles = (["sales", "orders", ...(p.meta ? ["spend", "adSales"] as const : [])] as Metric[]).map((k) => {
    const v = sum(p.now, k), was = sum(p.last, k, sameDays);
    return { k, v, change: was > 0 ? (v - was) / was : null };
  });

  // Running totals, one point per day of this month; this month's line stops at today.
  const data = useMemo(() => {
    const rows: { day: number; now: number | null; last: number | null }[] = [];
    for (let i = 0, a = 0, b = 0; i < p.days; i++) {
      a += p.now[i]?.[metric] ?? 0; b += p.last[i]?.[metric] ?? 0;
      rows.push({ day: i + 1, now: i < p.now.length ? a : null, last: i < p.last.length ? b : null });
    }
    return rows;
  }, [p.days, p.now, p.last, metric]);
  const target = metric === "sales" ? p.goal : metric === "spend" ? p.budget : null;
  const top = Math.max(target ?? 0, ...data.map((d) => Math.max(d.now ?? 0, d.last ?? 0)));
  // Four even steps; counts step in whole numbers.
  const y = (() => {
    const want = top * 1.04;
    if (metric !== "orders") { const max = nice(want); return { max, ticks: [0, 0.25, 0.5, 0.75, 1].map((f) => max * f) }; }
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000].find((n) => Math.ceil(want / n) <= 4) ?? 10000;
    const max = Math.max(step, Math.ceil(want / step) * step);
    return { max, ticks: Array.from({ length: max / step + 1 }, (_, i) => i * step) };
  })();
  const mon = p.name.slice(0, 3), lastMon = p.lastName.slice(0, 3);
  const ticks = [1, 8, 15, 22, p.days];
  const ratio = metric === "adSales" && tiles.find((t) => t.k === "spend")?.v ? tiles.find((t) => t.k === "adSales")!.v / tiles.find((t) => t.k === "spend")!.v : null;

  return (
    <div className="card pt-month">
      <div className="pt-tiles" role="tablist" aria-label="What the chart shows">
        {tiles.map((t) => (
          <button key={t.k} role="tab" aria-selected={metric === t.k} className={`pt-tile${metric === t.k ? " on" : ""}`} onClick={() => setMetric(t.k)}>
            <span className="xs i3">{LABEL[t.k]}</span>
            <span className="pt-tile-v tnum">{fmt(t.k, t.v)}</span>
            <span className="xs i3 tnum row g4">
              {t.change == null ? `${mon} 1–${p.today}` : <>
                <Icon name={t.change >= 0 ? "trend-up" : "trend-down"} size={12} color={t.change >= 0 ? "var(--green)" : "var(--red)"} />
                <span className="i2">{t.change >= 0 ? "+" : ""}{Math.round(t.change * 100)}%</span> vs {lastMon} 1–{sameDays}
              </>}
            </span>
          </button>
        ))}
        {p.keyDate && (
          <div className="pt-tile still">
            <span className="xs i3 ell">{p.keyDate.label}</span>
            <span className="pt-tile-v tnum">{p.keyDate.days} days</span>
            <span className="xs i3">{new Date(`${p.keyDate.date}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
          </div>
        )}
      </div>

      <div className="pt-chart">
        <div className="row between" style={{ marginBottom: 6 }}>
          <span className="sm w5 i1">{LABEL[metric]} so far{target ? <span className="i3 w4"> · {Math.round((sum(p.now, metric) / target) * 100)}% of {metric === "spend" ? "budget" : "goal"}</span> : null}{ratio != null ? <span className="i3 w4"> · {ratio.toFixed(1)}× ad spend</span> : null}</span>
          <span className="row g14 xs i2">
            <span className="row g6"><i className="pt-key" style={{ background: NOW }} />{p.name}</span>
            <span className="row g6"><i className="pt-key dash" />{p.lastName}</span>
            {target ? <span className="row g6"><i className="pt-key dot" />{metric === "spend" ? "Budget" : "Goal"}</span> : null}
          </span>
        </div>
        <div style={{ height: 220 }} aria-label={`${LABEL[metric]} this month: ${fmt(metric, sum(p.now, metric))}`}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 24, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="pt-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={NOW} stopOpacity={0.14} />
                  <stop offset="100%" stopColor={NOW} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="#EFEEEB" />
              <XAxis dataKey="day" ticks={ticks} tickFormatter={(d: number) => `${mon} ${d}`} tickLine={false} axisLine={{ stroke: "#E7E5E1" }} tick={{ fontSize: 11, fill: "#8B8883" }} tickMargin={8} interval={0} />
              <YAxis domain={[0, y.max]} ticks={y.ticks} tickFormatter={axis} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "#8B8883" }} width={48} />
              <Tooltip
                cursor={{ stroke: "#B5B2AC", strokeDasharray: "3 3" }}
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const row = payload[0].payload as { now: number | null; last: number | null };
                  return (
                    <div className="pt-tip">
                      <span className="xs i3">Day {label}</span>
                      {row.now != null && <span className="row g6 sm"><i className="pt-key" style={{ background: NOW }} /><span className="i2">{mon} {label}</span><b className="tnum">{fmt(metric, row.now)}</b></span>}
                      {row.last != null && <span className="row g6 sm"><i className="pt-key dash" /><span className="i2">{lastMon} {label}</span><b className="tnum">{fmt(metric, row.last)}</b></span>}
                    </div>
                  );
                }}
              />
              {target ? <ReferenceLine y={target} stroke="var(--green)" strokeDasharray="2 4" strokeWidth={1.5} ifOverflow="extendDomain" /> : null}
              <Line type="monotone" dataKey="last" stroke={LAST} strokeWidth={1.5} strokeDasharray="5 4" dot={false} activeDot={{ r: 4, fill: LAST, stroke: "#fff", strokeWidth: 2 }} isAnimationActive={false} connectNulls={false} />
              <Area type="monotone" dataKey="now" stroke={NOW} strokeWidth={2} fill="url(#pt-fill)" dot={false} activeDot={{ r: 5, fill: NOW, stroke: "#fff", strokeWidth: 2 }} connectNulls={false} animationDuration={600} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
