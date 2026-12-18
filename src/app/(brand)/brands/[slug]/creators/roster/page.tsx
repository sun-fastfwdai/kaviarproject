import { getBrand } from "@/lib/queries/brands";
import { requireTeam } from "@/lib/auth";
import { Bar } from "@/components/shell/parts";
import { browsePool, poolChoices, type PoolSource } from "@/lib/creators/pool";
import { RosterView } from "./view";

export const metadata = { title: "Creator Pool" };
export const instant = false;

const SOURCES: PoolSource[] = ["crawl", "affiliate", "roster"];

/** Creators · Creator Pool: everyone a brief can go to — the roster and the creators who already have a sign-in, each person once. */
export default async function RosterPage({ params, searchParams }: PageProps<"/brands/[slug]/creators/roster">) {
  const { slug } = await params;
  const sp = await searchParams;
  await requireTeam();
  const choices = poolChoices();
  const asked = typeof sp.source === "string" && (SOURCES as readonly string[]).includes(sp.source) ? sp.source as PoolSource : choices[0];
  const source = choices.includes(asked) ? asked : choices[0];
  const q = typeof sp.q === "string" ? sp.q : "";
  const tag = typeof sp.tag === "string" ? sp.tag : "";
  const country = typeof sp.country === "string" ? sp.country : "";
  const category = typeof sp.category === "string" ? sp.category : "";
  const size = typeof sp.size === "string" ? sp.size : "";
  const list = sp.view === "list";
  const email = sp.email === "1";
  const page = Math.max(1, Number(sp.page) || 1);
  const brand = await getBrand(slug);
  const pool = await browsePool({ source, q, tag, email, country, category, size, page });
  return (
    <>
      <Bar crumbs={[{ label: brand.name, href: `/brands/${slug}` }, { label: "UGC Creators", href: `/brands/${slug}/creators` }, { label: "Creator Pool" }]} />
      <RosterView slug={slug} pool={pool} source={source} sources={choices} q={q} tag={tag} email={email} country={country} category={category} size={size} list={list} />
    </>
  );
}
