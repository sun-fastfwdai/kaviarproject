import "server-only";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { record } from "./events";
import { onCampaign } from "./on";
import type { ShipStatus, Shipping } from "./types";

/**
 * A parcel is kept in two places: on the campaign, where the team and the brand work, and on the creator's brief, which is what they see
 * in their portal. A change to either is copied to the other here, so nobody is told two different things.
 */
const Ship = schema.shipments, CI = schema.campaignInfluencers, I = schema.influencers, Camp = schema.kayCampaigns, KB = schema.kayCampaignBriefs, S = schema.creatorSends, C = schema.creators, Deal = schema.campaignInfluencerDeals;
const sameEmail = sql`lower(trim(${I.email})) = lower(${C.email})`;
const at = (d: Date | null) => (d ? d.toISOString() : null);

/** The campaign's parcel changed: show it on the creator's brief. No email here; the team approves the one that says so. */
export async function toPortal(person: string): Promise<void> {
  const rows = await db.select({ send: S.id, events: S.events, had: S.shipping, carrier: Ship.carrier, tracking: Ship.trackingNumber, delivery: Ship.deliveryStatus, shippedAt: Ship.shippedAt, deliveredAt: Ship.deliveredAt })
    .from(Ship).innerJoin(CI, eq(CI.id, Ship.campaignInfluencerId)).innerJoin(I, eq(I.id, CI.influencerId)).innerJoin(C, sameEmail).innerJoin(KB, eq(KB.campaignId, CI.campaignId)).innerJoin(S, and(eq(S.briefId, KB.studioBriefId), eq(S.creatorId, C.id))).where(eq(CI.id, person));
  for (const r of rows) {
    const status: ShipStatus = r.delivery === "delivered" ? "delivered" : r.tracking ? "shipped" : "preparing", was = r.had?.status ?? "preparing", now = new Date().toISOString();
    const next: Shipping = { status, carrier: r.carrier, tracking: r.tracking, shippedAt: at(r.shippedAt) ?? r.had?.shippedAt ?? null, deliveredAt: status === "delivered" ? at(r.deliveredAt) ?? now : null };
    const events = [...r.events];
    if (status !== "preparing" && was === "preparing") events.push({ at: now, kind: "shipped", note: [r.carrier, r.tracking].filter(Boolean).join(" ") || undefined });
    if (status === "delivered" && was !== "delivered") events.push({ at: now, kind: "delivered" });
    await db.update(S).set({ shipping: next, events, updatedAt: new Date() }).where(eq(S.id, r.send));
  }
}

/** The brief's parcel changed, by the team or by the creator pressing "I have it": show it on the campaign. */
export async function toCampaign(sendId: string): Promise<void> {
  const rows = await db.select({ person: CI.id, ship: S.shipping }).from(S).innerJoin(C, eq(C.id, S.creatorId)).innerJoin(KB, eq(KB.studioBriefId, S.briefId)).innerJoin(CI, eq(CI.campaignId, KB.campaignId)).innerJoin(I, and(eq(I.id, CI.influencerId), sameEmail)).where(eq(S.id, sendId));
  for (const { person, ship } of rows) {
    if (!ship) continue;
    const v = { carrier: ship.carrier, trackingNumber: ship.tracking, deliveryStatus: ship.status === "delivered" ? "delivered" : ship.status === "shipped" ? "in_transit" : "pending", shippedAt: ship.shippedAt ? new Date(ship.shippedAt) : null, deliveredAt: ship.deliveredAt ? new Date(ship.deliveredAt) : null };
    await db.insert(Ship).values({ campaignInfluencerId: person, ...v }).onConflictDoUpdate({ target: Ship.campaignInfluencerId, set: { ...v, updatedAt: new Date() } });
  }
}

/** The creator moved: every parcel of theirs that hasn't left goes to the new address. */
export async function moveAddress(creatorId: string, line: string | null): Promise<void> {
  if (!line) return;
  const rows = await db.select({ id: Ship.id }).from(Ship).innerJoin(CI, eq(CI.id, Ship.campaignInfluencerId)).innerJoin(I, eq(I.id, CI.influencerId)).innerJoin(C, sameEmail).where(and(eq(C.id, creatorId), waiting));
  if (rows.length) await db.update(Ship).set({ address: { line }, updatedAt: new Date() }).where(inArray(Ship.id, rows.map((r) => r.id)));
}
const waiting = sql`(${Ship.trackingNumber} is null and ${Ship.deliveryStatus} = 'pending')`;

// ------------------------------------------------------------------ what a brand sees
/** One parcel as the brand sees it. No name, handle, email or link: who the creators are stays with Kaviar. */
export type BrandParcel = { id: string; label: string; address: string | null; status: ShipStatus; carrier: string | null; tracking: string | null; locked: boolean };

