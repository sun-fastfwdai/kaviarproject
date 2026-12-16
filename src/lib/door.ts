/**
 * The Kaviar team's own sign-in page. Nothing links to it: brands, agencies and creators each have their own sign-in, and the public
 * "Sign in" only offers those three. The team is told this address. Set TEAM_LOGIN_KEY to move it.
 */
const key = () => (process.env.TEAM_LOGIN_KEY ?? "").replace(/[^a-zA-Z0-9-]/g, "") || "kv-7h2m-desk";
export const teamDoor = () => `/in/${key()}`;
export const isTeamDoor = (k: string) => k === key();
