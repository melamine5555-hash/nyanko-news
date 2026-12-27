// gamebizの過去分を取るためのコード
export async function backfillGamebizListPage(env, { targetUrl, page = 1, maxChecks = 50 }) {
  const base = targetUrl.split("#")[0];
  const sep = base.includes("?") ? "&" : "?";
  const pageUrl = `${base}${sep}page=${page}`;

  const listRes = await fetch(pageUrl, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-bot/1.0)" },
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

  // 一覧エリア（<div class="articles ...">）を優先的に切り出し
  const articlesMatch = listHtml.match(
    /<div[^>]*class=["'][^"']*articles\b[^"']*["'][^>]*>([\s\S]*?)<\/section>/i
  );
  const scopeHtml = articlesMatch ? articlesMatch[1] : listHtml;

  // 各記事カード（<div class="article article--horizontal">）を抽出
  const cardRegex =
    /<div[^>]*class=["'][^"']*article--horizontal[^"']*["'][^>]*>([\s\S]*?)<\/a>\s*<\/div>/gi;

  const items = [];
  let m;
  while ((m = cardRegex.exec(scopeHtml)) !== null && items.length < maxChecks) {
    const card = m[1];

    const hrefMatch = card.match(/href=["']((?:https?:\/\/gamebiz\.jp)?\/news\/\d+)["']/i);
    if (!hrefMatch) continue;
    const link = hrefMatch[1].startsWith("http")
      ? hrefMatch[1]
      : `https://gamebiz.jp${hrefMatch[1]}`;

    const titleMatch = card.match(/<h3[^>]*class=["'][^"']*article__title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i);
    const title = titleMatch
      ? titleMatch[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      : "";
    if (!title) continue;

    // 2026.12.16 12:15 → 2026-12-16
    const pubMatch = card.match(
      /class=["'][^"']*article__published-at[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
    );
    const pubText = pubMatch ? pubMatch[1] : card;
    const dateMatch = pubText.match(/(20\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
    const date = dateMatch
      ? `${dateMatch[1]}-${dateMatch[2].padStart(2, "0")}-${dateMatch[3].padStart(2, "0")}`
      : "";

    items.push({ link, title, date });
  }

  let checked = 0;
  let inserted = 0;
  let skipped = 0;

  for (const item of items) {
    checked++;

    const exists = await env.DB.prepare(`SELECT 1 FROM news WHERE link = ?`)
      .bind(item.link)
      .first();
    if (exists) {
      skipped++;
      continue;
    }

    await env.DB.prepare(
      `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
    )
      .bind(item.title, item.link, item.date, "gamebizjp")
      .run();

    inserted++;
  }

  return {
    source: "gamebizjp",
    pageUrl,
    page,
    status: listRes.status,
    candidates: items.length,
    checked,
    inserted,
    skipped,
  };
}
