import "server-only";
import { env } from "@/lib/env";

export function enrichControlUrl(): string {
  const set = env.enrichControlUrl();
  if (set) return set;
  if (process.env.VERCEL_ENV === "production" || process.env.RAILWAY_ENVIRONMENT) return "";
  return "http://127.0.0.1:8794";
}

export function enrichControlToken(): string {
  return env.enrichControlToken();
}

export async function enrichControlFetch(path: string, init: { method: string; body?: string }): Promise<Response> {
  const base = enrichControlUrl();
  if (!base) return Response.json({ error: "Enrich control is not connected." }, { status: 503 });
  const token = enrichControlToken();
  try {
    return await fetch(`${base}${path}`, {
      method: init.method,
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: init.body,
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return Response.json({ error: "Enrich control is unreachable." }, { status: 502 });
  }
}
