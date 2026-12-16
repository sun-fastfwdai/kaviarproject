import { Shell, CallButton, Pix } from "./chrome";
import { Cases, Core, Faq, Foot, HeroLine, HeroLog, HeroStream, HeroType, Joined, Paper, Statement, Steps, Team, Ways } from "./sections";

const DOES: { hue: "blue" | "red" | "lime" | "yellow"; tag: string; name: string; text: string }[] = [
  { hue: "blue", tag: "Plan", name: "A reason for every ad", text: "Something running out, something not selling, a date coming up." },
  { hue: "red", tag: "Control", name: "You approve the spend", text: "Every campaign waits for your yes. Ads go onto Meta paused." },
  { hue: "blue", tag: "Team", name: "Four agents, one plan", text: "One plans, one watches stock, one makes the ads, one checks them." },
  { hue: "red", tag: "Quality", name: "Checked before it runs", text: "Weak ads are sent back and made again before you see them." },
  { hue: "blue", tag: "Profit", name: "Profit, not clicks", text: "Budgets follow what your store earned." },
  { hue: "lime", tag: "Proof", name: "Numbers that add up", text: "Shopify orders beside Meta spend, so you can see which ad sold which product." },
];

/** The second landing page: the same Kaviar, told in pixels. The first one stays at "/". */
export default function V2Page() {
  return (
    <Shell>
      <section className="v2-hero">
        <Paper />
        <div className="v2-hero-l">
          <h1 className="v2-big">Ads built from<br />your store data.</h1>
          <p className="v2-lead">Kaviar plans, makes and runs your Meta ads from your Shopify orders and stock.</p>
          <div className="v2-acts"><CallButton /><Pix href="#how" className="v2-btn">See how it works</Pix></div>
        </div>
        <div className="v2-hero-r"><HeroType /><div className="v2-stream"><HeroStream /></div></div>
        <HeroLine />
        <div className="v2-hero-b"><HeroLog /></div>
      </section>

      <Statement />

      <section id="product">
        <div className="v2-head"><h2 className="v2-title" data-rv>What it does</h2></div>
        <div className="v2-does">
          <div className="v2-core"><Core /></div>
          {DOES.map((d, i) => (
            <div key={d.name} className={`v2-do d${i + 1}`}>
              <p className="v2-label v2-no"><i className={`v2-sq ${d.hue}`} />0{i + 1}<span>{d.tag}</span></p>
              <h3 className="v2-h3">{d.name}</h3><p className="v2-body">{d.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="examples">
        <div className="v2-head"><h2 className="v2-title" data-rv>At work</h2></div>
        <Cases />
      </section>

      <Steps />
      <Joined />

      <section id="ways">
        <div className="v2-head tall"><h2 className="v2-title plain" data-rv>One Kaviar, three ways in.</h2><p className="v2-body">Everyone sees only what is theirs.</p></div>
        <Ways />
      </section>

      <section id="team">
        <div className="v2-head"><h2 className="v2-title" data-rv>Meet the agents</h2></div>
        <Team />
      </section>

      <section className="v2-cta">
        <Paper /><i className="v2-corner a" /><i className="v2-corner b" />
        <h2 className="v2-big plain">Your next ad<br />is in your store</h2>
        <p className="v2-body">We look at your numbers together and suggest a first campaign.</p>
        <div className="v2-acts"><CallButton /><Pix href="/login" className="v2-btn">Sign in</Pix></div>
      </section>

      <section id="faq" className="v2-faq">
        <i className="v2-corner a" /><i className="v2-corner b" />
        <h2 className="v2-h3p">Got questions?<br />Here are answers.</h2>
        <Faq />
      </section>

      <Foot />
    </Shell>
  );
}
