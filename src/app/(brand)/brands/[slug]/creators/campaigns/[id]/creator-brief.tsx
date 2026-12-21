import { Icon } from "@/components/icon";
import type { CampaignBriefView } from "@/lib/creators/kay";

const money = (n: number | null) => (n == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n));
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function Block({ title, aside, children }: { title: string; aside?: string; children: React.ReactNode }) {
  return (
    <section className="card col" style={{ overflow: "hidden" }}>
      <div className="row between g8" style={{ padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
        <span className="sm w5">{title}</span>
        {aside && <span className="xs i3">{aside}</span>}
      </div>
      <div className="col g10" style={{ padding: 14 }}>{children}</div>
    </section>
  );
}

/** The brief a creator films from, read on the campaign. Editing stays on the brief page. */
export function CreatorBriefRead({ brief }: { brief: CampaignBriefView }) {
  const seconds = brief.shots.reduce((n, s) => n + (Number(s.seconds) || 0), 0);
  const facts: [string, string][] = [
    ["Fee", money(brief.fee)],
    ["Due", brief.due ? day(brief.due) : "—"],
    ["Use", brief.usage === "ads" ? "Paid ads and social" : "Social only"],
    ["Window", brief.usageDays ? `${brief.usageDays} days` : "—"],
    ["Product", brief.ships ? "Ships to them" : "Nothing ships"],
  ];
  return (
    <div className="col g14">
      <div className="card" style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {facts.map(([label, value], i) => (
          <span key={label} className="col g2" style={{ flex: "1 1 120px", padding: "14px 16px", borderLeft: i ? "1px solid var(--line)" : undefined }}>
            <span className="xs i3">{label}</span>
            <span className="sm w5">{value}</span>
          </span>
        ))}
      </div>

      {(brief.goal || brief.angle || brief.keep.length > 0) && (
        <Block title="The idea">
          {brief.goal && <span className="col g2"><span className="xs i3">Goal</span><span className="sm" style={{ lineHeight: "22px" }}>{brief.goal}</span></span>}
          {brief.angle && <span className="col g2"><span className="xs i3">The video in one line</span><span className="sm" style={{ lineHeight: "22px" }}>{brief.angle}</span></span>}
          {brief.keep.length > 0 && (
            <span className="col g6">
              <span className="xs i3">Keep from the reference</span>
              {brief.keep.map((line, i) => <span key={i} className="sm i2">{line}</span>)}
            </span>
          )}
        </Block>
      )}

      {brief.hooks.length > 0 && (
        <Block title="Opening lines" aside="First 3 seconds · they pick one">
          {brief.hooks.map((line, i) => (
            <span key={i} className="row top g10">
              <span className="tnum xs" style={{ width: 22, height: 22, borderRadius: 99, background: "var(--tray)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{i + 1}</span>
              <span className="sm" style={{ lineHeight: "22px" }}>{line}</span>
            </span>
          ))}
        </Block>
      )}

      {brief.shots.length > 0 && (
        <Block title="Shot list" aside={`${brief.shots.length} shots · ${seconds}s`}>
          {brief.shots.map((shot, i) => (
            <div key={`${shot.scene}-${i}`} className="row top g12" style={{ paddingTop: i ? 12 : 0, borderTop: i ? "1px solid var(--line)" : undefined }}>
              <span className="tnum xs" style={{ width: 22, height: 22, borderRadius: 99, background: "var(--ink)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{i + 1}</span>
              <span className="col g4 fill" style={{ minWidth: 0 }}>
                <span className="row between g8"><span className="sm w5">{shot.scene || `Shot ${i + 1}`}</span><span className="xs i3 tnum">{shot.seconds}s</span></span>
                {shot.see && <span className="sm i2" style={{ lineHeight: "20px" }}><span className="xs i3">See · </span>{shot.see}</span>}
                {shot.say && <span className="sm" style={{ lineHeight: "20px" }}>“{shot.say}”</span>}
                {shot.text && <span className="xs i3" style={{ lineHeight: "18px" }}>On screen · {shot.text}</span>}
              </span>
            </div>
          ))}
        </Block>
      )}

      {(brief.dos.length > 0 || brief.donts.length > 0) && (
        <div className="row top g14" style={{ flexWrap: "wrap", alignItems: "stretch" }}>
          {brief.dos.length > 0 && (
            <div className="fill" style={{ minWidth: 240 }}>
              <Block title="Do">
                {brief.dos.map((line, i) => <span key={i} className="row top g8 sm"><Icon name="check" size={13} color="var(--green)" /><span style={{ lineHeight: "20px" }}>{line}</span></span>)}
              </Block>
            </div>
          )}
          {brief.donts.length > 0 && (
            <div className="fill" style={{ minWidth: 240 }}>
              <Block title="Don’t">
                {brief.donts.map((line, i) => <span key={i} className="row top g8 sm"><Icon name="x" size={13} color="var(--red)" /><span style={{ lineHeight: "20px" }}>{line}</span></span>)}
              </Block>
            </div>
          )}
        </div>
      )}

      {(brief.deliverables.length > 0 || brief.caption) && (
        <Block title="What they send" aside={brief.raw ? "Raw footage too" : undefined}>
          {brief.deliverables.map((item, i) => (
            <span key={i} className="row between g12">
              <span className="sm w5">{item.label}</span>
              <span className="xs i3 tnum">{item.seconds}s · {item.ratio}</span>
            </span>
          ))}
          {brief.caption && <span className="col g2"><span className="xs i3">Caption</span><span className="sm" style={{ lineHeight: "22px" }}>{brief.caption}</span></span>}
        </Block>
      )}
    </div>
  );
}
