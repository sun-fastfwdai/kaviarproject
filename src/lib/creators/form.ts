import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { defaultAgreement, defaultBrief, type AgreementTerms, type BriefOffer } from "./default-brief";
import type { BriefBody, BriefTerms } from "./types";
import { productInfoOf, productNames } from "./product-info";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { encrypt } from "../crypto";
import { env } from "../env";
import { inviteQuery, inviteSignatureValid, publicFormPath, signInvite, type FormInvite } from "./form-url";
import { accountFor, welcome } from "./account";
import { signInLink } from "./email";
import { record } from "./events";
import { welcomeBack } from "../mail/optout";

const C = schema.kayCampaigns;
const B = schema.kayCampaignBriefs;
const F = schema.campaignForms;
const S = schema.campaignFormSubmissions;
const V = schema.formViews;
const CI = schema.campaignInfluencers;
const I = schema.influencers;
const Deal = schema.campaignInfluencerDeals;
const Ship = schema.shipments;
const Brand = schema.brands;

export type OfferKind = "gifted" | "paid" | "paid_affiliate";

/** Playbook comes only from the offer. Paid, alone or with affiliate, is a paid collaboration. */
export function playbookFor(offer: OfferKind): string {
  if (offer === "gifted") return "product_seeding";
  if (offer === "paid_affiliate") return "paid_collab_call";
  if (offer === "paid") return "paid_collab_call";
  return "affiliate";
}

const DEFAULT_FIELDS = { phone: true, payment: true, address: true, timeline: true };

export type BriefInput = {
  objective: string;
  product: string;
  products: string[];
  guidelines: string;
  budget: number;
  weeks: number;
  offer: OfferKind;
  fee: number | null;
};

export type BriefView = BriefInput & { ready: boolean; due: string | null; formPath: string | null; listed: boolean };

type Copy = { title: string; memo: string; notes: string; brand: string; product: string; writtenAt: string };

/** A gifted campaign must not tell the creator this is a paid partnership. */
export function giftedCopyRejected(playbook: string, copy: Copy): boolean {
  if (playbook !== "product_seeding") return false;
  return /paid partnership/i.test([copy.title, copy.memo, copy.notes, copy.product].join("\n"));
}

function copyFrom(brandName: string, campaignName: string, input: BriefInput): Copy {
  return {
    title: campaignName,
    memo: input.objective.trim(),
    notes: input.guidelines.trim(),
    brand: brandName,
    product: input.product.trim(),
    writtenAt: new Date().toISOString(),
  };
}

async function owned(brandId: string, campaignId: string) {
  const [row] = await db.select({
    id: C.id, name: C.name, playbook: C.playbook, brandName: Brand.name,
  }).from(C).innerJoin(Brand, eq(Brand.id, C.brandId)).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  return row ?? null;
}

/** A starter's id carries a hash of its words, so an edit by the team is told apart from the untouched starter. */
const starterId = (body: string) => `starter-${createHash("sha256").update(body).digest("hex").slice(0, 16)}`;
const isStarter = (items: { id: string; body: string }[]) => items.length === 1 && items[0].id === starterId(items[0].body);

/** The campaign's real terms, from the campaign and the creator brief linked to it. */
export async function agreementTermsFor(campaignId: string): Promise<AgreementTerms | null> {
  const [row] = await db.select({ brand: Brand.name, productInfo: B.productInfo, compensation: B.compensation, body: schema.creatorBriefs.body, terms: schema.creatorBriefs.terms })
    .from(C).innerJoin(Brand, eq(Brand.id, C.brandId)).leftJoin(B, eq(B.campaignId, C.id)).leftJoin(schema.creatorBriefs, eq(schema.creatorBriefs.id, B.studioBriefId))
    .where(eq(C.id, campaignId)).limit(1);
  if (!row) return null;
  const pay = row.compensation as { offer?: BriefOffer; fee?: number | null } | null;
  const offer: BriefOffer = pay?.offer === "paid" || pay?.offer === "paid_affiliate" || pay?.offer === "gifted" ? pay.offer : "gifted";
  const body = row.body as BriefBody | null, terms = row.terms as BriefTerms | null;
  return {
    brand: row.brand, offer, product: body?.product?.name || (row.productInfo as { name?: string } | null)?.name || "",
    fee: terms?.fee ?? pay?.fee ?? null, currency: terms?.currency, deliverables: body?.deliverables?.filter((d) => d.label.trim()), raw: body?.raw,
    usage: terms?.usage, usageDays: terms?.usageDays, due: terms?.due, ships: terms?.ships, extra: terms?.extra,
  };
}

