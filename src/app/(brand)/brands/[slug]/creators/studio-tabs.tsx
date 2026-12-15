import Link from "next/link";

const TABS = [
  ["discover", "Discover", ""],
  ["boards", "Boards", "/boards"],
  ["briefs", "Briefs", "/briefs"],
] as const;

/** Discover, then Boards, then Briefs. They live inside Creative Studio, not in the sidebar. */
export function StudioTabs({ slug, tab }: { slug: string; tab: "discover" | "boards" | "briefs" }) {
  const base = `/brands/${slug}/creators`;
  return (
    <div className="tabs" role="tablist">
      {TABS.map(([id, label, path]) => (
        <Link key={id} href={`${base}${path}`} role="tab" aria-selected={tab === id} className={`tab${tab === id ? " on" : ""}`}>{label}</Link>
      ))}
    </div>
  );
}
