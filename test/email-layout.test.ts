/** The emails' look: every kind of email has its picture, strangers' words stay words, and nothing points at the team's own sign-in. */
import { existsSync, readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { ART, layout, type Art } from "@/lib/mail/layout";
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
  it("no email names the team's sign-in", () => { for (const art of arts) expect(layout({ art, lines: ["Hi"] }).html).not.toContain(teamDoor()); });
});