/**
 * Write the starter agreement from the campaign's terms. It follows the brief until someone signs or the team edits the words;
 * after that the words stay as they are.
 */
export async function syncStarterAgreement(campaignId: string): Promise<void> {
  const terms = await agreementTermsFor(campaignId);
  if (!terms) return;
  const [camp] = await db.select({ agreements: C.agreements }).from(C).where(eq(C.id, campaignId)).limit(1);
  const all = camp?.agreements ?? [];
  const saved = all.filter((item) => !item.area && item.title.trim() && item.body.trim()), rest = all.filter((item) => item.area);
  if (saved.length && !isStarter(saved)) return;
  const starter = defaultAgreement(terms);
  if (saved[0]?.body === starter.body) return;
  if (saved.length) {
    const [signed] = await db.select({ id: schema.campaignAgreementSignatures.id }).from(schema.campaignAgreementSignatures).where(eq(schema.campaignAgreementSignatures.campaignId, campaignId)).limit(1);
    if (signed) return;
  }
  await db.update(C).set({ agreements: [{ id: starterId(starter.body), title: starter.title, body: starter.body }, ...rest], updatedAt: new Date() }).where(eq(C.id, campaignId));
}

/** An empty campaign starts from the Kay & Co brief and the agreement a creator signs there. Saved text is left as it is. */
export async function applyKayDefaults(brandId: string, campaignId: string, brandName: string): Promise<void> {
  const [row] = await db.select({
    guidelines: B.contentGuidelines, productInfo: B.productInfo, budget: B.budget, timeline: B.timeline, compensation: B.compensation, agreements: C.agreements,
  }).from(C).leftJoin(B, eq(B.campaignId, C.id)).where(and(eq(C.id, campaignId), eq(C.brandId, brandId))).limit(1);
  if (!row) return;
  const product = (row.productInfo as { name?: string } | null)?.name ?? "";
  const weeks = (row.timeline as { weeks?: number } | null)?.weeks ?? 4;
  const pay = row.compensation as { offer?: BriefOffer; fee?: number | null } | null;
  const offer: BriefOffer = pay?.offer === "paid" || pay?.offer === "paid_affiliate" || pay?.offer === "gifted" ? pay.offer : "gifted";
  const written = row.guidelines?.trim() ?? "";
  const withoutUsage = written.split("\n").filter((line) => !line.startsWith("Usage rights:")).join("\n");
  if (!written) {
    await db.update(B).set({ contentGuidelines: defaultBrief({ brand: brandName, product, budget: row.budget, weeks, offer, fee: pay?.fee ?? null }), updatedAt: new Date() }).where(eq(B.campaignId, campaignId));
  } else if (withoutUsage !== written) {
    await db.update(B).set({ contentGuidelines: withoutUsage, updatedAt: new Date() }).where(eq(B.campaignId, campaignId));
  }
  const saved = (row.agreements ?? []).filter((item) => !item.area && item.title.trim() && item.body.trim());
  const rest = (row.agreements ?? []).filter((item) => item.area);
  if (!saved.length || isStarter(saved)) {
    await syncStarterAgreement(campaignId);
  } else if (saved.some((item) => item.title === "Collaboration terms")) {
    await db.update(C).set({
      agreements: [...saved.map((item) => (item.title === "Collaboration terms" ? { ...item, title: "Usage rights" } : item)), ...rest],
      updatedAt: new Date(),
    }).where(eq(C.id, campaignId));
  }
}

