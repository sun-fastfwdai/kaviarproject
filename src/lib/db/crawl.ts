import "server-only";
import { Pool } from "pg";
import { poolConfig } from "./pool-config";

const g = globalThis as unknown as { __kaviarCrawlPool?: Pool };

/** Crawl and enrich write here. There is no fallback to DATABASE_URL. */
export function crawlDatabaseUrl(): string {
  const url = process.env.CRAWL_DATABASE_URL?.trim();
  if (!url) throw new Error("CRAWL_DATABASE_URL is unset.");
  return url;
}

export function crawlPool(): Pool {
  if (g.__kaviarCrawlPool) return g.__kaviarCrawlPool;
  // Crawl uses the Supabase session pooler (pool_size 15). Leave headroom for monitoring.
  const max = Math.max(4, Math.min(12, Number(process.env.ENRICH_DB_POOL || 10) || 10));
  const pool = new Pool(poolConfig(crawlDatabaseUrl(), max));
  g.__kaviarCrawlPool = pool;
  return pool;
}
