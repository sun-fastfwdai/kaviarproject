import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getCreator } from "@/lib/creators/auth";
import { VIDEO_LINK, nextUpload, recordUpload } from "@/lib/creators/data";
import { storedSize, uploadLink, uploadsDirect } from "@/lib/creators/files";

export const maxDuration = 60;
const MAX = 500 * 1024 * 1024, LOCAL_MAX = 60 * 1024 * 1024;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const Meta = z.object({ sendId: z.string().uuid(), slot: z.number().int().min(-1).max(4), name: z.string().min(1).max(300), mime: z.string().max(120), size: z.number().int().positive().max(MAX) });
const Start = Meta.extend({ step: z.literal("start") }), Done = Meta.extend({ step: z.literal("done"), id: z.string().uuid() });
const Link = z.object({ step: z.literal("link"), sendId: z.string().uuid(), slot: z.number().int().min(-1).max(4), url: z.string().trim().max(1000) });
const where = (sendId: string, id: string) => `creators/${sendId}/${id}`;

/**
 * A creator's video is too big to pass through Kaviar, so it goes in two steps: "start" hands back a one-time link the browser sends
 * the file to, "done" checks it arrived and puts it on the brief. Without storage (local development) the file comes here as the body.
 */
export async function POST(req: NextRequest) {
  const me = await getCreator();
  if (!me) return bad("Sign in again.", 401);

  if (!req.headers.get("content-type")?.includes("application/json")) {
    if (uploadsDirect()) return bad("Send the file to the upload link.");
    const q = req.nextUrl.searchParams, slot = Number(q.get("slot"));
    const p = z.object({ id: z.string().uuid(), sendId: z.string().uuid(), name: z.string().min(1).max(300) }).safeParse({ id: q.get("id"), sendId: q.get("sendId"), name: q.get("name") });
    if (!p.success || !Number.isInteger(slot)) return bad("That upload isn’t valid.");
    const next = await nextUpload(me.id, p.data.sendId, slot);
    if (!next) return bad("This brief isn’t taking uploads.", 403);
    const data = Buffer.from(await req.arrayBuffer());
    if (!data.length) return bad("The file was empty.");
    if (data.length > LOCAL_MAX) return bad("That file is too big.", 413);
    await recordUpload({ id: p.data.id, sendId: p.data.sendId, slot, version: next.version, name: p.data.name, mime: req.headers.get("content-type") || "application/octet-stream", size: data.length, stored: null, data, replace: next.replace?.id ?? null });
    return NextResponse.json({ ok: true });
  }

  const json = await req.json().catch(() => null), start = Start.safeParse(json), done = Done.safeParse(json);
  const link = Link.safeParse(json);
  if (link.success) {
    // A video too big to upload, or already in the creator's Drive/Dropbox: they send the link instead.
    const v = link.data;
    let url: URL;
    try { url = new URL(v.url); } catch { return bad("Paste the full link, starting with https://"); }
    if (url.protocol !== "https:") return bad("Paste the full link, starting with https://");
    const next = await nextUpload(me.id, v.sendId, v.slot);
    if (!next) return bad("This brief isn’t taking uploads.", 403);
    const href = url.toString(), name = `${url.hostname.replace(/^www\./, "")}${url.pathname.length > 1 ? url.pathname.slice(0, 60) : ""}`;
    await recordUpload({ id: randomUUID(), sendId: v.sendId, slot: v.slot, version: next.version, name, mime: VIDEO_LINK, size: href.length, stored: null, data: Buffer.from(href), replace: next.replace?.id ?? null });
    return NextResponse.json({ ok: true });
  }
  if (start.success) {
    const v = start.data;
    if (v.slot >= 0 && !v.mime.startsWith("video/")) return bad("Upload a video file.");
    if (!(await nextUpload(me.id, v.sendId, v.slot))) return bad("This brief isn’t taking uploads.", 403);
    const id = randomUUID();
    if (!uploadsDirect()) return NextResponse.json({ id });
    try { return NextResponse.json({ id, url: await uploadLink(where(v.sendId, id)) }); }
    catch (e) { console.error("creator upload link", (e as Error).message); return bad("The upload couldn’t start. Try again.", 502); }
  }
  if (done.success) {
    const v = done.data, next = await nextUpload(me.id, v.sendId, v.slot);
    if (!next) return bad("This brief isn’t taking uploads.", 403);
    const path = where(v.sendId, v.id), size = await storedSize(path);
    if (!size) return bad("The file didn’t arrive. Try again.");
    await recordUpload({ id: v.id, sendId: v.sendId, slot: v.slot, version: next.version, name: v.name, mime: v.mime || "application/octet-stream", size, stored: path, data: null, replace: next.replace?.id ?? null });
    return NextResponse.json({ ok: true });
  }
  return bad("That upload isn’t valid.");
}
