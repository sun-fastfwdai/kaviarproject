/** Place labels stored on an enrich profile. Metro keys match tiktok_accounts.metro. */
export type Place = { city: string; metro: string; region: string };

const US_METROS = new Set(["la", "california", "new_york", "miami", "other"]);
const SKIP_CITY = new Set(["", "unknown", "none", "n a", "na", "null", "unclear"]);

const METROS: { metro: string; city: string; patterns: RegExp[] }[] = [
  { metro: "la", city: "los angeles", patterns: [/los\s*angeles/, /\bl\.a\./, /\bsocal\b/, /southern california/, /\bhollywood\b/, /west hollywood/, /santa monica/, /long beach/, /\bpasadena\b/, /\bburbank\b/, /culver city/, /\bglendale\b/, /beverly hills/, /\bmalibu\b/, /\bvenice\s*beach\b/, /korea\s*town/, /\bla\s*,?\s*(?:ca|calif|california)\b/, /\bin\s+la\b/, /\bla\s+based\b/, /📍\s*la\b/, /\bla\s*📍/] },
  { metro: "new_york", city: "new york", patterns: [/new\s*york/, /\bnyc\b/, /\bn\.y\.c/, /\bbrooklyn\b/, /\bmanhattan\b/, /\bqueens\s*,?\s*ny\b/, /\bny\s*,?\s*ny\b/, /📍\s*nyc\b/, /\bnyc\s*📍/, /📍\s*ny\b/, /\bny\s*📍/, /,\s*ny\b/, /\bny\s*,?\s*usa\b/] },
  { metro: "miami", city: "miami", patterns: [/\bmiami\b/, /south florida/, /\bmia\s*,?\s*fl\b/, /\bbrickell\b/, /📍\s*mia\b/, /\bmia\s*📍/, /📍\s*miami\b/] },
  { metro: "miami", city: "fort lauderdale", patterns: [/fort lauderdale/] },
  { metro: "california", city: "san diego", patterns: [/san diego/] },
  { metro: "california", city: "san francisco", patterns: [/san francisco/, /\bsf\s*,?\s*ca\b/, /\bbay area\b/] },
  { metro: "california", city: "orange county", patterns: [/orange county/, /\birvine\b/, /\banaheim\b/, /\boc\s*,?\s*ca\b/] },
  { metro: "california", city: "san jose", patterns: [/san jose/] },
  { metro: "california", city: "sacramento", patterns: [/\bsacramento\b/] },
  { metro: "california", city: "california", patterns: [/\bcalifornia\b/, /\bcali\b/, /📍\s*ca\b/, /\bca\s*📍/, /,\s*ca\b/, /\bbased\s+in\s+ca\b/] },
];

