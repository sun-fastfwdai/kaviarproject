import { Icon } from "@/components/icon";
import { compact, platformOf, type Social, shownHandle } from "@/lib/portal/socials";
import type { IgAccount } from "@/lib/meta/instagram";
import type { IgAudience } from "@/lib/meta/instagram-rules";
import { SocialMark } from "./social-mark";

const pct = (n: number) => `${Math.round(n * 100)}%`;
const GENDER: Record<string, string> = { F: "Women", M: "Men", U: "Other" };

/**
 * Who follows the brand. Instagram's own numbers (age, gender, cities) when the brand's Meta login shares them — measured;
 * and for every social the brand added, the followers its page shows and Kaviar AI's read of who they are — marked as a read.
 */
export function Audience({ socials, ig }: { socials: Social[]; ig: { account: IgAccount | null; audience: IgAudience | null } | null }) {
  const f = ig?.audience?.followers;
  const read = socials.filter((s) => s.status === "read" && s.read);
  if (!read.length && !f) return null;
  return (
    <div className="col g10">
      <span className="h3">Audience</span>
      {f && (
        <div className="card">
          <div className="row g8" style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}>
            <Icon name="instagram" size={16} />
            <span className="sm w5 i1">{ig?.account?.username ? `@${ig.account.username}` : "Instagram"}</span>
            {ig?.account?.followers != null && <span className="xs i3 tnum">{compact(ig.account.followers)} followers</span>}
            <span className="fill" /><span className="pill green" style={{ height: 20, fontSize: 11 }}>Instagram insights</span>
          </div>
          <div className="today-kpis">
            {f.age?.length ? <div className="today-kpi"><span className="xs i3">Age</span>{f.age.slice(0, 3).map((x) => <span key={x.key} className="sm i1 tnum">{x.key} · {pct(x.share)}</span>)}</div> : null}
            {f.gender?.length ? <div className="today-kpi"><span className="xs i3">Gender</span>{f.gender.slice(0, 3).map((x) => <span key={x.key} className="sm i1 tnum">{GENDER[x.key] ?? x.key} · {pct(x.share)}</span>)}</div> : null}
            {f.city?.length ? <div className="today-kpi"><span className="xs i3">Cities</span>{f.city.slice(0, 3).map((x) => <span key={x.key} className="sm i1 tnum ell">{x.key.split(",")[0]} · {pct(x.share)}</span>)}</div> : null}
            {!f.city?.length && f.country?.length ? <div className="today-kpi"><span className="xs i3">Countries</span>{f.country.slice(0, 3).map((x) => <span key={x.key} className="sm i1 tnum">{x.key} · {pct(x.share)}</span>)}</div> : null}
          </div>
        </div>
      )}
      {read.length > 0 && (
        <div className="card">
          {read.map((s, i) => {
            const p = platformOf(s.platform), r = s.read!;
            return (
              <div key={s.url} className="row g12" style={{ padding: "12px 16px", borderTop: i ? "1px solid var(--line)" : undefined, alignItems: "flex-start" }}>
                <SocialMark platform={s.platform} size={22} />
                <div className="col g4 fill" style={{ minWidth: 0 }}>
                  <span className="row g8"><a href={s.url} target="_blank" rel="noreferrer" className="sm w5 i1 lnk ell">{s.read?.name || shownHandle(s.handle) || p.name}</a>{r.followers != null && <span className="xs i3 tnum">{compact(r.followers)} followers</span>}</span>
                  {r.audience && <span className="sm i2">{r.audience.who}</span>}
                  {(r.audience?.interests.length || r.themes.length) ? (
                    <span className="row g6" style={{ flexWrap: "wrap" }}>{[...(r.audience?.interests ?? []), ...r.themes].filter((v, j, all) => all.indexOf(v) === j).slice(0, 6).map((t) => <span key={t} className="pill" style={{ height: 20, fontSize: 11 }}>{t}</span>)}</span>
                  ) : null}
                </div>
                <span className="xs i4 nowrap">AI read</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
