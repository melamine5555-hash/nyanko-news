// src/backfill-4gamer.mjs

import fs from "node:fs/promises";

const SEARCH_URL = "https://www.4gamer.net/script/search/search.php";

const headers = {
  "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
  "X-Requested-With": "XMLHttpRequest",
  "X-Prototype-Version": "1.6.0.2",
  "Referer": "https://www.4gamer.net/script/search/index.php?mode=article&G019360",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0",
};

// POSTで送る基本データ
function buildFormData(page) {
  const params = new URLSearchParams();
  params.set("DUMMY", "日本語");
  params.set("PAGE", String(page));
  params.set("KEYWORD_IDS", "\tG019360\t"); // タブ文字が重要
  params.set("KEYWORD_NAMES", "\tシミュレーション:にゃんこ大戦争\t");
  params.set("SEARCH_TYPE", "list");
  params.set("SALE_FILTER", "");
  params.set("END_FILTER", "");
  params.set("MODE", "article");
  params.set("ORMODE", "");
  params.set("TEMPLATE_TYPE", "");
  params.set("YEAR", "");
  params.set("MONTH", "");
  params.set("DAY", "");
  params.set("SORT", "date");
  params.set("TITLE", "");
  return params;
}

// HTMLから記事を抽出
function parseArticles(html) {
  const articles = [];

  // 記事ブロックをざっくり正規表現で抜く
  const blockRe =
    /<div[^>]*class="[^"]*V2_article_container[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<!--\[if !IE\]>↑記事1件↑/g;

  let blockMatch;
  while ((blockMatch = blockRe.exec(html)) !== null) {
    const block = blockMatch[1];

    const linkMatch = block.match(
      /<h2>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/h2>/
    );
    if (!linkMatch) continue;

    const href = linkMatch[1];
    const title = linkMatch[2].replace(/<[^>]+>/g, "").trim();
    const url = href.startsWith("http")
      ? href
      : `https://www.4gamer.net${href}`;

    articles.push({ title, url });
  }

  return articles;
}

async function fetchPage(page) {
  const body = buildFormData(page);

  const res = await fetch(SEARCH_URL, {
    method: "POST",
    headers,
    body,
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} on page ${page}`);
  }

  // レスポンスは EUC-JP なので変換が必要
  const buf = await res.arrayBuffer();
  const html = new TextDecoder("euc-jp").decode(buf);
  return html;
}

async function main() {
  const all = [];
  const seen = new Set(); // URL重複防止

  let page = 1;

  while (true) {
    console.log(`Fetching page ${page}...`);
    const html = await fetchPage(page);
    const items = parseArticles(html);

    console.log(`  -> ${items.length} items`);

    // ★ここが重要：記事が0件なら終了
    if (items.length === 0) {
      console.log("記事が0件になったので終了します");
      break;
    }

    for (const item of items) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      all.push(item);
    }

    page += 1;

    // サーバー負荷を少し下げる
    await new Promise((r) => setTimeout(r, 1000));
  }

  console.log(`合計: ${all.length} 件`);

  // 結果をファイルに保存
  await fs.writeFile(
    "4gamer-articles.json",
    JSON.stringify(all, null, 2),
    "utf8"
  );

  console.log("保存完了: 4gamer-articles.json");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