export async function getCampaignBrief(brandId: string, campaignId: string): Promise<BriefView | null> {
  const campaign = await owned(brandId, campaignId);
  if (!campaign) return null;
  const [brief] = await db.select().from(B).where(eq(B.campaignId, campaignId)).limit(1);
  const [form] = await db.select({ token: F.token, listed: F.listed }).from(F).where(eq(F.campaignId, campaignId)).limit(1);
  const pay = brief?.compensation as { fee?: number | null; offer?: OfferKind } | null;
  const time = brief?.timeline as { due?: string; weeks?: number } | null;
  const products = productNames(brief?.productInfo);
  const offer = pay?.offer ?? "gifted";
  return {
    ready: brief?.ready ?? false,
    objective: brief?.objective ?? "",
    product: products.join(" · "),
    products,
    guidelines: brief?.contentGuidelines ?? "",
    budget: brief?.budget ?? 0,
    weeks: time?.weeks ?? 4,
    due: time?.due ?? null,
    offer: offer === "paid" || offer === "paid_affiliate" || offer === "gifted" ? offer : "gifted",
    fee: pay?.fee ?? null,
    formPath: form ? publicFormPath(form.token) : null,
    listed: form?.listed ?? false,
  };
}

/** Put a confirmed campaign on the public creators page, or take it off. Applying there changes nothing by itself: the team still picks who gets the product. */
export async function listCampaign(brandId: string, campaignId: string, on: boolean): Promise<{ ok: true } | { error: string }> {
  if (!(await owned(brandId, campaignId))) return { error: "That campaign is not on this brand." };
  const hit = await db.update(F).set({ listed: on, updatedAt: new Date() }).where(eq(F.campaignId, campaignId)).returning({ id: F.id });
  return hit.length ? { ok: true } : { error: "Confirm the brief first." };
}

/** Write the brief columns and the intake snapshot. Does not open the form. */
export async function saveCampaignBrief(brandId: string, campaignId: string, input: BriefInput): Promise<{ ok: true } | { error: string }> {
  const campaign = await owned(brandId, campaignId);
  if (!campaign) return { error: "That campaign is not on this brand." };
  const info = productInfoOf(input.products.length ? input.products : [input.product]);
  if (!info.names?.length) return { error: "Choose a product to promote." };
  const [existing] = await db.select({ intake: B.intake, playbook: C.playbook }).from(B).innerJoin(C, eq(C.id, B.campaignId)).where(eq(B.campaignId, campaignId)).limit(1);
  const copy = copyFrom(campaign.brandName, campaign.name, { ...input, product: info.name ?? "" });
  if (giftedCopyRejected(existing?.playbook ?? "", copy)) return { error: "This campaign is gifted, so the brief cannot call it a paid partnership." };
  const prev = existing?.intake && typeof existing.intake === "object" ? existing.intake as Record<string, unknown> : {};
  const now = new Date();
  await db.update(B).set({
    productInfo: info,
    contentGuidelines: input.guidelines.trim(),
    intake: { ...prev, product: info.name, products: info.names, guidelines: input.guidelines.trim() },
    updatedAt: now,
  }).where(eq(B.campaignId, campaignId));
  return { ok: true };
}

/** Confirm the brief: one form row for the campaign, then the brief is ready. The token stays if the form already exists. */
export async function confirmCampaignBrief(brandId: string, campaignId: string, input: BriefInput): Promise<{ ok: true; path: string } | { error: string }> {
  const saved = await saveCampaignBrief(brandId, campaignId, input);
  if ("error" in saved) return saved;
  const campaign = await owned(brandId, campaignId);
  if (!campaign) return { error: "That campaign is not on this brand." };
  const copy = copyFrom(campaign.brandName, campaign.name, input);
  const now = new Date();
  const [existing] = await db.select({ id: F.id, token: F.token }).from(F).where(eq(F.campaignId, campaignId)).limit(1);
  let token = existing?.token;
  if (existing) {
    await db.update(F).set({ copy, title: copy.title, fields: DEFAULT_FIELDS, updatedAt: now }).where(eq(F.id, existing.id));
  } else {
    token = randomBytes(32).toString("hex");
    await db.insert(F).values({
      campaignId, token, inviteSecret: randomBytes(32).toString("hex"), title: copy.title, fields: DEFAULT_FIELDS, copy,
    });
  }
  await db.update(B).set({ ready: true, updatedAt: now }).where(eq(B.campaignId, campaignId));
  await db.update(C).set({ stage: "recruiting", updatedAt: now }).where(eq(C.id, campaignId));
  return { ok: true, path: publicFormPath(token!) };
}

