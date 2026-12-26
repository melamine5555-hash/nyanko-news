//"https://battlecats.club/news/"の過去分を取るためのコード

const BASE_URL = "https://battlecats.club";
const NEWS_URL = `${BASE_URL}/news/`;

function decodeEntities(str = "") {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function normalizeDate(raw = "") {
  const m = raw.match(/(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
  if (!m) return "";
  return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

function toAbsoluteUrl(href = "") {
  try {
    return new URL(href, BASE_URL).toString();
  } catch {
    return "";
  }
}

async function fetchBattlecatsBatch({ year, offset = 0, limit = 50 }) {
  const res = await fetch(NEWS_URL, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-backfill/1.0)",
      Accept: "text/html,application/xhtml+xml",
    },
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch ${NEWS_URL}: ${res.status}`);
  }

  const html = await res.text();
  const items = [];

// 順番に依存せず <a ...>...</a> を拾ってから class と href を確認
  const anchorRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = anchorRegex.exec(html)) !== null) {
    const attrs = match[1];
    const inner = match[2];

    if (!/\bclass=["'][^"']*\bmodCard01\b[^"']*["']/i.test(attrs)) continue;

    const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i);
    if (!hrefMatch) continue;

    const link = toAbsoluteUrl(hrefMatch[1]);

    const txtMatch = inner.match(/<span[^>]*class=["'][^"']*modCard01__txt[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const title = decodeEntities((txtMatch ? txtMatch[1] : inner).replace(/<[^>]+>/g, ""))
      .replace(/\s+/g, " ")
      .trim();

    const dateAttrMatch = inner.match(/<time[^>]*datetime=["']([^"']+)["'][^>]*>/i);
    const dateTextMatch = inner.match(/<time[^>]*>([\s\S]*?)<\/time>/i);
    const date = normalizeDate(dateAttrMatch?.[1] || dateTextMatch?.[1] || "");

    if (!link || !title) continue;
    items.push({ title, link, date });
  }

  const filtered = year
    ? items.filter((item) => item.date.startsWith(`${year}-`))
    : items;

  return {
    totalExtracted: items.length,
    items: filtered.slice(offset, offset + limit),
  };
}

export async function backfillBattlecats(env, options = {}) {
  const year = options.year ? String(options.year) : "";
  const offset = Math.max(0, Number.parseInt(options.offset ?? "0", 10) || 0);
  const limit = Math.min(200, Math.max(1, Number.parseInt(options.limit ?? "50", 10) || 50));

  const { totalExtracted, items } = await fetchBattlecatsBatch({ year, offset, limit });

  let inserted = 0;
  let skipped = 0;

  for (const item of items) {
    const res = await env.DB.prepare(
      `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
    )
      .bind(item.title, item.link, item.date, "battlecatsclub")
      .run();

    if (res.meta?.changes) {
      inserted += 1;
    } else {
      skipped += 1;
    }
  }

  return {
    source: "battlecatsclub",
    year: year || "all",
    offset,
    limit,
    totalExtracted,
    fetched: items.length,
    inserted,
    skipped,
  };
}
