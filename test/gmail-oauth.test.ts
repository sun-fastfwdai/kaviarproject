import { describe, expect, it } from "vitest";

process.env.GOOGLE_CLIENT_ID = "client";
process.env.GOOGLE_CLIENT_SECRET = "secret";
process.env.APP_URL = "http://localhost:3000";

describe("Gmail connect redirect", () => {
  it("returns Google to the host that started the mailbox connect", async () => {
    const { gmailAuthorizeUrl, gmailRedirectUri } = await import("@/lib/mail/gmail");
    const origin = "https://kaviarproject-git-dev-sun-fastfwdais-projects.vercel.app";
    expect(gmailRedirectUri(origin)).toBe(`${origin}/api/auth/oauth/google/callback`);
    const url = new URL(gmailAuthorizeUrl("state", origin));
    expect(url.searchParams.get("redirect_uri")).toBe(`${origin}/api/auth/oauth/google/callback`);
    expect(url.searchParams.get("redirect_uri")).not.toContain("localhost");
  });

  it("strips a trailing slash on the origin", async () => {
    const { gmailRedirectUri } = await import("@/lib/mail/gmail");
    expect(gmailRedirectUri("https://kaviarproject.com/")).toBe("https://kaviarproject.com/api/auth/oauth/google/callback");
  });
});