const plain = (handle: string | null | undefined) => (handle ?? "").trim().replace(/^@/, "").toLowerCase();

/**
 * Who a signed link was sent to. The signature covers their handle, so the handle is enough: they may have given us a new email since.
 * Without a valid signature this is nobody, whatever the link says.
 */
async function invitedPerson(form: { campaignId: string; inviteSecret: string | null }, token: string, invite: FormInvite): Promise<string | null> {
  if (!inviteSignatureValid(form.inviteSecret, token, invite)) return null;
  const handle = plain(invite.handle), email = invite.email?.trim().toLowerCase() ?? "";
  if (!handle && !email) return null;
  const [row] = await db.select({ id: CI.id }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).where(and(eq(CI.campaignId, form.campaignId), handle ? sql`lower(${I.handle}) = ${handle}` : sql`lower(${I.email}) = ${email}`))
    .orderBy(sql`(lower(${I.email}) = ${email}) desc nulls last`).limit(1);
  return row?.id ?? null;
}

export type PublicForm = {
  title: string;
  memo: string;
  notes: string;
  brand: string;
  product: string;
  fields: { phone: boolean; payment: boolean; address: boolean; timeline: boolean };
  handle: string;
  email: string;
  /** open: fill it in. done: this person already has, and `portal` is their way in. closed: the campaign takes no one else. */
  state: "open" | "done" | "closed";
  portal: string | null;
};

export async function readPublicForm(token: string, invite: FormInvite): Promise<PublicForm | null> {
  const [hit] = await db.select({ form: F, status: C.status, stage: C.stage }).from(F).innerJoin(C, eq(C.id, F.campaignId)).where(eq(F.token, token)).limit(1);
  if (!hit) return null;
  const form = hit.form, closed = !form.active || hit.status !== "active" || hit.stage === "complete";
  await db.insert(V).values({ kind: "shared", token });
  const copy = (form.copy ?? {}) as Partial<Copy>;
  const fields = { ...DEFAULT_FIELDS, ...(form.fields as Partial<typeof DEFAULT_FIELDS> | null) };
  // A gifted campaign pays nothing, so it does not ask how to pay them.
  const [brief] = await db.select({ pay: B.compensation }).from(B).where(eq(B.campaignId, form.campaignId)).limit(1);
  if ((brief?.pay as { offer?: string } | null)?.offer === "gifted") fields.payment = false;
  const signed = inviteSignatureValid(form.inviteSecret, token, invite), person = await invitedPerson(form, token, invite);
  let portal: string | null = null;
  if (person) {
    await record({ kind: "clicked", key: `form:${person}`, person, campaignId: form.campaignId });
    await record({ kind: "landed", key: `form:${person}`, person, campaignId: form.campaignId });
    const [done] = await db.select({ id: schema.creators.id }).from(Deal).innerJoin(CI, eq(CI.id, Deal.campaignInfluencerId)).innerJoin(I, eq(I.id, CI.influencerId)).innerJoin(schema.creators, sql`lower(${schema.creators.email}) = lower(trim(${I.email}))`)
      .where(and(eq(Deal.campaignInfluencerId, person), sql`${Deal.formCompletedAt} is not null`)).limit(1);
    if (done) portal = signInLink(done.id);
  }
  return {
    title: copy.title || form.title || "Sign up",
    memo: copy.memo || "",
    notes: copy.notes || "",
    brand: copy.brand || "",
    product: copy.product || "",
    fields,
    handle: signed ? invite.handle?.replace(/^@/, "") ?? "" : "",
    email: signed ? invite.email ?? "" : "",
    state: portal ? "done" : closed ? "closed" : "open",
    portal,
  };
}

export type FormSubmit = {
  fullName: string;
  email: string;
  handle: string;
  phone: string;
  payment: string;
  address: string;
  timelineOk: boolean | null;
  timelineNote: string;
  agreed: boolean;
};

