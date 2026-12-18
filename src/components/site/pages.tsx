import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { openCampaigns } from "@/lib/creators/open";
import { AGENCIES, COPY, CREATORS, DOORS, RETAIL, SITE, TOPIC, UGC, topicHref, type Lang, type Topic, type Who } from "./copy";
import { Bits, CallButton, Pix, RIGHT, Shell } from "./chrome";
import { Cases, Chain, Compare, Core, Cross, Cuts, Doors, Faq, Film, Flow, Foot, HeroFoot, HeroLine, HeroType, Joined, LastCall, More, Offers, Online, Paper, Path, Pearls, Phones, Price, Ride, Shelf, Shops, Statement, Steps, Ways } from "./sections";

/* The public pages. Each is written once and takes the language; the routes under /(home) and /(home)/ko only pick it. */

const two = ([a, b]: string[]) => <>{a}<br />{b}</>;
const Join = ({ who, lang }: { who: Who; lang: Lang }) => <Pix href={DOORS[who].join} tone="fg" className="v2-btn red">{who === "creators" ? CREATORS[lang].join : COPY[lang].nav.join}</Pix>;
const SignIn = ({ who, lang }: { who: Who; lang: Lang }) => <Pix href={DOORS[who].login} tone="fg" className="v2-btn">{COPY[lang].nav.signIn}</Pix>;

function Hero({ lang, start, h1, lead, typed, acts, side, foot, home }: { lang: Lang; /** The shape the pearls open on. */ start?: number; h1: string[]; lead: string; typed: string; acts: React.ReactNode; side: React.ReactNode; foot: React.ReactNode; home?: boolean }) {
  return (
    <section className={`v2-hero${home ? " home" : ""}`}>
      <Paper />
      <div className="v2-hero-l"><Pearls lang={lang} start={start} /><h1 className="v2-big">{two(h1)}</h1><p className="v2-lead">{lead}</p><div className="v2-acts">{acts}</div></div>
      <div className="v2-hero-r"><HeroType text={typed} /><div className="v2-stream">{side}</div></div>
      <HeroLine />
      <div className="v2-hero-b">{foot}</div>
    </section>
  );
}
export function HomePage({ lang }: { lang: Lang }) {
  const t = COPY[lang], h = t.home, call = <CallButton>{t.nav.call}</CallButton>;
  return (
    <Shell key={lang} lang={lang}>
      <Hero home lang={lang} h1={h.h1} lead={h.lead} typed={h.typed} side={<Shelf />} foot={<Doors lang={lang} />} acts={<>{call}<Pix href="#offers" className="v2-btn">{h.offers}</Pix></>} />
      <p className="v2-operator">{OPERATOR}</p>
      <Ride lang={lang} />
      <Statement lang={lang} />
      <section id="offers"><div className="v2-head"><h2 className="v2-title" data-rv>{h.offers}</h2></div><Offers lang={lang} /></section>
      <section id="film"><div className="v2-head more"><h2 className="v2-title" data-rv>{h.film}</h2><More href={topicHref(TOPIC.ugc, lang)}>{t.nav.more}</More></div><Film names={t.films} /><Chain names={UGC[lang].log} /></section>
      <Online lang={lang} />
      <Joined lang={lang} />
      <section id="ways"><div className="v2-head"><h2 className="v2-title plain" data-rv>{h.ways}</h2></div><Ways lang={lang} /></section>
      <LastCall text={h.cta}>{call}</LastCall>
      <Foot lang={lang} />
    </Shell>
  );
}

