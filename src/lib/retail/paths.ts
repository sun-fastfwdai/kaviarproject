/** Retail-control calls the Kaviar admin may forward. */
export const RETAIL_ACTIONS = {
  status: "GET",
  start: "POST",
  stop: "POST",
  ingest: "POST",
} as const;

export type RetailAction = keyof typeof RETAIL_ACTIONS;

export function retailAction(name: string): RetailAction | null {
  return name in RETAIL_ACTIONS ? (name as RetailAction) : null;
}

export function retailMethod(action: RetailAction, method: string): boolean {
  return RETAIL_ACTIONS[action] === method;
}

/** Crawl at most 10,000 domains in one run. Default is a small first batch. */
export const RETAIL_CRAWL_CAP = 10_000;
/** Ingest every filtered Foursquare place, up to this safety cap. */
export const RETAIL_INGEST_CAP = 1_000_000;

export function clampRetailStart(raw: string | undefined): string {
  let parsed: Record<string, unknown> = {};
  try {
    const value = JSON.parse(raw || "{}") as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  const asked = Number(parsed.limit);
  parsed.limit = Math.min(RETAIL_CRAWL_CAP, Math.max(1, Number.isFinite(asked) ? Math.floor(asked) : 20));
  return JSON.stringify(parsed);
}

export function clampRetailIngest(raw: string | undefined): string {
  let parsed: Record<string, unknown> = {};
  try {
    const value = JSON.parse(raw || "{}") as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  const asked = Number(parsed.cap);
  parsed.cap = Math.min(RETAIL_INGEST_CAP, Math.max(1, Number.isFinite(asked) ? Math.floor(asked) : RETAIL_INGEST_CAP));
  parsed.segment = parsed.segment === "maternity" ? "maternity" : "beauty";
  return JSON.stringify(parsed);
}
