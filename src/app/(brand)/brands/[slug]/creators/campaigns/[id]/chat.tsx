"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/icon";
import { KaviarMark } from "@/components/logo";

const CHAT = "kv-kaya";

type Line = { role: "user" | "assistant"; text: string };

/**
 * Kaya's window on this campaign. It stays up on every tab.
 * The session is the campaign actor's, the same one a tick writes into.
 */
const visible = (list: Line[]) => list.filter((line) => !line.text.startsWith("[kickoff:") && !line.text.startsWith("[tick:"));
const bubble = { padding: "10px 14px", lineHeight: "20px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;

export function CampaignChat({ campaignId, lines, ask }: { campaignId: string; lines: Line[]; ask: { label: string; href: string } | null }) {
  const [thread, setThread] = useState(() => visible(lines));
  const [seen, setSeen] = useState(lines);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(() => typeof window === "undefined" || localStorage.getItem(CHAT) !== "closed");
  const pane = useRef<HTMLDivElement>(null);

  if (lines !== seen) {
    setSeen(lines);
    setThread(visible(lines));
  }
  const fold = (next: boolean) => { setOpen(next); localStorage.setItem(CHAT, next ? "open" : "closed"); };

  useEffect(() => {
    let stop = false;
    void (async () => {
      const replay = await turn({ kickoff: true, resumeOnly: true, campaignId }, setNote, true);
      if (stop) return;
      if (replay) {
        setThread((cur) => (cur.at(-1)?.text === replay ? cur : [...cur, { role: "assistant", text: replay }]));
        setNote("");
        return;
      }
      const hello = await turn({ kickoff: true, campaignId }, setNote, true);
      if (stop || !hello) return;
      setThread((cur) => [...cur, { role: "assistant", text: hello }]);
      setNote("");
    })();
    return () => { stop = true; };
  }, [campaignId]);

  useEffect(() => {
    const box = pane.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [thread, note]);

  const say = async () => {
    const message = text.trim();
    if (!message || busy) return;
    setText("");
    setThread((cur) => [...cur, { role: "user", text: message }]);
    setBusy(true);
    const reply = await turn({ message, campaignId }, setNote);
    if (reply) setThread((cur) => [...cur, { role: "assistant", text: reply }]);
    setBusy(false);
    setNote("");
  };

  if (!open) {
    return (
      <button type="button" className="btn dark" aria-label="Open chat" onClick={() => fold(true)} style={{ position: "fixed", right: 24, bottom: 24, zIndex: 20, width: 48, height: 48, padding: 0, borderRadius: 14 }}>
        <KaviarMark size={16} color="#fff" />
      </button>
    );
  }

  return (
    <aside className="card col" style={{ width: 380, margin: "16px 16px 16px 0", alignSelf: "stretch", minHeight: 0, flexShrink: 0, overflow: "hidden" }}>
      <div className="row between g8" style={{ padding: "8px 8px 8px 14px", borderBottom: "1px solid var(--line)", flexShrink: 0 }}>
        <span className="sm w5">Kaya</span>
        <button type="button" aria-label="Collapse chat" onClick={() => fold(false)} style={{ width: 32, height: 32, display: "flex", alignItems: "center", justifyContent: "center", color: "#8B8883", background: "transparent" }}>
          <Icon name="chev-r" size={16} />
        </button>
      </div>
      {ask && <div style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)", flexShrink: 0 }}><Link className="btn sm dark" href={ask.href}>{ask.label}</Link></div>}
      <div ref={pane} className="col g10" style={{ padding: 14, overflow: "auto", flex: "1 1 auto", minHeight: 0, background: "var(--tray)" }}>
        {!thread.length && <span className="sm i3">Kaya works this campaign. Ask her what is waiting.</span>}
        {thread.map((line, i) => line.role === "user" ? (
          <div key={i} className="row" style={{ justifyContent: "flex-end" }}>
            <span className="sm" style={{ ...bubble, maxWidth: "82%", borderRadius: "16px 16px 4px 16px", background: "var(--ink)", color: "#fff" }}>{line.text}</span>
          </div>
        ) : (
          <div key={i} className="col g4" style={{ alignItems: "flex-start" }}>
            <span className="xs i3" style={{ paddingLeft: 4 }}>Kaya</span>
            <span className="sm" style={{ ...bubble, maxWidth: "88%", borderRadius: "16px 16px 16px 4px", background: "#fff", color: "var(--ink)", boxShadow: "0 0 0 1px var(--line), 0 4px 14px rgba(18,18,18,.05)" }}>{line.text}</span>
          </div>
        ))}
        {note && <span className="xs i3" style={{ paddingLeft: 4 }}>{note}</span>}
      </div>
      <form className="row g8" style={{ padding: 12, borderTop: "1px solid var(--line)", flexShrink: 0, background: "var(--sheet)" }} onSubmit={(e) => { e.preventDefault(); void say(); }}>
        <label className="input sm fill"><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message Kaya" aria-label="Message Kaya" disabled={busy} /></label>
        <button type="submit" className="btn sm dark" disabled={busy || !text.trim()}>Send</button>
      </form>
    </aside>
  );
}

async function turn(body: object, note: (s: string) => void, quiet = false): Promise<string> {
  let res: Response;
  try {
    res = await fetch("/api/creator-campaign/chat/stream", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    if (!quiet) note("Kaya is not reachable right now.");
    return "";
  }
  if (!res.ok || !res.body) {
    if (!quiet) note("Kaya is not reachable right now.");
    return "";
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", reply = "";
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
      if (ev.type === "thinking" && ev.text) note(ev.text);
      else if (ev.type === "tool.started") note(ev.line || "Working");
      else if (ev.type === "error") note(ev.error || "Kaya could not answer.");
      else if (ev.type === "reply") reply = ev.reply ?? "";
    }
  }
  return reply.startsWith("[tick:") ? "" : reply.trim();
}
