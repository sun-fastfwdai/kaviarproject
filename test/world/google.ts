/**
 * A small Gmail: mailboxes, threads, history, watch and Pub/Sub notices, answering the same addresses with the same shapes the real API
 * does. Threads have a different id in each mailbox, a reply joins its thread by In-Reply-To, and a dead address answers with a bounce.
 */
type Stored = { id: string; threadId: string; at: number; headers: { name: string; value: string }[]; text: string; labels: string[]; history: number };
type Box = { email: string; history: number; oldest: number; messages: Stored[] };
export type Letter = { from: string; to: string; subject: string; text: string; inReplyTo?: string; headers?: Record<string, string> };
export type Notice = { emailAddress: string; historyId: string };

let ids = 0;
const nextId = (p: string) => `${p}${(++ids).toString(16).padStart(8, "0")}`;
const addr = (v: string) => (v.match(/<([^>]+)>/)?.[1] ?? v).trim().toLowerCase();
const plus = (v: string) => v.replace(/\+[^@]*@/, "@");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export class FakeGmail {
  boxes = new Map<string, Box>();
  dead = new Set<string>();
  /** Mailboxes whose Gmail send answers Mail service not enabled. */
  disabled = new Set<string>();
  /** What Pub/Sub would have pushed, in order. */
  notices: Notice[] = [];
  sends: { from: string; to: string; subject: string; text: string; headers: Record<string, string>; threadId: string; id: string }[] = [];
  /** Fail the next sends with this answer. */
  failSends: { status: number; body: string }[] = [];
  /** Take the message, then drop the connection before answering: what a server cut off mid-send looks like. */
  dropAfterSend = false;
  watches: string[] = [];
  refreshes = 0;
  private clock = 0;

  mailbox(email: string): Box {
    const key = email.toLowerCase();
    let box = this.boxes.get(key);
    if (!box) this.boxes.set(key, box = { email: key, history: 1000, oldest: 0, messages: [] });
    return box;
  }
  token(email: string) { return `ya29.${email.toLowerCase()}`; }
  /** Time that always moves forward, so "who wrote last" is never a tie. */
  private now() { this.clock = Math.max(Date.now(), this.clock + 1); return this.clock; }

  private store(box: Box, l: Letter, id: string, labels: string[], threadId?: string | null): Stored {
    const joined = l.inReplyTo ? box.messages.find((m) => m.headers.some((h) => h.name === "Message-ID" && h.value === l.inReplyTo))?.threadId : null;
    box.history += 1;
    const headers = [{ name: "From", value: l.from }, { name: "To", value: l.to }, { name: "Subject", value: l.subject }, { name: "Message-ID", value: id }, ...Object.entries(l.headers ?? {}).map(([name, value]) => ({ name, value }))];
    if (l.inReplyTo) headers.push({ name: "In-Reply-To", value: l.inReplyTo });
    const m = { id: nextId("m"), threadId: threadId ?? joined ?? nextId("t"), at: this.now(), headers, text: l.text, labels, history: box.history };
    box.messages.push(m);
    if (labels.includes("INBOX")) this.notices.push({ emailAddress: box.email, historyId: String(box.history) });
    return m;
  }

  /** Someone outside writes to one of our mailboxes. */
  receive(l: Letter): { id: string; threadId: string; messageId: string } {
    const box = this.mailbox(plus(addr(l.to))), id = `<${nextId("ext")}@mail.example>`;
    const m = this.store(box, l, id, ["INBOX"]);
    return { id: m.id, threadId: m.threadId, messageId: id };
  }

  /** The creator answers the last email we sent them, from the address they like. */
  answer(creator: string, text: string, opts: { from?: string; subject?: string; headers?: Record<string, string> } = {}) {
    const last = [...this.sends].reverse().find((s) => s.to === creator.toLowerCase());
    if (!last) throw new Error(`nothing was sent to ${creator}`);
    return this.receive({ from: opts.from ?? creator, to: last.from, subject: opts.subject ?? `Re: ${last.subject.replace(/^Re: /, "")}`, text, inReplyTo: last.headers["Message-ID"], headers: opts.headers });
  }

  private send(box: Box, raw: string, threadId?: string | null) {
    const mime = Buffer.from(raw, "base64url").toString("utf8"), cut = mime.indexOf("\r\n\r\n"), headers: Record<string, string> = {};
    for (const line of mime.slice(0, cut).split("\r\n")) { const at = line.indexOf(": "); if (at > 0) headers[line.slice(0, at)] = line.slice(at + 2); }
    const part = mime.slice(cut).match(/Content-Type: text\/plain[^\r]*\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n(?:\r\n)?--/)?.[1] ?? "";
    const text = Buffer.from(part.replace(/\s/g, ""), "base64").toString("utf8"), to = addr(headers.To);
    const { From, To, Subject, "Message-ID": id, "In-Reply-To": inReplyTo, ...rest } = headers;
    const mine = this.store(box, { from: From, to: To, subject: Subject, text, inReplyTo, headers: rest }, id, ["SENT"], threadId);
    this.sends.push({ from: box.email, to, subject: Subject, text, headers, threadId: mine.threadId, id: mine.id });
    const theirs = this.boxes.get(plus(to));
    if (this.dead.has(to)) {
      this.store(box, { from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", to: box.email, subject: "Delivery Status Notification (Failure)", inReplyTo: id, text: `Address not found\n\nYour message wasn't delivered to ${to} because the address couldn't be found, or is unable to receive mail.\n\n550 5.1.1 The email account that you tried to reach does not exist.`,
        headers: { "X-Failed-Recipients": to, "Auto-Submitted": "auto-replied" } }, `<${nextId("dsn")}@mail.example>`, ["INBOX"], mine.threadId);
    } else if (theirs && theirs !== box) this.store(theirs, { from: From, to: To, subject: Subject, text, inReplyTo, headers: rest }, id, ["INBOX"]);
    return { id: mine.id, threadId: mine.threadId };
  }

  private shown(m: Stored) {
    return { id: m.id, threadId: m.threadId, internalDate: String(m.at), labelIds: m.labels, payload: { mimeType: "multipart/alternative", headers: m.headers, parts: [{ mimeType: "text/plain", body: { data: Buffer.from(m.text, "utf8").toString("base64url") } }, { mimeType: "text/html", body: { data: Buffer.from(`<p>${m.text}</p>`).toString("base64url") } }] } };
  }

  async handle(url: URL, init: RequestInit): Promise<Response | null> {
    if (url.hostname === "oauth2.googleapis.com") {
      this.refreshes += 1;
      const who = new URLSearchParams(String(init.body)).get("refresh_token")!.replace(/^1\/\//, "");
      return json({ access_token: this.token(who), expires_in: 3600 });
    }
    if (url.hostname !== "gmail.googleapis.com") return null;
    const who = (new Headers(init.headers).get("authorization") ?? "").replace("Bearer ya29.", ""), box = this.boxes.get(who);
    if (!box) return json({ error: { code: 401, message: "Invalid Credentials" } }, 401);
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    if (path === "/messages/send") {
      if (this.disabled.has(box.email)) return json({ error: { code: 400, message: "Mail service not enabled", errors: [{ message: "Mail service not enabled", domain: "global", reason: "failedPrecondition" }], status: "FAILED_PRECONDITION" } }, 400);
      const fail = this.failSends.shift();
      if (fail) return new Response(fail.body, { status: fail.status });
      const body = JSON.parse(String(init.body)) as { raw: string; threadId?: string }, out = this.send(box, body.raw, body.threadId);
      if (this.dropAfterSend) { this.dropAfterSend = false; throw new TypeError("fetch failed"); }
      return json(out);
    }
    if (path === "/watch") { this.watches.push(box.email); return json({ historyId: String(box.history), expiration: String(Date.now() + 7 * 864e5) }); }
    if (path === "/history") {
      const from = Number(url.searchParams.get("startHistoryId"));
      if (from < box.oldest) return json({ error: { code: 404, message: "Requested entity was not found." } }, 404);
      const added = box.messages.filter((m) => m.history > from);
      return json({ historyId: String(box.history), ...(added.length ? { history: added.map((m) => ({ id: String(m.history), messagesAdded: [{ message: { id: m.id, threadId: m.threadId, labelIds: m.labels } }] })) } : {}) });
    }
    if (path.startsWith("/threads/")) {
      const id = decodeURIComponent(path.slice(9)), found = box.messages.filter((m) => m.threadId === id);
      return found.length ? json({ id, messages: found.map((m) => this.shown(m)) }) : json({ error: { code: 404, message: "Not found" } }, 404);
    }
    if (path === "/messages") {
      const q = url.searchParams.get("q") ?? "", after = Number(q.match(/after:(\d+)/)?.[1] ?? 0) * 1000, to = q.match(/\bto:(\S+)/)?.[1]?.toLowerCase(), rfc = q.match(/rfc822msgid:(\S+)/)?.[1];
      const found = box.messages.filter((m) => m.at >= after && (!/in:sent/.test(q) || m.labels.includes("SENT")) && (!to || addr(m.headers.find((h) => h.name === "To")!.value) === to)
        && (!rfc || m.headers.some((h) => h.name === "Message-ID" && h.value.replace(/[<>]/g, "") === rfc.replace(/[<>]/g, ""))));
      return json({ messages: found.reverse().map((m) => ({ id: m.id, threadId: m.threadId })) });
    }
    return json({ error: { code: 400, message: `the fake Gmail has no ${path}` } }, 400);
  }
}
