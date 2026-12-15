import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { getBoards } from "@/lib/creators/data";
import { BoardsView } from "./view";

export const metadata = { title: "Boards" };
export const maxDuration = 120;
export const instant = false;

/** Creators · Boards: the ads saved for this brand, sorted by the kind of ad each one is. */
export default async function BoardsPage({ params }: PageProps<"/brands/[slug]/creators/boards">) {
  const { slug } = await params;
  await requireTeam();
  const brand = await getBrand(slug), boards = await getBoards(brand.id);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "Creators", href: `/brands/${slug}/creators` }, { label: "Creative Studio", href: `/brands/${slug}/creators` }, { label: "Boards" }]} />
      <BoardsView slug={slug} boards={boards} />
    </>
  );
}
