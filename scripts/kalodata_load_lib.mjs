/**
 * Turn a Kalodata creators CSV into account fills and commerce rows.
 *
 * Accounts only fill blanks already on `tiktok_accounts` (email, bio, sec_uid,
 * bio link, region) and keep the higher follower count. Video stats and tags
 * are not in the file, so this never produces them. Commerce is one row per
 * creator, category filter, and date window.
 */

const MONEY = /^-?\d+(\.\d{1,2})?$/;
const RATE = /^-?\d+(\.\d{1,4})?$/;
const WHOLE = /^-?\d+(\.0+)?$/;

export function parseCsv(text) {
  const src = String(text ?? "").replace(/^\uFEFF/, "");
  const grid = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const char = src[i];
    if (quoted) {
      if (char === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      grid.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    grid.push(row);
  }
  const [header, ...body] = grid.filter((cells) => cells.some((cell) => cell !== ""));
  if (!header) return [];
  return body.map((cells) => {
    const record = {};
    header.forEach((name, index) => {
      record[name] = cells[index] ?? "";
    });
    return record;
  });
}

export function usernameOf(handle) {
  return String(handle ?? "").trim().replace(/^@+/, "").toLowerCase();
}

function blank(value) {
  const text = String(value ?? "").trim();
  return text === "" ? null : text;
}

/**
 * TikTok Shop creator level from trailing-30-day GMV, in USD.
 * 0 is under $1,000. 1 is $1,000–$5,000, 2 is $5,000–$25,000,
 * 3 is $25,000–$60,000, then 4 / 5 / 6, and 7 is $1,500,000 and above.
 * The top of each band belongs to the next level.
 */
export function gmvLevel(revenue) {
  const amount = Number(revenue);
  if (!Number.isFinite(amount) || amount < 1_000) return 0;
  if (amount < 5_000) return 1;
  if (amount < 25_000) return 2;
  if (amount < 60_000) return 3;
  if (amount < 150_000) return 4;
  if (amount < 400_000) return 5;
  if (amount < 1_500_000) return 6;
  return 7;
}

function money(value, label) {
  const text = blank(value);
  if (text === null) return null;
  if (!MONEY.test(text)) throw new Error(`${label} is not a dollar amount: ${text}`);
  return text;
}

function rate(value) {
  const text = blank(value);
  if (text === null) return null;
  if (!RATE.test(text)) throw new Error(`revenue_growth_rate is not a rate: ${text}`);
  return text;
}

function whole(value, label) {
  const text = blank(value);
  if (text === null) return null;
  if (!WHOLE.test(text)) throw new Error(`${label} is not a whole number: ${text}`);
  return text.replace(/\.0+$/, "");
}

function followersOf(value) {
  const text = whole(value, "followers");
  if (text === null) return 0;
  const count = Number(text);
  if (!Number.isSafeInteger(count) || count < 0 || count > 2147483647) {
    throw new Error(`followers out of range: ${text}`);
  }
  return count;
}

/**
 * @param {Record<string, string>[]} records
 * @param {{ dateRange?: string, currency?: string }} [options]
 */
export function planLoad(records, options = {}) {
  const dateRange = options.dateRange || "last30Day";
  const currency = options.currency || "USD";
  const accounts = new Map();
  const stats = new Map();
  let skipped = 0;

  for (const record of records) {
    const creatorId = blank(record.creator_id);
    const username = usernameOf(record.handle);
    if (!creatorId || !username) {
      skipped += 1;
      continue;
    }
    const categoryId = blank(record.category_ids) || blank(record.category_query);
    if (!categoryId) {
      skipped += 1;
      continue;
    }

    const account = {
      username,
      name: blank(record.nickname) || "",
      bio: blank(record.bio) || "",
      email: blank(record.email),
      followers: followersOf(record.followers),
      secUid: blank(record.sec_uid),
      bioLink: blank(record.bio_link),
      region: blank(record.region)?.toUpperCase() ?? null,
    };
    const prior = accounts.get(username);
    if (!prior) {
      accounts.set(username, account);
    } else {
      if (!prior.name && account.name) prior.name = account.name;
      if (!prior.bio && account.bio) prior.bio = account.bio;
      if (!prior.email && account.email) prior.email = account.email;
      if (account.followers > prior.followers) prior.followers = account.followers;
      if (!prior.secUid && account.secUid) prior.secUid = account.secUid;
      if (!prior.bioLink && account.bioLink) prior.bioLink = account.bioLink;
      if (!prior.region && account.region) prior.region = account.region;
    }

    stats.set(`${creatorId}\0${categoryId}\0${dateRange}`, {
      creatorId,
      categoryId,
      dateRange,
      username,
      categoryQuery: blank(record.category_query) || "",
      level: gmvLevel(money(record.revenue, "revenue")),
      followersBand: blank(record.followers_band) || "",
      currency,
      revenue: money(record.revenue, "revenue"),
      revenueGrowthRate: rate(record.revenue_growth_rate),
      contentViews: whole(record.content_views, "content_views"),
      salesVolume: whole(record.sales_volumn, "sales_volumn"),
      videoRevenue: money(record.video_revenue, "video_revenue"),
      liveRevenue: money(record.live_revenue, "live_revenue"),
    });
  }

  return {
    accounts: [...accounts.values()],
    stats: [...stats.values()],
    skipped,
    dateRange,
    currency,
  };
}

function sqlText(value) {
  if (value == null) return "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
}

function sqlNumber(value) {
  if (value == null || value === "") return "NULL";
  const text = String(value);
  if (!/^-?\d+(\.\d+)?$/.test(text)) throw new Error(`refusing a non-numeric SQL value: ${text}`);
  return text;
}

function chunks(rows, size) {
  const out = [];
  for (let offset = 0; offset < rows.length; offset += size) out.push(rows.slice(offset, offset + size));
  return out;
}

/** Idempotent load script. One transaction, so a failed run leaves the database unchanged. */
export function renderLoadSql(plan) {
  const statements = ["BEGIN;"];
  for (const group of chunks(plan.accounts, 100)) {
    const values = group
      .map(
        (row) =>
          `(${sqlText(row.username)}, ${sqlText(row.name)}, ${sqlText(row.bio)}, ${sqlText(row.email)}, ${sqlNumber(row.followers)}, ${sqlText(row.secUid)}, ${sqlText(row.bioLink)}, ${sqlText(row.region)}, 'kalodata')`,
      )
      .join(",\n");
    statements.push(`INSERT INTO tiktok_accounts
      (username, name, bio, email, followers, sec_uid, bio_link, region, found_via_seed)
    VALUES
      ${values}
    ON CONFLICT (username) DO UPDATE SET
      name = CASE WHEN tiktok_accounts.name = '' THEN EXCLUDED.name ELSE tiktok_accounts.name END,
      bio = CASE WHEN tiktok_accounts.bio = '' THEN EXCLUDED.bio ELSE tiktok_accounts.bio END,
      email = COALESCE(NULLIF(tiktok_accounts.email, ''), EXCLUDED.email),
      followers = GREATEST(tiktok_accounts.followers, EXCLUDED.followers),
      sec_uid = COALESCE(NULLIF(tiktok_accounts.sec_uid, ''), EXCLUDED.sec_uid),
      bio_link = COALESCE(NULLIF(tiktok_accounts.bio_link, ''), EXCLUDED.bio_link),
      region = COALESCE(NULLIF(tiktok_accounts.region, ''), EXCLUDED.region),
      updated_at = now();`);
  }
  for (const group of chunks(plan.stats, 100)) {
    const values = group
      .map(
        (row) =>
          `(${sqlText(row.creatorId)}, ${sqlText(row.categoryId)}, ${sqlText(row.dateRange)}, ${sqlText(row.username)}, ${sqlText(row.categoryQuery)}, ${sqlNumber(row.level)}, ${sqlText(row.followersBand)}, ${sqlText(row.currency)}, ${sqlNumber(row.revenue)}, ${sqlNumber(row.revenueGrowthRate)}, ${sqlNumber(row.contentViews)}, ${sqlNumber(row.salesVolume)}, ${sqlNumber(row.videoRevenue)}, ${sqlNumber(row.liveRevenue)})`,
      )
      .join(",\n");
    statements.push(`INSERT INTO tiktok_kalodata_stats (
      creator_id, category_id, date_range, username, category_query, level,
      followers_band, currency, revenue, revenue_growth_rate, content_views,
      sales_volume, video_revenue, live_revenue
    ) VALUES
      ${values}
    ON CONFLICT (creator_id, category_id, date_range) DO UPDATE SET
      username = EXCLUDED.username,
      category_query = EXCLUDED.category_query,
      level = EXCLUDED.level,
      followers_band = EXCLUDED.followers_band,
      currency = EXCLUDED.currency,
      revenue = EXCLUDED.revenue,
      revenue_growth_rate = EXCLUDED.revenue_growth_rate,
      content_views = EXCLUDED.content_views,
      sales_volume = EXCLUDED.sales_volume,
      video_revenue = EXCLUDED.video_revenue,
      live_revenue = EXCLUDED.live_revenue,
      pulled_at = now();`);
  }
  statements.push("COMMIT;");
  return statements.join("\n");
}
