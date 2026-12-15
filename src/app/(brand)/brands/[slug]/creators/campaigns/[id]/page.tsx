import { notFound } from "next/navigation";
import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { getKayBoard, listKayCampaigns } from "@/lib/creators/kay";
import { listBriefs } from "@/lib/creators/data";
import { CampaignBoard, type CampaignTab, type Lane } from "./board";

export const metadata = { title: "Creator campaign" };

const usd = (v: number | null) => (v == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(v));

/** One creator campaign: its own people, plus the creators and videos of the Creative Studio brief it runs. */
export default async function CampaignPage({ params, searchParams }: PageProps<"/brands/[slug]/creators/campaigns/[id]">) {
  const { slug, id } = await params;
  const sp = await searchParams;
  await requireTeam();
  const brand = await getBrand(slug);
  const [board, all, briefs] = await Promise.all([getKayBoard(brand.id, id), listKayCampaigns(brand.id), listBriefs(brand.id)]);
  if (!board) notFound();
  const tab = (["brief", "people", "ops", "content", "performance"].includes(String(sp.tab)) ? sp.tab : "ops") as CampaignTab;
  const lanes: Record<Lane, typeof board.people> = { outreach: [], contract: [], seed: [], review: [] };
  let declined = 0;
  for (const person of board.people) {
    if (!person.lane) { declined++; continue; }
    lanes[person.lane].push(person);
  }
  const base = `/brands/${slug}/creators`;
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Creators", href: base }, { label: "Creator Campaigns", href: `${base}/campaigns` }, { label: board.title }]} />
      <CampaignBoard
        slug={slug}
        id={board.id}
        campaigns={all.map((b) => ({ id: b.id, title: b.title, product: b.product }))}
        tab={tab}
        title={board.title}
        status={board.stage}
        statusTone={board.stage === "complete" ? "green" : board.stage === "review" || board.stage === "content" ? "amber" : ""}
        product={board.product}
        goal={board.goal}
        angle={board.offer}
        hooks={board.brief?.hooks ?? []}
        brief={board.brief ? { id: board.brief.id, title: board.brief.title } : null}
        briefs={briefs.map((b) => ({ id: b.id, title: b.title, product: b.product }))}
        due={board.due}
        fee={usd(board.fee)}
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
      />
    </>
  );
}
