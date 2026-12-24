const ENRICH_CREATOR_ATTEMPTS = 3;

function statusOf(err: unknown) {
  return typeof err === "object" && err && "status" in err ? Number((err as { status?: number }).status) : 0;
}

function messageOf(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

/** Same-job retry for one creator. Missing users and unset keys stay failed. */
export function enrichRetryable(err: unknown) {
  const status = statusOf(err);
  const message = messageOf(err);
  if (status === 404 || /user does not exist|api_key is unset|key is unset/i.test(message)) return false;
  if (/tikhub returned no videos/i.test(message)) return true;
  if (/^(TikHub|OpenRouter):/i.test(message)) return true;
  return status === 408 || status === 409 || status === 429 || status >= 500
    || /provider returned error|timeout|temporar|overloaded|rate limit|invalid JSON|empty response|fetch failed|aborted/i.test(message);
}

export async function withCreatorRetry<T>(work: () => Promise<T>, o: { attempts?: number; waitMs?: number; onRetry?: (attempt: number, err: unknown) => void } = {}) {
  const attempts = Math.max(1, o.attempts ?? ENRICH_CREATOR_ATTEMPTS);
  const waitMs = Math.max(0, o.waitMs ?? 800);
  let last: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await work();
    } catch (err) {
      last = err;
      if (attempt === attempts - 1 || !enrichRetryable(err)) break;
      o.onRetry?.(attempt + 1, err);
      if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs * 2 ** attempt));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
