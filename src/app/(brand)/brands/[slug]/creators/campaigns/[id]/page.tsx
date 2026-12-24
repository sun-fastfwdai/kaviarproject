import { notFound } from "next/navigation";
import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { getKayBoard, listKayCampaigns } from "@/lib/creators/kay";
import { campaignProducts, listBriefs, listContent } from "@/lib/creators/data";
import { applyKayDefaults, getCampaignBrief } from "@/lib/creators/form";
import { agreementState } from "@/lib/creators/agreements";
import { campaignThread, campaignWaiting } from "@/lib/mail/campaign";
import { campaignChat } from "@/lib/creators/actor";
import { prepareFirstTouches } from "@/lib/creators/launch-mail";
import { CampaignBoard, type CampaignTab, type Lane, type PersonCard } from "./board";
import type { Ask } from "./chat";
import { opsQuery, type StageKey } from "../stage";

const STAGES = ["sent", "negotiating", "signed", "shipped", "delivered", "posted"] as const;

export const metadata = { title: "Creator campaign" };
export const instant = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const usd = (v: number | null) => (v == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(v));

/** One creator campaign: its own people, plus the creators and videos of the Creative Studio brief it runs. */
export default async function CampaignPage({ params, searchParams }: PageProps<"/brands/[slug]/creators/campaigns/[id]">) {
  const { slug, id } = await params;
  const sp = await searchParams;
  await requireTeam();
  const brand = await getBrand(slug);
  await applyKayDefaults(brand.id, id, brand.name);
  const reply = typeof sp.reply === "string" && UUID.test(sp.reply) ? sp.reply : null;
  const [board, all, replies, open, form, briefs, products, agreements, chat, content] = await Promise.all([
    getKayBoard(brand.id, id),
    listKayCampaigns(brand.id),
    campaignWaiting(brand.id, id),
    reply ? campaignThread(brand.id, id, reply) : Promise.resolve(null),
    getCampaignBrief(brand.id, id),
    listBriefs(brand.id),
    campaignProducts(brand.id),
    agreementState(brand.id, id),
    campaignChat(id),
    listContent(brand.id),
  ]);
  if (!board) notFound();
  const launched = board.stage === "live" || board.stage === "complete";
  if (!launched) {
    const prepared = await prepareFirstTouches(id, 4);
    if (prepared.drafted) {
      const again = await getKayBoard(brand.id, id);
      if (again) board.drafts = again.drafts;
    }
  }
  const asked = sp.tab === "brief" ? "overview" : sp.tab === "agreements" ? "campaign" : sp.tab;
  const allowed = launched ? ["ops", "people", "campaign", "creator", "content", "performance"] : ["overview", "people", "campaign", "creator"];
  const tab = (allowed.includes(String(asked)) ? asked : launched ? "ops" : "overview") as CampaignTab;
  const waiting = new Set(replies.map((r) => r.id));
  const roster: PersonCard[] = board.people.map((person) => ({
    id: person.id, name: person.name, handle: person.handle, followers: person.followers, fee: person.fee, status: person.status, tone: person.tone,
    waiting: !person.replyQueued && (waiting.has(person.id) || person.action === "review_reply"), funnel: person.funnel, sentence: person.sentence, action: person.action, next: person.next, inbounds: person.inbounds, address: person.address, queued: person.queued, replyQueued: person.replyQueued, drafted: person.drafted,
  }));
  const replyDraft = board.drafts.some((draft) => draft.intent === "reply");
  const queue = sp.stage === "replied" ? "reply" : sp.queue === "first" ? "first" : sp.queue === "reply" ? "reply" : !sp.stage && replyDraft ? "reply" : null;
  const stage = (STAGES as readonly string[]).includes(String(sp.stage)) ? String(sp.stage) as StageKey : "sent";
  const lanes: Record<Lane, PersonCard[]> = { outreach: [], contract: [], seed: [], review: [] };
  let declined = 0;
  for (const person of board.people) {
    const card = roster.find((r) => r.id === person.id);
    if (!card) continue;
    if (!person.lane) { declined++; continue; }
    lanes[person.lane].push(card);
  }
  const base = `/brands/${slug}/creators`;
  const here = `/brands/${slug}/creators/campaigns/${id}`;
  // Tracking is entered on the person who is waiting for it, in the stage they are in (signed up), with their form open.
  const toShip = roster.find((person) => person.action === "ship");
  // The campaign's videos, with what the review window needs. A video waiting for the team comes right after emails.
  const videos = board.brief ? content.filter((row) => row.briefId === board.brief!.id) : [];
  const toReview = videos.find((row) => row.status === "review");
  const video = typeof sp.video === "string" && UUID.test(sp.video) ? sp.video : null;
  // Everything on this campaign that waits on a person, each with its count and the place it is done. Kaya's panel lists them; the tabs carry the counts.
  const at = (person: PersonCard) => `${here}?tab=ops&${opsQuery(person, board.ships)}&reply=${person.id}`;
  const toPost = roster.filter((person) => person.action === "confirm_post"), toPay = roster.filter((person) => person.action === "approve_payment");
  const toShipAll = roster.filter((person) => person.action === "ship"), toWrite = board.agentOn ? [] : roster.filter((person) => person.waiting && !person.drafted);
  const reviewing = videos.filter((row) => row.status === "review").length;
  const asks: Ask[] = ([
    ["emails", ["Email to review", "Emails to review"], board.drafts.length, `${here}?tab=ops&review=1`, "ops"],
    ["replies", ["Reply to write", "Replies to write"], toWrite.length, `${here}?tab=ops&queue=reply`, "ops"],
    ["videos", ["Video to review", "Videos to review"], reviewing, toReview ? `${here}?tab=content&video=${toReview.id}` : `${here}?tab=content`, "content"],
    ["ship", ["Parcel to ship", "Parcels to ship"], toShipAll.length, toShip ? at(toShip) : `${here}?tab=ops`, "ops"],
    ["posts", ["Post to confirm", "Posts to confirm"], toPost.length, toPost[0] ? at(toPost[0]) : `${here}?tab=ops`, "ops"],
    ["pay", ["Payment to approve", "Payments to approve"], toPay.length, toPay[0] ? at(toPay[0]) : `${here}?tab=ops`, "ops"],
    ["applied", ["Application to review", "Applications to review"], board.applicants.length, `${here}?tab=ops`, "ops"],
  ] as [string, [string, string], number, string, Ask["tab"]][]).filter((row) => row[2] > 0).map(([key, [one, many], n, href, tab]) => ({ key, label: n === 1 ? one : many, n, href, tab }));
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "UGC", href: base }, { label: "Creator Campaigns", href: `${base}/campaigns` }, { label: board.title }]} />
      <CampaignBoard
        slug={slug}
        id={board.id}
        brand={brand.name}
        campaigns={all.map((b) => ({ id: b.id, title: b.title, product: b.product }))}
        tab={tab}
        title={board.title}
        status={board.stage}
        statusTone={board.stage === "live" || board.stage === "complete" ? "green" : board.stage === "review" || board.stage === "content" ? "amber" : ""}
        product={board.product}
        goal={board.goal}
        angle={board.offer}
        brief={board.brief}
        linked={board.brief ? { id: board.brief.id, title: board.brief.title } : null}
        briefs={briefs.map((b) => ({ id: b.id, title: b.title, product: b.product }))}
        due={board.due}
        feeLabel={board.fee == null ? "—" : `${usd(board.fee)} / video`}
        budget={usd(board.budget)}
        ships={board.ships}
        usage={board.brief?.usage ?? "ads"}
        usageDays={board.brief ? board.brief.usageDays : 90}
        briefHref={board.brief ? `${base}/briefs/${board.brief.id}` : `${base}/briefs`}
        lanes={lanes}
        declined={declined}
        approved={board.people.filter((p) => p.lane === "review" && p.tone === "green").length}
        review={board.people.filter((p) => p.lane === "review" && p.tone !== "green").length}
        uploads={board.uploads}
        videos={videos}
        video={video}
        posts={board.posts}
        replies={replies}
        open={open}
        drafts={board.drafts}
        queued={board.queued}
        replyQueued={board.replyQueued}
        applicants={board.applicants}
        agentOn={board.agentOn}
        stage={stage}
        queue={queue}
        roster={roster}
        form={form}
        products={products}
        weeks={form?.weeks ?? 4}
        offer={board.budget == null && !board.product ? "" : form?.offer ?? ""}
        fee={form?.fee ?? null}
        agreements={agreements?.items ?? []}
        agreed={agreements?.agreed ?? 0}
        assigned={agreements?.people ?? 0}
        agreedBy={Object.fromEntries((agreements?.byPerson ?? []).map((p) => [p.id, p.agreed]))}
        signers={agreements?.signers ?? []}
        chat={chat}
        asks={launched ? asks : []}
        openReview={sp.review === "1"}
      />
    </>
  );
}
