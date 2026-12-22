/** Outreach mail has to arrive as a readable letter, not as the raw MIME source. */
import { describe, expect, it } from "vitest";
import { buildGmailRaw } from "@/lib/mail/mime";

function decode(raw: string) {
  return Buffer.from(raw, "base64url").toString("utf8");
}

function split(message: string) {
  const at = message.indexOf("\r\n\r\n");
  expect(at).toBeGreaterThan(0);
  return { headers: message.slice(0, at), body: message.slice(at + 4) };
}

function plainText(body: string) {
  const match = body.match(/Content-Type: text\/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/);
  expect(match?.[1]).toBeTruthy();
  return Buffer.from(match![1].replace(/\s+/g, ""), "base64").toString("utf8");
}

describe("gmail mime", () => {
  it("puts Content-Type in the headers so the letter is readable", () => {
    const raw = buildGmailRaw({
      accessToken: "t", from: "kayach@hellokayandkaya.com", fromName: "The Raume",
      to: "sun+mime@kaviarproject.com", subject: "Hello", text: "Hi Kaviar,\n\nWould you like to take part?",
      messageId: "<mime@kaviar>", stopUrl: "https://kaviarproject.com/api/u/stop",
    });
    const { headers, body } = split(decode(raw));
    expect(headers).toMatch(/^Content-Type: multipart\/alternative; boundary="kaviar_alt_/m);
    expect(headers).toContain("MIME-Version: 1.0");
    expect(body.startsWith("Content-Type:")).toBe(false);
    expect(body.startsWith("--kaviar_alt_")).toBe(true);
    expect(plainText(body)).toBe("Hi Kaviar,\n\nWould you like to take part?");
  });

  it("keeps an attachment letter as multipart mixed, with the readable alternative inside", () => {
    const raw = buildGmailRaw({
      accessToken: "t", from: "kayach@hellokayandkaya.com", to: "sun+mime@kaviarproject.com",
      subject: "Hello", text: "See the file.", messageId: "<file@kaviar>",
      attachments: [{ filename: "note.txt", contentType: "text/plain", content: Buffer.from("hello") }],
    });
    const { headers, body } = split(decode(raw));
    expect(headers).toMatch(/^Content-Type: multipart\/mixed; boundary="kaviar_mixed_/m);
    expect(body.startsWith("--kaviar_mixed_")).toBe(true);
    expect(body).toContain("Content-Type: multipart/alternative; boundary=\"kaviar_alt_");
    expect(plainText(body)).toBe("See the file.");
  });
});
