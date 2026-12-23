"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KaviarLogo } from "@/components/logo";
import { AgentFace } from "@/components/agent";
import { ShopifyLogo } from "@/components/logos";
import { Icon } from "@/components/icon";
import type { Step } from "@/lib/portal/setup";
import type { Voice } from "@/lib/portal/scan";
import type { ProductRow } from "@/lib/portal/products";
import { thumbOf } from "@/lib/portal/items";
import { platformOf, shownHandle } from "@/lib/portal/socials";
import { Costs, FromShopify, LineSheet, MaterialsRows, Socials, type PortalCtx } from "../../[slug]/ui";
import { SocialMark } from "../../[slug]/social-mark";
import { EditProduct } from "../../[slug]/product-edit";
import type { Dropship } from "@/lib/db/schema";
import type { DropshipProduct } from "@/lib/portal/dropship";
import { askIris, checkSite, chooseDropship, finishSetup, importFound, keepPhotos, saveBasics, saveVoice } from "../../[slug]/actions";
import { ProfileStep, RetailerIntro, RetailerReview } from "./retailer";

type Source = "shopify" | "website" | "retailer";
type Props = PortalCtx & { step: number; products: { total: number; top: ProductRow[] }; list: Step[]; category: string | null; shopifyScopes: string[]; notice: "shopify" | "tiktok" | "error" | null; error: string | null; drop: Dropship | null; sheet: DropshipProduct[]; tiktok: { connected: boolean; name: string | null; ready: boolean } };

const STORE_STEPS: [string, string][] = [
  ["Source", "Shopify or website"], ["TikTok Shop", "Connect the seller account"], ["Line sheet", "Products, costs and prices"], ["Brand basics", "Name, category, currency"], ["Brand assets", "Logo, brand book, photos"],
  ["Brand voice", "Iris studies the brand"], ["Review", "Confirm and start"],
];
const RETAIL_STEPS: [string, string][] = [
  ["Source", "Online Retail"], ["TikTok Shop", "Connect the seller account"], ["Brand profile", "Who the brand is"], ["Linesheet", "Products retailers need"], ["Review", "Submit for approval"],
];
const SCOPE_TEXT: Record<string, [string, string]> = {
  read_orders: ["Read orders", "Sales and where each order came from. Never edits orders."],
  read_all_orders: ["Read order history", "Older orders, for trends and repeat buyers."],
  read_products: ["Read products", "Catalog, prices and images for your ads."],
  read_inventory: ["Read inventory", "Stock, so ads pause before a sell-out."],
  read_customers: ["Read customers", "Order counts and spend only — no names, emails or addresses."],
};
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const tag = (t: string) => <span key={t} className="pill" style={{ height: 22, fontSize: 12 }}>{t}</span>;

