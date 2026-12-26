const BASE_URL = "https://battlecats.club";
const NEWS_URL = `${BASE_URL}/news/`;

function normalizeDate(raw = "") {
  // 例: "2026.12.25" -> "2026-12-25"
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

/**
 * 実際のページ取得・抽出ロジック（DevToolsのNetwork/HTMLに合わせて調整）
 */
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

  // 仮の抽出例：実DOMに合わせてセレクタ/正規表現を置き換える
  const linkRegex = /<a[^>]+href=["']([^"']*\/news\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = linkRegex.exec(html)) !== null) {
    const link = toAbsoluteUrl(match[1]);
    const title = match[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    if (!link || !title) continue;

    items.push({
      title,
      link,
      date: normalizeDate(html.slice(Math.max(0, match.index - 120), match.index)),
    });
  }

  const filtered = year
    ? items.filter((item) => item.date.startsWith(`${year}-`))
    : items;

  return filtered.slice(offset, offset + limit);
}

export async function backfillBattlecats(env, options = {}) {
  const year = options.year ? String(options.year) : "";
  const offset = Math.max(0, Number.parseInt(options.offset ?? "0", 10) || 0);
  const limit = Math.min(200, Math.max(1, Number.parseInt(options.limit ?? "50", 10) || 50));

  const items = await fetchBattlecatsBatch({ year, offset, limit });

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
    fetched: items.length,
    inserted,
    skipped,
  };
}
