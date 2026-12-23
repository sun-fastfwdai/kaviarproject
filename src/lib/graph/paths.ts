/** Graph-control calls the Kaviar admin may forward. Login stays on the crawl service. */
export const GRAPH_ACTIONS = {
  status: "GET",
  start: "POST",
  stop: "POST",
  "tikhub-key": "POST",
} as const;

export type GraphAction = keyof typeof GRAPH_ACTIONS;

export function graphAction(name: string): GraphAction | null {
  return name in GRAPH_ACTIONS ? (name as GraphAction) : null;
}

export function graphMethod(action: GraphAction, method: string): boolean {
  return GRAPH_ACTIONS[action] === method;
}

/** Session budget matches graph-control: 1 to 5000 TikHub requests. */
export function clampStartBody(raw: string | undefined): string {
  let parsed: Record<string, unknown> = {};
  try {
    const value = JSON.parse(raw || "{}") as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) parsed = value as Record<string, unknown>;
  } catch {
    parsed = {};
  }
  const asked = Number(parsed.maxRequests);
  parsed.maxRequests = Math.min(5000, Math.max(1, Number.isFinite(asked) ? Math.floor(asked) : 200));
  if (typeof parsed.continuous !== "boolean") parsed.continuous = true;
  parsed.platforms = ["tiktok"];
  return JSON.stringify(parsed);
}
