/** The emails' look: every kind of email has its picture, strangers' words stay words, and nothing points at the team's own sign-in. */
import { existsSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { ART, layout, letter, type Art } from "@/lib/mail/layout";
import { withoutButtonLine } from "@/lib/creators/composer";
import { teamDoor } from "@/lib/door";

beforeAll(() => { process.env.APP_URL = "https://kaviar.example"; });
const arts = Object.keys(ART) as Art[];

describe("emails", () => {
  it.each(arts)("%s: the picture exists, is small, and says its words when pictures are blocked", (art) => {
    const file = `public/mail/${art}.gif`;
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file).length).toBeLessThan(60_000);
    const { html } = layout({ art, lines: ["Hi Ana,", "Words."] });
    expect(html).toContain(`src="https://kaviar.example/mail/${art}.gif"`);
    expect(html).toContain(`alt="${ART[art]}"`);
  });
  it("pictures load for someone who isn't signed in", () => {
    const matcher = readFileSync("src/proxy.ts", "utf8").match(/matcher: \["(.+)"\]/)![1].replace(/\\\\/g, "\\"), gate = new RegExp(`^${matcher}$`);
    for (const p of ["/mail/code.gif", "/mail/mark.png"]) expect(gate.test(p)).toBe(false); // not stopped by the sign-in gate
    expect(gate.test("/brands")).toBe(true);
  });
  it("steps, notes and facts become rows; the words themselves are never changed", () => {
    const lines = ["Hi Ana,", "What happens next:", "1. Open it.", "2. Film it.", "• 0:12 Louder here", "• Keep the last shot", "Fee: $150", "Track it: https://www.ups.com/track?a=1&b=2"], { html, text } = layout({ lines, button: { label: "Open", href: "https://kaviar.example/creator/login?k=a.b&c=1" } });
    expect(html.match(/<tr><td valign="top"/g)).toHaveLength(6);
    expect(html).toContain(">0:12</td>");
    expect(html).toContain('href="https://www.ups.com/track?a=1&amp;b=2"');
    expect(html).toContain(">ups.com</a>");
    expect(text).toBe([...lines, "", "Open: https://kaviar.example/creator/login?k=a.b&c=1", "", "Kaviar"].join("\n"));
  });
  it("what a stranger typed can't become part of the page", () => {
    const evil = `<img src=x onerror="alert(1)">`, { html } = layout({ lines: [`${evil} asked for a call.`, `Brand: ${evil}`, `Website: javascript:alert(1)`, `1. ${evil}`, `• ${evil}`, `Site: https://x.example/"><script>`], foot: evil, code: evil, button: { label: evil, href: `https://a.example/"${evil}` } });
    expect(html).not.toMatch(/<img src=x|<script|href="javascript/);
  });
  it("a brand's own shoppers see the brand, not Kaviar, and their reply as it was written", () => {
    const { html, text } = layout({ from: "Lumi & Co", art: "mail", lines: ["Your order: it left today."], foot: "Lumi & Co · Customer service" });
    expect(html).toContain("Lumi &amp; Co</td>");
    expect(html).not.toMatch(/Kaviar|\/mail\//i);
    expect(html).toContain("Your order: it left today.</p>");
    expect(text).not.toContain("Kaviar");
  });
  it("the code stays one piece, so it can be copied", () => { expect(layout({ art: "code", lines: ["Your sign-in code:"], code: "482913" }).html).toContain(">482913</td>"); });
  it("an agent's email is in the same layout: the brand on top, a picture, its list as rows, one button, and the way out underneath", () => {
    const body = "Hi Ana,\n\nHere is what it involves:\n- You get the serum free.\n- The idea: film it your way.\n\nOne thing: reply if you have a question.\n\nLumi & Co";
    const html = letter({ body, brand: "Lumi & Co", art: "hi", button: { label: "Sign up", href: "https://kaviar.example/f/c/t?a=1&b=2" }, stop: { href: "https://kaviar.example/stop/x", postal: "1 Main St" } });
    expect(html).toContain("Lumi &amp; Co</td></tr><tr><td style=\"padding:0;border-bottom"); // the brand, then the picture
    expect(html).toContain('src="https://kaviar.example/mail/hi.gif"');
    expect(html).not.toContain("mark.png");
    expect(html.match(/<tr><td valign="top"/g)).toHaveLength(2); // the two list lines, and nothing else
    expect(html).toContain("One thing: reply if you have a question.</p>"); // a sentence with a colon stays a sentence
    expect(html).toContain('href="https://kaviar.example/f/c/t?a=1&amp;b=2"');
    expect(html).toContain('<a href="https://kaviar.example/stop/x" style="color:#4E4E48">Stop hearing from us</a> · 1 Main St');
    expect(html).toContain("background:#F7F6F2"); // the same paper as every other email
  });
  it("what an agent's email quotes from a stranger can't become part of the page", () => {
    const evil = `<img src=x onerror="alert(1)">`, html = letter({ body: `Hi ${evil},\n\n- ${evil}\n\nhttps://x.example/"><script>alert(1)</script>`, brand: evil });
    expect(html).not.toMatch(/<img src=x|<script/);
  });
  it("a first email never points at a button it does not have", () => {
    const body = "Hi Ana,\n\nWe would love to send you the serum.\n\nIf this sounds good, the Sign up button is below.\n\nLumi";
    expect(withoutButtonLine(body)).toBe("Hi Ana,\n\nWe would love to send you the serum.\n\nReply to this email if you would like to take part.\n\nLumi");
    expect(withoutButtonLine("Hi Ana,\n\nWould you like to take part?\n\nLumi")).toBe("Hi Ana,\n\nWould you like to take part?\n\nLumi");
  });
  it("no email names the team's sign-in", () => { for (const art of arts) expect(layout({ art, lines: ["Hi"] }).html).not.toContain(teamDoor()); });
});
