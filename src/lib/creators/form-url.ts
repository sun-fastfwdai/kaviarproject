import { createHmac, timingSafeEqual } from "node:crypto";

/** Who a signup link was addressed to. The signature is what makes it ours. */
export type FormInvite = { handle?: string | null; email?: string | null; sig?: string | null };

const SIG_CHARS = 12;

export function signInvite(secret: string, token: string, invite: FormInvite): string {
  const message = [token, invite.handle?.trim().replace(/^@/, "").toLowerCase() ?? "", invite.email?.trim().toLowerCase() ?? ""].join("\n");
  return createHmac("sha256", secret).update(message).digest("base64url").slice(0, SIG_CHARS);
}

export function inviteSignatureValid(secret: string | null | undefined, token: string, invite: FormInvite | null | undefined): boolean {
  const offered = invite?.sig?.trim();
  if (!secret || !offered) return false;
  const expected = Buffer.from(signInvite(secret, token, invite ?? {}));
  const given = Buffer.from(offered);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function inviteQuery(invite: FormInvite): string {
  const params = new URLSearchParams();
  const handle = invite.handle?.trim().replace(/^@/, "");
  const email = invite.email?.trim();
  if (handle) params.set("u", handle);
  if (email) params.set("e", email);
  if (invite.sig && (handle || email)) params.set("s", invite.sig);
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function publicFormPath(token: string): string {
  return `/f/c/${token}`;
}