/** Take a person out of their own address: people often write their name on its first line. */
export function withoutName(line: string, who: (string | null | undefined)[]): string {
  let out = line;
  for (const w of who) {
    const name = (w ?? "").trim().replace(/^@/, "");
    if (name.length < 3) continue;
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])@?${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "giu"), "");
  }
  return out.replace(/[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+/g, "").split(/\r?\n/).map((l) => l.replace(/\s{2,}/g, " ").replace(/^[\s,;:/-]+|[\s,;:/-]+$/g, "").replace(/(,\s*){2,}/g, ", ")).filter(Boolean).join("\n");
}

const ships = (playbook: string) => playbook !== "paid_direct" && playbook !== "affiliate";
/** The parcels on one of the brand's campaigns: creators who signed up. The number counts everyone ever on it, so "Creator 2" stays Creator 2. Null when nothing ships. */
export async function brandParcels(brandId: string, campaignId: string): Promise<BrandParcel[] | null> {
  const [camp] = await db.select({ playbook: Camp.playbook }).from(Camp).where(and(eq(Camp.id, campaignId), eq(Camp.brandId, brandId))).limit(1);
  if (!camp || !ships(camp.playbook)) return null;
  const rows = await db.select({ id: CI.id, on: sql<boolean>`${onCampaign}`, name: I.name, handle: I.handle, email: I.email, formDone: Deal.formCompletedAt, agreement: Deal.agreementStatus, address: Ship.address, carrier: Ship.carrier, tracking: Ship.trackingNumber, delivery: Ship.deliveryStatus,
    own: sql<{ name: string; address: string | null } | null>`(select json_build_object('name', c.name, 'address', c.address) from creators c where lower(c.email) = lower(trim(${I.email})) and not c.is_sample limit 1)` })
    .from(CI).innerJoin(I, eq(I.id, CI.influencerId)).leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id)).leftJoin(Ship, eq(Ship.campaignInfluencerId, CI.id)).where(eq(CI.campaignId, campaignId)).orderBy(CI.createdAt, CI.id);
  return rows.map((r, i) => ({ r, label: `Creator ${i + 1}` })).filter(({ r }) => r.on && (r.formDone || r.agreement === "agreed" || r.address || r.tracking || (r.delivery && r.delivery !== "pending"))).map(({ r, label }) => {
    const line = (r.address as { line?: string } | null)?.line?.trim() || r.own?.address?.trim() || null;
    const status: ShipStatus = r.delivery === "delivered" ? "delivered" : r.tracking || r.delivery === "in_transit" ? "shipped" : "preparing";
    return { id: r.id, label, address: line ? withoutName(line, [r.name, r.own?.name, r.handle, r.email]) || null : null, status, carrier: r.carrier, tracking: r.tracking, locked: status !== "preparing" };
  });
}

/** The brand's running campaigns that have parcels, and how far those are. Counts only. */
export async function brandShipping(brandId: string): Promise<{ id: string; title: string; preparing: number; shipped: number; delivered: number }[]> {
  const camps = await db.select({ id: Camp.id, title: Camp.name }).from(Camp).where(and(eq(Camp.brandId, brandId), ne(Camp.stage, "complete"))).orderBy(desc(Camp.createdAt)).limit(12);
  const all = await Promise.all(camps.map(async (c) => {
    const parcels = (await brandParcels(brandId, c.id)) ?? [], n = (s: ShipStatus) => parcels.filter((p) => p.status === s).length;
    return { ...c, preparing: n("preparing"), shipped: n("shipped"), delivered: n("delivered") };
  }));
  return all.filter((c) => c.preparing + c.shipped + c.delivered > 0);
}

/** Correct where a parcel goes, until it leaves. The team and the creator's account keep who asked for it. */
export async function setAddress(brandId: string, person: string, line: string, by: string): Promise<{ ok: true } | { error: string }> {
  const text = line.replace(/\r\n/g, "\n").trim();
  if (!/^[0-9a-f-]{36}$/i.test(person)) return { error: "That creator isn’t on this campaign." };
  if (text.length < 8) return { error: "Add the full address." };
  if (text.length > 400) return { error: "That address is too long." };
  const [p] = await db.select({ id: CI.id, campaignId: CI.campaignId, had: Ship.address, playbook: Camp.playbook }).from(CI).innerJoin(Camp, eq(Camp.id, CI.campaignId)).leftJoin(Ship, eq(Ship.campaignInfluencerId, CI.id)).where(and(eq(CI.id, person), eq(Camp.brandId, brandId), onCampaign)).limit(1);
  if (!p || !ships(p.playbook)) return { error: "That creator isn’t on this campaign." };
  // One statement decides: a parcel that left a second ago keeps the address on its label.
  const done = await db.insert(Ship).values({ campaignInfluencerId: p.id, address: { line: text } }).onConflictDoUpdate({ target: Ship.campaignInfluencerId, set: { address: { line: text }, updatedAt: new Date() }, setWhere: waiting }).returning({ id: Ship.id });
  if (!done.length) return { error: "This one has already shipped." };
  await record({ kind: "address_changed", key: `${p.id}:${Date.now()}`, person: p.id, campaignId: p.campaignId, meta: { by } });
  return { ok: true };
}
