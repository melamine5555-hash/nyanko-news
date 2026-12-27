//gamebizの過去分を取るためのコード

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

function extractArchiveArticles(html, year, month) {
  const results = [];
  const seen = new Set();
  const dateStr = `${year}-${String(month).padStart(2, "0")}-01`;

  // アーカイブページ内の記事リンク（/news/数字）を抽出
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
    results.push({ title, link, date: dateStr });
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

    if (!matched) {
      const articleRes = await fetch(item.link, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-backfill/1.0)" },
      });
      if (!articleRes.ok) continue;

      const articleHtml = await articleRes.text();
      matched = hasKeyword(stripHtmlToText(articleHtml));
    }

    if (matched) {
      const dbRes = await env.DB.prepare(
        `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
      )
        .bind(item.title, item.link, item.date, "gamebizjp")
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
