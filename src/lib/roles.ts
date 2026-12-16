/** Roles and where each one lives. No server imports, so scripts and tests can use it. */

/** Logins that see only the brands listed for them: a brand's own login, and an agency's (the brands it looks after). */
export const SCOPED = ["brand", "agency"];
/** A member's own dashboard: the team's workspace, a brand's portal, or an agency's list of brands. */
export const homeOf = (m: { role: string }) => (m.role === "agency" ? "/agency" : m.role === "brand" ? "/portal" : "/brands");