export function BrandsPage({ lang }: { lang: Lang }) {
  const t = COPY[lang], b = t.brands, hue = ["blue", "red", "blue", "red", "blue", "pink"];
  const acts = <><Join who="brands" lang={lang} /><CallButton className="v2-btn">{t.nav.call}</CallButton></>;
  return (
    <Shell key={lang} lang={lang} who="brands">
      <Hero lang={lang} h1={b.h1} lead={b.lead} typed={b.typed} acts={acts} side={<Path who="brands" log={b.log} />} foot={<HeroFoot log={b.log} facts={b.facts} />} />
      <section id="offers"><Cases title={b.offers} items={t.offers} more={{ label: t.nav.more, to: { test: topicHref(TOPIC.ugc, lang), online: topicHref(TOPIC.retail, lang) } }} /></section>
      <section id="does">
        <div className="v2-head"><h2 className="v2-title" data-rv>{b.does}</h2></div>
        <div className="v2-does">
          <div className="v2-core"><Core /></div>
          {b.doing.map(([tag, name], i) => <div key={tag} className={`v2-do d${i + 1}`}><p className="v2-label v2-no"><i className={`v2-sq ${hue[i]}`} />{tag}</p><h3 className="v2-h3">{name}</h3></div>)}
        </div>
      </section>
      <Steps who="brands" title={b.how} steps={b.steps} />
      <section id="faq" className="v2-faq"><i className="v2-corner a" /><i className="v2-corner b" /><h2 className="v2-h3p">{b.faq}</h2><Faq items={b.faqs} /></section>
      <LastCall text={b.cta} who="brands">{acts}</LastCall>
      <Foot lang={lang} who="brands" />
    </Shell>
  );
}

export function AgenciesPage({ lang }: { lang: Lang }) {
  const a = AGENCIES[lang], acts = <><Join who="agencies" lang={lang} /><SignIn who="agencies" lang={lang} /></>;
  return (
    <Shell key={lang} lang={lang} who="agencies">
      <Hero lang={lang} start={1} h1={a.h1} lead={a.lead} typed={a.typed} acts={acts} side={<Path who="agencies" log={a.log} />} foot={<HeroFoot log={a.log} facts={a.facts} />} />
      <Cross text={a.cross} href={topicHref(TOPIC.ugc, lang)} />
      <section id="film"><div className="v2-head"><h2 className="v2-title" data-rv>{COPY[lang].home.film}</h2></div><Film names={COPY[lang].films} /></section>
      <section id="get"><Cases title={a.get} items={a.cases} /></section>
      <Steps who="agencies" title={a.how} steps={a.steps} />
      <LastCall text={a.cta} who="agencies">{acts}</LastCall>
      <Foot lang={lang} who="agencies" />
    </Shell>
  );
}

/** Campaigns the team has put on this page. Applying is free; who gets the product is the team's decision. */
async function Open({ lang }: { lang: Lang }) {
  await connection();
  const c = CREATORS[lang], list = await openCampaigns();
  if (!list.length) return <div className="v2-none"><div><p className="v2-h3">{c.none}</p><p className="v2-body">{c.noneText}</p><Join who="creators" lang={lang} /></div><div className="v2-none-pic" aria-hidden><Shelf /></div></div>;
  return <ul className="v2-list">{list.map((o) => <li key={o.token}><Pix href={`/f/c/${o.token}`} className="v2-row"><i className={`v2-sq ${o.paid ? "yellow" : "pink"}`} /><b>{o.product}</b><span>{o.brand}</span><span className="v2-label">{o.paid ? c.paid : c.gifted}</span><span className="v2-row-go">{c.apply}<Bits rows={RIGHT} size={2} /></span></Pix></li>)}</ul>;
}

export function CreatorsPage({ lang }: { lang: Lang }) {
  const c = CREATORS[lang], acts = <><Join who="creators" lang={lang} /><SignIn who="creators" lang={lang} /></>;
  return (
    <Shell key={lang} lang={lang} who="creators">
      <Hero lang={lang} start={1} h1={c.h1} lead={c.lead} typed={c.typed} acts={acts} side={<Phones />} foot={<HeroFoot log={c.log} facts={c.facts} />} />
      <Cross text={c.cross} href={topicHref(TOPIC.ugc, lang)} />
      <section id="open"><div className="v2-head"><h2 className="v2-title" data-rv>{c.open}</h2></div><Suspense fallback={<div className="v2-none" aria-busy="true" />}><Open lang={lang} /></Suspense></section>
      <Steps who="creators" title={c.how} steps={c.steps} />
      <section id="faq" className="v2-faq"><i className="v2-corner a" /><i className="v2-corner b" /><h2 className="v2-h3p">{c.faq}</h2><Faq items={c.faqs} /></section>
      <LastCall text={c.cta} who="creators">{acts}</LastCall>
      <Foot lang={lang} who="creators" />
    </Shell>
  );
}

