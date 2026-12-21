#!/usr/bin/env node
/** Reply as the creator against the local mailbox. */
const args = process.argv.slice(2);
const valuesAfter = (flag) => args.reduce((out, arg, i) => (arg === flag && args[i + 1] ? [...out, args[i + 1]] : out), []);
const valueAfter = (flag) => valuesAfter(flag)[0];
const base = (valueAfter("--base") ?? `http://127.0.0.1:${process.env.PORT ?? "3000"}`).replace(/\/$/, "");
const url = `${base}/api/dev/mail/reply`;

if (args.includes("--list")) {
  const res = await fetch(url);
  console.log(await res.text());
  process.exit(res.ok ? 0 : 1);
}

const threadId = valueAfter("--thread");
const texts = valuesAfter("--text");
if (!threadId || !texts.length) {
  console.error("Usage: node scripts/local-reply.mjs --list | --thread <id> --text <reply> [--text <reply>] [--duplicate]");
  process.exit(1);
}
const res = await fetch(url, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ threadId, texts, duplicate: args.includes("--duplicate") }),
});
console.log(await res.text());
process.exit(res.ok ? 0 : 1);
