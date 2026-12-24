"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icon";
import { KaviarMark } from "@/components/logo";

const CHAT = "kv-kaya";
/** Asks a person can send with one press. */
const PROMPTS = ["What needs me?", "No reply yet?", "Draft follow-ups"];

type Line = { role: "user" | "assistant"; text: string };
/** One kind of thing that waits on a person: how many, and the place it is done. */
export type Ask = { key: string; label: string; n: number; href: string; tab: "ops" | "content" };

/** Open or folded is kept in the browser. The server draws it open; the browser's own answer follows without a mismatch. */
const watch = (heard: () => void) => {
  window.addEventListener("storage", heard);
  window.addEventListener(CHAT, heard);
  return () => { window.removeEventListener("storage", heard); window.removeEventListener(CHAT, heard); };
};
const isOpen = () => localStorage.getItem(CHAT) !== "closed";

const visible = (list: Line[]) => list.filter((line) => !line.text.startsWith("[kickoff:") && !line.text.startsWith("[tick:"));
/** A check of the board ends on one line of counts. It sits in the thread as a note, not as something Kaya said to you. */
const isCount = (line: Line | undefined) => Boolean(line && line.role === "assistant" && line.text.length < 200 && line.text.includes("내 차례"));
const bubble = { padding: "8px 12px", lineHeight: "20px", whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxWidth: "84%" } as const;

/**
 * Kaya's window on this campaign. It stays up on every tab: what waits on you at the top, each with its count, then the thread.
 * The session is the campaign actor's, the same one a tick writes into.
 */
