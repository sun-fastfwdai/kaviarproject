import "server-only";
import { retailAction, retailMethod, type RetailAction } from "./paths";

export { retailAction, retailMethod, type RetailAction };

function read(name: string): string {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : "";
}

/** Local retail crawl control listens on 8793. A deployment needs RETAIL_CONTROL_URL. */
export function retailControlUrl(): string {
  const set = read("RETAIL_CONTROL_URL").replace(/\/$/, "");
  if (set) return set;
  if (process.env.VERCEL_ENV === "production" || process.env.RAILWAY_ENVIRONMENT) return "";
  return "http://127.0.0.1:8793";
}

export function retailControlToken(): string {
  return read("RETAIL_CONTROL_TOKEN");
}

export async function retailControlFetch(action: RetailAction, init: { method: string; body?: string }): Promise<Response> {
  if (!retailMethod(action, init.method)) {
    return Response.json({ error: "That retail crawl action is not allowed." }, { status: 405 });
  }
  const base = retailControlUrl();
  if (!base) return Response.json({ error: "Retail crawl control is not connected." }, { status: 503 });
  const token = retailControlToken();
  const timeout = action === "ingest" ? 180_000 : 20_000;
  try {
    return await fetch(`${base}/api/${action}`, {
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
    return Response.json({ error: "Retail crawl control is unreachable." }, { status: 502 });
  }
}
