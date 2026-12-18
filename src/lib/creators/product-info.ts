export type ProductInfo = { name?: string; names?: string[] };

/** The products a campaign promotes. Older campaigns stored one name and no list. */
export function productNames(info: unknown): string[] {
  const row = info as ProductInfo | null;
  const listed = Array.isArray(row?.names) ? row.names.filter((name): name is string => typeof name === "string" && Boolean(name.trim())).map((name) => name.trim()) : [];
  const names = listed.length ? listed : row?.name?.trim() ? [row.name.trim()] : [];
  return [...new Set(names)].slice(0, 24);
}

export function productInfoOf(names: string[]): ProductInfo {
  const clean = [...new Set(names.map((name) => name.trim()).filter(Boolean))].slice(0, 24);
  return { name: clean.join(" · "), names: clean };
}
