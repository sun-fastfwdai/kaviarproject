/**
 * Long-running page enrich worker for Railway.
 *
 *   tsx --conditions=react-server scripts/page-enrich-worker.ts
 *
 * Claims creators from the active enrich job and runs up to the job's
 * concurrency, capped by ENRICH_CONCURRENCY_MAX. TikHub calls share
 * ENRICH_TIKHUB_RPS. Start, stop, and scale arrive over HTTP so the web app
 * never writes the crawl database.
 */
process.env.KAVIAR_CRAWL_WRITER = "1";

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const port = Number(process.env.PORT || 8794);

function tokenOk(req: IncomingMessage) {
  const expected = process.env.ENRICH_CONTROL_TOKEN?.trim() ?? "";
  if (!expected) return process.env.RAILWAY_ENVIRONMENT ? false : true;
  const header = req.headers.authorization ?? "";
  return header === `Bearer ${expected}`;
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function main() {
  const { latestJob, scaleEnrich, startEnrich, stopEnrich, runEnrichWorker } = await import("../src/lib/creators/page-enrich");
  const { publishCreatorCatalog } = await import("./publish-creator-catalog");

  createServer((req, res) => {
    void (async () => {
      if (req.url === "/healthz" || req.url === "/") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("ok");
        return;
      }
      if (!tokenOk(req)) {
        send(res, 401, { error: "Enrich control refused the token." });
        return;
      }
      try {
        if (req.method === "GET" && req.url === "/job") {
          send(res, 200, { job: await latestJob() });
          return;
        }
        if (req.method === "POST" && (req.url === "/start" || req.url === "/stop" || req.url === "/scale")) {
          const raw = await readBody(req);
          const body = raw ? JSON.parse(raw) as { source?: string; q?: string; emailOnly?: boolean; enriched?: string; before?: string | null; concurrency?: number } : {};
          if (req.url === "/stop") {
            await stopEnrich();
            send(res, 200, { job: await latestJob() });
            return;
          }
          if (req.url === "/scale") {
            await scaleEnrich(Number(body.concurrency));
            send(res, 200, { job: await latestJob() });
            return;
          }
          const id = await startEnrich({
            source: body.source === "affiliate" ? "affiliate" : "crawl",
            q: typeof body.q === "string" ? body.q : "",
            emailOnly: body.emailOnly !== false,
            enriched: body.enriched === "yes" || body.enriched === "all" ? body.enriched : "no",
            before: body.before || null,
            concurrency: body.concurrency,
          });
          send(res, 200, { id, job: await latestJob() });
          return;
        }
        send(res, 404, { error: "Unknown enrich action." });
      } catch (err) {
        send(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
    })();
  }).listen(port, "0.0.0.0", () => {
    console.log(`page-enrich health on ${port}`);
  });

  const publishEvery = Math.max(5000, Number(process.env.ENRICH_PUBLISH_MS || 15000) || 15000);
  setInterval(() => {
    void publishCreatorCatalog().catch((err) => {
      console.error(`[enrich] publish: ${err instanceof Error ? err.message : String(err)}`);
    });
  }, publishEvery);

  await runEnrichWorker();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : err);
  process.exit(1);
});
