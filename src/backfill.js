// gamebizの過去分を取るためのコード

const BASE_URL = "https://gamebiz.jp";
const KEYWORDS = ["にゃんこ大戦争", "ポノス", "PONOS"];

function toAbsoluteUrl(href = "") {
  try {
    return new URL(href, BASE_URL).toString();
  } catch {
    return "";
  }
}

function hasKeyword(text = "") {
  return KEYWORDS.some((kw) => text.includes(kw));
}

function stripHtmlToText(html = "") {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeDate(raw = "") {
  if (!raw) return "";
  const str = String(raw).trim();

  // ISO / スラッシュ / ドット形式（例: 2026-05-12T09:00:00+09:00, 2026/5/12, 2026.05.12）
  const isoMatch = str.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, "0");
    const d = isoMatch[3].padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  // 日本語表記（例: 2026年5月12日）
  const jpMatch = str.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (jpMatch) {
    const y = jpMatch[1];
    const m = jpMatch[2].padStart(2, "0");
    const d = jpMatch[3].padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  return "";
}

function extractPublishedDate(html = "", fallbackDate = "") {
  // 0. gamebiz 独自形式を最優先（タイトル直下の 2026.12.16 12:15）
  // 記事本文より前に出る想定なので、先頭側を優先して探す
  const head = html.slice(0, 8000);
  const gamebizMatch =
    head.match(/(\d{4})\.(\d{2})\.(\d{2})\s+(\d{2}):(\d{2})/) ||
    html.match(/(\d{4})\.(\d{2})\.(\d{2})\s+(\d{2}):(\d{2})/);
  if (gamebizMatch) {
    return `${gamebizMatch[1]}-${gamebizMatch[2]}-${gamebizMatch[3]}`;
  }

  // 1. JSON-LD の datePublished
  const jsonLdMatch = html.match(/"datePublished"\s*:\s*"([^"]+)"/i);
  if (jsonLdMatch) {
    const normalized = normalizeDate(jsonLdMatch[1]);
    if (normalized) return normalized;
  }

  // 2. meta タグ（property / name / itemprop の順序を問わない）
  const metaRegex = /<meta\b([^>]*)>/gi;
  let metaMatch;
  while ((metaMatch = metaRegex.exec(html)) !== null) {
    const attrs = metaMatch[1];
    const keyMatch = attrs.match(/\b(?:property|name|itemprop)=["']([^"']+)["']/i);
    if (!keyMatch) continue;

    const key = keyMatch[1].toLowerCase();
    if (
      key === "article:published_time" ||
      key === "pubdate" ||
      key === "datepublished" ||
      key === "dc.date"
    ) {
      const contentMatch = attrs.match(/\bcontent=["']([^"']+)["']/i);
      if (contentMatch) {
        const normalized = normalizeDate(contentMatch[1]);
        if (normalized) return normalized;
      }
    }
  }

  // 3. <time datetime="..."> または <time>...</time>
  const timeAttrMatch = html.match(/<time\b[^>]*\bdatetime=["']([^"']+)["'][^>]*>/i);
  if (timeAttrMatch) {
    const normalized = normalizeDate(timeAttrMatch[1]);
    if (normalized) return normalized;
  }

  const timeTextMatch = html.match(/<time\b[^>]*>([\s\S]*?)<\/time>/i);
  if (timeTextMatch) {
    const normalized = normalizeDate(stripHtmlToText(timeTextMatch[1]));
    if (normalized) return normalized;
  }

  // 4. 記事本文付近の一般日付表記
  const plain = stripHtmlToText(html);
  const fallbackMatch = normalizeDate(plain);
  if (fallbackMatch) return fallbackMatch;

  return fallbackDate || "";
}

function extractArchiveArticles(html, year, month) {
  const results = [];
  const seen = new Set();
  const fallbackDate = `${year}-${String(month).padStart(2, "0")}-01`;

  const anchorRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRegex.exec(html)) !== null) {
    const attrs = match[1];
    const hrefMatch = attrs.match(/\bhref=["']([^"']*\/news\/\d+[^"']*)["']/i);
    if (!hrefMatch) continue;

    const link = toAbsoluteUrl(hrefMatch[1]).split("#")[0];
    if (!link || seen.has(link)) continue;

    const title = stripHtmlToText(match[2]);
    if (!title) continue;

    seen.add(link);
    results.push({ title, link, date: fallbackDate });
  }

  return results;
}

/**
 * 一覧ページHTMLから { link, title?, listDate? } を抽出
 * gamebiz の一覧は「タイトル → 直下に 2026.12.16 12:15」の並びが多い
 */
