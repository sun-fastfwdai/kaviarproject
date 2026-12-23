import type { RetailerFigure } from "./retail-figures";

/** Retailers brands start with in My Retailers. Each one is available until this brand applies. */
export type CatalogRetailer = {
  name: string;
  website: string;
  category: string;
  channel: "online" | "offline";
  market: string;
  review: string;
  fee: number;
  about?: string;
  stats?: { value: string; label: string }[];
  reasons?: { title: string; hint: string }[];
};

const W4 = "Approx. 4 weeks";
const W3 = "Approx. 2–3 weeks";

const shop = (name: string, website: string, extra: Partial<CatalogRetailer> = {}): CatalogRetailer => ({
  name,
  website,
  category: "Home & lifestyle",
  channel: "online",
  market: "USA",
  review: W3,
  fee: 1500,
  ...extra,
});

export const RETAIL_CATALOG: CatalogRetailer[] = [
  shop("Amansh", "https://byamansh.com/"),
  shop("Ananse Village", "https://www.anansevillage.com/"),
  shop("andfoundfurnishings", "https://andfoundfurnishings.com/"),
  shop("Anthropologie", "https://www.anthropologie.com/", { category: "Fashion & lifestyle", review: W4 }),
  shop("APERITIVO", "https://aperitivotheshop.com/"),
  shop("Archive New York", "https://archivenewyork.com/"),
  shop("Arte House", "https://artehousestudio.com/"),
  shop("Asteria Studio", "https://asteriastudio.com/"),
  shop("atacama home", "https://atacamahome.com"),
  shop("Auratherapy", "https://auratherapylife.com/"),
  shop("ayoon", "https://www.ayoonbrooklyn.com/"),
  shop("BARIZI", "https://barizi.com/"),
  shop("basic.", "https://abasicshop.com/"),
  shop("Becki Owens Living", "https://beckiowens.com/"),
  shop("Better World Bio", "https://betterworldbio.com/"),
  shop("Birch Lane", "https://www.birchlane.com/", { category: "Home" }),
  shop("Bloomingdale's", "https://www.bloomingdales.com/", { category: "Beauty & fashion", review: W4 }),
  shop("Bloomist", "https://bloomist.com/"),
  shop("Boho Soho", "https://bohosoho.com/"),
  shop("Bright and Day", "https://brightandday.shop/"),
  shop("Brophy Market", "https://brophymarket.com/"),
  shop("Burke Mercantile", "https://burkemercantile.com/"),
  shop("BUTIK modern general", "https://butikmoderngeneral.com/"),
  shop("CARLA'S BOUTIK", "https://www.carlasboutik.com/"),
  shop("Central Stem", "https://centralstem.co/"),
  shop("Ceres Monae", "https://www.ceresmonae.com/"),
  shop("Circa", "https://circainteriors.com/"),
  shop("Coalition Snow", "https://www.coalitionsnow.com/", { category: "Sports" }),
  shop("Cove Home", "https://cove-home.co/en-ca", { category: "Home", market: "Canada" }),
  shop("Covet Palm Springs", "https://covetps.com/"),
  shop("Crate and Barrel", "https://crateandbarrel.com/", { category: "Home", review: W4 }),
  shop("cribsi", "https://cribsi.com/"),
  shop("Daniel House Club", "https://danielhouse.club/"),
  shop("Debenhams", "https://www.debenhams.com/", { category: "Department store", market: "UK", review: W4 }),
  shop("Decorator's Best", "https://www.decoratorsbest.com/", { category: "Home" }),
  shop("Design Within Reach", "https://www.dwr.com/", { category: "Furniture" }),
  shop("dialog", "https://dialogphx.com/"),
  shop("do good shop", "https://dogoodshop.org/"),
  shop("Dropcommerce", "https://www.dropcommerce.com/", { category: "Marketplace" }),
  shop("DWELL by CM", "https://visitdwell.com/"),
  shop("DWELLcrush", "https://dwellcrush.design/"),
  shop("Earthinary", "https://earthinary.com/"),
  shop("Earthly Market", "https://earthlymarket.com/"),
  shop("Eco Hilana", "https://ecohilana.com/"),
  shop("elizabeth and Bern", "https://elizabethandbern.com/"),
  shop("Ethical Trade Co", "https://ethicaltradeco.com/en-ca", { market: "Canada" }),
  shop("Etsy", "https://www.etsy.com/", { category: "Marketplace", review: W4 }),
  shop("EveryDay Epiphanies", "https://edepiphanies.com/"),
  shop("Flea Market Rx", "https://www.fleamarketrx.com/"),
  shop("Fluent Trends", "https://fluenttrends.com/"),
  shop("Fluffy Loves", "https://www.fluffyloves.com/"),
  shop("FORD + ELM", "https://fordandelm.com/"),
  shop("Free People", "https://www.freepeople.com/", { category: "Fashion" }),
  shop("Garmentory", "https://www.garmentory.com/", { category: "Fashion" }),
  shop("Gather Goods Co.", "https://shop.gathergoodsco.com/"),
  shop("Gentle Room", "https://gentleroom.com/"),
  shop("Ghost Town Ranch", "https://ghosttownranch.com/"),
  shop("GiftSuite", "https://giftsuite.com/"),
  shop("Giraffe Home", "https://giraffehome.com/"),
  shop("Grand-Mère", "https://irisandstout.com/"),
  shop("H+E Goods Company", "https://handegoodscompany.com/"),
  shop("Hammertown", "https://hammertown.com"),
  shop("Haus of Nora", "https://hausofnora.com"),
  shop("HAVEN New York Pop Up", "https://haven-new-york.myshopify.com/"),
  shop("Havenly", "https://havenly.com/", { category: "Interior design" }),
  shop("HER Home Design Boutique", "https://www.herhomedesignboutique.com/"),
  shop("Heritage in Lieu", "https://heritageinlieu.com/"),
  shop("High Point Home Interiors", "https://highpointhomeinteriors.myshopify.com/"),
  shop("Home Works", "https://homeworkswell.com/"),
  shop("Homies", "https://www.homies.la/"),
  shop("House No.23", "https://houseno23.com/"),
  shop("Hunt and Bloom", "https://huntandbloom.com"),
  shop("Ige Design", "https://www.igedesign.com/"),
  shop("Jade Scott Design", "https://www.jadescottdesign.com/"),
  shop("Japandi Supply House", "https://shopjapandi.com/"),
  shop("JHC Wholesale", "https://jhcwholesale.com/", { category: "Wholesale" }),
  shop("Jones & Daughters", "https://www.jonesanddaughters.co"),
  shop("Joss and Main", "https://www.jossandmain.com/", { category: "Home" }),
  shop("Jules Lola & Eve", "https://juleslolaandeve.shop/"),
  shop("Julie & Ev", "https://julieandev.com/"),
  shop("Just The Gift", "https://justthegiftco.com/"),
  shop("Kaarhaus Studio Inc.", "https://kaarhaus.com/"),
  shop("Kaaterskill Market", "https://kaaterskillmarket.com/"),
  shop("Kohl's", "https://www.kohls.com/", { category: "Department store", review: W4 }),
  shop("L Market", "https://shoplmarket.com/"),
  shop("Laguna Happy", "https://lagunahappy.com/"),
  shop("Lambert + Hope", "https://lambertandhope.com/"),
  shop("Lark at Home", "https://larkathome.com/"),
  shop("Lauren Robbins Interiors", "https://shoppelri.com/"),
  shop("Lavender Road", "https://lavenderroadlux.com/"),
  shop("Lililoop", "https://lililoop.com/"),
  shop("Lisa & Leroy", "https://lisaandleroy.com/"),
  shop("LOKA.HAUS", "https://loka.haus/"),
  shop("Lone Fox", "https://lonefox.com/"),
  shop("Lord & Taylor", "https://lordandtaylor.com/", { category: "Department store", review: W4 }),
  shop("Love Some Tea", "https://lovesometea.com/"),
  shop("Lowes", "https://www.lowes.com/", { category: "Home improvement", review: W4 }),
  shop("Lulu & Georgia", "https://www.luluandgeorgia.com", { category: "Home" }),
  shop("Macy's", "https://www.macys.com/", { category: "Department store", review: W4 }),
  shop("Maison Midi", "https://www.maison-midi.com/"),
  shop("Maison Nova", "https://www.maisonnova.com"),
  shop("Maker & Moss", "https://makerandmoss.com/"),
  shop("Mathis Home", "https://www.mathishome.com/", { category: "Furniture" }),
  shop("MCA Chicago Store", "https://mcachicagostore.org/", { category: "Museum shop" }),
  shop("MexiConcepts", "https://www.mexiconcepts.com/"),
  shop("Minoan", "https://minoan.com/"),
  shop("Minted", "https://minted.com", { category: "Art & stationery" }),
  shop("Minzuu", "https://www.minzuu.com/"),
  shop("MISTER HAUS", "https://www.misterhaus.com/"),
  shop("Modern Ware Market | Living + Interiors", "https://modernwaremarket.com/"),
  shop("Natural Selection", "https://naturalselectionny.com/"),
  shop("Nkem | Home Decor", "https://shopnkem.com/"),
  shop("NOMADIC", "https://nomadicfriends.com/"),
  shop("Nordstrom", "https://nordstrom.com", { category: "Fashion & beauty", review: W4 }),
  shop("Numen & Co", "https://numenandco.com/"),
  shop("NuStory", "https://nustory.com/"),
  shop("O LOBO", "https://shopolobo.com/"),
  shop("One Kings Lane", "https://www.onekingslane.com/", { category: "Home" }),
  shop("Orangetree Interiors", "https://orangetreeinteriors.com/"),
  shop("Osadia Concept Store", "https://www.beosadia.com/"),
  shop("Over Yonder", "https://www.overyonderatx.com/"),
  shop("Overland Home", "https://overland-home.com/"),
  shop("Palm and Perkins", "https://www.palmandperkins.com/"),
  shop("Panache Gifts", "https://www.panachegiftshop.com/"),
  shop("parker + gibbs", "https://parkergibbs.com"),
  shop("PEM Shop", "https://www.pem.org", { category: "Museum shop" }),
  shop("peony + olive", "https://www.peonyandolive.com/"),
  shop("Perigold", "https://www.perigold.com/", { category: "Luxury home" }),
  shop("PINE 617", "https://pine617.com/"),
  shop("Pink Haley", "https://www.pinkhaley.com/"),
  shop("Pink Pig", "https://pinkpigwestport.com/"),
  shop("Places + Co.", "https://placesand.co/"),
  shop("Pop Up Home", "https://popuphome.com/"),
  shop("porter", "https://theshopbyporter.com/"),
  shop("Pottery Barn", "https://www.potterybarn.com/", { category: "Home", review: W4 }),
  shop("Rentrayage", "https://rentrayage.com/"),
  shop("Republic of Wonders", "https://www.republicofwonders.com/"),
  shop("Resonant", "https://shopresonant.com/"),
  shop("Rugs by Roo", "https://rugsbyroo.com/"),
  shop("Saffron + Poe", "https://saffronandpoe.com/"),
  shop("Saltern", "https://salterngoods.com/"),
  shop("Scout-House", "https://scout-house-com.myshopify.com/"),
  shop("Sea Green Designs", "https://seagreendesignsco.com/"),
  shop("Shelf Love Collective", "https://shelfloveco.com/"),
  shop("Shop CODA", "https://www.houseofcoda.com/"),
  shop("Shop Cupcakes and Cashmere", "https://cupcakesandcashmere.com/"),
  shop("Shop Katelyn Rose", "https://shopkatelynrose.com/"),
  shop("Shop Salud HTX", "https://saludhtx.com/"),
  shop("Signastyle Home", "https://signastyle.com/"),
  shop("SISTAIN", "https://thesistain.com/"),
  shop("Slowly", "https://www.slowly.store/"),
  shop("Solar & Sprout", "https://solarandsprout.com/"),
  shop("spennie", "https://spennie.com/"),
  shop("STOCK Studio", "https://shop.stock.studio/"),
  shop("Studio Wallflower", "https://shop.studio-wallflower.com/"),
  shop("Sudha's Emporium", "https://sudhasemporium.com/"),
  shop("Sumiye Co", "https://www.sumiye-co.com/"),
  shop("Sur La Table", "https://www.surlatable.com/", { category: "Kitchen & home" }),
  shop("Surfside Chic Decor", "https://surfsidechic.com/"),
  shop("Sustainoble", "https://sustainoble.org/"),
  shop("Target+", "https://www.target.com/", { category: "General merchandise", review: W4 }),
  shop("The Citizenry", "https://the-citizenry.com/", { category: "Home & lifestyle" }),
  shop("The Curated Pantry", "https://www.thecuratedpantry.com/"),
  shop("The Floral Society", "https://www.thefloralsociety.com/"),
  shop("The Front of House", "https://thefrontofhouse.com/"),
  shop("the hōm market", "https://thehommarket.com/"),
  shop("The Labour Movement", "https://thelabourmovement.com/"),
  shop("The Well Lived Woman", "https://welllivedwoman.com/"),
  shop("thepolishedcart", "https://thepolishedcart.com/"),
  shop("There There", "https://therethereshop.co/"),
  shop("Thoughtfol", "https://www.thoughtfol.com/"),
  shop("Tradespoke", "https://tradespoke.com"),
  shop("TRESSE", "https://tresse.us/"),
  shop("Twelve 28 Market", "https://twelve28market.com/"),
  shop("Uno Alla Volta", "https://www.unoallavolta.com/"),
  shop("Valley Trading Co.", "https://valleytrading.co/"),
  shop("Valley Variety", "https://valleyvariety.com/"),
  shop("VinBohême", "https://www.vinboheme.com/"),
  shop("Walmart", "https://www.walmart.com/", { category: "General merchandise", review: W4, fee: 350 }),
  shop("Wayfair", "https://www.wayfair.com/", { category: "Home", review: W4 }),
  shop("Welljourn", "https://welljourn.com/"),
  shop("West Elm", "https://www.westelm.com/", { category: "Home", review: W4 }),
  shop("Wms&Co.", "https://wmscoshop.com/"),
  shop("Zawadisha", "https://www.zawadisha.org/"),
];

