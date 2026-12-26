import "server-only";

const textOf = (e: unknown): string => {
  if (e instanceof Error) return `${e.message} ${e.cause instanceof Error ? e.cause.message : ""} ${"code" in e ? String((e as { code?: unknown }).code ?? "") : ""}`;
  return String(e);
};

/** Postgres was restarting, or the pooler dropped the connection. Safe to try the same read or write again. */
export function dbTransient(e: unknown): boolean {
  return /recovery mode|not accepting connections|Connection terminated|ECONNRESET|ECONNREFUSED|57P03|57P01|08006|08003/i.test(textOf(e));
}

/** Run `work` again when the database was briefly unavailable. Other errors still throw. */
export async function withDbRetry<T>(work: () => Promise<T>, tries = 4): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try { return await work(); }
    catch (e) {
      last = e;
      if (!dbTransient(e) || i === tries - 1) throw e;
      await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw last;
}