function extractListPageCandidates(html, maxChecks = 30) {
  const results = [];
  const seen = new Set();

  // href="/news/123456" を拾いつつ、直後〜近傍の日付も探す
  const linkRegex = /href=["']((?:https?:\/\/gamebiz\.jp)?\/news\/\d+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = linkRegex.exec(html)) !== null) {
    const raw = m[1];
    const link = (raw.startsWith("http") ? raw : `https://gamebiz.jp${raw}`).split("#")[0];
    if (seen.has(link)) continue;

    const anchorText = stripHtmlToText(m[2] || "");
    // アンカー直後の数百文字から日付を探す
    const after = html.slice(m.index, m.index + 500);
    const dateInList = normalizeDate(after) || "";

    seen.add(link);
    results.push({
      link,
      titleFromList: anchorText,
      listDate: dateInList,
    });

    if (results.length >= maxChecks) break;
  }

  // フォールバック: タイトル付き <a> が取れない場合でも link だけは集める
  if (results.length === 0) {
    const plainLinkRegex = /href=["']((?:https?:\/\/gamebiz\.jp)?\/news\/\d+)["']/gi;
    let m2;
    while ((m2 = plainLinkRegex.exec(html)) !== null) {
      const raw = m2[1];
      const link = (raw.startsWith("http") ? raw : `https://gamebiz.jp${raw}`).split("#")[0];
      if (seen.has(link)) continue;
      seen.add(link);
      results.push({ link, titleFromList: "", listDate: "" });
      if (results.length >= maxChecks) break;
    }
  }

  return results;
}

export async function backfillGamebizMonth(env, { year, month, maxChecks = 60 }) {
  const archiveUrl = `${BASE_URL}/news/archive/${year}/${Number(month)}`;
  const res = await fetch(archiveUrl, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-backfill/1.0)",
      Accept: "text/html,application/xhtml+xml",
    },
  });

  if (!res.ok) {
    return { archiveUrl, status: res.status, candidates: 0, checked: 0, inserted: 0, skipped: 0 };
  }

  const html = await res.text();
  const candidates = extractArchiveArticles(html, year, month);

  let checked = 0;
  let inserted = 0;
  let skipped = 0;

  for (const item of candidates) {
    if (checked >= maxChecks) break;

    const exists = await env.DB.prepare(`SELECT 1 FROM news WHERE link = ?`)
      .bind(item.link)
      .first();
    if (exists) {
      skipped += 1;
      continue;
    }

    checked += 1;
    let matched = hasKeyword(item.title);
    let publishedDate = item.date;

    const articleRes = await fetch(item.link, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-backfill/1.0)" },
    });
    if (!articleRes.ok) continue;

    const articleHtml = await articleRes.text();
    if (!matched) {
      matched = hasKeyword(stripHtmlToText(articleHtml));
    }
    publishedDate = extractPublishedDate(articleHtml, item.date);

    if (matched) {
      const dbRes = await env.DB.prepare(
        `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
      )
        .bind(item.title, item.link, publishedDate, "gamebizjp")
        .run();
      if (dbRes.meta?.changes) inserted += 1;
    }
  }

  return {
    source: "gamebizjp",
    archiveUrl,
    candidates: candidates.length,
    checked,
    inserted,
    skipped,
  };
}

// タグページ・企業ページの 1 ページ分を処理する
export async function backfillGamebizListPage(env, { targetUrl, page = 1, maxChecks = 30 }) {
  // #articles などのハッシュを落とし、?page=N を付与
  const base = targetUrl.split("#")[0].replace(/\?page=\d+/i, "").replace(/&page=\d+/i, "");
  const sep = base.includes("?") ? "&" : "?";
  const pageUrl = page > 1 ? `${base}${sep}page=${page}` : base;

  const listRes = await fetch(pageUrl, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-bot/1.0)",
      Accept: "text/html,application/xhtml+xml",
    },
  });

  if (!listRes.ok) {
    return {
      source: "gamebizjp",
      pageUrl,
      page,
      status: listRes.status,
      candidates: 0,
      checked: 0,
      inserted: 0,
      skipped: 0,
    };
  }

  const listHtml = await listRes.text();
  const candidates = extractListPageCandidates(listHtml, maxChecks);

  let checked = 0;
  let inserted = 0;
  let skipped = 0;

  for (const item of candidates) {
    checked++;

    const exists = await env.DB.prepare(`SELECT 1 FROM news WHERE link = ?`)
      .bind(item.link)
      .first();
    if (exists) {
      skipped++;
      continue;
    }

    const articleRes = await fetch(item.link, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-bot/1.0)",
      },
    });
    if (!articleRes.ok) continue;

    const html = await articleRes.text();

    // タイトル抽出（og:title 優先、なければ <title>、さらに一覧のテキスト）
    const ogTitle = html.match(
      /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i
    );
    const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const rawTitle = (ogTitle?.[1] || titleTag?.[1] || item.titleFromList || "").trim();
    const title = rawTitle.replace(/\s*\|\s*gamebiz.*$/i, "").trim();
    if (!title) continue;

    // 日付: 記事ページ優先、ダメなら一覧ページの日付
    const date = extractPublishedDate(html, item.listDate || "");

    const dbRes = await env.DB.prepare(
      `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
    )
      .bind(title, item.link, date, "gamebizjp")
      .run();

    if (dbRes.meta?.changes) inserted++;
  }

  return {
    source: "gamebizjp",
    pageUrl,
    page,
    status: listRes.status,
    candidates: candidates.length,
    checked,
    inserted,
    skipped,
  };
}
