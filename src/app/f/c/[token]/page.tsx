import { notFound } from "next/navigation";
import { readPublicForm } from "@/lib/creators/form";
import { SignupForm } from "./form";

export const metadata = { title: "Sign up" };
export const instant = false;

export default async function PublicFormPage({ params, searchParams }: PageProps<"/f/c/[token]">) {
  const { token } = await params;
  const sp = await searchParams;
  const invite = {
    handle: typeof sp.u === "string" ? sp.u : null,
    email: typeof sp.e === "string" ? sp.e : null,
    sig: typeof sp.s === "string" ? sp.s : null,
  };
  const form = await readPublicForm(token, invite);
  if (!form) notFound();
  const query = new URLSearchParams();
  if (invite.handle) query.set("u", invite.handle);
  if (invite.email) query.set("e", invite.email);
  if (invite.sig) query.set("s", invite.sig);
  const qs = query.toString();
  return (
    <div className="scroll" style={{ padding: "48px 20px", display: "flex", justifyContent: "center" }}>
      <SignupForm token={token} {...form} query={qs ? `?${qs}` : ""} />
    </div>
  );
}
