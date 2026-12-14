/**
 * npm run password:set -- --email you@kaviar.ai
 * Sets a new password for a team or brand login. A stored password can't be read back (it is a one-way hash), so a forgotten one is
 * replaced. The new password is typed here, hidden, and never printed. Every device signed in with the old one is signed out.
 */
import { randomBytes, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { Pool } from "pg";

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

/** Ask for a line without showing what is typed. */
function hidden(label: string): Promise<string> {
  return new Promise((done, fail) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) return fail(new Error("Run this in a terminal, so the password can be typed hidden."));
    stdout.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const end = () => { stdin.setRawMode(false); stdin.pause(); stdin.off("data", on); stdout.write("\n"); };
    const on = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") { end(); return done(value); }
        if (ch === "\u0003") { end(); return fail(new Error("Cancelled.")); }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else if (ch >= " ") value += ch;
      }
    };
    stdin.on("data", on);
  });
}

async function main() {
  const email = arg("email")?.trim().toLowerCase();
  if (!email) throw new Error("Usage: npm run password:set -- --email you@kaviar.ai");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const found = await pool.query<{ id: string; name: string; role: string }>("select id, name, role from members where email = $1", [email]);
    const member = found.rows[0];
    if (!member) throw new Error(`No login with the email ${email}.`);
    const password = await hidden(`New password for ${member.name} (${member.role}): `);
    if (password.length < 10) throw new Error("Use at least 10 characters. Nothing was changed.");
    if ((await hidden("Type it again: ")) !== password) throw new Error("The two didn’t match. Nothing was changed.");
    const salt = randomBytes(16);
    const hash = (await promisify(scrypt)(password.normalize("NFKC"), salt, 64)) as Buffer;
    await pool.query("update members set password_hash = $1 where id = $2", [`scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`, member.id]);
    const out = await pool.query("delete from sessions where member_id = $1", [member.id]);
    console.log(`Password changed for ${email}. Signed out of ${out.rowCount ?? 0} device${out.rowCount === 1 ? "" : "s"}.`);
  } finally {
    await pool.end();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
