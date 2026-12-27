const GAME_FEEDS = {
  G019360: "https://www.4gamer.net/script/search/index.php?mode=article&G019360&page=",
  G020293: "https://www.4gamer.net/script/search/index.php?mode=article&G020293&page=",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function decodeHtml(buf, headerText = "") {
  const asciiHead = new TextDecoder("ascii", { fatal: false }).decode(buf.slice(0, 1024));
  const isShiftJis =
    /shift_jis|x-sjis|windows-31j/i.test(headerText) ||
    /charset\s*=\s*["']?(shift_jis|x-sjis|windows-31j)/i.test(asciiHead);
  return new TextDecoder(isShiftJis ? "shift_jis" : "utf-8", { fatal: false }).decode(buf);
}

function stripTags(html) {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrl(href, baseUrl) {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return "";
  }
}

function isValid4GamerArticle(title, link) {
  if (!title || !link || title === "4Gamer.net") return false;
  const normalized = link.replace(/\/+$/, "");
  if (normalized === "https://www.4gamer.net" || normalized === "http://www.4gamer.net") {
    return false;
  }
  return /^https?:\/\/(www\.)?4gamer\.net\/(games|news|articles)\//i.test(link);
}

function extractItems(html, pageUrl) {
  const items = [];
  const seenLinks = new Set();
  const anchorRegex = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = anchorRegex.exec(html)) !== null) {
    const link = normalizeUrl(match[1], pageUrl);
    const title = stripTags(match[2]);
    if (!isValid4GamerArticle(title, link) || seenLinks.has(link)) continue;

    const context = stripTags(html.slice(Math.max(0, match.index - 200), match.index + 400));
    const dateMatch = context.match(/\b(20\d{2})[\/\-](\d{1,2})[\/\-](\d{1,2})\b/);
    const date = dateMatch
      ? `${dateMatch[1]}-${dateMatch[2].padStart(2, "0")}-${dateMatch[3].padStart(2, "0")}`
      : "";

    seenLinks.add(link);
    items.push({ title, link, date });
  }

  return items;
}

export async function backfill4Gamer(env, options = {}) {
  const games = options.game ? [options.game] : Object.keys(GAME_FEEDS);
  const fromPage = Math.max(1, Number(options.from) || 1);
  const toPage = Math.max(fromPage, Math.min(Number(options.to) || fromPage, fromPage + 9)); // 1回最大10ページ

  const summary = [];

  for (const game of games) {
    const baseUrl = GAME_FEEDS[game];
    if (!baseUrl) continue;

    let fetchedPages = 0;
    let parsedItems = 0;
    let emptyPages = 0;
    let lastPage = fromPage - 1;

    for (let page = fromPage; page <= toPage; page++) {
      const pageUrl = `${baseUrl}${page}`;
      const res = await fetch(pageUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-backfill/1.0)",
          Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        },
      });
      if (!res.ok) break;

      fetchedPages++;
      lastPage = page;

      const buf = await res.arrayBuffer();
      const html = decodeHtml(buf, res.headers.get("content-type") || "");
      const items = extractItems(html, pageUrl);

      if (items.length === 0) {
        emptyPages++;
        if (emptyPages >= 2) break; // 2ページ連続で0件なら終端とみなして停止
        continue;
      }

      emptyPages = 0;
      parsedItems += items.length;

      const statements = items.map((item) =>
        env.DB.prepare(
          `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
        ).bind(item.title, item.link, item.date, "4Gamernet")
      );
      await env.DB.batch(statements);

      await sleep(300);
    }

    summary.push({ game, fromPage, lastPage, fetchedPages, parsedItems });
  }

  return { ok: true, summary };
}
