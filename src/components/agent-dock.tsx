"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { AgentFace } from "./agent";
import { Icon } from "./icon";
import { jobDismiss, jobReopen, useJobs, useWatched, type Job, type Step } from "@/lib/jobs";

/**
 * The agents at work, on every page of a brand: each job the brand isn't looking at — who is on it, the step it is on, the steps done and
 * the time so far. Pressing it goes back to the screen the work belongs to (or, once done, to where the result went). While anything is
 * running, leaving the tab asks first: a reload ends the work.
 */
export function AgentDock() {
  const jobs = useJobs(), watched = useWatched(), router = useRouter();
  const shown = jobs.filter((j) => !(watched[j.id] > 0));
  const running = jobs.some((j) => !j.end);
  const [now, setNow] = useState<number | null>(null); // set by the clock, never while rendering
  const [open, setOpen] = useState<string | null>(null);
  const ticking = shown.some((j) => !j.end);
  useEffect(() => { if (!ticking) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [ticking]);
  useEffect(() => {
    if (!running) return;
    const stay = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [running]);
  // A finished job stays a while, then goes.
  const ended = shown.filter((j) => j.end).map((j) => j.id).join(",");
  useEffect(() => {
    if (!ended) return;
    const t = setTimeout(() => { for (const id of ended.split(",")) jobDismiss(id); }, 45_000);
    return () => clearTimeout(t);
  }, [ended]);
  if (!shown.length || typeof document === "undefined") return null;
  const go = (j: Job) => { jobReopen(j.id); if (j.end) jobDismiss(j.id); router.push(j.end?.href ?? j.href); };

  return createPortal(
    <div className="col g10" aria-live="polite" style={{ position: "fixed", right: 20, bottom: 20, zIndex: 65, width: "min(380px, calc(100vw - 32px))" }}>
      {shown.map((j) => {
        const done = j.steps.filter((s) => s.state === "done" || s.state === "skip").length, cur = j.steps.find((s) => s.state === "run") ?? null;
        const secs = now ? Math.max(0, Math.round((now - j.since) / 1000)) : 0, more = open === j.id;
        return (
          <div key={j.id} role="status" className="rise" style={{ borderRadius: 16, background: "#121212", color: "#fff", boxShadow: "0 18px 50px rgba(18,18,18,.32)", overflow: "hidden" }}>
            <div className="row g10" style={{ padding: "11px 12px 11px 14px" }}>
              <button type="button" onClick={() => go(j)} className="row g10 fill" style={{ minWidth: 0, textAlign: "left", background: "none", border: 0, color: "inherit", padding: 0, cursor: "pointer" }} title="Go back to it">
                <AgentFace kind={j.who} size={28} mood={j.end ? (j.end.bad ? "focus" : "happy") : "up"} />
                <span className="col fill" style={{ minWidth: 0 }}>
                  <span className="ell" style={{ fontSize: 13.5, fontWeight: 600 }}>{j.end ? j.end.text : j.title}</span>
                  <span className="ell" style={{ fontSize: 12, color: "rgba(255,255,255,.62)" }}>
                    {j.end ? (j.end.bad ? "Press to see what happened" : "Press to open it") : cur ? `${cur.label}${cur.note ? ` · ${cur.note}` : ""}` : "Starting…"}</span>
                </span>
              </button>
              {j.end ? <Icon name={j.end.bad ? "warning-circle" : "check-circle"} size={17} weight="fill" color={j.end.bad ? "#FF9B73" : "#6EE7A8"} />
                : <span className="tnum" style={{ fontSize: 12, color: "rgba(255,255,255,.7)" }}>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span>}
              <button type="button" onClick={() => setOpen(more ? null : j.id)} aria-expanded={more} aria-label={more ? "Hide the steps" : "Show the steps"} style={{ color: "rgba(255,255,255,.6)", display: "flex" }}>
                <Icon name="chev-d" size={13} style={{ transform: more ? "rotate(180deg)" : undefined, transition: "transform .2s" }} /></button>
              {j.end && <button type="button" onClick={() => jobDismiss(j.id)} aria-label="Dismiss" style={{ color: "rgba(255,255,255,.6)", display: "flex" }}><Icon name="x" size={13} /></button>}
            </div>
            {more && <div className="col" style={{ padding: "2px 14px 10px 52px", gap: 7 }}>{j.steps.map((s) => <Line key={s.key} s={s} />)}</div>}
            <div style={{ height: 3, background: "rgba(255,255,255,.1)" }}>
              <span style={{ display: "block", height: "100%", width: `${Math.round((100 * (j.end ? j.steps.length : done)) / Math.max(1, j.steps.length))}%`, background: j.end?.bad ? "#FF9B73" : "#34C77B", transition: "width .4s" }} /></div>
          </div>);
      })}
    </div>, document.body);
}

function Line({ s }: { s: Step }) {
  const icon = s.state === "run" ? <Icon name="spinner" size={12} className="spin" color="#fff" />
    : s.state === "done" ? <Icon name="check" size={12} color="#6EE7A8" />
      : s.state === "fail" ? <Icon name="x" size={12} color="#FF9B73" />
        : <span style={{ width: 6, height: 6, borderRadius: 99, background: s.state === "skip" ? "rgba(255,255,255,.2)" : "rgba(255,255,255,.35)" }} />;
  return (
    <span className="row g8" style={{ fontSize: 12, color: s.state === "wait" || s.state === "skip" ? "rgba(255,255,255,.45)" : "rgba(255,255,255,.88)" }}>
      <span style={{ width: 14, display: "flex", justifyContent: "center", flexShrink: 0 }}>{icon}</span>
      <span className="fill ell">{s.label}</span>
      {s.note && <span className="tnum ell" style={{ color: "rgba(255,255,255,.55)", maxWidth: 150 }}>{s.note}</span>}
    </span>
  );
}