function Choice({ on, found, onClick, icon, title, body, foot }: { on: boolean; found: string | null; onClick: () => void; icon: React.ReactNode; title: string; body: string; foot: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="card col g10 fill" aria-pressed={on}
      style={{ padding: 16, textAlign: "left", minWidth: 0, cursor: "pointer", borderColor: on ? "var(--ink)" : undefined, boxShadow: on ? "0 0 0 1px var(--ink)" : undefined, transition: "border-color .15s ease, box-shadow .15s ease" }}>
      <div className="row between top">
        <span style={{ width: 38, height: 38, borderRadius: 10, border: "1px solid var(--line)", background: "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}>{icon}</span>
        <span className="row g8">{found && <span className="pill green" style={{ height: 22, fontSize: 11 }}>{found}</span>}<span className={`radio${on ? " on" : ""}`} /></span>
      </div>
      <span className="h3" style={{ marginTop: 4 }}>{title}</span>
      <span className="sm i3" style={{ lineHeight: "19px" }}>{body}</span>
      <div className="row g6" style={{ flexWrap: "wrap", marginTop: "auto" }}>{foot}</div>
    </button>
  );
}

const Says = ({ who = "Cleo", kind = "catalog" as const, children }: { who?: string; kind?: "catalog" | "analyst"; children: React.ReactNode }) => (
  <><AgentFace kind={kind} size={20} /><span className="sm i2 fill ell"><b className="w5 i1">{who}:</b> {children}</span></>
);
const Spin = ({ children }: { children: React.ReactNode }) => <span className="row g6 sm i3"><Icon name="spinner" size={13} className="spin" />{children}</span>;
const Check = ({ ok, children }: { ok: boolean | null; children: React.ReactNode }) => (
  <div className="row g8 xs i2" style={{ paddingTop: 8, borderTop: "1px solid var(--line)" }}>
    {ok == null ? <Icon name="spinner" size={13} className="spin" color="var(--ink-3)" /> : <Icon name={ok ? "check" : "minus"} size={13} color={ok ? "#1F8A5B" : "var(--ink-4)"} weight="bold" />}
    <span className="fill">{children}</span>
  </div>
);

/** A new brand's setup, in the shape of the team's New brand onboarding: a step rail, one step at a time, the agent's line in the footer. */
export function SetupWizard(p: Props) {
  const router = useRouter();
  const { slug, scan, step } = p;
  const host = scan ? new URL(scan.site).hostname.replace(/^www\./, "") : p.website ? p.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "") : null;
  const go = (n: number) => router.push(`/portal/setup/${slug}?step=${n}`);
  const [leaving, startLeave] = useTransition();
  const [rechecking, recheck] = useTransition();
  const checking = Boolean(scan && [scan.info, scan.products, scan.photos, scan.logo ?? { status: "done" }, scan.voice].some((x) => x?.status === "running"));
  const finish = () => startLeave(async () => { await finishSetup(slug); });
  const retail = p.drop?.program === "online-retailer";
  const STEPS = retail ? RETAIL_STEPS : STORE_STEPS;
  const has = (k: Step["key"]) => Boolean(p.list.find((s) => s.key === k)?.done);
  const profileDone = Boolean(p.drop?.profile?.legalName && p.drop.profile.contactEmail && p.drop.profile.description && p.drop.profile.categories.length);
  const doneSteps = retail
    ? [true, p.tiktok.connected, profileDone, p.sheet.length > 0, p.drop?.status === "submitted"]
    : [Boolean(p.shopify.connected || scan?.products.imported || (scan && scan.products.status !== "running")), p.tiktok.connected, has("products") && has("costs"), Boolean(p.category || scan?.info.category), has("materials"), has("voice"), false];

  return (
    <div className="sheet" style={{ margin: 0 }}>
      <header className="bar">
        <div className="wordmark" style={{ padding: 0 }}><KaviarLogo height={17} /></div>
        <span className="pill" style={{ height: 22 }}>Brand portal</span>
        <div className="vr" style={{ margin: "14px 4px" }} />
        <nav className="crumb"><span>Set up</span><span className="i4">›</span>
          <span className="row g6"><span style={{ width: 18, height: 18, borderRadius: 6, background: "var(--tray-2)", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 600 }}>{p.brand.charAt(0)}</span><b>{p.brand}</b></span>
        </nav>
        <div className="fill" />
        <span className="row g6 xs i3"><Icon name="check-circle" size={14} color="#1F8A5B" />Saved as you go · you can leave and come back</span>
        {!retail && <button className="btn quiet sm" disabled={leaving} onClick={finish}>Skip to Today</button>}
      </header>

      <div className="row fill stretch" style={{ minHeight: 0 }}>
        <aside className="col" style={{ width: 280, flexShrink: 0, borderRight: "1px solid var(--line)", background: "var(--tray)", padding: "22px 18px", gap: 18 }}>
          <div className="col g10">
            <span className="eyebrow">{p.brand}</span>
            <div className="row between"><span className="h3">Set up</span><span className="xs i3">Step {step} of {STEPS.length}</span></div>
            <div className="steps">{STEPS.map((_, i) => <span key={i} className={`s ${i + 1 < step || doneSteps[i] ? "done" : i + 1 === step ? "now" : ""}`} />)}</div>
          </div>
          <div className="col g2">
            {STEPS.map(([title, hint], i) => {
              const n = i + 1, state = n === step ? "now" : doneSteps[i] ? "done" : "next";
              return (
                <Link key={n} href={`/portal/setup/${slug}?step=${n}`} style={{ color: "inherit" }}>
                  <div className="row top g12">
                    <div className="col" style={{ alignItems: "center", paddingTop: 12, alignSelf: "stretch" }}>
                      <span style={{ width: 16, height: 16, borderRadius: 99, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                        background: state === "done" ? "var(--green)" : "#fff", border: state === "done" ? 0 : `1.5px solid ${state === "now" ? "var(--ink)" : "var(--line-2)"}` }}>
                        {state === "done" ? <Icon name="check" size={9} color="#fff" weight="bold" /> : state === "now" ? <span style={{ width: 7, height: 7, borderRadius: 99, background: "var(--ink)" }} /> : null}
                      </span>
                      {n < STEPS.length && <span style={{ width: 1.5, flex: 1, minHeight: 14, marginTop: 4, background: state === "done" ? "var(--green)" : "var(--line-2)", borderRadius: 2 }} />}
                    </div>
                    <div className="col fill" style={{ padding: "8px 10px", borderRadius: 8, background: state === "now" ? "var(--sheet)" : "transparent", boxShadow: state === "now" ? "0 0 0 1px var(--line)" : undefined, minWidth: 0 }}>
                      <span className="row between"><span className={`sm w5 ${state === "next" ? "i3" : "i1"}`}>{title}</span><span className="xs i3">{n}/{STEPS.length}</span></span>
                      <span className="xs i3 ell">{hint}</span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
          <div className="fill" />
          <div className="col g6" style={{ padding: "12px 14px", background: "#fff", border: "1px solid var(--line)", borderRadius: 12 }}>
            <div className="row g8"><AgentFace kind="catalog" size={18} /><span className="sm w5">Cleo</span><span className="xs i3">· sets up your brand</span></div>
            <span className="xs i2" style={{ lineHeight: "17px" }}>{checking ? `I’m checking ${host} — products, logo, photos, voice and socials.` : host ? `I checked ${host} and filled in what I could. Skip anything you don't have — it stays on Today.` : "Everything is saved as you go. Skip anything you don't have — it stays on Today."}</span>
            {host && (checking ? <span className="row g6 xs i3"><Icon name="spinner" size={12} className="spin" />Checking</span>
              : <button className="lnk xs i2 row g6" style={{ alignSelf: "flex-start", textAlign: "left", marginTop: 2 }} disabled={rechecking} onClick={() => recheck(async () => { await checkSite(slug); router.refresh(); })}><Icon name="refresh" size={12} />Check again</button>)}
          </div>
        </aside>
        <section className="scroll" style={{ background: "var(--sheet)" }}>
          <div className="col g20" style={{ maxWidth: 940, margin: "0 auto", padding: "32px 40px" }}>
            {step === 1 && <SourceStep {...p} host={host} />}
            {step === 2 && <TikTokShopStep {...p} />}
            {retail ? <>
              {step === 3 && <ProfileStep slug={slug} brand={p.brand} website={p.website} profile={p.drop?.profile} logos={p.files.logos} onDone={() => go(4)} />}
              {step === 4 && <SheetStep {...p} retail />}
              {step === 5 && p.drop && <RetailerReview slug={slug} brand={p.brand} website={p.website} drop={p.drop} products={p.sheet} submitted={p.drop.status === "submitted"} profileHref={`/portal/setup/${slug}?step=3`} linesheetHref={`/portal/setup/${slug}?step=4`} />}
            </> : <>
              {step === 3 && <SheetStep {...p} />}
              {step === 4 && <BasicsStep {...p} onDone={() => go(5)} />}
              {step === 5 && <AssetsStep {...p} host={host} />}
              {step === 6 && <VoiceStep {...p} onDone={() => go(7)} />}
              {step === 7 && <ReviewStep {...p} />}
            </>}
          </div>
        </section>
      </div>

      <footer className="row g12" style={{ height: 64, flexShrink: 0, padding: "0 20px", borderTop: "1px solid var(--line)" }}>
        <Footer {...p} host={host} />
        {step > 1 && <Link className="btn" href={`/portal/setup/${slug}?step=${step - 1}`}><Icon name="arrow-l" size={13} />Back</Link>}
        {retail && step === 3 ? <button className="btn dark" form="retail-profile">Save and continue<Icon name="arrow-r" size={13} color="#fff" /></button>
          : !retail && (step === 4 || step === 6) ? <button className="btn dark" form={`step-${step}`}>Save and continue<Icon name="arrow-r" size={13} color="#fff" /></button>
          : step < STEPS.length ? <button className="btn dark" onClick={() => go(step + 1)}>Continue<Icon name="arrow-r" size={13} color="#fff" /></button>
          : retail ? null
          : <button className="btn dark" disabled={leaving} onClick={finish}>{leaving ? "Opening…" : "Open Today"}<Icon name="arrow-r" size={13} color="#fff" /></button>}
      </footer>
    </div>
  );
}

function Footer({ step, scan, host, shopify, products, noCost, drop, tiktok }: Props & { host: string | null }) {
  const running = scan && [scan.info, scan.products, scan.photos, scan.voice].some((x) => x?.status === "running");
  const shopLine = tiktok.connected ? `${tiktok.name ?? "TikTok Shop"} is connected.` : "Connect the TikTok Shop seller account, or continue and do it later.";
  if (drop?.program === "online-retailer") {
    if (step === 1) return <Says>Online Retail is where your catalog goes to stores. Kaviar reviews it before anything goes live.</Says>;
    if (step === 2) return <Says>{shopLine}</Says>;
    if (step === 3) return <Says>Retailers need the legal name, a contact, and what you sell.</Says>;
    if (step === 4) return <Says>One row per product. Prices, images, case pack, MOQ, and lead time are what reviewers look for.</Says>;
    return <Says>{drop.status === "submitted" ? "This is with Kaviar. You can still update it." : "Submit when the profile and at least one product are in."}</Says>;
  }
  if (step === 2) return <Says>{shopLine}</Says>;
  if (step === 1) {
    if (shopify.connected) return <Says>Shopify is connected. Products, stock and orders keep coming in by themselves.</Says>;
    if (running) return <Says>I’m checking {host} — products, photos, voice and socials. It takes about a minute.</Says>;
    if (scan?.products.shopify) return <Says>{host} runs on Shopify. Connect it and your products, stock and orders stay in sync.</Says>;
    if (scan?.products.imported) return <Says>Your products are in. Next, the basics.</Says>;
    if (scan?.products.count) return <Says>I found {plural(scan.products.count, "product")} on {host}. Import them, or upload a line sheet with your costs.</Says>;
    if (scan?.products.brands?.length) return <Says>{host} lists brands, not products — next, your line sheet.</Says>;
    return <Says>Pick where you sell. TikTok Shop is next.</Says>;
  }
  if (step === 3) return <Says>{products.total ? (noCost.length ? `${plural(noCost.length, "product")} still need a cost — profit needs it.` : "Products and costs are in.") : "Send me your line sheet — I map SKUs, costs and prices."}</Says>;
  if (step === 4) return <Says>I filled these in from {host ?? "what you told me"}. Change anything that’s off.</Says>;
  if (step === 5) return <Says>Logos and photos go into your ads. I brought in what I found — replace anything.</Says>;
  if (step === 6) return <Says who="Iris" kind="analyst">I drafted this from your website, products and socials. Your words win — edit anything.</Says>;
  return <Says>That’s the setup. Anything left stays on Today, one tap away.</Says>;
}

// ---------------------------------------------------------------- 1 · Source

function SourceStep(p: Props & { host: string | null }) {
  const { scan, host } = p;
  const router = useRouter();
  const [busy, start] = useTransition();
  // Cleo's pick: Shopify when the site is a Shopify store, otherwise the website. Online retailer stays selected once chosen.
  const detected: Source | null = p.drop?.program === "online-retailer" ? "retailer" : p.shopify.connected || scan?.products.shopify ? "shopify" : scan && scan.products.status !== "running" ? "website" : null;
  const [picked, setPicked] = useState<Source | null>(null);
  const source: Source = picked ?? detected ?? "website";
  const pick = (next: Source) => {
    setPicked(next);
    start(async () => {
      await chooseDropship(p.slug, next === "retailer" ? "online-retailer" : "store");
      router.refresh();
    });
  };
  return (
    <>
      <div className="col g8">
        <span className="eyebrow">Step 1 · Source</span>
        <h1 className="h1">Where does {p.brand} sell today?</h1>
        <p className="lead">{source === "retailer" ? "Sell through online retailers. Kaviar reviews the catalog first." : host ? `Cleo checked ${host} and picked the likely one.` : "Shopify, your website, or online retailers."}</p>
      </div>
      {p.notice === "shopify" && <div className="notice green">Shopify connected · products are coming in</div>}
      {p.notice === "error" && <div className="notice red">Shopify didn’t connect. Try again.</div>}
      <div className="row g12 stretch" style={{ flexWrap: "wrap" }}>
        <Choice on={source === "shopify"} found={detected === "shopify" ? (p.shopify.connected ? "Connected" : "Detected") : null} onClick={() => pick("shopify")} icon={<ShopifyLogo size={20} />} title="Connect Shopify store"
          body="You sell on Shopify. Connect through the Kaviar app; products, stock and orders stay in sync." foot={[tag("About 2 min"), tag("Read-only")]} />
        <Choice on={source === "website"} found={detected === "website" ? "Detected" : null} onClick={() => pick("website")} icon={<Icon name="globe" size={19} color="#55534F" />} title="Import from website"
          body="Cafe24, imweb, WooCommerce or any site. Cleo reads your products and photos from it." foot={[tag("About 1 min"), tag("Cafe24 · imweb · Custom")]} />
        <Choice on={source === "retailer"} found={p.drop?.status === "submitted" ? "Submitted" : p.drop ? "Started" : null} onClick={() => pick("retailer")} icon={<Icon name="store" size={19} color="#55534F" />} title="Online Retail"
          body="Sell across retailers. Kaviar reviews your brand and linesheet before products go live." foot={[tag("Approval required"), tag("Linesheet")]} />
      </div>
      {busy && <span className="xs i3">Saving…</span>}

      {source === "retailer" ? <RetailerIntro /> : <div className="card" style={{ flexDirection: "row", alignItems: "stretch" }}>
        <div className="col g12 fill" style={{ padding: 18, minWidth: 0 }}>
          {source === "shopify" && <ShopifyPanel {...p} />}
          {source === "website" && <WebsitePanel {...p} />}
        </div>
        <div className="col g8" style={{ width: 300, flexShrink: 0, borderLeft: "1px solid var(--line)", padding: 18, background: "var(--tray)" }}>
          {source === "shopify" ? <>
            <span className="row between"><span className="sm w5">Permissions requested</span><Icon name="shield" size={15} color="#8B8883" /></span>
            {p.shopifyScopes.filter((s) => SCOPE_TEXT[s]).map((s) => (
              <div key={s} className="row top g8" style={{ paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                <Icon name="check" size={14} color="#1F8A5B" weight="bold" style={{ marginTop: 2 }} />
                <div className="col"><span className="xs w5 i1">{SCOPE_TEXT[s][0]}</span><span className="xs i3">{SCOPE_TEXT[s][1]}</span></div>
              </div>
            ))}
          </> : <>
            <span className="sm w5">What Cleo found{host ? ` on ${host}` : ""}</span>
            {scan ? <>
              <Check ok={scan.info.status === "running" ? null : Boolean(scan.info.platform || scan.info.category)}>{scan.info.status === "running" ? "Reading the site" : [scan.info.category, scan.products.shopify ? "Shopify" : scan.info.platform].filter(Boolean).join(" · ") || "Site read"}</Check>
              <Check ok={scan.products.status === "running" ? null : scan.products.count > 0}>{scan.products.status === "running" ? "Looking for products" : scan.products.count ? plural(scan.products.count, "product") : scan.products.brands?.length ? plural(scan.products.brands.length, "brand") + ", no products" : "No products"}</Check>
              <Check ok={scan.photos.status === "running" ? null : scan.photos.urls.length > 0}>{scan.photos.status === "running" ? "Picking photos" : plural(scan.photos.urls.length, "product photo")}</Check>
              <Check ok={scan.voice?.status === "running" ? null : scan.voice?.status === "done"}>{scan.voice?.status === "running" ? "Reading the brand voice" : scan.voice?.status === "done" ? "Brand voice drafted" : "No voice found"}</Check>
              <Check ok={p.socials.some((x) => x.status === "reading") ? null : p.socials.length > 0}>{p.socials.length ? p.socials.map((x) => platformOf(x.platform).name).join(" · ") : "No socials found"}</Check>
            </> : <span className="xs i3">Add your website and Cleo checks it — products, photos, voice and socials.</span>}
          </>}
        </div>
      </div>}
    </>
  );
}

function ShopifyPanel({ slug, shopify, scan, host }: Props & { host: string | null }) {
  const [shop, setShop] = useState(scan?.products.shopify && host ? host : "");
  const url = `/api/shopify/install?brand=${encodeURIComponent(slug)}&shop=${encodeURIComponent(shop.trim())}&portal=setup`;
  if (shopify.connected) return (
    <div className="col g4" style={{ padding: "12px 14px", borderRadius: 10, background: "var(--green-bg)", border: "1px solid #D3EBDD" }}>
      <span className="row g8 sm w5 c-green"><Icon name="check-circle" size={15} weight="fill" color="#1F8A5B" />Connected to {shopify.shop}</span>
      <span className="xs i2" style={{ paddingLeft: 24 }}>{shopify.products ? `${plural(shopify.products, "product")} synced so far` : "Products are syncing now"} · <Link className="lnk" href={`/portal/${slug}/assets?tab=products`}>See products</Link></span>
    </div>
  );
  if (!shopify.start.typed) return <>
    <FromShopify listing={shopify.start.listing} />
    {shopify.start.listing && <div className="row g8"><a className="btn dark" href={shopify.start.listing}><ShopifyLogo size={14} />Open Shopify</a></div>}
  </>;
  return <>
    <label className="col g6">
      <span className="label">Store</span>
      <div className="input" style={{ height: 38 }}><ShopifyLogo size={15} /><input value={shop} onChange={(e) => setShop(e.target.value)} placeholder="brand.com or brand.myshopify.com" autoFocus /></div>
    </label>
    <span className="xs i3">Your store’s website, or the name before .myshopify.com from Shopify admin → Settings → Domains.</span>
    <div className="row g8">{shop.trim() ? <a className="btn dark" href={url}><ShopifyLogo size={14} />Connect Shopify</a> : <button className="btn dark" disabled><ShopifyLogo size={14} />Connect Shopify</button>}</div>
  </>;
}

const TIKTOK_ERRORS: Record<string, string> = {
  state: "That connection link expired. Try again from this page.",
  denied: "TikTok Shop access was not granted.",
  token: "TikTok Shop didn’t finish connecting. Try again.",
  no_shop: "That TikTok login has no shop to connect.",
  config: "TikTok Shop isn’t switched on for this Kaviar yet.",
  shop: "That brand couldn’t be connected.",
};

/** Step 2 on every setup path: the seller connects TikTok Shop, then the rest of onboarding continues. */
function TikTokShopStep({ slug, brand, tiktok, notice, error }: Props) {
  const [region, setRegion] = useState("US");
  const url = `/api/tiktok/shop/install?brand=${encodeURIComponent(slug)}&portal=setup&region=${region}`;
  return (
    <>
      <div className="col g8">
        <span className="eyebrow">Step 2 · TikTok Shop</span>
        <h1 className="h1">Connect TikTok Shop</h1>
        <p className="lead">If {brand} sells on TikTok Shop, connect the seller account. You can continue without it and connect later.</p>
      </div>
      {notice === "tiktok" && <div className="notice green">TikTok Shop connected</div>}
      {notice === "error" && error && <div className="notice red">{TIKTOK_ERRORS[error] ?? "TikTok Shop didn’t connect. Try again."}</div>}
      <div className="card col g12" style={{ padding: 18, maxWidth: 560 }}>
        {tiktok.connected ? (
          <div className="col g4" style={{ padding: "12px 14px", borderRadius: 10, background: "var(--green-bg)", border: "1px solid #D3EBDD" }}>
            <span className="row g8 sm w5 c-green"><Icon name="check-circle" size={15} weight="fill" color="#1F8A5B" />Connected to {tiktok.name ?? "TikTok Shop"}</span>
            <span className="xs i2" style={{ paddingLeft: 24 }}>The seller account stays on this brand.</span>
          </div>
        ) : <>
          <label className="col g6">
            <span className="label">Shop region</span>
            <div className="seg" role="tablist" aria-label="Shop region">
              {[["US", "United States"], ["GLOBAL", "Everywhere else"]].map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={region === k} className={`o${region === k ? " on" : ""}`} onClick={() => setRegion(k)}>{label}</button>)}
            </div>
          </label>
          <span className="xs i3">You’ll approve Kaviar in TikTok Shop, then come back to this step.</span>
          {tiktok.ready ? <a className="btn dark" href={url} style={{ alignSelf: "flex-start" }}>Connect TikTok Shop</a> : <span className="sm i3">TikTok Shop isn’t switched on for this Kaviar yet. Continue, and connect it when it is.</span>}
        </>}
      </div>
    </>
  );
}

/** The website on the left, empty; a line sheet on the right with pictures, names and prices — where the products come from instead. */
function SiteToSheetArt({ host }: { host: string | null }) {
  const line = "#DAD6CF", soft = "#F1EFEB", mid = "#E4E0D8";
  return (
    <svg width="292" height="124" viewBox="0 0 292 124" fill="none" role="img" aria-label={`${host ?? "Website"}, then a line sheet`}>
      <rect x="8.5" y="12.5" width="124" height="98" rx="10" fill="#fff" stroke={line} />
      <path d="M8.5 32.5h124" stroke={line} />
      {[20, 28, 36].map((x) => <circle key={x} cx={x} cy="22.5" r="2.5" fill={line} />)}
      <rect x="46" y="18.5" width="76" height="8" rx="4" fill={soft} />
      {[[20, 42], [74, 42], [20, 75], [74, 75]].map(([x, y]) => <rect key={`${x}${y}`} x={x + 0.5} y={y + 0.5} width="45" height="27" rx="6" stroke="#CFCBC4" strokeDasharray="3 3" />)}
      <path d="M142 61.5h20m0 0-5-5m5 5-5 5" stroke="#A8A39B" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="171.5" y="12.5" width="112" height="98" rx="10" fill="#fff" stroke={line} />
      <path d="M171.5 32.5h112" stroke={line} />
      <rect x="181" y="19" width="22" height="7" rx="3.5" fill={mid} /><rect x="211" y="19" width="34" height="7" rx="3.5" fill={mid} /><rect x="257" y="19" width="18" height="7" rx="3.5" fill={mid} />
      {[40, 58, 76, 94].map((y, i) => (
        <g key={y}>
          {i ? <path d={`M171.5 ${y - 3.5}h112`} stroke={soft} /> : null}
          <rect x="181" y={y} width="12" height="12" rx="3" fill={i % 2 ? "#E9DCCB" : "#DCE6DA"} />
          <rect x="201" y={y + 3.5} width={i % 2 ? 38 : 48} height="5" rx="2.5" fill={mid} />
          <rect x="257" y={y + 3.5} width="18" height="5" rx="2.5" fill="#CFE3D6" />
        </g>
      ))}
    </svg>
  );
}

/** A centred picture, a line or two, and the next step. */
function Empty({ art, title, sub, children }: { art: React.ReactNode; title: string; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="col g10" style={{ alignItems: "center", textAlign: "center", padding: "14px 8px 10px", margin: "auto 0" }}>
      {art}
      <span className="t w5 i1" style={{ marginTop: 6 }}>{title}</span>
      {sub ? <span className="sm i3" style={{ maxWidth: 380 }}>{sub}</span> : null}
      {children ? <div className="row g8" style={{ marginTop: 4, flexWrap: "wrap", justifyContent: "center" }}>{children}</div> : null}
    </div>
  );
}

function WebsitePanel(p: Props & { host: string | null }) {
  const { scan, host, slug } = p;
  const [site, setSite] = useState(p.website ?? "");
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const read = () => start(async () => {
    setErr(null);
    const r = await saveBasics(slug, { name: p.brand, category: p.category ?? "", website: site, currency: p.currency });
    if (r.error) { setErr(r.error); return; }
    const c = await checkSite(slug);
    if (c.error) setErr(c.error);
  });
  const imp = () => start(async () => { setErr(null); const r = await importFound(slug); if (r.error) setErr(r.error); });
  if (!scan) return <>
    <label className="col g6"><span className="label">Website</span>
      <div className="input" style={{ height: 38 }}><Icon name="globe" size={15} color="#8B8883" /><input value={site} onChange={(e) => setSite(e.target.value)} placeholder="brand.com" autoFocus /></div></label>
    <span className="xs i3">Any site works — Cafe24, imweb, WooCommerce, Wix or custom.</span>
    <div className="row g8"><button className="btn dark" disabled={!site.includes(".") || busy} onClick={read}>{busy ? "Starting…" : "Check my website"}</button></div>
    {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
  </>;
  const pr = scan.products;
  return <>
    {pr.status === "running" ? <Empty art={<SiteToSheetArt host={host} />} title={`Reading ${host}`} sub={<span className="row g6"><Icon name="spinner" size={13} className="spin" />Cleo is looking for products, prices and photos</span>} />
      : pr.imported ? <div className="notice green">{plural(pr.imported, "product")} imported from {host} · <Link className="lnk" href={`/portal/${slug}/assets?tab=products`}>See products</Link></div>
      : pr.count ? <>
        <span className="sm w5 i1">{plural(pr.count, "product")} found on {host}</span>
        <div className="col" style={{ border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
          {pr.items.slice(0, 6).map((it, i) => (
            <div key={i} className="row between sm" style={{ padding: "8px 12px", borderTop: i ? "1px solid var(--line)" : undefined }}>
              <span className="i1 ell">{it.name}{it.variant ? <span className="i3"> · {it.variant}</span> : null}</span>
              <span className="i2 tnum">{it.retail != null ? new Intl.NumberFormat("en-US", { style: "currency", currency: p.currency, maximumFractionDigits: it.retail % 1 ? 2 : 0 }).format(it.retail) : "—"}</span>
            </div>
          ))}
          {pr.items.length > 6 && <div className="xs i3" style={{ padding: "6px 12px", borderTop: "1px solid var(--line)" }}>+ {pr.items.length - 6} more</div>}
        </div>
        <div className="row g8">
          <button className="btn dark" disabled={busy} onClick={imp}>{busy ? "Importing…" : `Import ${plural(pr.count, "product")}`}</button>
        </div>
      </> : (
        <Empty art={<SiteToSheetArt host={host} />}
          title={pr.brands?.length ? `${host} lists ${plural(pr.brands.length, "brand")}, not products` : `No products on ${host}`}
          sub={pr.brands?.length ? <span className="row g6" style={{ flexWrap: "wrap", justifyContent: "center" }}>{pr.brands.slice(0, 8).map((b) => tag(b))}</span> : "Your line sheet brings them in — pictures, costs and prices."}>
          <Link className="btn dark" href={`/portal/setup/${slug}?step=3`}>Next: line sheet<Icon name="arrow-r" size={13} color="#fff" /></Link>
        </Empty>
      )}
    {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
  </>;
}

function SheetStep(p: Props & { retail?: boolean }) {
  const [sheet, setSheet] = useState(false);
  const [costs, setCosts] = useState(false);
  return <>
    <div className="col g8"><span className="eyebrow">{p.retail ? "Step 4 · Linesheet" : "Step 3 · Line sheet"}</span><h1 className="h1">{p.retail ? "Products retailers need" : "Products, costs and prices"}</h1>
      {p.retail && <p className="lead">Download the template or upload the sheet you already use. Kaviar maps the columns before anything is saved.</p>}</div>
    <div className="card" style={{ flexDirection: "row", alignItems: "stretch" }}>
      <div className="col g12 fill" style={{ padding: 18, minWidth: 0 }}><SheetPanel {...p} onSheet={() => setSheet(true)} onCosts={() => setCosts(true)} /></div>
      <div className="col g8" style={{ width: 300, flexShrink: 0, borderLeft: "1px solid var(--line)", padding: 18, background: "var(--tray)" }}>
        <span className="sm w5">What Cleo does</span>
        {["Reads CSV, Excel, PDF or a photo", "Maps SKU, cost, wholesale, price and stock", "Shows them before anything is saved"].map((t) => (
          <div key={t} className="row g8 xs i2" style={{ paddingTop: 8, borderTop: "1px solid var(--line)" }}><Icon name="check" size={13} color="#1F8A5B" weight="bold" />{t}</div>
        ))}
      </div>
    </div>
    {sheet && <LineSheet {...p} onClose={() => setSheet(false)} />}
    {costs && <Costs {...p} onSheet={() => { setCosts(false); setSheet(true); }} onClose={() => setCosts(false)} />}
  </>;
}

function SheetPanel(p: Props & { onSheet: () => void; onCosts: () => void }) {
  const { slug, products, noCost } = p;
  const money = (v: number | null) => v == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: p.currency, maximumFractionDigits: v % 1 ? 2 : 0 }).format(v);
  if (!products.total) return (
    <Empty art={<SiteToSheetArt host={null} />} title="Your line sheet or price list" sub="Excel, Google Sheets, CSV, PDF or a photo — pictures come with it">
      <button className="btn dark" onClick={p.onSheet}><Icon name="upload" size={13} color="#fff" />Upload a line sheet</button>
    </Empty>
  );
  return <>
    <span className="row between"><span className="sm w5 i1">{plural(products.total, "product")}</span><span className="xs i3">{(products.total - noCost.length).toLocaleString("en-US")} of {products.total.toLocaleString("en-US")} with a cost</span></span>
    <div className="col" style={{ border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden" }}>
      {products.top.map((r, i) => (
        <div key={r.key} className="row g10 sm" style={{ padding: "5px 6px 5px 12px", borderTop: i ? "1px solid var(--line)" : undefined }}>
          {r.image ? <img src={thumbOf(r.image, 56)} alt="" width={28} height={28} style={{ borderRadius: 6, objectFit: "cover", border: "1px solid var(--line)", flexShrink: 0 }} />
            : <span className="row center" style={{ width: 28, height: 28, borderRadius: 6, background: "var(--tray)", flexShrink: 0 }}><Icon name="box" size={13} color="var(--ink-4)" /></span>}
          <span className="i1 ell fill">{r.name}{r.variant ? <span className="i3"> · {r.variant}</span> : null}</span>
          <span className="tnum" style={{ width: 70, textAlign: "right", color: r.cost == null ? "var(--ink-4)" : undefined }}>{r.cost == null ? "No cost" : money(r.cost)}</span>
          <span className="i2 tnum" style={{ width: 70, textAlign: "right" }}>{money(r.retail)}</span>
          <EditProduct slug={slug} currency={p.currency} row={r} />
        </div>
      ))}
      {products.total > products.top.length && <Link className="row g6 xs lnk" href={`/portal/${slug}/assets?tab=products`} style={{ padding: "7px 12px", borderTop: "1px solid var(--line)" }}>See all {plural(products.total, "product")}<Icon name="arrow-r" size={11} /></Link>}
    </div>
    <div className="row g8">
      <button className="btn dark" onClick={p.onSheet}><Icon name="upload" size={13} color="#fff" />Upload a line sheet</button>
      {noCost.length > 0 && <button className="btn" onClick={p.onCosts}><Icon name="receipt" size={13} />Add {plural(noCost.length, "cost")}</button>}
    </div>
  </>;
}

// ---------------------------------------------------------------- 3 · Basics

function BasicsStep(p: Props & { onDone: () => void }) {
  const found = p.scan?.info;
  const [v, setV] = useState({ name: p.brand, category: p.category ?? found?.category ?? "", website: p.website ?? "", currency: p.currency !== "USD" || !found?.currency ? p.currency : found.currency });
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const fromSite = (k: "category" | "currency") => Boolean(found && ((k === "category" && !p.category && found.category) || (k === "currency" && found.currency && found.currency === v.currency)));
  const field = (k: keyof typeof v, label: string, ph = "") => (
    <label className="col g6">
      <span className="row between"><span className="label">{label}</span>{(k === "category" || k === "currency") && fromSite(k) && <span className="pill blue" style={{ height: 20, fontSize: 11 }}>From website</span>}</span>
      <div className="input" style={{ height: 38 }}><input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} placeholder={ph} /></div>
    </label>
  );
  return (
    <form id="step-4" className="col g20" onSubmit={(e) => { e.preventDefault(); setErr(null); start(async () => { const r = await saveBasics(p.slug, v); if (r.error) setErr(r.error); else p.onDone(); }); }}>
      <div className="col g8"><span className="eyebrow">Step 4 · Brand basics</span><h1 className="h1">The basics</h1></div>
      <div className="card col g14" style={{ padding: 20 }}>
        <div className="row g14 stretch"><div className="fill">{field("name", "Brand name")}</div><div className="fill">{field("category", "Category", "Skincare")}</div></div>
        <div className="row g14 stretch"><div className="fill">{field("website", "Website", "brand.com")}</div><div style={{ width: 200 }}>{field("currency", "Currency", "USD")}</div></div>
        {found?.markets?.length ? <span className="row g6 xs i3" style={{ flexWrap: "wrap" }}>Markets Cleo saw: {found.markets.map((m) => tag(m))}</span> : null}
        {err && <div className="notice red">{err}</div>}
        {busy && <Spin>Saving…</Spin>}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- 4 · Assets

function AssetsStep(p: Props & { host: string | null }) {
  const [open, setOpen] = useState<"socials" | null>(null);
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const ph = p.scan?.photos;
  return <>
    <div className="col g8"><span className="eyebrow">Step 5 · Brand assets</span><h1 className="h1">Logo, brand book and photos</h1></div>
    {ph && ph.status === "running" && <div className="card" style={{ padding: 18 }}><Spin>Cleo is picking product photos from {p.host}…</Spin></div>}
    {ph && ph.urls.length > 0 && !ph.kept && (
      <div className="card col g12" style={{ padding: 18 }}>
        <div className="row between">
          <span className="sm w5 i1">{ph.kept ? `${plural(ph.kept, "photo")} kept from ${p.host}` : `${plural(ph.urls.length, "product photo")} found on ${p.host}`}</span>
          {ph.kept ? <Link className="lnk sm" href={`/portal/${p.slug}/assets?tab=files`}>See files</Link>
            : <button className="btn dark sm" disabled={busy} onClick={() => start(async () => { setErr(null); const r = await keepPhotos(p.slug); if (r.error) setErr(r.error); })}>{busy ? "Saving…" : `Keep ${plural(ph.urls.length, "photo")}`}</button>}
        </div>
        <div className="row g8" style={{ flexWrap: "wrap" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {ph.urls.map((u) => <img key={u} src={u} alt="" loading="lazy" style={{ width: 96, height: 96, objectFit: "cover", borderRadius: 8, border: "1px solid var(--line)" }} />)}
        </div>
        {err && <span className="xs" style={{ color: "var(--red)" }}>{err}</span>}
      </div>
    )}
    <div className="card" style={{ padding: "4px 16px 10px" }}><MaterialsRows slug={p.slug} files={p.files} /></div>
    <div className="card" style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: "14px 16px" }}>
      <div className="col g8 fill" style={{ minWidth: 0 }}>
        <span className="sm w5 i1">Socials</span>
        {p.socials.length ? <div className="row g8" style={{ flexWrap: "wrap" }}>
          {p.socials.map((x) => (
            <a key={x.url} href={x.url} target="_blank" rel="noreferrer" className="chip" title={x.url}>
              <SocialMark platform={x.platform} size={18} />{x.read?.name || shownHandle(x.handle) || platformOf(x.platform).name}
            </a>
          ))}
        </div> : <span className="xs i3">Instagram, TikTok, YouTube…</span>}
      </div>
      <button className="btn sm" onClick={() => setOpen("socials")}>{p.socials.length ? "Edit" : "Add"}</button>
    </div>
    {open === "socials" && <Socials {...p} onClose={() => setOpen(null)} />}
  </>;
}

// ---------------------------------------------------------------- 5 · Voice

const VOICE_FIELDS: { key: keyof Voice; label: string; rows: number }[] = [
  { key: "tone", label: "Tone of voice", rows: 2 }, { key: "audience", label: "Audience", rows: 2 }, { key: "positioning", label: "Positioning", rows: 2 },
  { key: "tagline", label: "Tagline", rows: 1 }, { key: "heroProducts", label: "Hero products", rows: 1 },
];

function VoiceStep(p: Props & { onDone: () => void }) {
  const [v, setV] = useState<Voice>(p.voice ?? { tone: "", audience: "", positioning: "", tagline: "", heroProducts: "" });
  const reading = p.scan?.voice?.status === "running";
  const [drafting, setDrafting] = useState(!p.voice && !reading);
  const [from, setFrom] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const draft = () => { setErr(null); setDrafting(true); void askIris(p.slug).then((r) => { if (r.voice) { setV(r.voice); setFrom(r.from ?? []); } else setErr(r.error ?? "Iris couldn’t read it. Try again."); setDrafting(false); }); };
  const asked = useRef(false);
  useEffect(() => { if (!p.voice && !reading && !asked.current) { asked.current = true; draft(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The website check may finish while this step is open: take its draft if nothing was typed yet.
  const [seen, setSeen] = useState(p.voice);
  if (p.voice && p.voice !== seen) { setSeen(p.voice); if (!Object.values(v).some(Boolean)) setV(p.voice); }
  const wait = drafting || (reading && !Object.values(v).some(Boolean));
  return (
    <form id="step-6" className="col g20" onSubmit={(e) => { e.preventDefault(); setErr(null); start(async () => { const r = await saveVoice(p.slug, v); if (r.error) setErr(r.error); else p.onDone(); }); }}>
      <div className="col g8"><span className="eyebrow">Step 6 · Brand voice</span><h1 className="h1">How {p.brand} speaks</h1></div>
      <div className="card col g14" style={{ padding: 20 }}>
        <div className="row g8 xs i3"><AgentFace kind="analyst" size={16} />
          <span className="fill">{wait ? "Iris is reading your website, products, socials and brand book…" : from ? `Drafted by Iris from your ${from.join(", ")} · edit anything` : p.voice ? "Iris’s draft · edit anything" : "Write it, or ask Iris"}</span>
          <button type="button" className="btn sm" disabled={wait} onClick={draft}><Icon name="sparkle" size={13} />Ask Iris again</button>
        </div>
        {VOICE_FIELDS.map((f) => (
          <label key={f.key} className="col g6">
            <span className="label">{f.label}</span>
            {wait && !v[f.key] ? <div className="skel" style={{ height: f.rows > 1 ? 58 : 38, borderRadius: 8 }} />
              : <textarea className="input" rows={f.rows} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} style={{ height: "auto", padding: "8px 10px", resize: "vertical", lineHeight: "20px" }} />}
          </label>
        ))}
        {err && <div className="notice red">{err}</div>}
        {busy && <Spin>Saving…</Spin>}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- 6 · Review

function ReviewStep(p: Props) {
  const stepOf: Partial<Record<Step["key"], number>> = { products: 3, costs: 3, voice: 6, materials: 5, socials: 5 };
  return <>
    <div className="col g8"><span className="eyebrow">Step 7 · Review</span><h1 className="h1">{p.brand} is ready</h1>
      <p className="lead">{p.list.filter((s) => s.done).length} of {p.list.length} done. The rest stays on Today.</p></div>
    <div className="card">
      {p.list.map((s) => (
        <div key={s.key} className="today-row" style={{ gridTemplateColumns: "28px minmax(0, 1fr) auto" }}>
          {s.done ? <Icon name="check-circle" size={22} weight="fill" color="var(--green)" /> : <span className="row center" style={{ width: 22, height: 22, borderRadius: 99, border: "1.5px solid var(--line-2)" }} />}
          <div className="col g2" style={{ minWidth: 0 }}><span className="sm w5 i1">{s.title}</span><span className="xs i3 ell">{s.status}</span></div>
          {stepOf[s.key] ? <Link className="btn sm" href={`/portal/setup/${p.slug}?step=${stepOf[s.key]}`}>{s.done ? "Edit" : "Add"}</Link> : <span className="xs i3">On Today</span>}
        </div>
      ))}
    </div>
  </>;
}
