import type { Metadata } from "next";
import Link from "next/link";
import { Shell } from "@/components/site/chrome";
import { Foot } from "@/components/site/sections";

export const metadata: Metadata = { title: "Privacy", description: "What Kaviar reads from a brand's store, ad account and Amazon seller account, what it does with it, and how to have it deleted." };

/**
 * Kaviar's privacy policy. It describes what is read from Shopify, Meta and a connected Amazon seller account, what creators give, what is kept,
 * and which services handle it. Change the code and this page together.
 */
const UPDATED = "18 December 2026";

function Part({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return <section id={id} className="v2-law-part"><h2 className="v2-law-h">{title}</h2><div>{children}</div></section>;
}
const List = ({ items }: { items: React.ReactNode[] }) => <ul>{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;

export default function Privacy() {
  return (
    <Shell still>
      <article className="v2-law">
        <header><h1 className="v2-big">Privacy</h1><p>Kaviar helps brands sell: it plans, makes and runs their advertising, works with creators for them, and connects an Amazon seller account through Kanco Store Manager. This page says what Kaviar reads, what it keeps, who else handles it, and how to have it deleted.</p><span className="v2-label">Last updated {UPDATED}</span></header>
        <Part id="who" title="Who this covers">
            <p>Kaviar is a service of Fast Fwd AI, Inc., a software provider registered in the United States. Its Amazon seller application is listed as “Kanco Store Manager” in the Amazon Selling Partner Appstore. Questions about this page go to sun@fastfwdai.com.</p>
            <p>People who sign in to Kaviar to work on a brand, the brands whose store, Meta ad account or Amazon seller account is connected to it, and creators who apply to make videos. Kaviar is not offered to shoppers, and shoppers do not sign in to it.</p>
        </Part>

        <Part id="what" title="What Kaviar reads and keeps">
            <p><strong>Your account.</strong> Your name, your email address and a scrambled form of your password. A sign-in cookie keeps you signed in.</p>
            <p><strong>From a connected Shopify store.</strong></p>
            <List items={[
              "Products, their photos, prices and stock.",
              "Orders: when they were placed, their totals, discounts and codes, and the page and campaign tags they arrived with.",
              "Customers as numbers only: how many orders each has placed, how much they have spent, and whether they accept marketing.",
              "The country recent orders were shipped to, read when a campaign is being placed to choose where its ads are shown. It is not stored.",
            ]} />
            <p>Kaviar does not keep shoppers’ names, email addresses, phone numbers or street addresses.</p>
            <p><strong>From a connected Meta ad account.</strong></p>
            <List items={[
              "The ad account’s campaigns, ad sets and ads, and their daily results (spend, impressions, clicks, purchases).",
              "The names of the Facebook Pages and pixels the account can use.",
              "Competitors’ ads as Meta publishes them in its public Ad Library.",
            ]} />
            <p><strong>From a connected Amazon seller account.</strong></p>
            <List items={[
              "Product listings and their attributes, images and prices.",
              "Inventory levels, including stock held by Amazon under FBA.",
              "Orders: when they were placed, their totals, and their status.",
              "Shipment and fulfillment status for those orders.",
              "Account health and performance figures for the seller’s own account.",
            ]} />
            <p>Kaviar does not keep Amazon shoppers’ names, email addresses, phone numbers or street addresses.</p>
            <p><strong>What you add.</strong> Logos, photos, decks, notes and reference pictures; a voice sample or a person’s photo only where you confirm you have that person’s permission.</p>
        </Part>

        <Part id="creators" title="If you are a creator">
            <p>Kaviar keeps what you give it: your name, email address and social handles, and, where a campaign needs them, your phone number, how you want to be paid and the address a product is sent to. It also keeps the agreement you sign, your messages with Kaviar about a campaign, and the videos you upload.</p>
            <p>The brand you make a video for sees your name, your handles and your videos. Its own people do not see your phone number, payment details or address.</p>
        </Part>

        <Part id="use" title="What it is used for">
            <List items={[
              "To show a brand its own store, advertising and Amazon seller numbers.",
              "To work out which products to advertise, write and design the ads, and forecast what they may return.",
              "To place ads on Meta and change them — only what the brand has approved, or the changes it has allowed Kaviar to make by itself.",
              "To manage Amazon listings, pricing, inventory and orders for the seller who authorized Kanco Store Manager — and only after that seller reviews a change that writes back.",
            ]} />
            <p>Kaviar does not sell this data, does not use one brand’s data for another brand, and does not use it to advertise Kaviar.</p>
        </Part>

        <Part id="meta" title="Data from Meta">
            <p>Kaviar uses what it receives from Meta only to show a brand its own advertising and to make the changes that brand asks for on its own ad account. It is not shared with anyone except the services listed below, which handle it on Kaviar’s behalf, and it is deleted on request as described under “Deleting your data”.</p>
        </Part>

        <Part id="services" title="Services that handle it for Kaviar">
            <List items={[
              "Vercel — runs the application and counts page visits without advertising cookies.",
              "Supabase — holds the database and the files you add.",
              "Anthropic — its Claude models read a brand’s products, numbers and pictures to write, plan and check ads.",
              "Higgsfield — makes pictures and clips from a brand’s product photos and briefs.",
              "Creatomate — renders an ad in other sizes and as a short video, and hosts the ad editor.",
              "Resend — sends Kaviar’s emails, such as sign-in codes and campaign updates.",
              "Foreplay and Trustpilot — public ads and public reviews of the brand and its competitors; nothing of the brand’s own is sent to them beyond a brand or website name.",
              "TikHub — public TikTok videos for a search, and creators’ public TikTok profiles; only search words and public usernames are sent to it.",
              "Shopify, Meta and Amazon — the brand’s own accounts, which Kaviar reads from and, on Meta, writes to.",
              "Search-data services — for public pages and search results only; no store or shopper data is sent to them.",
            ]} />
        </Part>

        <Part id="cookies" title="Cookies">
            <p>One cookie keeps you signed in and one remembers your language. No advertising or tracking cookies.</p>
        </Part>

        <Part id="keep" title="How long it is kept">
            <p>For as long as the brand’s workspace is open. Disconnecting a store, an ad account or an Amazon seller account in Settings stops Kaviar reading from it straight away. Pictures and clips Kaviar makes for a brand stay in that brand’s assets until they are deleted there.</p>
        </Part>

        <Part id="delete" title="Deleting your data">
            <p>To have a workspace’s data deleted — including everything read from Shopify, from Meta and from Amazon — or to see what Kaviar holds about you:</p>
            <List items={[
              <>Ask through the <Link href="/#contact" prefetch={false}>contact form</Link>, from the email address you sign in with, and name the brand.</>,
              "Kaviar confirms the request, then deletes the brand’s workspace: its synced store, ad and Amazon seller data, its files, and its members’ accounts if they belong to no other brand.",
              "You can also remove Kaviar’s access yourself at any time: in Shopify under Apps, in Facebook under Settings › Business integrations, and in Amazon Seller Central under Apps and Services › Manage Your Apps.",
            ]} />
            <p>When a store uninstalls Kaviar, or Shopify sends a request to erase a shopper’s or a shop’s data, Kaviar acts on it automatically.</p>
        </Part>

        <Part id="changes" title="Changes and contact">
            <p>If this page changes, the date at the top changes with it. Questions go through the <Link href="/#contact" prefetch={false}>contact form</Link>.</p>
        </Part>
      </article>
      <Foot lang="en" />
    </Shell>
  );
}
