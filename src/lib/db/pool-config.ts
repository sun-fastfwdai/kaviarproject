import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PoolConfig } from "pg";

/** sslrootcert=<file> → verified TLS with that CA (Supabase's root), resolved from the app root on any host. */
export function poolConfig(connection: string, max: number): PoolConfig {
  const url = new URL(connection);
  const ca = url.searchParams.get("sslrootcert");
  if (!ca) return { connectionString: url.toString(), max };
  url.searchParams.delete("sslrootcert");
  url.searchParams.delete("sslmode");
  return { connectionString: url.toString(), max, ssl: { ca: readFileSync(join(process.cwd(), ca), "utf8"), rejectUnauthorized: true } };
}
