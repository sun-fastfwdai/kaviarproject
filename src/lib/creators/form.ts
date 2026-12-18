import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { defaultAgreement, defaultBrief, type BriefOffer } from "./default-brief";
import { productInfoOf, productNames } from "./product-info";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { encrypt } from "../crypto";
import { env } from "../env";
import { inviteQuery, inviteSignatureValid, publicFormPath, signInvite, type FormInvite } from "./form-url";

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
  if (!saved.length) {
    const starter = defaultAgreement({ brand: brandName, offer });
    await db.update(C).set({ agreements: [{ id: randomUUID(), title: starter.title, body: starter.body }, ...rest], updatedAt: new Date() }).where(eq(C.id, campaignId));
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

export type PublicForm = {
  title: string;
  memo: string;
  notes: string;
  brand: string;
  product: string;
  fields: { phone: boolean; payment: boolean; address: boolean; timeline: boolean };
  handle: string;
  email: string;
};

export async function readPublicForm(token: string, invite: FormInvite): Promise<PublicForm | null> {
  const [form] = await db.select().from(F).where(and(eq(F.token, token), eq(F.active, true))).limit(1);
  if (!form) return null;
  await db.insert(V).values({ kind: "shared", token });
  const copy = (form.copy ?? {}) as Partial<Copy>;
  const fields = { ...DEFAULT_FIELDS, ...(form.fields as Partial<typeof DEFAULT_FIELDS> | null) };
  const signed = inviteSignatureValid(form.inviteSecret, token, invite);
  return {
    title: copy.title || form.title || "Sign up",
    memo: copy.memo || "",
    notes: copy.notes || "",
    brand: copy.brand || "",
    product: copy.product || "",
    fields,
    handle: signed ? invite.handle?.replace(/^@/, "") ?? "" : "",
    email: signed ? invite.email ?? "" : "",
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

/** Record a signup. A signed invite that matches a sourced creator settles their deal. */
export async function submitCampaignForm(token: string, invite: FormInvite, input: FormSubmit): Promise<{ ok: true } | { error: string }> {
  if (!input.agreed) return { error: "Agree to the terms to send the form." };
  const [form] = await db.select().from(F).where(and(eq(F.token, token), eq(F.active, true))).limit(1);
  if (!form) return { error: "This form is not open." };
  const email = input.email.trim().toLowerCase();
  const handle = input.handle.trim().replace(/^@/, "").toLowerCase();
  if (!email || !input.fullName.trim()) return { error: "Add your name and email." };
  const via = inviteSignatureValid(form.inviteSecret, token, invite) ? "invite" : "open";
  const [match] = email && handle
    ? await db.select({ id: CI.id }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).where(and(
      eq(CI.campaignId, form.campaignId),
      sql`lower(${I.email}) = ${email}`,
      sql`lower(${I.handle}) = ${handle}`,
    )).limit(1)
    : [];
  const now = new Date();
  const payment = input.payment.trim() ? { sealed: encrypt(input.payment.trim()) } : null;
  await db.insert(S).values({
    campaignFormId: form.id,
    campaignId: form.campaignId,
    campaignInfluencerId: match?.id ?? null,
    fullName: input.fullName.trim().slice(0, 200),
    email,
    phone: input.phone.trim().slice(0, 40) || null,
    handle: handle || null,
    paymentDetails: payment,
    address: input.address.trim() ? { line: input.address.trim().slice(0, 500) } : null,
    timelineOk: input.timelineOk,
    timelineNote: input.timelineNote.trim().slice(0, 500) || null,
    compensationSnapshot: form.compensation ?? form.copy,
    agreed: true,
    via,
  });
  if (match) {
    const [deal] = await db.select({ id: Deal.id }).from(Deal).where(eq(Deal.campaignInfluencerId, match.id)).limit(1);
    if (deal) await db.update(Deal).set({ agreementStatus: "agreed", formCompletedAt: now, timelineOk: input.timelineOk, timelineNote: input.timelineNote.trim() || null, updatedAt: now }).where(eq(Deal.id, deal.id));
    else await db.insert(Deal).values({ campaignInfluencerId: match.id, agreementStatus: "agreed", formCompletedAt: now, timelineOk: input.timelineOk, timelineNote: input.timelineNote.trim() || null });
    if (input.address.trim()) {
      const [box] = await db.select({ id: Ship.id }).from(Ship).where(eq(Ship.campaignInfluencerId, match.id)).limit(1);
      if (box) await db.update(Ship).set({ address: { line: input.address.trim().slice(0, 500) }, updatedAt: now }).where(eq(Ship.id, box.id));
      else await db.insert(Ship).values({ campaignInfluencerId: match.id, address: { line: input.address.trim().slice(0, 500) } });
    }
  }
  return { ok: true };
}

/** The signed signup link for a reply. Empty until the brief is confirmed, and unchanged after they submit. */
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
