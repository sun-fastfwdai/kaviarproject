import Link from "next/link";
import { requireTeam } from "@/lib/auth";
import { mailStatus } from "@/lib/mail/status";
import { Bar } from "@/components/shell/parts";

export const metadata = { title: "Mail status" };
export const instant = false;

const toneClass = (tone: string) => (tone === "bad" ? "red" : tone === "warn" ? "amber" : tone === "off" ? "" : "green");

/** Team view of every outreach mail step. Brand logins never reach this page. */
export default async function MailStatusPage() {
  await requireTeam();
  const status = await mailStatus();
  return (
    <>
      <Bar crumbs={[{ label: "Workspace" }, { label: "Mail", href: "/mail" }, { label: "Status" }]} />
      <div className="scroll">
        <div className="col g20" style={{ padding: "28px 32px", maxWidth: 1040 }}>
          <div className="col g4">
            <h1 className="h1">Mail status</h1>
            <p className="lead">Every send, receive, cron, push, token, and watch step.</p>
          </div>

          <div className="card">
            <div className="row between" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">System</span>
            </div>
            {status.system.map((card) => (
              <div key={card.key} className="row g12" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)", alignItems: "center" }}>
                <span className="sm w5" style={{ width: 120 }}>{card.label}</span>
                <span className={`pill ${toneClass(card.tone)}`}>{card.value}</span>
                <span className="xs i3 fill">{card.detail}</span>
              </div>
            ))}
          </div>

          <div className="card">
            <div className="row between" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">Pipeline</span>
            </div>
            <div className="row g12" style={{ padding: 16, flexWrap: "wrap" }}>
              {status.pipeline.map((item) => (
                <div key={item.key} className="col g4" style={{ minWidth: 120 }}>
                  <span className="xs i3">{item.label}</span>
                  <span className="h1 tnum">{item.value}</span>
                </div>
              ))}
            </div>
            {status.deferred.length > 0 && (
              <div className="xs i3" style={{ padding: "0 16px 16px" }}>
                Deferred: {status.deferred.map((d) => `${d.reason} ${d.n}`).join(" · ")}
              </div>
            )}
          </div>

          <div className="card">
            <div className="row between" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">Mailboxes</span>
            </div>
            {!status.mailboxes.length && <div className="sm i3" style={{ padding: 16 }}>No mailboxes yet.</div>}
            {status.mailboxes.map((b) => (
              <div key={b.id} className="row g12" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)", alignItems: "center" }}>
                <span className="col fill" style={{ minWidth: 0 }}>
                  <span className="sm w5 ell">{b.email}</span>
                  <span className="xs i3 ell">{b.brands.length ? b.brands.join(", ") : "Not assigned"} · {b.canRead ? "send and read" : "send only"}</span>
                </span>
                <span className={`pill ${b.status === "connected" ? "green" : ""}`}>{b.status}</span>
                {b.stalePush && <span className="pill amber">push stale</span>}
                <span className="xs i3" style={{ width: 180 }}>{b.lastError ?? (b.lastPushAt ? "push seen" : "no push")}</span>
              </div>
            ))}
          </div>

          <div className="card">
            <div className="row between" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">Stuck checks</span>
            </div>
            {status.stuck.map((row) => (
              <div key={row.key} className="row between" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
                <span className="sm">{row.label}</span>
                <span className={`pill ${row.count ? "amber" : "green"}`}>{row.count}</span>
              </div>
            ))}
          </div>

          <div className="card">
            <div className="row between" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">Recent failures</span>
            </div>
            {!status.failures.length && <div className="sm i3" style={{ padding: 16 }}>No failed steps recorded.</div>}
            {status.failures.map((ev) => (
              <div key={ev.id} className="row g12" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
                <span className="xs i3" style={{ width: 130 }}>{ev.at.toISOString().replace("T", " ").slice(0, 16)}</span>
                <span className="sm w5" style={{ width: 160 }}>{ev.step}</span>
                <span className="xs i3 fill ell">{ev.detail}</span>
              </div>
            ))}
          </div>

          <div className="card">
            <div className="row between" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">Conversations</span>
            </div>
            {!status.conversations.length && <div className="sm i3" style={{ padding: 16 }}>No threads yet.</div>}
            {status.conversations.map((c) => (
              <Link key={c.id} href={`/mail/status/${c.id}`} className="row g12 hv" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
                <span className="col fill" style={{ minWidth: 0 }}>
                  <span className="sm w5 ell">{c.name}</span>
                  <span className="xs i3 ell">{c.brand} · {c.email ?? "no email"} · {c.mailbox ?? "no mailbox"}</span>
                </span>
                <span className="pill">{c.contact}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