/**
 * Record a sign-up. Someone we wrote to, by their signed link or by the email and handle we know, is on the campaign straight away and
 * gets their portal by email. Anyone else has applied: the team sees them on the campaign and picks. Sending it twice changes the
 * answers, never the number of people.
 */
export async function submitCampaignForm(token: string, invite: FormInvite, input: FormSubmit): Promise<{ ok: true; portal: string | null } | { error: string }> {
  if (!input.agreed) return { error: "Agree to the terms to send the form." };
  const [hit] = await db.select({ form: F, status: C.status, stage: C.stage }).from(F).innerJoin(C, eq(C.id, F.campaignId)).where(eq(F.token, token)).limit(1);
  const form = hit?.form;
  if (!form || !form.active || hit.status !== "active" || hit.stage === "complete") return { error: "This form is not open." };
  const email = input.email.trim().toLowerCase(), handle = plain(input.handle), name = input.fullName.trim().slice(0, 200);
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Add your name and email." };
  const invited = await invitedPerson(form, token, invite), via = invited ? "invite" : "open";
  if (!invited && !/^[a-z0-9._]{2,40}$/.test(handle)) return { error: "Add your handle." };
  const line = input.address.trim().slice(0, 500), note = input.timelineNote.trim().slice(0, 500) || null, now = new Date();

  const person = await db.transaction(async (tx) => {
    // Two presses of the button arrive together: the second waits here, then finds the first one's row.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${form.campaignId}:${invited ?? email}`}))`);
    let ci = invited;
    if (!ci) [{ id: ci } = { id: null }] = await tx.select({ id: CI.id }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).where(and(eq(CI.campaignId, form.campaignId), sql`lower(${I.email}) = ${email}`, sql`lower(${I.handle}) = ${handle}`)).limit(1);
    let known = Boolean(ci);
    if (ci) {
      const [row] = await tx.select({ approval: CI.approvalStatus, appliedAt: CI.appliedAt }).from(CI).where(eq(CI.id, ci)).limit(1);
      if (!invited && row?.appliedAt && row.approval !== "approved") known = false; // an applicant sending the form again is still an applicant
    } else {
      // Their own row, never one we already keep under that handle: anyone can type a handle.
      await tx.insert(I).values({ handle, platform: "applied", name, email, followers: 0 }).onConflictDoNothing({ target: [I.platform, I.handle] });
      const [them] = await tx.select({ id: I.id, email: I.email }).from(I).where(and(eq(I.platform, "applied"), eq(I.handle, handle))).limit(1);
      if (them && them.email?.toLowerCase() === email) {
        await tx.insert(CI).values({ campaignId: form.campaignId, influencerId: them.id, approvalStatus: "pending", appliedAt: now, applicationData: { via } }).onConflictDoNothing({ target: [CI.campaignId, CI.influencerId] });
        ci = (await tx.select({ id: CI.id }).from(CI).where(and(eq(CI.campaignId, form.campaignId), eq(CI.influencerId, them.id))).limit(1))[0]?.id ?? null;
      }
    }

    const answers = {
      fullName: name, email, phone: input.phone.trim().slice(0, 40) || null, handle: handle || null,
      paymentDetails: input.payment.trim() ? { sealed: encrypt(input.payment.trim()) } : null, address: line ? { line } : null,
      timelineOk: input.timelineOk, timelineNote: note, compensationSnapshot: form.compensation ?? form.copy, agreed: true, via,
    };
    const [before] = await tx.select({ id: S.id }).from(S).where(and(eq(S.campaignId, form.campaignId), ci ? eq(S.campaignInfluencerId, ci) : sql`lower(${S.email}) = ${email}`)).limit(1);
    if (before) await tx.update(S).set({ ...answers, submittedAt: now }).where(eq(S.id, before.id));
    else await tx.insert(S).values({ ...answers, campaignFormId: form.id, campaignId: form.campaignId, campaignInfluencerId: ci });
    if (!ci) return null;

    if (known) {
      const yes = { agreementStatus: "agreed", formCompletedAt: now, timelineOk: input.timelineOk, timelineNote: note };
      await tx.insert(Deal).values({ campaignInfluencerId: ci, ...yes }).onConflictDoUpdate({ target: Deal.campaignInfluencerId, set: { ...yes, formCompletedAt: sql`coalesce(${Deal.formCompletedAt}, ${now.toISOString()}::timestamp)`, updatedAt: now } });
      if (invited) {
        // The link reached them, so the address they type now is the one to use from here on: mail, sign-in and portal all follow it.
        const [cur] = await tx.select({ id: I.id, email: I.email }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).where(eq(CI.id, ci)).limit(1);
        if (cur && cur.email?.trim().toLowerCase() !== email) await tx.update(I).set({ email }).where(eq(I.id, cur.id));
      }
    }
    // Once a parcel is on its way the label can't change, so the address on it stays.
    if (line) await tx.insert(Ship).values({ campaignInfluencerId: ci, address: { line } }).onConflictDoUpdate({ target: Ship.campaignInfluencerId, set: { address: { line }, updatedAt: now }, setWhere: sql`${Ship.trackingNumber} is null and ${Ship.deliveryStatus} = 'pending'` });
    return { ci, known };
  });

  if (!person?.known) return { ok: true, portal: null };
  await welcomeBack(email);
  const [who] = await db.select({ handle: I.handle, platform: I.platform, followers: I.followers, approval: CI.approvalStatus }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).where(eq(CI.id, person.ci)).limit(1);
  await record({ kind: "signed_up", key: person.ci, person: person.ci, campaignId: form.campaignId, meta: { via } });
  if (who?.approval === "dropped") return { ok: true, portal: null };
  const creatorId = await accountFor({ email, name, handle: who?.handle ?? handle, platform: who?.platform ?? null, followers: who?.followers, address: line || null, picked: true });
  if (!creatorId) return { ok: true, portal: null };
  await welcome(person.ci, creatorId);
  return { ok: true, portal: signInLink(creatorId) };
}

