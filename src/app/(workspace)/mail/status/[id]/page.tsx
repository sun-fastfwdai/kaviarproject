import { notFound } from "next/navigation";
import { requireTeam } from "@/lib/auth";
import { mailTimeline } from "@/lib/mail/status";
import { Bar } from "@/components/shell/parts";

export const metadata = { title: "Mail timeline" };
export const instant = false;

/** One creator conversation, from draft through the mailbox that both sent and received. */
export default async function MailTimelinePage({ params }: { params: Promise<{ id: string }> }) {
  await requireTeam();
  const { id } = await params;
  const row = await mailTimeline(id);
  if (!row) notFound();
  const same = Boolean(row.mailbox && row.pin && row.mailbox === row.pin);
  return (
    <>
      <Bar crumbs={[{ label: "Workspace" }, { label: "Mail", href: "/mail" }, { label: "Status", href: "/mail/status" }, { label: row.name }]} />
      <div className="scroll">
        <div className="col g20" style={{ padding: "28px 32px", maxWidth: 800 }}>
          <div className="col g4">
            <h1 className="h1">{row.name}</h1>
            <p className="lead">{row.brand} · {row.email ?? "no email"}</p>
          </div>
          <div className="card" style={{ padding: 16 }}>
            <div className="sm">Thread mailbox: {row.mailbox ?? "none"}</div>
            <div className="sm">Pinned mailbox: {row.pin ?? "none"}</div>
            <div className={`notice${same ? "" : " red"}`} style={{ marginTop: 12 }}>
              {same ? "Send and receive use the same mailbox." : "Send and receive are not on the same mailbox yet."}
            </div>
          </div>
          <div className="card">
            {!row.items.length && <div className="sm i3" style={{ padding: 16 }}>No steps yet.</div>}
            {row.items.map((item, i) => (
              <div key={`${item.step}-${i}`} className="row g12" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
                <span className="xs i3" style={{ width: 130 }}>{item.at.toISOString().replace("T", " ").slice(0, 16)}</span>
                <span className="sm w5" style={{ width: 140 }}>{item.step}</span>
                <span className="xs i3 fill ell">{item.mailbox ? `${item.mailbox} · ` : ""}{item.detail}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