const OTHER_CITIES: { city: string; patterns: RegExp[] }[] = [
  { city: "dallas", patterns: [/\bdallas\b/, /\bdfw\b/, /\bdtx\b/] },
  { city: "houston", patterns: [/\bhouston\b/, /\bhtx\b/] },
  { city: "austin", patterns: [/\baustin\b/, /\batx\b/, /\bsatx\b/] },
  { city: "san antonio", patterns: [/san antonio/] },
  { city: "chicago", patterns: [/\bchicago\b/, /\bchi\s*town\b/] },
  { city: "atlanta", patterns: [/\batlanta\b/, /\batl\b/] },
  { city: "seattle", patterns: [/\bseattle\b/, /\bpnw\b/] },
  { city: "phoenix", patterns: [/\bphoenix\b/, /\bscottsdale\b/, /\bgilbert\s*,?\s*az\b/] },
  { city: "las vegas", patterns: [/las vegas/, /\bvegas\b/] },
  { city: "denver", patterns: [/\bdenver\b/, /\bcolorado\b/] },
  { city: "boston", patterns: [/\bboston\b/] },
  { city: "nashville", patterns: [/\bnashville\b/] },
  { city: "orlando", patterns: [/\borlando\b/, /\btampa\b/] },
  { city: "philadelphia", patterns: [/\bphiladelphia\b/, /\bphilly\b/] },
  { city: "portland", patterns: [/\bportland\b/] },
  { city: "detroit", patterns: [/\bdetroit\b/, /metro detroit/] },
  { city: "charlotte", patterns: [/\bcharlotte\b/] },
  { city: "memphis", patterns: [/\bmemphis\b/] },
  { city: "baltimore", patterns: [/\bbaltimore\b/] },
  { city: "raleigh", patterns: [/\braleigh\b/] },
  { city: "boise", patterns: [/\bboise\b/] },
  { city: "st augustine", patterns: [/st\.?\s*aug(?:ustine)?\b/] },
  { city: "rio grande valley", patterns: [/\brgv\b/, /rio grande valley/] },
  { city: "florida", patterns: [/\bflorida\b/, /📍\s*fl\b/, /\bfl\s*📍/, /,\s*fl\b/, /\bbased\s+in\s+fl\b/] },
  { city: "texas", patterns: [/\btexas\b/, /📍\s*tx\b/, /\btx\s*📍/, /,\s*tx\b/, /\bbased\s+in\s+tx\b/] },
  { city: "arizona", patterns: [/\barizona\b/, /📍\s*az\b/, /\baz\s*📍/, /,\s*az\b/, /\bbased\s+in\s+az\b/] },
  { city: "new jersey", patterns: [/new\s*jersey/, /📍\s*nj\b/, /\bnj\s*📍/, /,\s*nj\b/] },
  { city: "north carolina", patterns: [/north\s*carolina/, /📍\s*nc\b/, /\bnc\s*📍/, /,\s*nc\b/, /\benc\b/] },
  { city: "south carolina", patterns: [/south\s*carolina/, /📍\s*sc\b/, /\bsc\s*📍/, /,\s*sc\b/] },
  { city: "ohio", patterns: [/\bohio\b/, /📍\s*oh\b/, /\boh\s*📍/, /,\s*oh\b/] },
  { city: "michigan", patterns: [/\bmichigan\b/, /📍\s*mi\b/, /\bmi\s*📍/, /,\s*mi\b/] },
  { city: "georgia", patterns: [/\bgeorgia\b/, /📍\s*ga\b/, /\bga\s*📍/, /,\s*ga\b/] },
  { city: "illinois", patterns: [/\billinois\b/, /📍\s*il\b/, /\bil\s*📍/, /,\s*il\b/] },
  { city: "pennsylvania", patterns: [/\bpennsylvania\b/, /📍\s*pa\b/, /\bpa\s*📍/, /,\s*pa\b/] },
  { city: "massachusetts", patterns: [/\bmassachusetts\b/, /📍\s*ma\b/, /\bma\s*📍/, /,\s*ma\b/, /southcoast/, /south\s*coast/] },
  { city: "maryland", patterns: [/\bmaryland\b/, /📍\s*md\b/, /\bmd\s*📍/, /,\s*md\b/] },
  { city: "connecticut", patterns: [/\bconnecticut\b/, /📍\s*ct\b/, /\bct\s*📍/, /,\s*ct\b/] },
  { city: "minnesota", patterns: [/\bminnesota\b/, /📍\s*mn\b/, /\bmn\s*📍/, /,\s*mn\b/] },
  { city: "tennessee", patterns: [/\btennessee\b/, /📍\s*tn\b/, /\btn\s*📍/, /,\s*tn\b/] },
  { city: "colorado", patterns: [/📍\s*co\b/, /\bco\s*📍/, /,\s*co\b/] },
  { city: "washington", patterns: [/\bwashington\b/, /📍\s*wa\b/, /\bwa\s*📍/, /,\s*wa\b/] },
  { city: "oregon", patterns: [/\boregon\b/, /📍\s*or\b/, /\bor\s*📍/] },
  { city: "nevada", patterns: [/\bnevada\b/, /📍\s*nv\b/, /\bnv\s*📍/, /,\s*nv\b/] },
  { city: "virginia", patterns: [/\bvirginia\b/, /📍\s*va\b/, /\bva\s*📍/, /,\s*va\b/] },
  { city: "indiana", patterns: [/\bindiana\b/, /📍\s*in\b/, /\bin\s*📍/] },
  { city: "missouri", patterns: [/\bmissouri\b/, /📍\s*mo\b/, /\bmo\s*📍/, /,\s*mo\b/] },
  { city: "wisconsin", patterns: [/\bwisconsin\b/, /📍\s*wi\b/, /\bwi\s*📍/, /,\s*wi\b/] },
  { city: "alabama", patterns: [/\balabama\b/, /📍\s*al\b/, /\bal\s*📍/, /,\s*al\b/] },
  { city: "kentucky", patterns: [/\bkentucky\b/, /📍\s*ky\b/, /\bky\s*📍/, /,\s*ky\b/] },
  { city: "utah", patterns: [/\butah\b/, /📍\s*ut\b/, /\but\s*📍/, /,\s*ut\b/] },
  { city: "idaho", patterns: [/\bidaho\b/, /📍\s*id\b/, /\bid\s*📍/] },
  { city: "hawaii", patterns: [/\bhawaii\b/, /\bhonolulu\b/, /\bhnl\b/, /\boahu\b/, /📍\s*hi\b/, /\bhi\s*📍/] },
  { city: "new mexico", patterns: [/new\s*mexico/, /📍\s*nm\b/, /\bnm\s*📍/, /,\s*nm\b/, /\b505\b/] },
  { city: "oklahoma", patterns: [/\boklahoma\b/, /📍\s*ok\b/, /\bok\s*📍/] },
  { city: "united states", patterns: [/\bunited states\b/, /\busa\b/, /\bbased in usa\b/, /\bus based\b/] },
];

