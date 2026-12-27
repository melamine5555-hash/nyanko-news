// gamebizの過去分を取るためのコード

// タグ・企業一覧ページの 1 ページ分を取得して D1 に格納する
export async function backfillGamebizListPage(env, { targetUrl, page = 1, maxChecks = 30 }) {
  const base = targetUrl.split("#")[0];
  const sep = base.includes("?") ? "&" : "?";
  const pageUrl = `${base}${sep}page=${page}`;

  const listRes = await fetch(pageUrl, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-bot/1.0)",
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

  // /news/123456 形式のリンクを重複排除で抽出
  const linkRegex = /href=["']((?:https?:\/\/gamebiz\.jp)?\/news\/\d+)["']/gi;
  const linksSet = new Set();
  let m;
  while ((m = linkRegex.exec(listHtml)) !== null) {
    const raw = m[1];
    linksSet.add(raw.startsWith("http") ? raw : `https://gamebiz.jp${raw}`);
  }

  const links = [...linksSet].slice(0, maxChecks);
  let checked = 0;
  let inserted = 0;
  let skipped = 0;

  for (const link of links) {
    checked++;

    const exists = await env.DB.prepare(`SELECT 1 FROM news WHERE link = ?`)
      .bind(link)
      .first();
    if (exists) {
      skipped++;
      continue;
    }

    const articleRes = await fetch(link, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-bot/1.0)",
      },
    });
    if (!articleRes.ok) continue;

    const html = await articleRes.text();

    const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
    const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const rawTitle = (ogTitle?.[1] || titleTag?.[1] || "").trim();
    const title = rawTitle.replace(/\s*\|\s*gamebiz.*$/i, "").trim();

    const dateMatch =
      html.match(/"datePublished"\s*:\s*"(\d{4}-\d{2}-\d{2})/i) ||
      html.match(/property=["']article:published_time["'][^>]+content=["'](\d{4}-\d{2}-\d{2})/i) ||
      html.match(/<time[^>]+datetime=["'](\d{4}-\d{2}-\d{2})/i);
    const date = dateMatch ? dateMatch[1] : "";

    if (!title) continue;

    await env.DB.prepare(
      `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
    )
      .bind(title, link, date, "gamebizjp")
      .run();

    inserted++;
  }

  return {
    source: "gamebizjp",
    pageUrl,
    page,
    status: listRes.status,
    candidates: links.length,
    checked,
    inserted,
    skipped,
  };
}
