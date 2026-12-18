import type { SearchItem } from "./search";

const PAGES: [string, string][] = [["Overview", ""], ["Today", "/today"], ["Shopify · Brand", "/brand"], ["Shopify · Brand Assets", "/assets"], ["Shopify · Customer Reviews", "/reviews"], ["Ad Campaigns", "/campaigns"], ["Ad Campaigns · New campaign", "/campaigns/new"],
  ["Ad Campaigns · Running ads", "/performance"], ["Ad Campaigns · Meta Ads data", "/meta"], ["Ad Campaigns · Audience test", "/audience"], ["Ad Campaigns · Run ads", "/run"],
  ["UGC Creators · Creative Studio", "/creators"], ["UGC Creators · Discover", "/creators"], ["UGC Creators · Boards", "/creators/boards"], ["UGC Creators · Briefs", "/creators/briefs"], ["UGC Creators · Creator Campaigns", "/creators/campaigns"], ["UGC Creators · Creator Pool", "/creators/roster"], ["UGC Creators · Content Library", "/creators/content"],
  ["Offline Retail", "/offline-retail"], ["Customer Service", "/customer-service"],
  ["Store · Health: SEO, AI search, speed", "/seo"], ["Store · Inventory", "/inventory"], ["Store · Orders & products", "/shopify"],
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
  if (team) out.push({ group: "Workspace", label: "Mail", href: "/mail" });
  return out;
}
