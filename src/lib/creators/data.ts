import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { readAssets, saveAsset } from "../assets/storage";
import type { Brand } from "../queries/brands";
import { defaultTerms, writeBrief } from "./brief";
import { copyStored } from "./files";
import { inviteLogin } from "./roster";
import { letIn, post, type Posted } from "./email";
import { recordSend } from "./events";
import { toCampaign } from "./parcel";
import { emailReady } from "../mail/resend";
import { onAssignedCampaign } from "./assigned";
import { previewXlsx } from "../brand/sheet-preview";
import { BOARDS, agreementLines, boardFor, stageOf, trackUrl, type Agreement, type BriefBody, type BriefTerms, type Handle, type RefAd, type SendEvent, type SendStatus, type ShipStatus, type Shipping, type Stage, type UploadNote, type UploadStatus } from "./types";

const B = schema.creatorBoards, A = schema.creatorAds, BR = schema.creatorBriefs, S = schema.creatorSends, U = schema.creatorUploads, E = schema.creatorEmails, C = schema.creators;
const now = () => new Date().toISOString();
const KEEP_AD = 30 * 86_400_000; // a saved ad's words are kept 30 days

// ------------------------------------------------------------------ boards and saved ads
export type SavedAd = { id: string; boardId: string | null; ad: RefAd; savedAt: Date; briefId: string | null };
export type Board = { id: string; name: string; ads: SavedAd[] };

async function boardRows(brandId: string) {
  let rows = await db.select({ id: B.id, name: B.name }).from(B).where(eq(B.brandId, brandId)).orderBy(asc(B.position), asc(B.createdAt));
  if (!rows.length) {
    await db.insert(B).values(BOARDS.map((name, position) => ({ brandId, name, position }))).onConflictDoNothing();
    rows = await db.select({ id: B.id, name: B.name }).from(B).where(eq(B.brandId, brandId)).orderBy(asc(B.position), asc(B.createdAt));
  }
  return rows;
}

export async function getBoards(brandId: string): Promise<Board[]> {
  const boards = await boardRows(brandId);
  const ads = await db.select({ id: A.id, boardId: A.boardId, ad: A.ad, savedAt: A.savedAt, adId: A.adId }).from(A).where(eq(A.brandId, brandId)).orderBy(desc(A.savedAt));
  const briefs = await db.select({ id: BR.id, adId: sql<string | null>`${BR.ad}->>'id'` }).from(BR).where(eq(BR.brandId, brandId));
  const list: SavedAd[] = ads.map((a) => {
    // Past 30 days the ad's words are dropped; what kind of ad it was and who ran it stay.
    const old = Date.now() - a.savedAt.getTime() > KEEP_AD && a.ad.source !== "sample";
    return { id: a.id, boardId: a.boardId, savedAt: a.savedAt, briefId: briefs.find((b) => b.adId === a.adId)?.id ?? null, ad: old ? { ...a.ad, text: "", transcript: null, headline: null } : a.ad };
  });
  const first = boards[0]?.id ?? null;
  return boards.map((b) => ({ ...b, ads: list.filter((a) => (a.boardId ?? first) === b.id) }));
}

export async function savedIds(brandId: string): Promise<string[]> {
  return (await db.select({ adId: A.adId }).from(A).where(eq(A.brandId, brandId))).map((r) => r.adId);
}

/** Save an ad for the brand, on the board that fits what kind of ad it is. */
export async function saveAd(brandId: string, memberId: string, ad: RefAd): Promise<{ board: string }> {
  const boards = await boardRows(brandId), name = boardFor(ad.kinds), board = boards.find((b) => b.name === name) ?? boards[0];
  await db.insert(A).values({ brandId, boardId: board?.id ?? null, adId: ad.id, ad, savedBy: memberId }).onConflictDoUpdate({ target: [A.brandId, A.adId], set: { ad, savedAt: new Date() } });
  return { board: board?.name ?? name };
}
/** Put a saved ad on another of the brand's boards. A board that isn't this brand's changes nothing. */
export async function moveAd(brandId: string, id: string, boardId: string): Promise<boolean> {
  const [b] = await db.select({ id: B.id }).from(B).where(and(eq(B.brandId, brandId), eq(B.id, boardId))).limit(1);
  if (!b) return false;
  await db.update(A).set({ boardId }).where(and(eq(A.brandId, brandId), eq(A.id, id)));
  return true;
}
export const removeAd = (brandId: string, id: string) => db.delete(A).where(and(eq(A.brandId, brandId), eq(A.id, id)));
export async function addBoard(brandId: string, name: string) {
  const n = (await boardRows(brandId)).length;
  await db.insert(B).values({ brandId, name, position: n }).onConflictDoNothing();
}
export async function removeBoard(brandId: string, id: string) {
  const boards = await boardRows(brandId);
  if (boards.length <= 1) return;
  const other = boards.find((b) => b.id !== id)!;
  await db.update(A).set({ boardId: other.id }).where(and(eq(A.brandId, brandId), eq(A.boardId, id)));
  await db.delete(B).where(and(eq(B.brandId, brandId), eq(B.id, id)));
}

