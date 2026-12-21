import { NextResponse, type NextRequest } from "next/server";
import { localBaseUrl, localInfraEnabled } from "@/lib/localInfra";
import { appendLocalReply, listLocalThreads } from "@/lib/mail/localGmail";

interface ReplyBody {
  threadId?: string;
  text?: string;
  texts?: string[];
  duplicate?: boolean;
}

function pubSubEnvelope(emailAddress: string, historyId: string): string {
  const note = Buffer.from(JSON.stringify({ emailAddress, historyId })).toString("base64");
  return JSON.stringify({ message: { data: note } });
}

async function notify(emailAddress: string, historyId: string): Promise<number> {
  const secret = process.env.GMAIL_PUSH_SECRET?.trim() ?? "";
  const url = `${localBaseUrl()}/api/mail/gmail-push?token=${encodeURIComponent(secret)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: pubSubEnvelope(emailAddress, historyId),
  });
  return res.status;
}

export async function GET() {
  if (!localInfraEnabled()) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ threads: listLocalThreads() });
}

export async function POST(req: NextRequest) {
  if (!localInfraEnabled()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = (await req.json()) as ReplyBody;
  const texts = Array.isArray(body.texts) ? body.texts.filter((t) => typeof t === "string") : typeof body.text === "string" ? [body.text] : [];
  if (typeof body.threadId !== "string" || !body.threadId || texts.length === 0) {
    return NextResponse.json({ error: "threadId and text (or texts) are required" }, { status: 400 });
  }
  const appended = texts.map((text) => appendLocalReply(body.threadId!, text));
  const last = appended[appended.length - 1];
  const pushes = [await notify(last.mailbox, last.historyId)];
  if (body.duplicate) pushes.push(await notify(last.mailbox, last.historyId));
  return NextResponse.json({
    ok: true,
    threadId: body.threadId,
    mailbox: last.mailbox,
    historyId: last.historyId,
    messageIds: appended.map((a) => a.messageId),
    pushStatus: pushes,
  });
}
