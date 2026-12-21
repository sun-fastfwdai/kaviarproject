import Link from "next/link";
import { requireTeam } from "@/lib/auth";
import { env } from "@/lib/env";
import { listMailBrands, listPool, MAILBOX_DAILY_CAP, paceLabel } from "@/lib/mail/data";
import { Bar } from "@/components/shell/parts";
import { Icon } from "@/components/icon";
import { addLocalMailbox, disconnectMailbox } from "./actions";
import { localInfraEnabled } from "@/lib/localInfra";

export const metadata = { title: "Mail" };
export const instant = false;

const NOTE: Record<string, string> = {
  connected: "Gmail is in the pool. Assign it to a brand.",
  denied: "Google did not grant send access. Connect again and allow sending.",
  error: "Gmail didn’t connect. Try again.",
  unconfigured: "Gmail sign-in isn’t set up yet. Daily caps can still be saved on each brand.",
};

/** Team mailbox pool and each brand’s send allowance. Brand logins never reach this page. */
export default async function MailPage({ searchParams }: { searchParams: Promise<{ gmail?: string }> }) {
  await requireTeam();
  const sp = await searchParams;
  const [brands, pool] = await Promise.all([listMailBrands(), listPool()]);
  const note = sp.gmail ? NOTE[sp.gmail] : null;
  const configured = env.googleConfigured();
  const local = localInfraEnabled();
  return (
    <>
      <Bar crumbs={[{ label: "Workspace" }, { label: "Mail" }]} />
      <div className="scroll">
        <div className="col g20" style={{ padding: "28px 32px", maxWidth: 960 }}>
          <div className="row between g12" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
            <div className="col g4">
              <h1 className="h1">Mail</h1>
              <p className="lead">Sending addresses, and each brand’s daily limit.</p>
            </div>
            <div className="row g8">
              <Link className="btn" href="/mail/status">Status</Link>
              {configured ? <a className="btn dark" href="/api/google/gmail/connect">Connect Gmail</a> : null}
            </div>
          </div>
          {note && <div className={`notice${sp.gmail === "connected" ? "" : " red"}`} role="status">{note}</div>}
          {!configured && <div className="notice">Gmail sign-in isn’t set up yet. Daily caps can still be saved on each brand.</div>}
          {local && (
            <form action={addLocalMailbox} className="card row g12" style={{ padding: 16, alignItems: "flex-end" }}>
              <label className="col g6 fill">
                <span className="label">Local mailbox</span>
                <div className="input"><input name="email" type="email" placeholder="outreach@local.test" required /></div>
              </label>
              <button type="submit" className="btn dark">Add local mailbox</button>
            </form>
          )}

          <div className="card">
            <div className="row between" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">Pool</span>
              <span className="xs i3">{pool.filter((b) => b.status === "connected").length} connected · {MAILBOX_DAILY_CAP} a day each</span>
            </div>
            {!pool.length && <div className="sm i3" style={{ padding: 20 }}>No addresses yet. Connect a Gmail account to add one to the pool.</div>}
            {pool.map((b) => (
              <div key={b.id} className="row g12" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)", alignItems: "center" }}>
                <span className="col fill" style={{ minWidth: 0 }}>
                  <span className="sm w5 ell">{b.email}</span>
                  <span className="xs i3 ell">{b.brands.length ? b.brands.map((x) => x.name).join(", ") : "Not assigned"}</span>
                </span>
                <span className={`pill ${b.status === "connected" ? "green" : b.status === "error" ? "amber" : ""}`}>{b.status}</span>
                <span className="xs i3 tnum" style={{ width: 72, textAlign: "right" }}>{MAILBOX_DAILY_CAP}/day</span>
                {b.status !== "revoked" && (
                  <form action={disconnectMailbox}>
                    <input type="hidden" name="connection" value={b.id} />
                    <button type="submit" className="btn quiet sm">Disconnect</button>
                  </form>
                )}
              </div>
            ))}
          </div>

          <div className="card">
            <div className="tr hd" style={{ padding: "0 16px" }}>
              <div className="td" style={{ flex: 1.6 }}>Brand</div>
              <div className="td" style={{ width: 110 }}>Connected</div>
              <div className="td" style={{ width: 110 }}>Daily cap</div>
              <div className="td" style={{ width: 160 }}>Pace</div>
              <div className="td" style={{ width: 24 }} />
            </div>
            {brands.map((b) => (
              <Link key={b.id} href={`/mail/${b.slug}`} className="tr hv" style={{ padding: "12px 16px" }}>
                <div className="td" style={{ flex: 1.6 }}><span className="sm w5 ell">{b.name}</span></div>
                <div className="td tnum" style={{ width: 110 }}>{b.connected}</div>
                <div className="td tnum" style={{ width: 110 }}>{b.dailySendLimit}</div>
                <div className="td sm i2" style={{ width: 160 }}>{paceLabel(b.sendsPerBurst, b.sendEveryMinutes)}</div>
                <div className="td" style={{ width: 24 }}><Icon name="chev-r" size={13} color="#B5B2AC" /></div>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