export function CampaignChat({ campaignId, lines, asks, on }: { campaignId: string; lines: Line[]; asks: Ask[]; on: boolean }) {
  const router = useRouter();
  // The server's copy of the thread, and what was said here since. A line said here leaves `said` once the server's copy has it.
  const [kept, setKept] = useState(() => visible(lines));
  const [said, setSaid] = useState<Line[]>([]);
  const [seen, setSeen] = useState(lines);
  const [text, setText] = useState("");
  const [work, setWork] = useState("");
  const [fail, setFail] = useState("");
  const [busy, setBusy] = useState(false);
  const open = useSyncExternalStore(watch, isOpen, () => true);
  const pane = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const total = asks.reduce((n, ask) => n + ask.n, 0);

  if (lines !== seen) {
    const next = visible(lines), recent = next.slice(-12);
    setSeen(lines);
    setKept(next);
    setSaid((cur) => cur.filter((line) => !recent.some((row) => row.role === line.role && row.text.trim() === line.text.trim())));
  }
  const thread = [...kept, ...said];
  const fold = (next: boolean) => { localStorage.setItem(CHAT, next ? "open" : "closed"); window.dispatchEvent(new Event(CHAT)); };

  useEffect(() => {
    let stop = false;
    void (async () => {
      const replay = await turn({ kickoff: true, resumeOnly: true, campaignId }, setWork);
      if (stop) return;
      setWork("");
      if (replay.reply) {
        setSaid((cur) => [...cur, { role: "assistant", text: replay.reply }]);
        return;
      }
      const hello = await turn({ kickoff: true, campaignId }, setWork);
      if (stop) return;
      setWork("");
      if (hello.reply) setSaid((cur) => [...cur, { role: "assistant", text: hello.reply }]);
    })();
    return () => { stop = true; };
  }, [campaignId]);

  useEffect(() => {
    const el = pane.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [kept, said, work, fail, busy, open]);

  const say = async (preset?: string) => {
    const message = (preset ?? text).trim();
    if (!message || busy) return;
    if (!preset) {
      setText("");
      if (box.current) box.current.style.height = "auto";
    }
    setFail("");
    setSaid((cur) => [...cur, { role: "user", text: message }]);
    setBusy(true);
    const answer = await turn({ message, campaignId }, setWork);
    if (answer.reply) setSaid((cur) => [...cur, { role: "assistant", text: answer.reply }]);
    else setFail(answer.error || "Kaya did not answer. Try again.");
    setBusy(false);
    setWork("");
    // Kaya may have drafted or moved something: the counts on the page follow.
    if (answer.reply) router.refresh();
  };

  if (!open) {
    return (
      <button type="button" className="btn dark" aria-label={total ? `Open Kaya, ${total} waiting on you` : "Open Kaya"} onClick={() => fold(true)} style={{ position: "fixed", right: 24, bottom: 24, zIndex: 20, width: 48, height: 48, padding: 0, borderRadius: 14 }}>
        <KaviarMark size={16} color="#fff" />
        {total > 0 && <span className="nb lg" style={{ position: "absolute", top: -7, right: -7, boxShadow: "0 0 0 2px var(--sheet)" }}>{total}</span>}
      </button>
    );
  }

  // Kaya saying the same thing twice in a row is one line: a replayed answer, or a check that found nothing new.
  const rows = thread.filter((line, i) => !(line.role === "assistant" && thread[i - 1]?.role === "assistant" && thread[i - 1].text.trim() === line.text.trim()));
  return (
    <aside className="card col" aria-label="Kaya" style={{ width: 380, margin: "16px 16px 16px 0", alignSelf: "stretch", minHeight: 0, flexShrink: 0, overflow: "hidden" }}>
      <div className="row between g8" style={{ padding: "10px 8px 10px 14px", borderBottom: "1px solid var(--line)", flexShrink: 0 }}>
        <span className="row g10" style={{ minWidth: 0 }}>
          <Mark size={32} dot={on ? "var(--green)" : "var(--ink-4)"} />
          <span className="col" style={{ minWidth: 0 }}>
            <span className="sm w6">Kaya</span>
            <span className="xs i3 ell">{busy ? "Working…" : on ? "Writes the drafts" : "Drafts off"}</span>
          </span>
        </span>
        <button type="button" className="hv-2" aria-label="Collapse chat" onClick={() => fold(false)} style={{ width: 32, height: 32, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", color: "#8B8883" }}>
          <Icon name="chev-r" size={16} />
        </button>
      </div>

      {asks.length > 0 && (
        <nav aria-label="Waiting on you" className="col" style={{ borderBottom: "1px solid var(--line)", flexShrink: 0 }}>
          {asks.map((ask, i) => (
            <Link key={ask.key} href={ask.href} className="row g10 hv" style={{ padding: "9px 14px", borderTop: i ? "1px solid var(--line)" : undefined }}>
              <span className="nb lg">{ask.n}</span>
              <span className="sm w5 fill ell">{ask.label}</span>
              <Icon name="chev-r" size={13} color="#8B8883" />
            </Link>
          ))}
        </nav>
      )}

      <div ref={pane} className="col" style={{ padding: 14, overflow: "auto", flex: "1 1 auto", minHeight: 0, background: "var(--tray)" }}>
        {!rows.length && !busy && !work && (
          <div className="col g8" style={{ margin: "auto 0", alignItems: "center", padding: "24px 0" }}>
            <Mark size={36} />
            <span className="sm i3">Ask Kaya about this campaign</span>
          </div>
        )}
        {rows.map((line, i) => {
          const prev = rows[i - 1], joined = Boolean(prev) && prev.role === line.role && !isCount(prev);
          if (isCount(line)) {
            return (
              <div key={i} className="row g6 xs i3" style={{ justifyContent: "center", textAlign: "center", padding: "0 12px", marginTop: i ? 12 : 0 }}>
                <Icon name="activity" size={12} />
                <span style={{ overflowWrap: "anywhere" }}>{line.text}</span>
              </div>
            );
          }
          return line.role === "user" ? (
            <div key={i} className="row" style={{ justifyContent: "flex-end", marginTop: !i ? 0 : joined ? 4 : 12 }}>
              <span className="sm" style={{ ...bubble, borderRadius: "14px 14px 4px 14px", background: "var(--ink)", color: "#fff" }}>{line.text}</span>
            </div>
          ) : (
            <div key={i} className="row top g8" style={{ marginTop: !i ? 0 : joined ? 4 : 12 }}>
              {joined ? <span style={{ width: 24, flexShrink: 0 }} /> : <Mark size={24} />}
              <span className="sm" style={{ ...bubble, borderRadius: joined ? 14 : "4px 14px 14px 14px", background: "#fff", color: "var(--ink)", boxShadow: "0 0 0 1px var(--line)" }}>{line.text}</span>
            </div>
          );
        })}
        {(busy || work) && (
          <div className="row top g8" role="status" style={{ marginTop: rows.length ? 12 : 0 }}>
            <Mark size={24} />
            <span className="row g8" style={{ minWidth: 0, minHeight: 36, padding: "0 12px", borderRadius: "4px 14px 14px 14px", background: "#fff", boxShadow: "0 0 0 1px var(--line)" }}>
              <span className="row g4" aria-hidden>
                {[0, 1, 2].map((d) => <span key={d} className="pulse-dot" style={{ width: 5, height: 5, borderRadius: 99, background: "var(--ink-3)", animationDelay: `${d * 0.15}s` }} />)}
              </span>
              {work ? <span className="xs i3 ell">{work}</span> : <span className="xs i3">Working</span>}
            </span>
          </div>
        )}
        {fail && (
          <div className="row g8 xs" role="alert" style={{ marginTop: 12, padding: "8px 12px", borderRadius: 10, background: "var(--amber-bg)", color: "#7A5414" }}>
            <Icon name="warning-circle" size={14} />
            <span>{fail}</span>
          </div>
        )}
      </div>

      <form className="col g8" style={{ padding: 12, borderTop: "1px solid var(--line)", flexShrink: 0, background: "var(--sheet)" }} onSubmit={(e) => { e.preventDefault(); void say(); }}>
        {!busy && !text && (
          <div className="row g6" style={{ overflowX: "auto", scrollbarWidth: "none" }}>
            {PROMPTS.map((prompt) => (
              <button key={prompt} type="button" className="hv-2 xs i2" onClick={() => void say(prompt)} style={{ height: 26, padding: "0 10px", borderRadius: 8, background: "var(--tray)", whiteSpace: "nowrap", flexShrink: 0 }}>{prompt}</button>
            ))}
          </div>
        )}
        <div className="input" onClick={() => box.current?.focus()} style={{ height: "auto", alignItems: "flex-end", padding: "6px 6px 6px 12px", borderRadius: 12, cursor: "text" }}>
          <textarea
            ref={box} rows={1} value={text} disabled={busy} placeholder="Message Kaya" aria-label="Message Kaya" maxLength={4000}
            onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`; }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void say(); } }}
            style={{ flex: 1, minWidth: 0, border: 0, outline: 0, resize: "none", background: "transparent", fontSize: 13, lineHeight: "20px", padding: "4px 0", maxHeight: 120 }}
          />
          <button type="submit" aria-label="Send" disabled={busy || !text.trim()} style={{ width: 28, height: 28, borderRadius: 8, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--ink)", color: "#fff", opacity: busy || !text.trim() ? 0.3 : 1, cursor: busy || !text.trim() ? "default" : "pointer" }}>
            <Icon name="arrow-up" size={14} weight="bold" />
          </button>
        </div>
      </form>
    </aside>
  );
}

/** Kaya, as the Kaviar mark on ink. The dot says whether she is writing drafts. */
function Mark({ size, dot }: { size: number; dot?: string }) {
  return (
    <span style={{ position: "relative", width: size, height: size, borderRadius: size >= 32 ? 10 : 8, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", background: "var(--ink)" }}>
      <KaviarMark size={Math.round(size * 0.34)} color="#fff" />
      {dot && <span style={{ position: "absolute", right: -2, bottom: -2, width: 10, height: 10, borderRadius: 99, background: dot, boxShadow: "0 0 0 2px var(--sheet)" }} />}
    </span>
  );
}

/** One turn with Kaya. `work` hears what she is doing while the answer is on its way. */
async function turn(body: object, work: (s: string) => void): Promise<{ reply: string; error: string }> {
  const down = { reply: "", error: "Kaya is not reachable right now." };
  let res: Response;
  try {
    res = await fetch("/api/creator-campaign/chat/stream", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    return down;
  }
  if (!res.ok || !res.body) return down;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", reply = "", error = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buf += dec.decode(chunk.value, { stream: true });
    const parts = buf.split("\n");
    buf = parts.pop() ?? "";
    for (const part of parts) {
      if (!part.trim()) continue;
      let ev: { type?: string; text?: string; line?: string; reply?: string; error?: string };
      try { ev = JSON.parse(part) as typeof ev; } catch { continue; }
      if (ev.type === "thinking" && ev.text) work(ev.text);
      else if (ev.type === "tool.started") work(ev.line || "Working");
      else if (ev.type === "error") error = ev.error || "Kaya could not answer.";
      else if (ev.type === "reply") reply = ev.reply ?? "";
    }
  }
  return { reply: reply.startsWith("[tick:") ? "" : reply.trim(), error };
}
