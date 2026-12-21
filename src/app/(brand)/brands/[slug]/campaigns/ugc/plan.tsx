"use client";
/* eslint-disable @next/next/no-img-element -- small frames kept with the plan */
import { useState } from "react";
import { Icon } from "@/components/icon";
import { Modal } from "@/components/modal";
import { KIND } from "@/lib/creators/variants-rules";
import type { PlanItem, PlanShown, Step } from "@/lib/creators/variants";

const STEPS: [Step, string][] = [["read", "Read the video"], ["data", "Check what works"], ["plan", "Plan 10 ads"], ["choose", "You choose"], ["cut", "Cut"]];
const USED: [keyof NonNullable<PlanShown["used"]>, string, string][] = [["creator", "video", "videos"], ["competitor", "ad", "ads"], ["tiktok", "TikTok", "TikToks"], ["review", "review", "reviews"], ["buyer", "buyer", "buyers"], ["lesson", "lesson", "lessons"]];

/** One video's ads, from reading it to the finished cuts: the steps, the planned ads with what each leans on, and which to make. */
export function PlanWindow({ title, sub, plan, busy, err, onMake, onAgain, onPlay, onSee, onClose }: {
  title: string; sub: string; plan: PlanShown | null; busy: boolean; err: string | null;
  onMake: (picks: number[]) => void; onAgain: () => void; onPlay: (item: PlanItem) => void; onSee: () => void; onClose: () => void;
}) {
  const [flipped, setFlipped] = useState<number[]>([]);
  const on = (v: PlanItem) => flipped.includes(v.i) === v.removed; // everything starts ticked, except what the team removed
  const items = plan?.items ?? [], working = Boolean(plan?.working), at = plan ? (plan.step === "done" ? STEPS.length : STEPS.findIndex(([k]) => k === plan.step)) : 0;
  const open = items.filter((i) => i.state === "ready" || i.state === "failed"), picks = open.filter(on).map((i) => i.i);
  const made = items.filter((i) => i.state === "made").length, left = items.filter((i) => i.state === "waiting" || i.state === "cutting").length;
  const error = err ?? plan?.error ?? null, planning = !items.length;
  const detail = (k: Step): string | null => {
    if (k === "read" && plan?.video) return `${Math.round(plan.video.seconds)}s, ${plan.video.lines} lines`;
    if (k === "data" && plan?.used) return USED.filter(([x]) => plan.used![x]).slice(0, 3).map(([x, one, many]) => `${plan.used![x]} ${plan.used![x] === 1 ? one : many}`).join(", ") || "Nothing yet";
    if (k === "plan" && items.length) return `${items.length} ads`;
    if (k === "choose" && items.length && !working && open.length) return `${picks.length} picked`;
    if (k === "cut" && items.length) return made || left ? `${made} of ${made + left} ready` : null;
    return null;
  };
  return (
    <Modal icon={<Icon name="video" size={16} />} title={title} sub={sub} onClose={onClose} width={900}
      footer={<>
        {!planning && <button type="button" className="btn quiet" disabled={busy || working} onClick={onAgain}><Icon name="refresh" size={13} />New plan</button>}
        <span className="fill" />
        {working && <span className="xs i3">You can close this. It keeps going.</span>}
        {error && planning ? <button type="button" className="btn dark" disabled={busy} onClick={onAgain}>Try again</button>
          : !working && !planning && open.length ? <button type="button" className="btn dark" disabled={busy || !picks.length} onClick={() => onMake(picks)}>{picks.length === 1 ? "Make 1 ad" : `Make ${picks.length} ads`}</button>
          : <button type="button" className={`btn${working || planning ? "" : " dark"}`} onClick={working || planning ? onClose : onSee}>{working || planning ? "Close" : "See the ads"}</button>}
      </>}>
      <ol style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8, margin: 0, padding: 0, listStyle: "none" }}>
        {STEPS.map(([k, label], i) => {
          const done = i < at, now = i === at && !error, spin = now && k !== "choose";
          return (
            <li key={k} className="col g2" aria-current={now ? "step" : undefined} style={{ padding: "10px 12px", borderRadius: 10, border: `1px solid ${now ? "var(--ink)" : "var(--line)"}`, background: done || now ? "#fff" : "var(--tray)" }}>
              <span className="row g6" style={{ alignItems: "center" }}>
                {done ? <Icon name="check" size={12} color="var(--green)" weight="bold" /> : spin ? <Icon name="spinner" size={12} className="spin" /> : <span className="xs tnum i3">{i + 1}</span>}
                <span className={`sm w5 ${done || now ? "i1" : "i3"}`}>{label}</span>
              </span>
              <span className="xs i3" style={{ minHeight: 16, lineHeight: "16px" }}>{detail(k) ?? ""}</span>
            </li>);
        })}
      </ol>
      {error && <div className="notice red" role="alert">{error}</div>}
      {plan && items.length > 0 && !plan.rights && <div className="notice amber">Usage rights aren’t confirmed for this video. Check with the creator before running these ads.</div>}
      {items.length > 0 && (
        <div className="col" role="list">
          {items.map((v) => <Row key={v.i} v={v} total={plan?.video?.seconds ?? 0} on={on(v)} locked={busy || working} onToggle={() => setFlipped((o) => (o.includes(v.i) ? o.filter((x) => x !== v.i) : [...o, v.i]))} onPlay={() => onPlay(v)} />)}
        </div>)}
    </Modal>
  );
}

