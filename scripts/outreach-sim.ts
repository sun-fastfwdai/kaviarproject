/**
 * Real mail between two mailboxes we own: accepted, a rate negotiation, declined, and no answer. Without --confirm-send it only says
 * what is missing and what it would send. Staging defaults to sun@kaviarproject.com → jlee@kaviarproject.com.
 *
 *   npm run outreach:sim -- [--from sun@kaviarproject.com] [--to jlee@kaviarproject.com] [--as sun@kaviarproject.com] [--only accepted,declined] [--confirm-send]
 */
import { runSim, SCENARIOS, simProblems, type Scenario } from "../src/lib/creators/sim";
import { STAGING_SIM_FROM, STAGING_SIM_TO } from "../src/lib/mail/testRecipients";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 && !process.argv[i + 1]?.startsWith("--") ? process.argv[i + 1] ?? "" : ""; };
const pick = (flag: string, envName: string, fallback = "") => arg(flag) || (process.env[envName] ?? "").trim() || fallback;
const v = {
  from: pick("from", "OUTREACH_SIM_FROM", STAGING_SIM_FROM),
  to: pick("to", "OUTREACH_SIM_TO", STAGING_SIM_TO),
  as: pick("as", "OUTREACH_SIM_AS", STAGING_SIM_FROM),
}, only = arg("only").split(",").map((s) => s.trim()).filter((s): s is Scenario => s in SCENARIOS);

async function main(): Promise<number> {
  if (!v.from || !v.to || !v.as) {
    console.log("Usage: npm run outreach:sim -- --from <our brand mailbox> --to <our creator mailbox> --as <your team email> [--only accepted,negotiation,declined,silent] [--confirm-send]");
    return 2;
  }
  const problems = await simProblems(v), names = only.length ? only : (Object.keys(SCENARIOS) as Scenario[]);
  if (problems.length) { console.log(`Not ready:\n${problems.map((p) => `- ${p}`).join("\n")}`); return 1; }
  if (!process.argv.includes("--confirm-send")) {
    const mails = names.reduce((n, s) => n + SCENARIOS[s].sends + SCENARIOS[s].say.length, 0);
    console.log(`Ready. Nothing was sent.\n\nWith --confirm-send this sends ${mails} real emails between ${v.from} and ${v.to}, on a new campaign:\n${names.map((s) => `- ${s}: ${SCENARIOS[s].say[0] ? `answers "${SCENARIOS[s].say[0]}"` : "never answers"}`).join("\n")}`);
    return 0;
  }
  const report = await runSim({ ...v, only, log: (l) => console.log(l) });
  const bad = report.lines.filter((l) => !l.ok);
  console.log(`\n${report.campaign}: ${report.lines.length - bad.length} of ${report.lines.length} checks passed.`);
  return bad.length ? 1 : 0;
}

main().then((code) => process.exit(code), (e: Error) => { console.error(e.message); process.exit(1); });
