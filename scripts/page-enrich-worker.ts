/**
 * Long-running page enrich worker for Railway.
 *
 *   tsx --conditions=react-server scripts/page-enrich-worker.ts
 *
 * Claims creators from the active enrich job and runs up to the job's
 * concurrency, capped by ENRICH_CONCURRENCY_MAX. TikHub calls share
 * ENRICH_TIKHUB_RPS.
 */
import { createServer } from "node:http";
import { runEnrichWorker } from "../src/lib/creators/page-enrich";

const port = Number(process.env.PORT || 8794);
createServer((req, res) => {
  if (req.url === "/healthz" || req.url === "/") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }
  res.writeHead(404);
  res.end();
}).listen(port, "0.0.0.0", () => {
  console.log(`page-enrich health on ${port}`);
});

runEnrichWorker().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : err);
  process.exit(1);
});
