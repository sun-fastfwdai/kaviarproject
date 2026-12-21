import { NextResponse } from "next/server";
import { rejectInternal } from "@/lib/internal-auth";
import {
  composeDraft, exactBatch, exactDraft, internalBoard, internalContext, internalConversation, internalCreator, internalDrafts,
  listReminders, outreachCapacity, outreachNextBatch, patchDraft, patchReminder, scheduleReminder,
} from "@/lib/creators/internal";

export const maxDuration = 300;

function gone(error: string, status = 404) {
  return NextResponse.json({ error }, { status });
}

async function read(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? body as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** The routes Kaya's tools already call. They stage drafts. They do not send, pay, or ship. */
export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const denied = rejectInternal(req);
  if (denied) return denied;
  const path = (await ctx.params).path;
  const url = new URL(req.url);
  const q = url.searchParams;

  if (path[0] === "campaigns" && path[2] === "board" && path.length === 3) {
    const stale = q.get("staleDays");
    const board = await internalBoard(path[1], stale == null ? null : Number(stale));
    return board ? NextResponse.json(board) : gone("Campaign not found");
  }
  if (path[0] === "campaigns" && path[2] === "creators" && path.length === 4) {
    const person = await internalCreator(path[1], decodeURIComponent(path[3]));
    if (!person) return gone("Campaign not found");
    if ("missing" in person) return gone("That creator is not on this campaign.");
    return NextResponse.json(person);
  }
  if (path[0] === "campaigns" && path[2] === "reminders" && path.length === 3) {
    const reminders = await listReminders(path[1], { status: q.get("status") ?? undefined, due: q.get("due") ?? undefined, ciId: q.get("ciId") ?? undefined });
    return reminders ? NextResponse.json(reminders) : gone("Campaign not found");
  }
  if (path[0] === "campaigns" && path[2] === "ops" && path[3] === "outreach" && path[4] === "capacity") {
    const room = await outreachCapacity(path[1]);
    return room ? NextResponse.json(room) : gone("Campaign not found");
  }
  if (path[0] === "inbox" && path[1] === "context") {
    const got = await internalContext(q.get("campaignId") ?? "", q.get("ciId") ?? "");
    if (!got) return gone("Campaign not found");
    if ("missing" in got) return gone("That creator is not on this campaign.");
    return NextResponse.json(got);
  }
  if (path[0] === "inbox" && path[1] === "conversation") {
    const got = await internalConversation(q.get("campaignId") ?? "", q.get("ciId") ?? "");
    if (!got) return gone("Campaign not found");
    if ("missing" in got) return gone("That creator is not on this campaign.");
    return NextResponse.json(got);
  }
  if (path[0] === "inbox" && path[1] === "drafts" && path.length === 2) {
    const drafts = await internalDrafts(q.get("campaignId") ?? "");
    return drafts ? NextResponse.json(drafts) : gone("Campaign not found");
  }
  return gone("Not found");
}

export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const denied = rejectInternal(req);
  if (denied) return denied;
  const path = (await ctx.params).path;
  const body = await read(req);

  if (path[0] === "inbox" && path[1] === "drafts" && path[2] === "compose") {
    const result = await composeDraft({ campaignId: str(body.campaignId), creator: str(body.creator), instruction: str(body.instruction), draftId: str(body.draftId), thread: str(body.thread) });
    return NextResponse.json(result.body, { status: result.status });
  }
  if (path[0] === "inbox" && path[1] === "drafts" && path[2] === "batch") {
    const drafts = Array.isArray(body.drafts) ? body.drafts.filter((d): d is { creator?: string; subject?: string; body?: string; thread?: string } => !!d && typeof d === "object") : [];
    return NextResponse.json(await exactBatch({ campaignId: str(body.campaignId), drafts }));
  }
  if (path[0] === "inbox" && path[1] === "drafts" && path.length === 2) {
    const result = await exactDraft({ campaignId: str(body.campaignId), creator: str(body.creator), subject: str(body.subject), body: str(body.body), thread: str(body.thread) });
    return NextResponse.json(result.body, { status: result.status });
  }
  if (path[0] === "campaigns" && path[2] === "reminders" && path.length === 3) {
    const result = await scheduleReminder(path[1], { ciId: str(body.ciId), kind: str(body.kind), days: typeof body.days === "number" ? body.days : undefined, dueAt: str(body.dueAt), note: str(body.note), createdBy: str(body.createdBy) });
    return NextResponse.json(result.body, { status: result.status });
  }
  if (path[0] === "campaigns" && path[2] === "ops" && path[3] === "outreach" && path[4] === "next-batch") {
    const batch = await outreachNextBatch(path[1]);
    return batch ? NextResponse.json(batch) : gone("Campaign not found");
  }
  return gone("Not found");
}

export async function PATCH(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const denied = rejectInternal(req);
  if (denied) return denied;
  const path = (await ctx.params).path;
  const body = await read(req);
  if (path[0] === "inbox" && path[1] === "drafts" && path.length === 3) {
    const result = await patchDraft(path[2], { campaignId: str(body.campaignId), subject: str(body.subject), body: str(body.body), thread: str(body.thread) });
    return NextResponse.json(result.body, { status: result.status });
  }
  if (path[0] === "campaigns" && path[2] === "reminders" && path.length === 3) {
    const result = await patchReminder(path[1], { id: str(body.id), action: str(body.action) });
    return NextResponse.json(result.body, { status: result.status });
  }
  return gone("Not found");
}
