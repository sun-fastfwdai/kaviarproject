/** A brand portal sign-in: letters, numbers, dots and dashes. Not an email address. */
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export function usernameOf(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  return USERNAME.test(v) ? v : null;
}
