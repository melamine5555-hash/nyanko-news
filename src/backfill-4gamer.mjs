// backfill-4gamer.mjs
// 実行例: node backfill-4gamer.mjs
// 出力: ./4gamer_backfill.sql

import fs from "node:fs/promises";

const TARGETS = [
  {
    gameId: "G019360",
    gameName: "シミュレーション:にゃんこ大戦争",
    referer: "https://www.4gamer.net/script/search/index.php?mode=article&G019360&page=1",
  },
  {
    gameId: "G020293",
    gameName: "シミュレーション:にゃんこ大戦争",
    referer: "https://www.4gamer.net/script/search/index.php?mode=article&G020293&page=1",
  },
];

const MAX_PAGES_PER_TARGET = 40;
const DELAY_MS = 900;
const SEARCH_URL = "https://www.4gamer.net/script/search/search.php";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function decodeEucJp(buffer) {
  return new TextDecoder("euc-jp").decode(buffer);
}

function decodeHtmlEntities(str = "") {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sqlEscape(str = "") {
  return String(str).replace(/'/g, "''");
}

function formatDateFromAttr(dateAttr = "", fallbackHtml = "") {
  const m = dateAttr.match(/^(\d{4})(\d{2})(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  const ts = fallbackHtml.match(/［(\d{4})\/(\d{2})\/(\d{2})/);
  if (ts) return `${ts[1]}-${ts[2]}-${ts[3]}`;

  return "";
}

function parseSearchResponse(html, baseUrl) {
  const totalMatch = html.match(/<strong>([\d,]+件)<\/strong>見つかりました/);
  const totalLabel = totalMatch ? totalMatch[1] : null;

  const containerRegex =
    /<div[^>]*class=["'][^"']*V2_article_container[^"']*["']([^>]*)>([\s\S]*?)<\/div>\s*<!--\[if !IE\]>↑記事1件↑<!\[endif\]-->/gi;

  const items = [];
  let match;

  while ((match = containerRegex.exec(html)) !== null) {
    const attrs = match[1] || "";
    const body = match[2] || "";

    const linkMatch = body.match(
      /<h2[^>]*>\s*<a[^>]*id=["']ARTICLE_LINK_[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>\s*<\/h2>/i
    );
    if (!linkMatch) continue;

    const rawHref = linkMatch[1].trim();
    const title = decodeHtmlEntities(linkMatch[2].replace(/<[^>]+>/g, ""));
    if (!title) continue;

    let link = "";
    try {
      const parsed = new URL(rawHref, baseUrl);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
      link = parsed.toString();
    } catch {
      continue;
    }

    const dateAttrMatch = attrs.match(/\bdate=["'](\d{8,14})["']/i);
    const date = formatDateFromAttr(dateAttrMatch ? dateAttrMatch[1] : "", body);

    items.push({ title, link, date });
  }

  return { items, totalLabel };
}

function buildSearchBody({ gameId, gameName, page }) {
  const params = new URLSearchParams({
    DUMMY: "日本語",
    PAGE: String(page),
    KEYWORD_IDS: `\t${gameId}\t`,
    KEYWORD_NAMES: `\t${gameName}\t`,
    SEARCH_TYPE: "list",
    SALE_FILTER: "",
    END_FILTER: "",
    MODE: "article",
    ORMODE: "",
    TEMPLATE_TYPE: "",
    YEAR: "",
    MONTH: "",
    DAY: "",
    SORT: "date",
    TITLE: "",
  });
  return params.toString();
}

async function fetchTargetPages(target, seenLinks) {
  const collected = [];

  for (let page = 1; page <= MAX_PAGES_PER_TARGET; page++) {
    const body = buildSearchBody({ ...target, page });
    const res = await fetch(SEARCH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        Referer: target.referer,
        Origin: "https://www.4gamer.net",
        "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-bot/1.0)",
        Accept: "text/javascript, text/html, application/xml, text/xml, */*",
      },
      body,
    });

    if (!res.ok) {
      console.warn(`[${target.gameId}] page ${page}: HTTP ${res.status}, stop`);
      break;
    }

    const html = decodeEucJp(await res.arrayBuffer());
    const { items, totalLabel } = parseSearchResponse(html, "https://www.4gamer.net/");

    if (page === 1 && totalLabel) {
      console.log(`[${target.gameId}] reported total: ${totalLabel}`);
    }
    if (items.length === 0) {
      console.log(`[${target.gameId}] page ${page}: 0 items, stop`);
      break;
    }

    let added = 0;
    for (const item of items) {
      if (seenLinks.has(item.link)) continue;
      seenLinks.add(item.link);
      collected.push(item);
      added++;
    }

    console.log(`[${target.gameId}] page ${page}: parsed=${items.length}, new=${added}`);
    if (added === 0) {
      console.log(`[${target.gameId}] page ${page}: no new items, stop`);
      break;
    }

    await sleep(DELAY_MS);
  }

  return collected;
}

async function main() {
  const seenLinks = new Set();
  const allItems = [];

  for (const target of TARGETS) {
    const items = await fetchTargetPages(target, seenLinks);
    allItems.push(...items);
  }

  allItems.sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const sqlLines = allItems.map(
    (item) =>
      `INSERT OR IGNORE INTO news (title, link, date, source) VALUES ('${sqlEscape(item.title)}', '${sqlEscape(item.link)}', '${sqlEscape(item.date)}', '4gamernet');`
  );

  await fs.writeFile("4gamer_backfill.sql", sqlLines.join("\n") + "\n", "utf8");
  console.log(`Wrote ${allItems.length} statements to 4gamer_backfill.sql`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