export const retailerKey = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "");

export const catalogId = (name: string) => `catalog:${retailerKey(name)}`;

export function catalogRetailer(name: string) {
  const key = retailerKey(name);
  return RETAIL_CATALOG.find((r) => retailerKey(r.name) === key);
}

export function catalogAbout(r: Pick<CatalogRetailer, "name" | "category" | "channel" | "market" | "about">) {
  if (r.about) return r.about;
  const channel = r.channel === "offline" ? "offline" : "online";
  return `${r.name} is an ${channel} retail channel in ${r.market} for ${r.category}. After product mix and market fit are reviewed, listing and onboarding proceed.`;
}

function asFigure(r: CatalogRetailer): RetailerFigure {
  return { id: catalogId(r.name), name: r.name, website: r.website, category: r.category, channel: r.channel, market: r.market, review: r.review, sales: 0, status: "available" };
}

/** Catalog first, in the starting list order. A brand row with the same name keeps its own status and sales. */
export function withRetailCatalog(rows: RetailerFigure[]): RetailerFigure[] {
  const left = new Map(rows.map((r) => [retailerKey(r.name), r]));
  const merged = RETAIL_CATALOG.map((c) => {
    const hit = left.get(retailerKey(c.name));
    if (!hit) return asFigure(c);
    left.delete(retailerKey(c.name));
    return {
      ...hit,
      website: hit.website || c.website,
      category: hit.category || c.category,
      channel: hit.channel,
      market: hit.market || c.market,
      review: hit.review || c.review,
    };
  });
  return [...merged, ...left.values()];
}