// ------------------------------------------------------------------ briefs
export type BriefRow = { id: string; title: string; product: string | null; ad: RefAd | null; stage: Stage; creators: number; working: number; review: number; approved: number; due: string | null; fee: number | null; ready: boolean; updatedAt: Date };
export type CampaignProduct = { name: string; image: string | null };

const sheetNames = new Map<string, string[]>();

function namesInSheet(file: Buffer): string[] {
  const book = previewXlsx(file);
  if (!book) return [];
  const names: string[] = [];
  for (const sheet of book.sheets) {
    const header = sheet.rows.findIndex((row) => row.some((cell) => /product\s*name/i.test(cell)));
    if (header < 0) continue;
    const col = sheet.rows[header].findIndex((cell) => /product\s*name/i.test(cell));
    for (const row of sheet.rows.slice(header + 1)) {
      const name = row[col]?.trim();
      if (name) names.push(name);
    }
  }
  return names;
}

/** Product names from a line sheet kept in Docs, when the catalog itself is empty. */
async function namesFromDocs(brandId: string): Promise<string[]> {
  const Assets = schema.brandAssets;
  const docs = await db.select({ id: Assets.id }).from(Assets).where(and(eq(Assets.brandId, brandId), eq(Assets.kind, "doc"), sql`lower(${Assets.name}) like '%.xlsx'`)).orderBy(desc(Assets.createdAt)).limit(1);
  const names: string[] = [];
  for (const doc of docs) {
    const cached = sheetNames.get(doc.id);
    if (cached) { names.push(...cached); continue; }
    // A Doc's bytes are kept in storage, not on its row, so the row alone reads as an empty file.
    const [file] = await readAssets(eq(Assets.id, doc.id), 1).catch(() => []);
    if (!file) continue;
    const found = namesInSheet(file.data);
    sheetNames.set(doc.id, found);
    names.push(...found);
  }
  return names;
}

/** Products a campaign can promote: the Shopify catalog, the line sheet, Docs, then names already on a campaign. */
export async function campaignProducts(brandId: string): Promise<CampaignProduct[]> {
  const [shop, sheet, retail, named, docs] = await Promise.all([
    db.execute(sql`select title as name, image_url as image from shop_products where brand_id = ${brandId} and coalesce(status, 'ACTIVE') <> 'ARCHIVED' order by title limit 80`),
    db.execute(sql`select name, image from brand_products where brand_id = ${brandId} order by name limit 80`),
    db.execute(sql`select name, image from online_retail_products where brand_id = ${brandId} order by position limit 80`),
    db.execute(sql`select distinct trim(both from kb.product_info->>'name') as name from campaign_briefs kb join campaigns c on c.id = kb.campaign_id where c.brand_id = ${brandId} and coalesce(kb.product_info->>'name', '') <> ''
      union select distinct trim(both from n) as name from campaign_briefs kb join campaigns c on c.id = kb.campaign_id cross join lateral jsonb_array_elements_text(coalesce(kb.product_info->'names', '[]'::jsonb)) n where c.brand_id = ${brandId}`),
    namesFromDocs(brandId),
  ]);
  const rows = [
    ...(shop.rows as { name: string; image: string | null }[]),
    ...(sheet.rows as { name: string; image: string | null }[]),
    ...(retail.rows as { name: string; image: string | null }[]),
    ...docs.map((name) => ({ name, image: null })),
    ...(named.rows as { name: string }[]).map((row) => ({ name: row.name, image: null })),
  ];
  const seen = new Set<string>();
  const out: CampaignProduct[] = [];
  for (const row of rows) {
    const name = row.name?.trim();
    const key = name?.toLowerCase();
    if (!name || !key || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, image: row.image || null });
    if (out.length >= 80) break;
  }
  return out;
}

export async function listBriefs(brandId: string): Promise<BriefRow[]> {
  const rows = await db.select().from(BR).where(eq(BR.brandId, brandId)).orderBy(desc(BR.updatedAt));
  if (!rows.length) return [];
  const sends = await db.select({ briefId: S.briefId, status: S.status }).from(S).innerJoin(C, eq(C.id, S.creatorId)).where(and(inArray(S.briefId, rows.map((r) => r.id)), eq(C.isSample, false)));
  const WORKING = new Set(["accepted", "changes", "submitted", "approved"]);
  return rows.map((r) => {
    const st = sends.filter((s) => s.briefId === r.id).map((s) => s.status);
    const shots = r.body.shots.some((s) => s.see.trim() || s.say.trim());
    const hooks = r.body.hooks.some((h) => h.trim());
    return { id: r.id, title: r.title, product: r.body.product?.name ?? null, ad: r.ad ?? null, stage: stageOf(st), creators: st.length, working: st.filter((s) => WORKING.has(s)).length, review: st.filter((s) => s === "submitted").length, approved: st.filter((s) => s === "approved").length, due: r.terms.due, fee: r.terms.fee, ready: Boolean(r.ad) && shots && hooks, updatedAt: r.updatedAt };
  });
}

