/**
 * Local stand-in for Gmail. `LOCAL_INFRA=1` keeps outreach mail on this machine.
 * `VERCEL` turns it off so a deployment never writes mail to a container disk.
 */
export function localInfraEnabled(): boolean {
  if (process.env.VERCEL) return false;
  return process.env.LOCAL_INFRA === "1";
}

/** Where the dev server answers its own push notification. */
export function localBaseUrl(): string {
  return `http://127.0.0.1:${process.env.PORT ?? "3000"}`;
}
