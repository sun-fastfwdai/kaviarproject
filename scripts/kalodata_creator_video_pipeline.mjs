#!/usr/bin/env node
/**
 * Creators, their videos, and the product behind every video worth scoring.
 *
 * 1. creators  Pick 25 creators in each GMV level 1–4 and store one Kalodata
 *              video-rank page each. Only when the pulls table is empty, so a
 *              rerun does not quietly buy another hundred. Use --creators to
 *              add a batch on purpose.
 * 2. enrich    Copy videos with revenue >= $100 into
 *              tiktok_kalodata_video_enrich. A creator's GMV distribution is
 *              the videos table grouped by creator, so there is no perf table.
 * 3. videos    TikHub fetch_one_video for that queue, into
 *              tiktok_kalodata_video_ones. Gives the product id on the video.
 * 4. products  TikHub fetch_product_detail_v3 for each of those product ids.
 *              Price, discount, lifetime sales, rating. Kalodata has none of
 *              these and the video anchor reports price 0.
 * 5. payouts   Kalodata product rank per creator, for commission rate and the
 *              unit price the creator actually sold at.
 *
 *   node scripts/kalodata_creator_video_pipeline.mjs
 *   node scripts/kalodata_creator_video_pipeline.mjs --creators --per-level 75
 *   node scripts/kalodata_creator_video_pipeline.mjs --only products,payouts
 *
 * Writes only to localhost. 
 */
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "./ingest-db.mjs";
import { loadRootEnv } from "./ingest-db.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadRootEnv(root);

const STEPS = [
  { name: "creators", script: "scripts/kalodata_video_rank_sample.mjs", optIn: true },
  { name: "enrich", script: "scripts/kalodata_video_enrich_queue.mjs" },
  { name: "videos", script: "scripts/kalodata_video_ones.mjs" },
  { name: "products", script: "scripts/tiktok_shop_products.mjs" },
  { name: "payouts", script: "scripts/kalodata_product_rank.mjs" },
];

function databaseUrl() {
  if (!process.env.CRAWL_DATABASE_URL) throw new Error("CRAWL_DATABASE_URL is unset.");
  return process.env.CRAWL_DATABASE_URL;
}

function targetOf(url) {
  const parsed = new URL(url);
  const database = parsed.pathname.replace(/^\//, "") || "(server default)";
  return {
    local: parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1",
    label: `${parsed.host}/${database}`,
  };
}

function run(script, args = []) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [resolve(root, script), ...args], {
      cwd: root,
      stdio: "inherit",
    });
    child.on("exit", (code) => {
      if (code === 0) resolveRun();
      else reject(new Error(`${script} exited ${code}`));
    });
  });
}

function options(argv) {
  const only = new Set();
  const skip = new Set();
  let addCreators = false;
  let perLevel = "";
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--creators") addCreators = true;
    else if (arg === "--per-level") perLevel = argv[++index] || "";
    else if (arg === "--only") (argv[++index] || "").split(",").filter(Boolean).forEach((n) => only.add(n));
    else if (arg.startsWith("--only=")) arg.slice(7).split(",").filter(Boolean).forEach((n) => only.add(n));
    else if (arg === "--skip") (argv[++index] || "").split(",").filter(Boolean).forEach((n) => skip.add(n));
    else if (arg.startsWith("--skip=")) arg.slice(7).split(",").filter(Boolean).forEach((n) => skip.add(n));
    else throw new Error(`Unknown argument ${arg}`);
  }
  const known = new Set(STEPS.map((step) => step.name));
  for (const name of [...only, ...skip]) {
    if (!known.has(name)) throw new Error(`Unknown step ${name}. Known: ${[...known].join(", ")}`);
  }
  if (perLevel && !/^\d+$/.test(perLevel)) throw new Error("--per-level needs an integer.");
  return { only, skip, addCreators, perLevel };
}

async function main() {
  const { only, skip, addCreators, perLevel } = options(process.argv.slice(2));
  const url = databaseUrl();
  const target = targetOf(url);
  if (!target.local) throw new Error(`Refusing a non-local database: ${target.label}`);
  console.log(`database ${target.label}`);

  const prisma = new PrismaClient({ datasources: { db: { url } } });
  let pulls = 0;
  try {
    const counted = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS n FROM tiktok_kalodata_video_pulls
    `;
    pulls = counted[0].n;
  } finally {
    await prisma.$disconnect();
  }

  for (const step of STEPS) {
    if (only.size && !only.has(step.name)) continue;
    if (skip.has(step.name)) continue;
    if (step.optIn && !only.has(step.name) && !addCreators && pulls > 0) {
      console.log(`step ${step.name}: skipped, ${pulls} creators already pulled. Pass --creators to add another batch.`);
      continue;
    }
    console.log(`\n=== step ${step.name} ===`);
    const args = step.name === "creators" && perLevel ? ["--per-level", perLevel] : [];
    await run(step.script, args);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
