import Link from "next/link";
import { after } from "next/server";
import { getNotes, refreshNotes } from "@/lib/ai/notes";
import { noteHref, TONE } from "@/lib/ai/note-links";
import type { IconName } from "@/components/icon";
import { getBrand, getConnections } from "@/lib/queries/brands";
import { requireMember } from "@/lib/auth";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { planData } from "@/lib/growth/plan-data";
import { getPlans } from "@/lib/growth/plans";
import { getPilot, runLine, watching } from "@/lib/growth/autopilot";
import { ensureWeek, thisWeek } from "@/lib/optimize/propose";
import { AutopilotPanel, type PilotChange } from "./autopilot";
import { adProducts, campaigns, channels, daily, summary, utmHealth } from "@/lib/queries/growth";
import { parseRange } from "@/lib/queries/common";
import { products } from "@/lib/queries/shop";
import { CHANNEL_COLOR, CHANNEL_LABEL } from "@/lib/sync/attribution";
import { ago, money, num, pct, roas } from "@/lib/format";
import { Bar } from "@/components/shell/parts";
import { Icon } from "@/components/icon";
import { MetaLogo, ShopifyLogo } from "@/components/logos";
import { ChartLegend, SalesChart } from "@/components/sales-chart";
import { IrisHeader, NeedsSource, Note, RangeTabs, roasTone, SidePanel, Stat, StatStrip } from "@/components/ui";

export const metadata = { title: "Running ads" };
export const maxDuration = 300; // applying a change on Meta can wait out its rate limit

