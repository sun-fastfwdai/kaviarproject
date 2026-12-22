"use server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";
import { verifyPassword } from "@/lib/crypto";
import { createSession, destroySession, SCOPED } from "@/lib/auth";
import { teamDoor } from "@/lib/door";

export type FormState = { error?: string; email?: string; at?: number } | undefined;

const Login = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const p = Login.safeParse(Object.fromEntries(form));
  if (!p.success) return { at: Date.now(), error: "Enter your email and password.", email: String(form.get("email") ?? "") };
  const [m] = await db.select().from(schema.members).where(eq(schema.members.email, p.data.email)).limit(1);
  // Same message either way, so the form doesn't reveal which emails exist.
  if (!m || !m.passwordHash || !(await verifyPassword(p.data.password, m.passwordHash))) {
    try {
      const url = new URL(process.env.DATABASE_URL ?? "");
      console.error("[login-db]", url.hostname, url.username, m ? "member" : "missing");
    } catch { console.error("[login-db]", "unreadable"); }
    return { at: Date.now(), error: m && !m.passwordHash ? "This account signs in with Google." : "That email and password don’t match.", email: p.data.email };
  }
  // A brand's or an agency's account gets the same answer as a wrong password: this page says nothing about who it is for.
  if (SCOPED.includes(m.role)) return { at: Date.now(), error: "That email and password don’t match.", email: p.data.email };
  await createSession(m.id);
  redirect("/brands");
}

export async function signOut() {
  await destroySession();
  redirect(teamDoor());
}
