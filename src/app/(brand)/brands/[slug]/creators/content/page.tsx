import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { listContent } from "@/lib/creators/data";
import { ContentView } from "./view";

export const metadata = { title: "Content Library" };
export const instant = false;

/** Creators · Content: every video creators sent in. Approve it, or ask for changes with notes pinned to a moment in the video. */
export default async function ContentPage({ params, searchParams }: PageProps<"/brands/[slug]/creators/content">) {
  const { slug } = await params, sp = await searchParams;
  await requireTeam();
  const brand = await getBrand(slug), rows = await listContent(brand.id);
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "UGC Creators", href: `/brands/${slug}/creators` }, { label: "Content Library" }]} />
      <ContentView slug={slug} rows={rows} brief={typeof sp.brief === "string" ? sp.brief : null} />
    </>
  );
}