export default async function PerformancePage({ params, searchParams }: PageProps<"/brands/[slug]/performance">) {
  const { slug } = await params;
  const days = parseRange((await searchParams).days);
  const me = await requireMember();
  const brand = await getBrand(slug);
  const conns = await getConnections(brand.id);
  const crumbs = [{ label: brand.name, href: `/brands/${slug}` }, { label: "Ad Campaigns", href: `/brands/${slug}/campaigns` }, { label: "Running ads" }];
  if (!conns.shopify) return (<><Bar crumbs={crumbs} /><div className="scroll" style={{ padding: 24 }}><NeedsSource slug={slug} provider="shopify" what="sales next to ad spend" /></div></>);

  const tz = brand.timezone, cur = brand.currency;
  const [s, d, ch, camps, health, sold, top] = await Promise.all([
    summary(brand.id, tz, days), daily(brand.id, tz, days), channels(brand.id, tz, days),
    campaigns(brand.id, tz, days), utmHealth(brand.id, tz, days), adProducts(brand.id, tz, days, 6), products(brand.id, tz, days, 4),
  ]);
  const metaLinked = Boolean(conns.meta && ["connected", "sample"].includes(conns.meta.status));
  const hasMeta = metaLinked && s.spend > 0;
  const verified = s.spend ? s.metaRevenue / s.spend : null;
  const metaSays = s.spend ? s.metaValue / s.spend : null;
  const delta = s.prevRevenue ? (s.revenue - s.prevRevenue) / s.prevRevenue : null;
  const chTotal = ch.reduce((a, c) => a + c.revenue, 0) || 1;
  const best = camps.filter((c) => c.spend > 0).map((c) => ({ ...c, v: c.verifiedRevenue / c.spend })).sort((a, b) => b.v - a.v);
  const weak = best.filter((c) => c.v < 1 && c.spend >= 100);
  const tagged = health.metaOrders ? health.withAd / health.metaOrders : 0;
  // The verdict: did the ads make money? Margin comes from product costs, else the figure the team gave, else 60%.
  const pd = await planData(brand.id, cur ?? "USD", brand.timezone).catch(() => null);
  const margin = pd?.margin.value ?? pd?.saved?.margin ?? 0.6, breakEven = 1 / margin, adProfit = s.metaRevenue * margin - s.spend;
  const pays = hasMeta && (verified ?? 0) >= breakEven, toScale = best.find((c) => c.v >= breakEven && c.spend >= 50) ?? null, toStop = [...best].reverse().find((c) => c.v < breakEven && c.spend >= 50) ?? null;
  // Autopilot: this week's changes (worked out now if today's check hasn't run yet), older ones still to switch or judge, and its log.
  const week = await ensureWeek(brand).catch(() => thisWeek(brand.timezone));
  const C = schema.optimizeChanges;
  const [pilot, now, older, watched, record] = await Promise.all([
    getPilot(brand.id),
    db.select().from(C).where(and(eq(C.brandId, brand.id), eq(C.week, week))),
    db.select().from(C).where(and(eq(C.brandId, brand.id), lt(C.week, week), inArray(C.status, ["approved", "applied"]))).orderBy(desc(C.week), desc(C.appliedAt)).limit(8),
    watching(brand.id),
    db.execute(sql`select count(*) filter (where status = 'applied')::int as applied, count(*) filter (where result->>'verdict' in ('worked', 'didnt'))::int as judged,
      count(*) filter (where result->>'verdict' = 'worked')::int as worked from optimize_changes where brand_id = ${brand.id}`).then((r) => (r.rows as { applied: number; judged: number; worked: number }[])[0]),
  ]);
  // Where a change is switched by hand: its campaign in Ads Manager (a real ad account only). New ads go to the campaign the tired ad belongs to.
  const onMeta = Boolean(conns.meta && conns.meta.status !== "sample"), account = onMeta && conns.meta!.externalId ? conns.meta!.externalId.replace(/^act_/, "") : null;
  const tired = [...now, ...older].some((c) => c.kind === "refresh" && c.status === "proposed");
  const plans = tired ? await getPlans({ id: brand.id, currency: cur ?? null, timezone: tz }).then((p) => p.list).catch(() => []) : [];
  const planOf = (t: { campaignId?: string; adId?: string }) => plans.find((p) => p.meta && ((t.campaignId && p.meta.campaignId === t.campaignId) || (t.adId && Object.values(p.meta.placed ?? {}).includes(t.adId))))?.key ?? null;
  const pilotChanges: PilotChange[] = [...now, ...older].map((c) => ({ id: c.id, kind: c.kind, title: c.title, why: c.why, before: c.before, after: c.after, status: c.status,
    manager: onMeta && c.target.campaignId && /^\d+$/.test(c.target.campaignId) ? `https://adsmanager.facebook.com/adsmanager/manage/campaigns?${account ? `act=${account}&` : ""}selected_campaign_ids=${c.target.campaignId}` : null,
    planKey: c.kind === "refresh" ? planOf(c.target) : null,
    byKaviar: c.status === "approved" && c.decidedBy == null, signal: c.target.signal ?? null, verdict: c.result?.verdict ?? null, detail: c.result?.detail ?? null,
    onMeta: c.status === "applied" ? c.target.applied?.note ?? null : null, failed: c.status === "approved" ? c.target.applyError ?? null : null }));
  const notes = await getNotes(brand.id);
  const ai = notes.performance?.insights;
  after(() => refreshNotes(brand.id, ["performance"]));

  return (
    <>
      <Bar crumbs={crumbs}>
        <Link className="btn sm" href={`/brands/${slug}/sync`}><Icon name="database" size={14} />Data sync</Link>
      </Bar>
      <div className="row fill stretch" style={{ minHeight: 0 }}>
        <section className="scroll col" style={{ padding: "22px 24px", gap: 16 }}>
          <div className="row between" style={{ alignItems: "flex-end" }}>
            <div className="col g4"><h1 className="h1">Running ads</h1><p className="sm i3">What is on Meta, what it brought back, and what Autopilot is doing about it</p></div>
            <span className="row g8">{metaLinked && <Link className="btn sm" href={`/brands/${slug}/meta?days=${days}`} title="Each ad: what it said, who saw it, where it ran">Every ad<Icon name="arrow-r" size={11} /></Link>}<RangeTabs base={`/brands/${slug}/performance`} days={days} /></span>
          </div>

          {hasMeta ? (
            <div className="row g12" style={{ padding: "14px 16px", borderRadius: 12, background: pays ? "#E7F4EC" : "#FBECE5", boxShadow: `0 0 0 1px ${pays ? "#BFE0CC" : "#F1CDBE"}` }}>
              <span style={{ width: 32, height: 32, borderRadius: 99, background: pays ? "#1F7A52" : "#B4532A", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name={pays ? "check" : "warning"} size={16} color="#fff" /></span>
              <span className="col fill" style={{ minWidth: 0 }}>
                <span className="w5" style={{ fontSize: 16, color: pays ? "#1F7A52" : "#B4532A" }}>{pays ? `Your ads made about ${money(adProfit, cur)} in ${days} days` : `Your ads lost about ${money(-adProfit, cur)} in ${days} days`}</span>
                <span className="xs i2">Every $1 of ads brought back ${(verified ?? 0).toFixed(2)} in Shopify orders · break-even is ${breakEven.toFixed(2)} at a {pct(margin)} margin{pd?.margin.from === "none" ? " (assumed — set yours in Budget)" : ""}</span>
              </span>
              {(toStop || toScale) && <Link className="btn dark sm" href="#autopilot" title={[toStop, toScale].filter((c) => c != null).map((c) => `${c.name} · ${roas(c.v)} on ${money(c.spend, cur)}`).join("\n")}>See Autopilot’s call</Link>}
            </div>
          ) : (
            <div className="row g12" style={{ padding: "14px 16px", borderRadius: 12, background: "#fff", boxShadow: "0 0 0 1px var(--line)" }}>
              <span className="col fill"><span className="w5 i1" style={{ fontSize: 16 }}>No ads ran in the last {days} days</span><span className="xs i3">{money(s.revenue, cur)} came in without ad spend</span></span>
              <Link className="btn dark sm" href={`/brands/${slug}/campaigns`}>See campaigns<Icon name="arrow-r" size={12} color="#fff" /></Link>
            </div>
          )}

          <AutopilotPanel slug={slug} mode={pilot.mode} owner={me.role === "owner"} week={week}
            access={{ connected: pilot.connected, granted: pilot.granted, canAct: pilot.canAct, test: pilot.test ? { ok: pilot.test.ok, steps: pilot.test.steps } : null }} watched={watched} record={record} changes={pilotChanges}
            last={pilot.runs[0] ? ago(new Date(pilot.runs[0].at)) : null}
            runs={pilot.runs.slice(0, 6).map((r) => ({ when: ago(new Date(r.at)), ...runLine(r) }))} />

          <StatStrip>
            <Stat label="Revenue" source="shopify" value={money(s.revenue, cur)} note={delta == null ? `last ${days} days` : `${delta >= 0 ? "+" : ""}${pct(delta)} vs prior ${days}d`} tone={delta != null && delta >= 0 ? "up" : undefined} />
            <Stat label="Orders" source="shopify" value={num(s.orders)} note={`AOV ${money(s.orders ? s.revenue / s.orders : 0, cur, true)}`} />
            <Stat label="Ad spend" source="meta" value={metaLinked ? money(s.spend, cur) : "—"} note={hasMeta ? `${camps.filter((c) => c.status === "ACTIVE").length} campaigns active` : metaLinked ? "no Meta spend in this range" : "Meta not connected"} />
            <Stat label="Blended ROAS" source="both" value={hasMeta ? roas(s.revenue / s.spend) : "—"} note="all revenue ÷ ad spend" />
            <Stat label="Verified Meta ROAS" source="both" value={hasMeta ? roas(verified) : "—"} note={hasMeta ? `Meta says ${roas(metaSays)}` : metaLinked ? "needs Meta spend" : "needs Meta"} />
          </StatStrip>

          <div className="card" style={{ padding: "14px 16px 8px", gap: 8 }}>
            <div className="row between top">
              <div className="col g2"><span className="h3">Sales vs ad spend · per day</span>
                <span className="xs i3">When the blue part clears the line, Meta ads paid for themselves that day</span></div>
              <ChartLegend />
            </div>
            <SalesChart data={d} currency={cur} />
          </div>

          <div className="row g16" style={{ alignItems: "stretch" }}>
            <div className="card" style={{ width: 290, flexShrink: 0, padding: "16px 16px 8px" }}>
              <div className="row between" style={{ paddingBottom: 10 }}><span className="h3">Revenue by channel</span><span className="row g4 xs i3"><ShopifyLogo size={12} />UTMs</span></div>
              {ch.length === 0 && <span className="sm i3" style={{ padding: "8px 0 12px" }}>No orders in this range</span>}
              {ch.map((c) => (
                <div key={c.channel} className="col g6" style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}>
                  <div className="row between">
                    <span className="row g8 sm i1"><i style={{ width: 8, height: 8, borderRadius: 2, background: CHANNEL_COLOR[c.channel] }} />{CHANNEL_LABEL[c.channel]}</span>
                    <span className="sm i1 tnum">{money(c.revenue, cur)}<span className="xs i3"> · {num(c.orders)}</span></span>
                  </div>
                  <div className="prog"><div className="v" style={{ width: `${(c.revenue / chTotal) * 100}%`, background: CHANNEL_COLOR[c.channel] }} /></div>
                </div>
              ))}
            </div>

            <div className="card fill" style={{ overflow: "hidden" }}>
              <div className="row between" style={{ padding: "14px 16px 10px" }}>
                <span className="h3">Ad Campaigns</span>
                <Link className="lnk xs i2 row g4" href={`/brands/${slug}/meta?days=${days}`}>All Meta data<Icon name="arrow-r" size={12} /></Link>
              </div>
              <div className="tr hd dense" style={{ padding: "0 16px", borderTop: "1px solid var(--line)" }}>
                <div className="td fill">Campaign</div><div className="td num" style={{ width: 70 }}>Spend</div>
                <div className="td num" style={{ width: 76 }}>Meta ROAS</div><div className="td num" style={{ width: 76 }}>Verified</div>
              </div>
              {metaLinked && !hasMeta && (
                <div className="col g6 fill" style={{ alignItems: "center", justifyContent: "center", textAlign: "center", padding: 20 }}>
                  <MetaLogo size={20} /><span className="sm i2">Meta Ads is connected</span><span className="xs i3">No campaign spent anything in this range</span>
                </div>
              )}
              {!metaLinked && <div className="sm i3" style={{ padding: 16 }}>Connect Meta Ads to compare spend with real Shopify orders. <Link className="lnk w5 i1" href={`/brands/${slug}/integrations`}>Connect</Link></div>}
              {camps.filter((c) => c.spend > 0).slice(0, 6).map((c) => {
                const v = c.verifiedRevenue / c.spend;
                return (
                  <div key={c.id} className="tr compact" style={{ padding: "0 16px" }}>
                    <div className="td fill"><span className={`dot ${c.status === "ACTIVE" ? "green" : ""}`} />
                      <div className="col" style={{ minWidth: 0 }}><span className="sm i1 w5 ell">{c.name}</span><span className="xs i3">{num(c.verifiedOrders)} Shopify orders · {c.status === "ACTIVE" ? "active" : (c.status ?? "").toLowerCase()}</span></div></div>
                    <div className="td num sm i1" style={{ width: 70 }}>{money(c.spend, cur)}</div>
                    <div className="td num sm" style={{ width: 76 }}>{roas(c.value / c.spend)}</div>
                    <div className={`td num sm w5 ${roasTone(v)}`} style={{ width: 76 }}>{roas(v)}</div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="card" style={{ overflow: "hidden" }}>
            <div className="row between" style={{ padding: "14px 16px 10px" }}>
              <div className="col g2"><span className="h3">Which ad sold what</span><span className="xs i3">Shopify orders carrying the ad’s id in utm_content, with the products in them</span></div>
              <span className="xs i3">{health.metaOrders ? `${pct(tagged)} of Meta orders carry an ad id` : ""}</span>
            </div>
            {sold.length === 0 ? (
              <div className="notice" style={{ margin: "0 16px 16px" }}>
                <Icon name="info" size={14} />
                <span>No orders carry an ad id yet. Ads set up through Kaviar are tagged on their own; their orders show up here within the hour.</span>
              </div>
            ) : (
              <>
                <div className="tr hd dense" style={{ padding: "0 16px", borderTop: "1px solid var(--line)" }}>
                  <div className="td fill">Ad</div><div className="td fill">Product</div>
                  <div className="td num" style={{ width: 70 }}>Orders</div><div className="td num" style={{ width: 60 }}>Units</div><div className="td num" style={{ width: 90 }}>Revenue</div>
                </div>
                {sold.map((r) => (
                  <div key={r.adId + r.product} className="tr dense" style={{ padding: "0 16px" }}>
                    <div className="td fill sm i1 ell">{r.ad}</div><div className="td fill sm ell">{r.product}</div>
                    <div className="td num sm" style={{ width: 70 }}>{num(r.orders)}</div><div className="td num sm" style={{ width: 60 }}>{num(r.units)}</div>
                    <div className="td num sm i1" style={{ width: 90 }}>{money(r.revenue, cur)}</div>
                  </div>
                ))}
              </>
            )}
          </div>
        </section>

        <SidePanel>
          <IrisHeader>· reads orders and Meta insights</IrisHeader>
          {ai?.length ? ai.map((n) => (
            <Note key={n.title} icon={TONE[n.tone][0] as IconName} tone={TONE[n.tone][1]} title={n.title} href={noteHref(`/brands/${slug}`, n.link)}>{n.body}</Note>
          )) : (<>
          {hasMeta && s.metaPurchases > s.metaOrders && (
            <Note icon="info" tone="#4C7BD9" title="Meta counts more sales than Shopify sees" href={`/brands/${slug}/meta?days=${days}`}>
              Meta reports {num(s.metaPurchases)} purchases; Shopify has {num(s.metaOrders)} orders tagged with Meta UTMs. Meta also counts views and sales that came through other channels — decide on the verified number.
            </Note>
          )}
          {best[0] && best[0].v > 0 && (
            <Note icon="trend-up" tone="#1F8A5B" title={`${best[0].name} returns the most`}>
              {roas(best[0].v)} verified on {money(best[0].spend, cur)} spend — {num(best[0].verifiedOrders)} real orders.
            </Note>
          )}
          {weak.slice(0, 2).map((c) => (
            <Note key={c.id} icon="trend-down" tone="#B7791F" title={`${c.name} is below break-even`}>
              {roas(c.v)} verified on {money(c.spend, cur)}. Worth new creatives or a smaller budget.
            </Note>
          ))}
          {hasMeta && health.metaOrders > 0 && tagged < 0.8 && (
            <Note icon="warning" tone="#B7791F" title="Some ads aren’t tagged" href={`/brands/${slug}/sync#tagging`} link="Set up tagging">
              Only {pct(tagged)} of Meta orders carry an ad id, so ad-level results are partial.
            </Note>
          )}
          </>)}
          {!metaLinked && (
            <Note icon="plug" title="Connect Meta Ads" href={`/brands/${slug}/integrations`} link="Connect">
              With spend from Meta, Kaviar can show what each dollar really returned in Shopify sales.
            </Note>
          )}
          {top.some((p) => p.units > 0) && (
            <div className="col" style={{ padding: "10px 14px 4px", background: "#fff", border: "1px solid var(--line)", borderRadius: 12 }}>
              <div className="row between" style={{ paddingBottom: 4 }}><span className="sm w5">Top products</span><Link className="lnk xs i2" href={`/brands/${slug}/shopify?tab=products`}>Shopify data</Link></div>
              {top.filter((p) => p.units > 0).map((p) => (
                <div key={p.id} className="row g10" style={{ height: 44 }}>
                  <div className="thumb" style={{ width: 32, height: 32, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {p.imageUrl ? <img src={p.imageUrl} alt="" /> : <Icon name="box" size={14} color="#B5B2AC" />}
                  </div>
                  <div className="col fill" style={{ minWidth: 0 }}><span className="xs w5 i1 ell">{p.title}</span><span className="xs i3">{num(p.units)} sold</span></div>
                  <span className="xs i1 tnum">{money(p.revenue, cur)}</span>
                </div>
              ))}
            </div>
          )}
        </SidePanel>
      </div>
    </>
  );
}
