import type { SearchItem } from "./search";

const PAGES: [string, string][] = [["Overview", ""], ["Today", "/today"], ["Brand · Brand", "/brand"], ["Brand · Brand Assets", "/assets"], ["Brand · Customer Reviews", "/reviews"], ["Brand · Docs", "/docs"], ["Ad Campaigns", "/campaigns"], ["Ad Campaigns · New campaign", "/campaigns/new"], ["Ad Campaigns · UGC ads", "/campaigns/ugc"],
  ["Ad Campaigns · Running ads", "/performance"], ["Ad Campaigns · Meta Ads data", "/meta"], ["Ad Campaigns · Audience test", "/audience"], ["Ad Campaigns · Run ads", "/run"],
  ["UGC · Creative Studio", "/creators"], ["UGC · Discover", "/creators"], ["UGC · Boards", "/creators/boards"], ["UGC · Briefs", "/creators/briefs"], ["UGC · Creator Campaigns", "/creators/campaigns"], ["UGC · Creator Pool", "/creators/roster"], ["UGC · Content Library", "/creators/content"],
  ["Offline Retail", "/offline-retail"], ["Customer Service", "/customer-service"],
  ["Store · Shopify Store · Health", "/seo"], ["Store · Shopify Store · Inventory", "/inventory"], ["Store · Shopify Store · Orders & products", "/shopify"], ["Store · TikTok Shop", "/tiktok"], ["Store · Amazon Store", "/amazon"],
  ["Market · Competitors", "/competitors"], ["Market · Market research", "/research"],
  ["Settings · Integrations", "/integrations"], ["Settings · Data sync", "/sync"]];

export function searchItems(brands: { slug: string; name: string; category: string | null }[], current?: { slug: string; name: string; storeBuilder?: boolean; onlineRetail?: boolean }, team = false): SearchItem[] {
  const out: SearchItem[] = [];
  const extra: [string, string][] = current?.storeBuilder ? [["Store builder", "/store"]] : [];
  const pages = PAGES.flatMap((row) => (row[1] === "/assets" && current?.onlineRetail ? [row, ["Line sheet", "/retail/linesheet"] as [string, string]] : [row]));
  if (current) for (const [label, path] of [...pages, ...extra]) out.push({ group: current.name, label, href: `/brands/${current.slug}${path}` });
  for (const b of brands) out.push({ group: "Brands", label: b.name, sub: b.category ?? undefined, href: `/brands/${b.slug}` });
  // Every brand's pages too, so “running” finds “Jmella · Campaigns · Running ads” from anywhere.
  for (const b of brands) if (b.slug !== current?.slug) for (const [label, path] of PAGES.slice(1)) out.push({ group: "Pages", label: `${b.name} · ${label}`, href: `/brands/${b.slug}${path}` });
  out.push({ group: "Workspace", label: "All brands", href: "/brands" }, { group: "Workspace", label: "Add a brand", href: "/brands/new" }, { group: "Workspace", label: "Leads", href: "/leads" }, { group: "Workspace", label: "Team", href: "/team" });
  if (team) out.push({ group: "Workspace", label: "Mail", href: "/mail" }, { group: "Workspace", label: "Creators", href: "/crawl" }, { group: "Workspace", label: "Retailers", href: "/retailers" });
  return out;
}

