"use client";
import { useCallback, useState, useSyncExternalStore } from "react";

/**
 * What the agents are doing, for as long as the tab is open. The work a screen starts (bringing in sources, making a campaign's ads,
 * recreating a style) keeps going when the brand closes its window or moves to another screen: its state and its steps live here, not in
 * the screen. The agent dock shows each job the brand isn't looking at — the step it is on, the steps done — and takes the brand back to
 * its screen, which picks up where the work is. A reload ends the work; the dock asks first.
 */
type Fn = () => void;
const subs = new Set<Fn>();
const emit = () => { for (const f of [...subs]) f(); };
const subscribe = (f: Fn) => { subs.add(f); return () => { subs.delete(f); }; };

// ---- Kept state: like useState, but it outlives the screen that made it.
const kept = new Map<string, unknown>();
export function useKept<T>(key: string, init: T | (() => T)): [T, (v: T | ((cur: T) => T)) => void] {
  const [first] = useState(init);
  const get = useCallback(() => (kept.has(key) ? (kept.get(key) as T) : first), [key, first]);
  const value = useSyncExternalStore(subscribe, get, get);
  const set = useCallback((v: T | ((cur: T) => T)) => {
    const cur = kept.has(key) ? (kept.get(key) as T) : first;
    kept.set(key, typeof v === "function" ? (v as (c: T) => T)(cur) : v);
    emit();
  }, [key, first]);
  return [value, set];
}
export const keptValue = <T,>(key: string): T | undefined => kept.get(key) as T | undefined;
export const setKept = <T,>(key: string, v: T) => { kept.set(key, v); emit(); };
export const dropKept = (prefix: string) => { let n = 0; for (const k of [...kept.keys()]) if (k.startsWith(prefix)) { kept.delete(k); n++; } if (n) emit(); };

// ---- Jobs.
export type AgentKind = "analyst" | "builder" | "qa" | "catalog";
export type StepState = "wait" | "run" | "done" | "fail" | "skip";
export type Step = { key: string; label: string; state: StepState; note?: string };
export type Job = {
  id: string; who: AgentKind; title: string; href: string; steps: Step[]; since: number;
  end?: { text: string; bad?: boolean; href?: string }; meta?: Record<string, string>;
};
const jobs = new Map<string, Job>();
let list: Job[] = [];
const watching = new Map<string, number>();
let watched: Record<string, number> = {};
let reopen: string | null = null;
const commit = () => { list = [...jobs.values()].sort((a, b) => a.since - b.since); watched = Object.fromEntries(watching); emit(); };
const NONE: Job[] = [];
const NOBODY: Record<string, number> = {};

export function jobStart(j: Omit<Job, "since" | "end">) { jobs.set(j.id, { ...j, since: Date.now() }); commit(); }
export function jobStep(id: string, key: string, v: Partial<Step>) {
  const j = jobs.get(id);
  if (!j) return;
  jobs.set(id, { ...j, steps: j.steps.map((s) => (s.key === key ? { ...s, ...v } : s)) });
  commit();
}
export function jobEnd(id: string, end: NonNullable<Job["end"]>) {
  const j = jobs.get(id);
  if (!j) return;
  jobs.set(id, { ...j, end, steps: j.steps.map((s) => (s.state === "run" || s.state === "wait" ? { ...s, state: end.bad ? (s.state === "run" ? "fail" : "skip") : "done" } : s)) });
  commit();
}
export const jobDismiss = (id: string) => { if (jobs.delete(id)) commit(); };
export const jobOf = (id: string) => jobs.get(id) ?? null;
/** A screen showing a job counts as watching it: the dock leaves that job to the screen. */
export function jobWatch(id: string, d: 1 | -1) { const n = Math.max(0, (watching.get(id) ?? 0) + d); if (n) watching.set(id, n); else watching.delete(id); commit(); }
/** The dock asks a screen to show a job again (a window that was closed opens on it). */
export const jobReopen = (id: string | null) => { reopen = id; emit(); };
export const useReopen = () => useSyncExternalStore(subscribe, () => reopen, () => null);
export const useJobs = () => useSyncExternalStore(subscribe, () => list, () => NONE);
export const useWatched = () => useSyncExternalStore(subscribe, () => watched, () => NOBODY);
export const useJob = (id: string) => useSyncExternalStore(subscribe, () => jobs.get(id) ?? null, () => null);
