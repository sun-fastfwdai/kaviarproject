import "server-only";
import type { QueryResult, QueryResultRow } from "pg";
import { crawlPool } from "./crawl";
import { pool as appPool } from "./index";

function pool() {
  return process.env.KAVIAR_CRAWL_WRITER === "1" ? crawlPool() : appPool;
}

const g = globalThis as unknown as {
  __kaviarReadCache?: Map<string, { at: number; value: unknown; pending?: Promise<unknown> }>;
};

/** Share one in-flight dashboard read across a warm instance, then reuse it briefly. */
export async function cachedRead<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const cache = g.__kaviarReadCache ?? new Map();
  g.__kaviarReadCache = cache;
  const hit = cache.get(key);
  if (hit?.pending) return hit.pending as Promise<T>;
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const pending = load().then((value) => {
    cache.set(key, { at: Date.now(), value });
    return value;
  }).catch((err) => {
    cache.delete(key);
    throw err;
  });
  cache.set(key, { at: hit?.at ?? 0, value: hit?.value, pending });
  return pending;
}

/** Dashboard counts should fail before they pin a pooler backend for a minute. */
export async function timedPoolQuery<T extends QueryResultRow>(text: string, params: unknown[] = [], timeoutMs = 25000): Promise<QueryResult<T>> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('statement_timeout', $1, true)", [`${timeoutMs}ms`]);
    const result = await client.query<T>(text, params);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch { /* The pooler may already have dropped the backend. */ }
    throw err;
  } finally {
    client.release();
  }
}
