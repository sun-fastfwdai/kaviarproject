import "server-only";
import { env } from "@/lib/env";
import { graphAction, graphMethod, type GraphAction } from "./paths";

export { graphAction, graphMethod, type GraphAction };

/** Local crawl control listens on 8791. A deployment needs GRAPH_CONTROL_URL. */
export function graphControlUrl(): string {
  const set = env.graphControlUrl();
  if (set) return set;
  if (process.env.VERCEL_ENV === "production" || process.env.RAILWAY_ENVIRONMENT) return "";
  return "http://127.0.0.1:8791";
}

export function graphControlToken(): string {
  return env.graphControlToken();
}

export async function graphControlFetch(action: GraphAction, init: { method: string; search?: string; body?: string }): Promise<Response> {
  if (!graphMethod(action, init.method)) {
    return Response.json({ error: "That crawl action is not allowed." }, { status: 405 });
  }
  const base = graphControlUrl();
  if (!base) return Response.json({ error: "Crawl control is not connected." }, { status: 503 });
  const token = graphControlToken();
  const timeout = action === "status" && init.search?.includes("refresh=1") ? 120_000 : 20_000;
  try {
    return await fetch(`${base}/api/${action}${init.search ?? ""}`, {
      method: init.method,
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: init.body,
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    return Response.json({ error: "Crawl control is unreachable." }, { status: 502 });
  }
}