function Row({ v, total, on, locked, onToggle, onPlay }: { v: PlanItem; total: number; on: boolean; locked: boolean; onToggle: () => void; onPlay: () => void }) {
  const choose = v.state === "ready" || v.state === "failed", dim = choose && !on;
  return (
    <div role="listitem" className="row g12" style={{ padding: "12px 0", borderTop: "1px solid var(--line)", alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ width: 18, display: "inline-flex", justifyContent: "center", flexShrink: 0 }}>
        {choose ? <button type="button" role="checkbox" aria-checked={on} aria-label={`Make ${v.name}`} disabled={locked} onClick={onToggle} className={`check${on ? " on" : ""}`} style={{ padding: 0, cursor: locked ? "default" : "pointer" }}>{on && <Icon name="check" size={10} color="#fff" weight="bold" />}</button>
          : v.state === "made" ? <Icon name="check" size={14} color="var(--green)" weight="bold" /> : v.state === "cutting" ? <Icon name="spinner" size={14} className="spin" /> : <Icon name="clock" size={14} color="var(--ink-4)" />}
      </span>
      <span style={{ width: 44, height: 78, borderRadius: 8, overflow: "hidden", background: "var(--tray-2)", flexShrink: 0, opacity: dim ? 0.45 : 1 }}>{(v.ad?.cover || v.thumb) && <img src={v.ad?.cover ? `${v.ad.cover}?w=480` : v.thumb!} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}</span>
      <span className="col g2" style={{ flex: "1 1 300px", minWidth: 0, opacity: dim ? 0.45 : 1 }}>
        <span className="row g8" style={{ alignItems: "baseline", minWidth: 0 }}><span className="sm w5 i1 ell">{v.name}</span><span className="xs i3" style={{ flexShrink: 0 }}>{KIND[v.kind]}</span></span>
        <span className="xs i2" style={{ lineHeight: "17px" }}>{v.why}</span>
        {v.basis && <span className="xs i3 ell" title={v.basis.text}>{v.basis.label}</span>}
        {v.state === "failed" && <span className="xs" style={{ color: "var(--red)" }}>{v.note}</span>}
      </span>
      <span className="col g6" style={{ flex: "0 1 230px", minWidth: 180, opacity: dim ? 0.45 : 1 }}>
        <span className="xs i2 ell" title={v.hook || v.opens || undefined}>{v.hook ? `Text: ${v.hook}` : v.opens ? `Opens: ${v.opens}` : "No text"}</span>
        <span role="img" aria-label={`Uses ${v.parts.map((p) => `${Math.round(p.from)} to ${Math.round(p.to)} seconds`).join(", ")} of the original`} style={{ position: "relative", height: 16, borderRadius: 4, background: "var(--tray-2)", overflow: "hidden" }}>
          {total > 0 && v.parts.map((p, i) => <span key={i} className="tnum" style={{ position: "absolute", top: 0, bottom: 0, left: `${(p.from / total) * 100}%`, width: `${Math.max(2, ((p.to - p.from) / total) * 100)}%`, background: "var(--ink)", borderRight: "1px solid #fff", color: "#fff", fontSize: 10, lineHeight: "16px", textAlign: "center" }}>{i + 1}</span>)}
        </span>
      </span>
      <span className="row g8" style={{ width: 76, justifyContent: "flex-end", alignItems: "center", flexShrink: 0 }}>
        {v.ad ? <button type="button" className="btn sm" onClick={onPlay}><Icon name="play" size={11} weight="fill" />{v.seconds}s</button> : <span className="sm tnum i2">{v.removed && dim ? "Removed" : `${v.seconds}s`}</span>}
      </span>
    </div>);
}