export async function createBrief(brand: Brand, memberId: string, ad: RefAd, product?: string | null): Promise<string> {
  const w = await writeBrief(brand, ad, product);
  const [row] = await db.insert(BR).values({ brandId: brand.id, title: w.title, ad, body: w.body, terms: defaultTerms("USD"), createdBy: memberId }).returning({ id: BR.id });
  return row.id;
}

export type UploadView = { id: string; slot: number; version: number; name: string; mime: string; size: number; note: string | null; status: UploadStatus; notes: UploadNote[]; createdAt: Date };
export type SendView = {
  id: string; status: SendStatus; fee: number | null; events: SendEvent[]; createdAt: Date;
  creator: { id: string; name: string; email: string; sample: boolean; handles: Handle[]; country: string | null; address: string | null };
  shipping: Shipping | null; agreement: Agreement | null;
  uploads: UploadView[]; // the newest version of each deliverable
  emails: { id: string; kind: string; subject: string; body: string; status: string; at: Date }[];
};
export type BriefView = { id: string; title: string; ad: RefAd | null; body: BriefBody; terms: BriefTerms; stage: Stage; sends: SendView[]; updatedAt: Date };

const upCols = { id: U.id, sendId: U.sendId, slot: U.slot, version: U.version, name: U.name, mime: U.mime, size: U.size, note: U.note, status: U.status, notes: U.notes, createdAt: U.createdAt };
/** The newest version of each deliverable, per send. */
async function latestUploads(sendIds: string[]) {
  if (!sendIds.length) return [];
  const rows = await db.select(upCols).from(U).where(inArray(U.sendId, sendIds)).orderBy(asc(U.slot), desc(U.version));
  const seen = new Set<string>();
  return rows.filter((r) => { const k = `${r.sendId}:${r.slot}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

export async function getBrief(brandId: string, id: string): Promise<BriefView | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [r] = await db.select().from(BR).where(and(eq(BR.brandId, brandId), eq(BR.id, id))).limit(1);
  if (!r) return null;
  const sends = await db.select({ id: S.id, status: S.status, fee: S.fee, events: S.events, createdAt: S.createdAt, shipping: S.shipping, agreement: S.agreement, cid: C.id, name: C.name, email: C.email, sample: C.isSample, handles: C.handles, country: C.country, address: C.address })
    .from(S).innerJoin(C, eq(C.id, S.creatorId)).where(and(eq(S.briefId, id), eq(C.isSample, false))).orderBy(asc(S.createdAt));
  const ids = sends.map((s) => s.id);
  const [ups, mails] = await Promise.all([latestUploads(ids), ids.length ? db.select({ id: E.id, sendId: E.sendId, kind: E.kind, subject: E.subject, body: E.body, status: E.status, at: E.createdAt }).from(E).where(inArray(E.sendId, ids)).orderBy(asc(E.createdAt)) : []]);
  return {
    id: r.id, title: r.title, ad: r.ad ?? null, body: r.body, terms: r.terms, updatedAt: r.updatedAt, stage: stageOf(sends.map((s) => s.status)),
    sends: sends.map((s) => ({
      id: s.id, status: s.status, fee: s.fee, events: s.events, createdAt: s.createdAt, creator: { id: s.cid, name: s.name, email: s.email, sample: s.sample, handles: s.handles, country: s.country, address: s.address }, shipping: s.shipping ?? null, agreement: s.agreement ?? null,
      uploads: ups.filter((u) => u.sendId === s.id), emails: mails.filter((m) => m.sendId === s.id),
    })),
  };
}

/** What a creator reads in a brief, in a fixed order, so two versions compare by what changed for them and not by key order. */
const seen = (title: string, b: BriefBody, t: BriefTerms) => JSON.stringify([
  title, b.product?.name ?? null, b.goal, b.angle, b.hooks, b.shots.map((x) => [x.scene, x.see, x.say, x.text, x.seconds]), b.dos, b.donts,
  b.deliverables.map((d) => [d.label, d.seconds, d.ratio]), b.raw, b.caption, t.fee, t.currency, t.due, t.usage, t.usageDays, t.ships,
]);

/** Save the brief. Creators already on it hear that it changed: one email at most every six hours each, and only when what they read changed. */
export async function updateBrief(brandId: string, id: string, v: { title: string; body: BriefBody; terms: BriefTerms }): Promise<number> {
  const [old] = await db.select({ title: BR.title, body: BR.body, terms: BR.terms, brand: schema.brands.name }).from(BR)
    .innerJoin(schema.brands, eq(schema.brands.id, BR.brandId)).where(and(eq(BR.brandId, brandId), eq(BR.id, id))).limit(1);
  await db.update(BR).set({ title: v.title, body: v.body, terms: v.terms, updatedAt: new Date() }).where(and(eq(BR.brandId, brandId), eq(BR.id, id)));
  if (!old || seen(old.title, old.body, old.terms) === seen(v.title, v.body, v.terms)) return 0;
  const sends = await db.select({ id: S.id, events: S.events, cid: C.id, name: C.name, email: C.email }).from(S).innerJoin(C, eq(C.id, S.creatorId))
    .where(and(eq(S.briefId, id), inArray(S.status, ["sent", "opened", "accepted", "changes"]), eq(C.isSample, false)));
  const lately = (events: SendEvent[]) => events.some((e) => e.kind === "updated" && Date.now() - Date.parse(e.at) < 6 * 3_600_000);
  const what = [
    old.terms.due !== v.terms.due && v.terms.due ? `New due date: ${dateLong(v.terms.due)}` : "",
    JSON.stringify(old.body.deliverables.map((d) => [d.label, d.seconds, d.ratio])) !== JSON.stringify(v.body.deliverables.map((d) => [d.label, d.seconds, d.ratio]))
      ? `What to send: ${v.body.deliverables.map((d) => `${d.label} (${d.seconds}s, ${d.ratio})`).join(", ")}` : "",
  ].filter(Boolean);
  let told = 0;
  for (const s of sends) {
    if (lately(s.events)) continue;
    await post({
      creatorId: s.cid, sendId: s.id, kind: "updated", to: s.email, subject: `Brief updated: ${v.title}`, button: "Open the brief",
      lines: [`Hi ${s.name.split(" ")[0]},`, `${old.brand} updated “${v.title}”.`, ...what, "Open the brief to see the latest version."],
    });
    await db.update(S).set({ events: [...s.events, { at: now(), kind: "updated" }], updatedAt: new Date() }).where(eq(S.id, s.id));
    told += 1;
  }
  return told;
}
export const deleteBrief = (brandId: string, id: string) => db.delete(BR).where(and(eq(BR.brandId, brandId), eq(BR.id, id)));

const money = (v: number | null, cur: string) => (v == null ? "to be agreed" : new Intl.NumberFormat("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(v));
const dateLong = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" }) : "to be agreed");

/**
 * Send a brief to creators. Each gets a row on the brief, a sign-in if they have none, and the invite email — written and kept, and
 * shown to the team; it leaves Kaviar once email sending is connected. Returns each creator's one-time password, shown once.
 */
export type Sent = { name: string; email: string; password: string | null; sample: boolean; again: boolean; mail: Posted };
/**
 * Put creators on a brief and email each one. With email connected the invite carries a link to their sign-in, where a one-time code
 * is emailed to them; without it, the email is kept on the brief and the team gets a one-time password to pass on by hand.
 */
export async function sendBrief(brand: Pick<Brand, "id" | "name">, briefId: string, creatorIds: string[], quiet = false): Promise<Sent[]> {
  const [brief] = await db.select().from(BR).where(and(eq(BR.brandId, brand.id), eq(BR.id, briefId))).limit(1);
  if (!brief || !creatorIds.length) return [];
  const people = await db.select({ id: C.id, name: C.name, email: C.email, sample: C.isSample }).from(C).where(inArray(C.id, creatorIds));
  const out: Sent[] = [];
  const gifted = brief.terms.ships && !brief.terms.fee; // product only: never call it paid
  await letIn(people.map((p) => p.id)); // the team chose them: their code has to let them in
  for (const p of people) {
    if (p.sample) continue;
    const [made] = await db.insert(S).values({ briefId, creatorId: p.id, status: "sent", fee: brief.terms.fee, events: [{ at: now(), kind: "sent" }] }).onConflictDoNothing().returning({ id: S.id });
    if (!made) { out.push({ name: p.name, email: p.email, password: null, sample: p.sample, again: true, mail: "held" }); continue; }
    await recordSend(made.id, "guideline_sent");
    if (quiet) { out.push({ name: p.name, email: p.email, password: null, sample: p.sample, again: false, mail: "held" }); continue; } // another email already tells them
    const password = p.sample || emailReady() ? null : await inviteLogin(p.id);
    const mail = await post({
      creatorId: p.id, sendId: made.id, kind: "invite", to: p.email, subject: `${brand.name} has a ${gifted ? "gifted" : "paid"} brief for you: ${brief.title}`, button: "Open the brief",
      lines: [`Hi ${p.name.split(" ")[0]},`, `${brand.name} would like you to film “${brief.title}”${brief.body.product ? ` with ${brief.body.product.name}` : ""}.`,
        gifted ? `What you get: ${brief.body.product?.name ?? "the product"}, free. No fee.` : `Fee: ${money(brief.terms.fee, brief.terms.currency)}`, `Due: ${dateLong(brief.terms.due)}`, `What to send: ${brief.body.deliverables.map((d) => `${d.label} (${d.seconds}s, ${d.ratio})`).join(", ")}`,
        `Sign in with ${p.email}. We email you a code, so there is no password to remember.`],
    });
    out.push({ name: p.name, email: p.email, password, sample: p.sample, again: false, mail });
  }
  await db.update(BR).set({ updatedAt: new Date() }).where(eq(BR.id, briefId));
  return out;
}

export async function remind(brandId: string, sendId: string): Promise<boolean> {
  const [s] = await db.select({ id: S.id, events: S.events, cid: C.id, name: C.name, email: C.email, title: BR.title, due: sql<string | null>`${BR.terms}->>'due'` }).from(S).innerJoin(BR, eq(BR.id, S.briefId)).innerJoin(C, eq(C.id, S.creatorId)).where(and(eq(S.id, sendId), eq(BR.brandId, brandId))).limit(1);
  if (!s) return false;
  await post({ creatorId: s.cid, sendId, kind: "reminder", to: s.email, subject: `Reminder: ${s.title}`, button: "Open the brief", lines: [`Hi ${s.name.split(" ")[0]},`, `A quick reminder about “${s.title}”. It is due ${dateLong(s.due)}.`] });
  await db.update(S).set({ events: [...s.events, { at: now(), kind: "reminder" }], updatedAt: new Date() }).where(eq(S.id, sendId));
  return true;
}

/**
 * Where a creator's product is. The first time it is marked shipped the creator is emailed the carrier and the tracking number;
 * from then on they follow it on their brief.
 */
export async function setShipping(brand: Brand, sendId: string, v: { status: ShipStatus; carrier: string | null; tracking: string | null }): Promise<boolean> {
  const [s] = await db.select({ id: S.id, events: S.events, shipping: S.shipping, cid: C.id, name: C.name, email: C.email, title: BR.title }).from(S).innerJoin(BR, eq(BR.id, S.briefId)).innerJoin(C, eq(C.id, S.creatorId)).where(and(eq(S.id, sendId), eq(BR.brandId, brand.id))).limit(1);
  if (!s) return false;
  const was = s.shipping?.status ?? "preparing", sent = v.status !== "preparing";
  const next: Shipping = {
    status: v.status, carrier: v.carrier?.trim() || null, tracking: v.tracking?.trim().slice(0, 60) || null,
    shippedAt: sent ? s.shipping?.shippedAt ?? now() : null, deliveredAt: v.status === "delivered" ? s.shipping?.deliveredAt ?? now() : null,
  };
  const events = [...s.events];
  if (sent && was === "preparing") events.push({ at: now(), kind: "shipped", note: [next.carrier, next.tracking].filter(Boolean).join(" ") || undefined });
  if (v.status === "delivered" && was !== "delivered") events.push({ at: now(), kind: "delivered" });
  await db.update(S).set({ shipping: next, events, updatedAt: new Date() }).where(eq(S.id, sendId));
  await toCampaign(sendId);
  if (v.status === "shipped" && was === "preparing") {
    const link = trackUrl(next.carrier, next.tracking);
    await post({ creatorId: s.cid, sendId, kind: "shipped", to: s.email, subject: `Your product is on its way: ${s.title}`, button: "See the brief",
      lines: [`Hi ${s.name.split(" ")[0]},`, `${brand.name} sent your product for “${s.title}”.`, ...(next.tracking ? [`${next.carrier ? `${next.carrier} · ` : ""}Tracking number: ${next.tracking}`] : []), ...(link ? [`Track it: ${link}`] : [])] });
  }
  return true;
}

// ------------------------------------------------------------------ content to review
export type ContentRow = UploadView & { sendId: string; sendStatus: SendStatus; briefId: string; brief: string; deliverable: string; creator: string; sample: boolean };
export async function listContent(brandId: string): Promise<ContentRow[]> {
  const sends = await db.select({ id: S.id, status: S.status, briefId: BR.id, brief: BR.title, body: BR.body, creator: C.name, sample: C.isSample }).from(S).innerJoin(BR, eq(BR.id, S.briefId)).innerJoin(C, eq(C.id, S.creatorId))
    .where(and(eq(BR.brandId, brandId), inArray(S.status, ["submitted", "changes", "approved"]), eq(C.isSample, false)));
  const ups = await latestUploads(sends.map((s) => s.id));
  return ups.map((u) => { const s = sends.find((x) => x.id === u.sendId)!; return { ...u, sendStatus: s.status, briefId: s.briefId, brief: s.brief, deliverable: u.slot < 0 ? "Raw footage" : s.body.deliverables[u.slot]?.label ?? `Video ${u.slot + 1}`, creator: s.creator, sample: s.sample }; })
    .sort((a, b) => (a.status === "review" ? 0 : 1) - (b.status === "review" ? 0 : 1) || b.createdAt.getTime() - a.createdAt.getTime());
}
export async function reviewCount(brandId: string): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(S).innerJoin(BR, eq(BR.id, S.briefId)).innerJoin(C, eq(C.id, S.creatorId)).where(and(eq(BR.brandId, brandId), eq(S.status, "submitted"), eq(C.isSample, false)));
  return r?.n ?? 0;
}

/** Approve a video, or ask for changes with notes. When every deliverable on a send is approved, the send is approved. */
export async function reviewUpload(brand: Brand, member: { id: string; name: string }, uploadId: string, v: { approve: true } | { approve: false; notes: { t: number | null; text: string }[] }): Promise<{ done: "approved" | "changes"; assetId?: string } | null> {
  const [u] = await db.select({ id: U.id, sendId: U.sendId, slot: U.slot, name: U.name, mime: U.mime, size: U.size, stored: U.stored, notes: U.notes, events: S.events, body: BR.body, title: BR.title, cid: C.id, cname: C.name, email: C.email })
    .from(U).innerJoin(S, eq(S.id, U.sendId)).innerJoin(BR, eq(BR.id, S.briefId)).innerJoin(C, eq(C.id, S.creatorId)).where(and(eq(U.id, uploadId), eq(BR.brandId, brand.id))).limit(1);
  if (!u) return null;
  if (!v.approve) {
    const notes: UploadNote[] = [...u.notes, ...v.notes.filter((n) => n.text.trim()).map((n) => ({ at: now(), t: n.t, text: n.text.trim().slice(0, 500), by: member.name }))];
    await db.update(U).set({ status: "changes", notes, reviewedAt: new Date() }).where(eq(U.id, uploadId));
    await db.update(S).set({ status: "changes", events: [...u.events, { at: now(), kind: "changes", note: `${v.notes.length} note${v.notes.length === 1 ? "" : "s"}` }], updatedAt: new Date() }).where(eq(S.id, u.sendId));
    await post({ creatorId: u.cid, sendId: u.sendId, kind: "changes", to: u.email, subject: `Changes asked: ${u.title}`, button: "See the notes", lines: [`Hi ${u.cname.split(" ")[0]},`, `${brand.name} asked for changes to “${u.title}”:`, ...v.notes.filter((n) => n.text.trim()).map((n) => `• ${n.t != null ? `${Math.floor(n.t / 60)}:${String(Math.floor(n.t % 60)).padStart(2, "0")} ` : ""}${n.text.trim()}`)] });
    return { done: "changes" };
  }
  // The approved video becomes one of the brand's own files (a second copy: the creator's upload stays as it was sent).
  let assetId: string | undefined;
  try {
    if (u.mime === VIDEO_LINK) {
      // A link the creator sent: there are no bytes to keep, the brand opens it where it is.
    } else if (u.stored) {
      const id = randomUUID(), path = `${brand.id}/${id}`;
      if (await copyStored(u.stored, path)) { await db.insert(schema.brandAssets).values({ id, brandId: brand.id, kind: "video", name: `${u.cname} — ${u.title}`, mime: u.mime, size: u.size, data: Buffer.alloc(0), meta: { stored: path, from: "creator" }, createdBy: member.id }); assetId = id; }
    } else {
      const [raw] = await db.select({ data: U.data }).from(U).where(eq(U.id, uploadId)).limit(1);
      if (raw?.data?.length) assetId = (await saveAsset({ brandId: brand.id, kind: "video", name: `${u.cname} — ${u.title}`, mime: u.mime, size: u.size, data: Buffer.from(raw.data), meta: { from: "creator" }, createdBy: member.id }))[0]?.id;
    }
  } catch (e) { console.error("creator upload → brand file", (e as Error).message.slice(0, 160)); }
  await db.update(U).set({ status: "approved", reviewedAt: new Date(), ...(assetId ? { assetId } : {}) }).where(eq(U.id, uploadId));
  const latest = await latestUploads([u.sendId]);
  const all = u.body.deliverables.every((_, i) => latest.find((x) => x.slot === i)?.status === "approved");
  if (all) {
    await db.update(S).set({ status: "approved", events: [...u.events, { at: now(), kind: "approved" }], updatedAt: new Date() }).where(eq(S.id, u.sendId));
    await post({ creatorId: u.cid, sendId: u.sendId, kind: "approved", to: u.email, subject: `Approved: ${u.title}`, lines: [`Hi ${u.cname.split(" ")[0]},`, `${brand.name} approved your video for “${u.title}”. Thank you.`] });
  }
  return { done: "approved", assetId };
}

// ------------------------------------------------------------------ the creator's side
export type MyBrief = { sendId: string; title: string; brand: string; product: string | null; status: SendStatus; fee: number | null; currency: string; due: string | null; tone: string | null; image: string | null; hook: string | null; at: Date; shipping: ShipStatus | null };
/** Where the product is for a creator who has accepted a brief that ships one; null when nothing is sent. */
const shipOf = (ships: boolean, status: SendStatus, shipping: Shipping | null): ShipStatus | null => (!ships || status === "sent" || status === "opened" || status === "declined" ? null : shipping?.status ?? "preparing");
export async function myBriefs(creatorId: string): Promise<MyBrief[]> {
  const rows = await db.select({ sendId: S.id, title: BR.title, brand: schema.brands.name, body: BR.body, terms: BR.terms, ad: BR.ad, status: S.status, fee: S.fee, at: S.createdAt, shipping: S.shipping })
    .from(S).innerJoin(BR, eq(BR.id, S.briefId)).innerJoin(schema.brands, eq(schema.brands.id, BR.brandId)).where(eq(S.creatorId, creatorId)).orderBy(desc(S.createdAt));
  return rows.map((r) => ({ sendId: r.sendId, title: r.title, brand: r.brand, product: r.body.product?.name ?? null, status: r.status, fee: r.fee ?? r.terms.fee, currency: r.terms.currency, due: r.terms.due, tone: r.ad?.tone ?? null, image: r.ad?.image ?? null, hook: r.body.hooks[0] || null, at: r.at, shipping: shipOf(r.terms.ships, r.status, r.shipping ?? null) }));
}

/** What a creator sees of the ad the brief is modelled on: the video and what it says — never who ran it. */
export type CreatorRef = { format: RefAd["format"]; image: string | null; video: string | null; transcript: string | null; hook: string | null; tone: string | null; kinds: string[] };
export type MySend = {
  sendId: string; status: SendStatus; fee: number | null; title: string; brand: string; brandId: string; body: BriefBody; terms: BriefTerms; ref: CreatorRef | null; uploads: UploadView[]; events: SendEvent[];
  shipping: Shipping | null; // null when no product is sent, or not yet accepted
  agreement: Agreement | null; address: string | null;
  post: { url: string | null; can: boolean }; // the live post on their own account; `can` is false without a campaign row
};
export async function mySend(creatorId: string, sendId: string, opened = false): Promise<MySend | null> {
  if (!/^[0-9a-f-]{36}$/i.test(sendId) || !(await onAssignedCampaign(creatorId, sendId))) return null;
  const [r] = await db.select({ sendId: S.id, status: S.status, fee: S.fee, events: S.events, shipping: S.shipping, agreement: S.agreement, address: C.address, title: BR.title, body: BR.body, terms: BR.terms, ad: BR.ad, brand: schema.brands.name, brandId: schema.brands.id })
    .from(S).innerJoin(BR, eq(BR.id, S.briefId)).innerJoin(schema.brands, eq(schema.brands.id, BR.brandId)).innerJoin(C, eq(C.id, S.creatorId)).where(and(eq(S.id, sendId), eq(S.creatorId, creatorId))).limit(1);
  if (!r) return null;
  let status = r.status, events = r.events;
  if (opened && status === "sent") {
    status = "opened"; events = [...events, { at: now(), kind: "opened" }];
    await db.update(S).set({ status, events, updatedAt: new Date() }).where(eq(S.id, sendId));
  }
  if (opened) await recordSend(sendId, "guideline_read");
  const a = r.ad;
  return {
    sendId: r.sendId, status, fee: r.fee ?? r.terms.fee, title: r.title, brand: r.brand, brandId: r.brandId, body: r.body, terms: r.terms, events,
    ref: a ? { format: a.format, image: a.image, video: a.video, transcript: a.transcript, hook: a.hook, tone: a.tone ?? null, kinds: a.kinds } : null,
    uploads: await latestUploads([sendId]), agreement: r.agreement ?? null, address: r.address,
    post: await import("./my-post").then((m) => m.myPost(creatorId, sendId)).catch(() => ({ url: null, can: false })),
    shipping: shipOf(r.terms.ships, status, r.shipping ?? null) ? r.shipping ?? { status: "preparing", carrier: null, tracking: null, shippedAt: null, deliveredAt: null } : null,
  };
}

export async function decline(creatorId: string, sendId: string): Promise<boolean> {
  if (!(await onAssignedCampaign(creatorId, sendId))) return false;
  const [s] = await db.select({ status: S.status, events: S.events }).from(S).where(and(eq(S.id, sendId), eq(S.creatorId, creatorId))).limit(1);
  if (!s || !["sent", "opened"].includes(s.status)) return false;
  await db.update(S).set({ status: "declined", events: [...s.events, { at: now(), kind: "declined" }], updatedAt: new Date() }).where(eq(S.id, sendId));
  return true;
}

/**
 * Accepting a brief is signing its agreement: the terms as they stand are kept on the brief with the creator's typed name and the
 * time. Someone who accepted before agreements existed signs the same way, without changing where they are.
 */
export async function sign(creatorId: string, sendId: string, name: string, ip: string | null): Promise<boolean> {
  if (!(await onAssignedCampaign(creatorId, sendId))) return false;
  const [s] = await db.select({ status: S.status, events: S.events, fee: S.fee, agreement: S.agreement, title: BR.title, body: BR.body, terms: BR.terms, brand: schema.brands.name })
    .from(S).innerJoin(BR, eq(BR.id, S.briefId)).innerJoin(schema.brands, eq(schema.brands.id, BR.brandId)).where(and(eq(S.id, sendId), eq(S.creatorId, creatorId))).limit(1);
  if (!s || s.agreement || s.status === "declined") return false;
  const agreement: Agreement = { name: name.trim().slice(0, 80), at: now(), lines: agreementLines(s.brand, s.title, s.body, s.terms, s.fee ?? s.terms.fee), ip };
  const fresh = s.status === "sent" || s.status === "opened";
  await db.update(S).set({ agreement, ...(fresh ? { status: "accepted" as const } : {}), events: [...s.events, { at: now(), kind: fresh ? "accepted" : "signed" }], updatedAt: new Date() }).where(eq(S.id, sendId));
  return true;
}

/** The creator says the product arrived. */
export async function received(creatorId: string, sendId: string): Promise<boolean> {
  if (!(await onAssignedCampaign(creatorId, sendId))) return false;
  const [s] = await db.select({ events: S.events, shipping: S.shipping }).from(S).where(and(eq(S.id, sendId), eq(S.creatorId, creatorId))).limit(1);
  if (!s || s.shipping?.status !== "shipped") return false;
  await db.update(S).set({ shipping: { ...s.shipping, status: "delivered", deliveredAt: now() }, events: [...s.events, { at: now(), kind: "delivered", note: "Creator has it" }], updatedAt: new Date() }).where(eq(S.id, sendId));
  await toCampaign(sendId);
  return true;
}

/** Where a new file for a deliverable goes, and which version it is. A file not yet reviewed is replaced; one with changes asked gets a new version. */
export async function nextUpload(creatorId: string, sendId: string, slot: number): Promise<{ version: number; replace: { id: string; stored: string | null } | null; briefId: string } | null> {
  if (!(await onAssignedCampaign(creatorId, sendId))) return null;
  const [s] = await db.select({ status: S.status, briefId: S.briefId, body: BR.body }).from(S).innerJoin(BR, eq(BR.id, S.briefId)).where(and(eq(S.id, sendId), eq(S.creatorId, creatorId))).limit(1);
  if (!s || !["accepted", "changes"].includes(s.status)) return null;
  if (slot < -1 || slot >= s.body.deliverables.length || (slot === -1 && !s.body.raw)) return null;
  const [last] = await db.select({ id: U.id, version: U.version, status: U.status, stored: U.stored }).from(U).where(and(eq(U.sendId, sendId), eq(U.slot, slot))).orderBy(desc(U.version)).limit(1);
  if (!last) return { version: 1, replace: null, briefId: s.briefId };
  if (last.status === "approved") return null;
  return last.status === "review" ? { version: last.version, replace: { id: last.id, stored: last.stored }, briefId: s.briefId } : { version: last.version + 1, replace: null, briefId: s.briefId };
}

/** A video sent as a link (Drive, Dropbox, WeTransfer…). The link is kept as the upload's bytes, so nothing new is stored. */
export const VIDEO_LINK = "text/uri-list";

export async function recordUpload(v: { id: string; sendId: string; slot: number; version: number; name: string; mime: string; size: number; stored: string | null; data: Buffer | null; replace: string | null }) {
  if (v.replace) await db.delete(U).where(eq(U.id, v.replace));
  await db.insert(U).values({ id: v.id, sendId: v.sendId, slot: v.slot, version: v.version, name: v.name.slice(0, 200), mime: v.mime, size: v.size, stored: v.stored, data: v.data, status: "review" });
}

/** The creator sends what they uploaded for review: every deliverable must have a file that isn't waiting on changes. */
export async function submit(creatorId: string, sendId: string, note: string): Promise<{ ok: true } | { error: string }> {
  if (!(await onAssignedCampaign(creatorId, sendId))) return { error: "This brief isn’t on a campaign assigned to you." };
  const [s] = await db.select({ status: S.status, events: S.events, body: BR.body }).from(S).innerJoin(BR, eq(BR.id, S.briefId)).where(and(eq(S.id, sendId), eq(S.creatorId, creatorId))).limit(1);
  if (!s || !["accepted", "changes"].includes(s.status)) return { error: "This brief can’t be submitted right now." };
  const ups = await latestUploads([sendId]);
  const missing = s.body.deliverables.find((_, i) => { const u = ups.find((x) => x.slot === i); return !u || u.status === "changes"; });
  if (missing) return { error: `Upload ${missing.label.toLowerCase()} first.` };
  const again = s.events.some((e) => e.kind === "submitted");
  if (note.trim()) { const first = ups.find((u) => u.slot >= 0 && u.status === "review"); if (first) await db.update(U).set({ note: note.trim().slice(0, 600) }).where(eq(U.id, first.id)); }
  await db.update(S).set({ status: "submitted", events: [...s.events, { at: now(), kind: again ? "resubmitted" : "submitted" }], updatedAt: new Date() }).where(eq(S.id, sendId));
  await recordSend(sendId, "ugc_submitted");
  return { ok: true };
}

/** One uploaded file, for whoever may open it: the creator who sent it, or a member who can see the brand. */
export async function uploadFile(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [u] = await db.select({ id: U.id, name: U.name, mime: U.mime, size: U.size, stored: U.stored, creatorId: S.creatorId, brandId: BR.brandId }).from(U).innerJoin(S, eq(S.id, U.sendId)).innerJoin(BR, eq(BR.id, S.briefId)).where(eq(U.id, id)).limit(1);
  return u ?? null;
}
export async function uploadBytes(id: string): Promise<Buffer | null> {
  const [u] = await db.select({ data: U.data }).from(U).where(eq(U.id, id)).limit(1);
  return u?.data ? Buffer.from(u.data) : null;
}