/** The signed signup link for a reply. Empty until the brief is confirmed, and unchanged after they submit. */
/** Whether a reply to this person will carry the sign-up link, and the link if it is already made. Reads only. */
export async function replyFormPreview(campaignInfluencerId: string): Promise<{ adds: boolean; url: string | null }> {
  const [person] = await db.select({ campaignId: CI.campaignId, formUrl: Deal.formUrl, done: Deal.formCompletedAt })
    .from(CI).leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id)).where(eq(CI.id, campaignInfluencerId)).limit(1);
  if (!person || person.done) return { adds: false, url: null };
  if (person.formUrl) return { adds: true, url: person.formUrl };
  const [form] = await db.select({ secret: F.inviteSecret }).from(F).innerJoin(B, eq(B.campaignId, F.campaignId)).where(and(eq(F.campaignId, person.campaignId), eq(B.ready, true))).limit(1);
  return { adds: Boolean(form?.secret), url: null };
}

export async function replyFormUrl(campaignInfluencerId: string): Promise<string | null> {
  const [person] = await db.select({
    campaignId: CI.campaignId, handle: I.handle, email: I.email, formUrl: Deal.formUrl, done: Deal.formCompletedAt,
  }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id)).where(eq(CI.id, campaignInfluencerId)).limit(1);
  if (!person || person.done) return null;
  if (person.formUrl) return person.formUrl;
  const [form] = await db.select({ token: F.token, secret: F.inviteSecret }).from(F).innerJoin(B, eq(B.campaignId, F.campaignId)).where(and(eq(F.campaignId, person.campaignId), eq(B.ready, true))).limit(1);
  if (!form?.secret) return null;
  const invite = { handle: person.handle, email: person.email };
  const url = `${env.appUrl()}${publicFormPath(form.token)}${inviteQuery({ ...invite, sig: signInvite(form.secret, form.token, invite) })}`;
  const [deal] = await db.select({ id: Deal.id }).from(Deal).where(eq(Deal.campaignInfluencerId, campaignInfluencerId)).limit(1);
  if (deal) await db.update(Deal).set({ formUrl: url, updatedAt: new Date() }).where(eq(Deal.id, deal.id));
  else await db.insert(Deal).values({ campaignInfluencerId, formUrl: url });
  return url;
}

export function firstTouchHasForm(body: string): boolean {
  return /\/f\/c\//.test(body);
}