const INTL_CITIES: { city: string; region: string; patterns: RegExp[] }[] = [
  { city: "toronto", region: "CA", patterns: [/\btoronto\b/, /\bgta\b/] },
  { city: "vancouver", region: "CA", patterns: [/\bvancouver\b/] },
  { city: "london", region: "GB", patterns: [/\blondon\b/] },
  { city: "sydney", region: "AU", patterns: [/\bsydney\b/, /\bmelbourne\b/] },
  { city: "brisbane", region: "AU", patterns: [/\bbrisbane\b/] },
  { city: "dubai", region: "AE", patterns: [/\bdubai\b/, /\buae\b/] },
  { city: "seoul", region: "KR", patterns: [/\bseoul\b/, /\bkorea\b/, /서울/, /한국/] },
  { city: "tokyo", region: "JP", patterns: [/\btokyo\b/, /도쿄/, /東京/] },
  { city: "osaka", region: "JP", patterns: [/\bosaka\b/, /오사카/, /大阪/] },
  { city: "mexico city", region: "MX", patterns: [/\bcdmx\b/, /mexico\s*city/, /\bcondesa\b/] },
  { city: "finland", region: "FI", patterns: [/\bfinland\b/, /🇫🇮/] },
  { city: "hamburg", region: "DE", patterns: [/\bhamburg\b/] },
  { city: "germany", region: "DE", patterns: [/\bgermany\b/, /🇩🇪/, /\bberlin\b/, /\bmunich\b/] },
  { city: "netherlands", region: "NL", patterns: [/\bnetherlands\b/, /🇳🇱/, /\bamsterdam\b/, /📍\s*nl\b/, /\bnl\s*📍/] },
  { city: "australia", region: "AU", patterns: [/\baustralia\b/, /🇦🇺/, /\btasmania\b/] },
  { city: "brazil", region: "BR", patterns: [/\bbrazil\b/, /\bbrasil\b/, /🇧🇷/] },
  { city: "italy", region: "IT", patterns: [/\bitaly\b/, /🇮🇹/, /lake\s*como/, /\bmilan\b/] },
  { city: "uk", region: "GB", patterns: [/🇬🇧/, /\bbrighton\b/, /\bmanchester\b/, /\buk\b/] },
  { city: "sweden", region: "SE", patterns: [/\bsweden\b/, /\bstockholm\b/] },
  { city: "monterrey", region: "MX", patterns: [/\bmonterrey\b/] },
];

