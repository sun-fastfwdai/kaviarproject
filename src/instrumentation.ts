/** Local stand-in for the mail cron. Deployments drain queues from Vercel Cron and GitHub Actions. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { localInfraEnabled } = await import("./lib/localInfra");
  if (!localInfraEnabled()) return;
  const g = globalThis as { __kaviarMailTick?: boolean };
  if (g.__kaviarMailTick) return;
  g.__kaviarMailTick = true;
  const tick = async () => {
    try {
      const { drainMailQueue } = await import("./lib/mail/queue");
      await drainMailQueue();
    } catch (error) {
      console.error("[local mail]", error instanceof Error ? error.message : error);
    }
  };
  setInterval(() => { void tick(); }, 15_000);
}