/** How creator videos work: seeding, UGC, and what one video becomes. */
export function UgcPage({ lang }: { lang: Lang }) {
  const u = UGC[lang], t = COPY[lang], acts = <><CallButton>{t.nav.call}</CallButton><Pix href="#price" className="v2-btn">{u.price.label}</Pix></>;
  return (
    <Shell key={lang} lang={lang} still path={TOPIC.ugc}>
      <Hero lang={lang} start={1} h1={u.h1} lead={u.lead} typed={u.typed} acts={acts} side={<Phones />} foot={<HeroFoot log={u.log} facts={u.facts} />} />
      <Cross text={u.cross} href={topicHref(DOORS.creators.page, lang)} />
      <Flow title={u.flow} moments={u.moments} />
      <Cuts title={u.cuts} note={u.cutsNote} />
      <section id="parts"><Cases title={u.parts} items={u.cases} /></section>
      <Price {...u.price}><CallButton>{t.nav.call}</CallButton></Price>
      <Compare t={u.compare} ours={u.price.num} />
      <LastCall text={u.cta} who="creators"><CallButton>{t.nav.call}</CallButton></LastCall>
      <Foot lang={lang} />
    </Shell>
  );
}

/** How online retail works: one list, many shops, and the brand ships. */
export function RetailPage({ lang }: { lang: Lang }) {
  const o = RETAIL[lang], t = COPY[lang], acts = <><Join who="brands" lang={lang} /><CallButton className="v2-btn">{t.nav.call}</CallButton></>;
  return (
    <Shell key={lang} lang={lang} still path={TOPIC.retail}>
      <Hero lang={lang} start={3} h1={o.h1} lead={o.lead} typed={o.typed} acts={acts} side={<Path who="retail" log={o.log} />} foot={<HeroFoot log={o.log} facts={o.facts} />} />
      <Shops title={o.many} count={o.count} />
      <Steps who="retail" title={o.how} steps={o.steps} />
      <section id="parts"><Cases title={o.parts} items={o.cases} /></section>
      <section id="faq" className="v2-faq"><i className="v2-corner a" /><i className="v2-corner b" /><h2 className="v2-h3p">{o.faq}</h2><Faq items={o.faqs} /></section>
      <LastCall text={o.cta}>{acts}</LastCall>
      <Foot lang={lang} />
    </Shell>
  );
}

const OPERATOR = "Kaviar is operated by Fast Fwd AI, Inc., a software provider registered in the United States. Our Amazon seller application is listed as “Kanco Store Manager” in the Amazon Selling Partner Appstore.";

/** The page an Amazon reviewer opens. The company name and the app name are both on it, in English, in either language. */
export function AmazonSellersPage({ lang }: { lang: Lang }) {
  return (
    <Shell key={lang} lang={lang} still>
      <article className="v2-law">
        <header>
          <h1 className="v2-big">Kaviar for Amazon sellers</h1>
          <p>{OPERATOR}</p>
        </header>
      </article>
      <Foot lang={lang} />
    </Shell>
  );
}

/** Title, share text and the address of the same page in the other language. */
export function siteMeta(lang: Lang, page?: Who | Topic): Metadata {
  const words = { brands: COPY[lang].brands, agencies: AGENCIES[lang], creators: CREATORS[lang], ugc: UGC[lang], retail: RETAIL[lang] };
  const { title, description } = page ? words[page] : COPY[lang].home, path = !page ? "" : page === "ugc" || page === "retail" ? TOPIC[page] : DOORS[page].page;
  return {
    metadataBase: new URL(SITE), title: { absolute: title }, description, robots: { index: true, follow: true }, alternates: { canonical: (lang === "ko" ? "/ko" : "") + path || "/", languages: { en: path || "/", ko: `/ko${path}`, "x-default": path || "/" } },
    openGraph: { title, description, locale: lang === "ko" ? "ko_KR" : "en_US", images: [{ url: "/brand/kaviar-share.jpg", width: 1200, height: 630 }] }, twitter: { card: "summary_large_image" },
  };
}