const REGION_ALIAS: Record<string, string> = {
  us: "US", usa: "US", "united states": "US", america: "US",
  kr: "KR", korea: "KR", "south korea": "KR",
  jp: "JP", japan: "JP",
  gb: "GB", uk: "GB", "united kingdom": "GB", england: "GB",
  ca: "CA", canada: "CA",
  au: "AU", australia: "AU",
  mx: "MX", mexico: "MX",
  de: "DE", germany: "DE",
  br: "BR", brazil: "BR", brasil: "BR",
  it: "IT", italy: "IT",
  se: "SE", sweden: "SE",
  ae: "AE", uae: "AE",
  fi: "FI", finland: "FI",
  nl: "NL", netherlands: "NL",
};

function matches(patterns: RegExp[], text: string) {
  return patterns.some((pattern) => pattern.test(text));
}

function clean(value: unknown) {
  return String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").slice(0, 40);
}

function regionCode(value: unknown) {
  const text = clean(value);
  if (!text) return "";
  if (REGION_ALIAS[text]) return REGION_ALIAS[text];
  if (/^[a-z]{2}$/.test(text)) return text.toUpperCase();
  return "";
}

/** City and metro parsed from one bio, caption, or place label. */
export function metroOf(text: string): { city: string; metro: string } | null {
  const hay = String(text || "").toLowerCase();
  if (!hay.trim()) return null;
  for (const row of METROS) {
    if (matches(row.patterns, hay)) return { city: row.city, metro: row.metro };
  }
  for (const row of OTHER_CITIES) {
    if (matches(row.patterns, hay)) return { city: row.city, metro: "other" };
  }
  for (const row of INTL_CITIES) {
    if (matches(row.patterns, hay)) return { city: row.city, metro: "intl" };
  }
  return null;
}

function fromModel(city: unknown) {
  const given = clean(city);
  if (SKIP_CITY.has(given)) return null;
  return metroOf(given) || metroOf(`in ${given}`) || metroOf(`📍${given}`);
}

function regionOf(city: string, metro: string, given: string, fallback: string) {
  if (US_METROS.has(metro)) return "US";
  const fromCity = INTL_CITIES.find((row) => row.city === city)?.region;
  return fromCity || regionCode(given) || regionCode(fallback) || fallback.trim().toUpperCase().slice(0, 8);
}

function labeled(city: string, metro: string, given: unknown, fallback: string): Place {
  return { city, metro, region: regionOf(city, metro, String(given || ""), fallback) };
}

function firstPlace(texts: string[]) {
  for (const text of texts) {
    const found = metroOf(text);
    if (found) return found;
  }
  return null;
}

function fallbackPlace(fallback: { city?: string | null; metro?: string | null; region?: string | null }, given: unknown): Place | null {
  const city = clean(fallback.city);
  const metro = String(fallback.metro || "").trim();
  const region = String(fallback.region || "").trim();
  if (!city && !metro && !region) return null;
  const mapped = city ? metroOf(city) || fromModel(city) : null;
  if (mapped) return labeled(mapped.city, mapped.metro, given, region);
  if (city || metro) return labeled(city, metro, given, region);
  return { city: "", metro: "", region: regionOf("", "", String(given || ""), region) };
}

/** Pick place from the bio, then the crawl city, then captions, then the model. */
export function placeOf(input: {
  city?: unknown;
  region?: unknown;
  stated?: string[];
  texts: string[];
  fallback?: { city?: string | null; metro?: string | null; region?: string | null };
}): Place {
  const fallback = input.fallback ?? {};
  const fromStated = firstPlace((input.stated ?? []).filter(Boolean));
  if (fromStated) return labeled(fromStated.city, fromStated.metro, input.region, String(fallback.region || ""));
  const stored = fallbackPlace(fallback, input.region);
  if (stored?.city) return stored;
  const fromCaptions = firstPlace(input.texts.filter(Boolean));
  if (fromCaptions) return labeled(fromCaptions.city, fromCaptions.metro, input.region, String(fallback.region || ""));
  const guessed = fromModel(input.city);
  if (guessed) return labeled(guessed.city, guessed.metro, input.region, String(fallback.region || ""));
  return stored ?? { city: "", metro: "", region: "" };
}
