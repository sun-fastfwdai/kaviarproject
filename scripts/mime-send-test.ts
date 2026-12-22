/**
 * Send three readable test letters to inboxes we own, from the Raume pool.
 * Used after the MIME header fix so a person can check the inbox, not spam source.
 */
import { inArray } from "drizzle-orm";
import { db, schema } from "../src/lib/db";
import { newMessageId, postGmail } from "../src/lib/mail/mime";
import { gmailAccess } from "../src/lib/mail/tokens";
import { isAllowedTestCreatorEmail } from "../src/lib/mail/testRecipients";

const letters = [
  { from: "choech@hellokayandkaya.com", to: "sun+mimefix1@kaviarproject.com", subject: "MIME fix test 1", text: "Hi Sun,\n\nThis is MIME fix test 1. If you can read this sentence, the letter is no longer raw source.\n\nThe Raume" },
  { from: "kayach@hellokayandkaya.com", to: "sun+mimefix2@kaviarproject.com", subject: "MIME fix test 2", text: "Hi Sun,\n\nThis is MIME fix test 2. If you can read this sentence, the letter is no longer raw source.\n\nThe Raume" },
  { from: "choech@hellokayandkaya.com", to: "sun+mimefix3@kaviarproject.com", subject: "MIME fix test 3", text: "Hi Sun,\n\nThis is MIME fix test 3. If you can read this sentence, the letter is no longer raw source.\n\nThe Raume" },
];

async function main() {
  if ((process.env.LOCAL_INFRA ?? "").trim() === "1") throw new Error("LOCAL_INFRA must be off for a real inbox test");
  for (const letter of letters) {
    if (!isAllowedTestCreatorEmail(letter.to)) throw new Error(`Refusing ${letter.to}`);
  }
  const boxes = await db.select({ id: schema.emailConnections.id, email: schema.emailConnections.email, status: schema.emailConnections.status })
    .from(schema.emailConnections)
    .where(inArray(schema.emailConnections.email, [...new Set(letters.map((l) => l.from))]));
  const byEmail = new Map(boxes.map((b) => [b.email, b]));
  for (const letter of letters) {
    const box = byEmail.get(letter.from);
    if (!box || box.status !== "connected") throw new Error(`${letter.from} is not connected`);
    const live = await gmailAccess(box.id);
    const sent = await postGmail({
      accessToken: live.token, from: live.email, fromName: "The Raume", to: letter.to,
      subject: letter.subject, text: letter.text, messageId: newMessageId(),
    });
    console.log(`${letter.from} → ${letter.to} id=${sent.id}`);
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
