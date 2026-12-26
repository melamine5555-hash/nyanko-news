export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // ===== 過去分をDBに入れる用（一時的） =====
    // 例: /bootstrap-official?from=1&to=20
//    if (url.pathname === "/bootstrap-official") {
//      const from = Number(url.searchParams.get("from") || "1");
//      const to = Number(url.searchParams.get("to") || "20");
//      const n = await scrapeOfficialPages(env, from, to);
//      return new Response(`official pages ${from}-${to} done (processed ${n})`, {
//        headers: { "content-type": "text/plain;charset=UTF-8" },
//      });
//    }

    // ===== 通常のページ表示 =====
    try {
      // ===== 1. PR TIMES のRSSを取得してDBに保存 =====
      const rssUrl = "https://prtimes.jp/companyrdf.php?company_id=36495";
      const response = await fetch(rssUrl);
      const xmlText = await response.text();

      const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
      let match;
      let count = 0;

      while ((match = itemRegex.exec(xmlText)) !== null) {
        const itemContent = match[1];
        const titleMatch = itemContent.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const linkMatch = itemContent.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
        const dateMatch = itemContent.match(/<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i);

        if (titleMatch && linkMatch) {
          const title = titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
          const link = linkMatch[1].trim();
          const date = dateMatch ? dateMatch[1].trim().slice(0, 10) : "";

          await env.DB.prepare(
            `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
          )
            .bind(title, link, date, "prtimes")
            .run();

          count++;
        }
      }

      // ===== 2. 公式RSS (ponos.jp/feed) を取得してDBに保存 =====
      const officialRssUrl = "https://www.ponos.jp/feed/";
      const officialRes = await fetch(officialRssUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Accept: "application/rss+xml, application/xml, text/xml, */*",
        },
      });
      const officialXml = await officialRes.text();

      const officialItemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
      let oMatch;
      let oCount = 0;

      while ((oMatch = officialItemRegex.exec(officialXml)) !== null) {
        const itemContent = oMatch[1];
        const titleMatch = itemContent.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const linkMatch = itemContent.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
        const dateMatch = itemContent.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);

        if (titleMatch && linkMatch) {
          const title = titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
          const link = linkMatch[1].trim();

          let date = "";
          if (dateMatch) {
            const d = new Date(dateMatch[1].trim());
            if (!isNaN(d.getTime())) {
              date = d.toISOString().slice(0, 10);
            }
          }

          await env.DB.prepare(
            "INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)"
          )
            .bind(title, link, date, "official")
            .run();

          oCount++;
        }
      }

      // ===== 3. DBから最新を取得 =====
      const { results } = await env.DB.prepare(
        `SELECT title, link, date, source FROM news ORDER BY date DESC, id DESC LIMIT 20`
      ).all();

      // ===== 4. HTMLを生成 =====
      let newsHtml = "";
      if (!results || results.length === 0) {
        newsHtml = "<p>ニュースを取得できませんでした。</p>";
      } else {
        results.forEach((item) => {
          const sourceLabel = item.source === "official" ? "公式" : "PR TIMES";
          newsHtml += `
            <div class="news-item">
              <div class="date">${item.date || ""} · ${sourceLabel}</div>
              <a href="${item.link}" target="_blank" rel="noopener">${item.title}</a>
            </div>
          `;
        });
      }

      const html = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ポノス・にゃんこニュースまとめ</title>
  <style>
    body {
      font-family: sans-serif;
      max-width: 800px;
      margin: 40px auto;
      padding: 0 20px;
      line-height: 1.6;
      background: #fafafa;
      color: #333;
    }
    h1 {
      color: #e67e22;
      border-bottom: 3px solid #e67e22;
      padding-bottom: 10px;
    }
    .news-item {
      background: white;
      padding: 16px 20px;
      margin-bottom: 12px;
      border-radius: 8px;
      box-shadow: 0 1px 4px rgba(0,0,0,0.08);
    }
    .news-item a {
      color: #2c3e50;
      text-decoration: none;
      font-weight: 500;
    }
    .news-item a:hover {
      color: #e67e22;
      text-decoration: underline;
    }
    .date {
      color: #888;
      font-size: 0.85em;
      margin-bottom: 4px;
    }
    .footer {
      margin-top: 40px;
      font-size: 0.85em;
      color: #999;
      text-align: center;
    }
  </style>
</head>
<body>
  <h1>ポノス・にゃんこニュースまとめ</h1>
  <p>PR TIMES と 公式サイトのニュースを自動でまとめています。</p>

  ${newsHtml}

  <div class="footer">
    データ提供：<a href="https://prtimes.jp/main/html/searchrlp/company_id/36495" target="_blank">PR TIMES（ポノス株式会社）</a><br>
    公式ニュース：<a href="https://www.ponos.jp/news/" target="_blank">ponos.jp/news</a>
  </div>
</body>
</html>`;

      return new Response(html, {
        headers: {
          "content-type": "text/html;charset=UTF-8",
          "Cache-Control": "public, max-age=300",
        },
      });
    } catch (err) {
      return new Response("エラーが発生しました: " + err.message, { status: 500 });
    }
  },
};

// ===== 公式サイト過去分のスクレイピング =====
async function scrapeOfficialPages(env, startPage = 1, endPage = 48) {
  const headers = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  };

  let inserted = 0;

  for (let page = startPage; page <= endPage; page++) {
    const pageUrl =
      page === 1
        ? "https://www.ponos.jp/news/"
        : `https://www.ponos.jp/news/page/${page}/`;

    const res = await fetch(pageUrl, { headers });
    if (!res.ok) {
      console.log(`page ${page}: HTTP ${res.status}`);
      break;
    }

    const html = await res.text();

    const itemRegex =
      /(\d{4})\.(\d{2})\.(\d{2})[\s\S]{0,400}?href="((?:https:\/\/www\.ponos\.jp)?\/news\/\d{4}\/\d{2}\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/gi;

    let match;
    let pageCount = 0;

    while ((match = itemRegex.exec(html)) !== null) {
      const date = `${match[1]}-${match[2]}-${match[3]}`;
      let link = match[4];
      if (link.startsWith("/")) {
        link = "https://www.ponos.jp" + link;
      }

      const title = match[5]
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();

      if (!title || !link) continue;

      await env.DB.prepare(
        `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
      )
        .bind(title, link, date, "official")
        .run();

      pageCount++;
      inserted++;
    }

    console.log(`official page ${page}: ${pageCount} items`);
    if (pageCount === 0) break;

    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`official scrape done: ~${inserted} rows processed`);
  return inserted;
}
