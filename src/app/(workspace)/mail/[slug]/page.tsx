import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTeam } from "@/lib/auth";
import { getMailBrand, MAILBOX_DAILY_CAP } from "@/lib/mail/data";
import { Bar } from "@/components/shell/parts";
import { assignMailbox, saveMailLimits, unassignMailbox } from "../actions";

export const metadata = { title: "Mail" };
export const instant = false;

/** One brand’s assigned addresses and send pace. Team only. */
export default async function MailBrandPage({ params }: { params: Promise<{ slug: string }> }) {
  await requireTeam();
  const { slug } = await params;
  const brand = await getMailBrand(slug);
  if (!brand) notFound();
  return (
    <>
      <Bar crumbs={[{ label: "Workspace", href: "/mail" }, { label: "Mail", href: "/mail" }, { label: brand.name }]} />
      <div className="scroll">
        <div className="col g20" style={{ padding: "28px 32px", maxWidth: 720 }}>
          <div className="col g4">
            <h1 className="h1">{brand.name}</h1>
            <p className="lead">{brand.connected} connected. Queued first touches go out on this pace. Replies go on the next run and do not spend the day. The day resets at midnight in {brand.timezone}. Each address can send {MAILBOX_DAILY_CAP} cold emails a day across every brand.</p>
          </div>

          <form action={saveMailLimits} className="card col g16" style={{ padding: 16 }}>
            <input type="hidden" name="slug" value={brand.slug} />
            <span className="sm w5">How many to send</span>
            <div className="row g12" style={{ flexWrap: "wrap" }}>
              <label className="col g6">
                <span className="label">Per day</span>
                <div className="input" style={{ width: 120 }}><input name="daily" type="number" min={1} defaultValue={brand.dailySendLimit} required /></div>
              </label>
              <label className="col g6">
                <span className="label">Emails each window</span>
                <div className="input" style={{ width: 120 }}><input name="burst" type="number" min={1} max={50} defaultValue={brand.sendsPerBurst} required /></div>
              </label>
              <label className="col g6">
                <span className="label">Minutes between</span>
                <div className="input" style={{ width: 120 }}><input name="every" type="number" min={1} max={60} defaultValue={brand.sendEveryMinutes} required /></div>
              </label>
            </div>
            <span className="xs i3">First touches only. Replies do not wait and do not use the daily cap. Adding an address spreads this daily number; it does not raise it.</span>
            <button type="submit" className="btn dark" style={{ alignSelf: "flex-start" }}>Save</button>
          </form>

          <div className="card">
            <div className="row between" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">Assigned</span>
              <Link className="xs lnk" href="/mail">Pool</Link>
            </div>
            {!brand.assigned.length && <div className="sm i3" style={{ padding: 16 }}>No address assigned. Pick one from the pool below.</div>}
            {brand.assigned.map((b) => (
              <div key={b.id} className="row g12" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)", alignItems: "center" }}>
                <span className="col fill" style={{ minWidth: 0 }}>
                  <span className="sm w5 ell">{b.email}</span>
                  <span className="xs i3">{MAILBOX_DAILY_CAP} a day · {b.status}</span>
                </span>
                <form action={unassignMailbox}>
                  <input type="hidden" name="slug" value={brand.slug} />
                  <input type="hidden" name="connection" value={b.id} />
                  <button type="submit" className="btn sm">Remove</button>
                </form>
              </div>
            ))}
          </div>

          <div className="card">
            <div className="row between" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
              <span className="sm w5">Pool</span>
            </div>
            {!brand.available.length && <div className="sm i3" style={{ padding: 16 }}>Every connected address is already on this brand, or the pool is empty. Connect one from Mail.</div>}
            {brand.available.map((b) => (
              <div key={b.id} className="row g12" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)", alignItems: "center" }}>
                <span className="sm ell fill">{b.email}</span>
                <form action={assignMailbox}>
                  <input type="hidden" name="slug" value={brand.slug} />
                  <input type="hidden" name="connection" value={b.id} />
                  <button type="submit" className="btn sm dark">Assign</button>
                </form>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
