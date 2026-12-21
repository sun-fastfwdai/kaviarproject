import "server-only";

const DATASET = "kaviar-mail";

export type AxiomEvent = Record<string, string | number | boolean | null | undefined>;

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

function redact(value: string | number | boolean | null | undefined): string | number | boolean | null | undefined {
  return typeof value === "string" ? value.replace(EMAIL, "[email]") : value;
}

function token(): string | undefined {
  const value = process.env.AXIOM_TOKEN?.trim();
  return value || undefined;
}

function dataset(): string {
  return process.env.AXIOM_DATASET?.trim() || DATASET;
}

function source(): string {
  return process.env.VERCEL_ENV ?? "local";
}

function ingestUrl(): string {
  const edge = process.env.AXIOM_URL?.trim();
  if (edge) return `${edge.replace(/\/$/, "")}/v1/ingest/${dataset()}`;
  return `https://api.axiom.co/v1/datasets/${dataset()}/ingest`;
}

/** Send telemetry. A failed ingest must not fail the request that produced it. */
export async function ingestAxiom(events: AxiomEvent[]): Promise<void> {
  const key = token();
  if (!key || events.length === 0) return;
  try {
    const res = await fetch(ingestUrl(), {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(events.map((event) => {
        const clean = Object.fromEntries(Object.entries(event).map(([name, value]) => [name, redact(value)]));
        return { source: source(), _time: new Date().toISOString(), ...clean };
      })),
    });
    if (!res.ok) console.error("[axiom]", res.status, (await res.text()).slice(0, 200));
  } catch (error) {
    console.error("[axiom]", error instanceof Error ? error.message : error);
  }
}

export async function withCronLog<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const started = Date.now();
  await ingestAxiom([{ kind: "cron", name, status: "running" }]);
  try {
    const result = await fn();
    await ingestAxiom([{ kind: "cron", name, status: "success", ms: Date.now() - started }]);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await ingestAxiom([{ kind: "cron", name, status: "error", ms: Date.now() - started, error: message.slice(0, 500) }]);
    throw error;
  }
}
