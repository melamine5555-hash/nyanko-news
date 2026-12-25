export default {
  async fetch(request, env, ctx) {
    try {
      // ===== 1. RSSを取得してDBに保存 =====
      const rssUrl = "https://prtimes.jp/companyrdf.php?company_id=36495";
      const response = await fetch(rssUrl);
      const xmlText = await response.text();

      const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
      let match;
      let count = 0;

      while ((match = itemRegex.exec(xmlText)) !== null && count < 20) {
        const itemContent = match[1];
        const titleMatch = itemContent.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const linkMatch = itemContent.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
        const dateMatch = itemContent.match(/<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i);

        if (titleMatch && linkMatch) {
          const title = titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
          const link = linkMatch[1].trim();
          const date = dateMatch ? dateMatch[1].trim().slice(0, 10) : "";

          // 同じlinkは無視して保存（重複防止）
          await env.DB.prepare(
            `INSERT OR IGNORE INTO news (title, link, date) VALUES (?, ?, ?)`
          ).bind(title, link, date).run();

          count++;
        }
      }

      // ===== 2. DBから最新15件を取得 =====
      const { results } = await env.DB.prepare(
        `SELECT title, link, date FROM news ORDER BY date DESC, id DESC LIMIT 15`
      ).all();

      // ===== 3. HTMLを生成 =====
      let newsHtml = "";
      if (!results || results.length === 0) {
        newsHtml = "<p>ニュースを取得できませんでした。</p>";
      } else {
        results.forEach(item => {
          newsHtml += `
            <div class="news-item">
              <div class="date">${item.date || ""}</div>
              <a href="${item.link}" target="_blank" rel="noopener"> ${item.title}</a>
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
  <p>まずはPR TIMESの最新プレスリリースを自動表示しています。将来的には他のサイトからも。</p>
  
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
          "Cache-Control": "public, max-age=300"
        },
      });
    } catch (err) {
      return new Response("エラーが発生しました: " + err.message, { status: 500 });
    }
  },
};
// ===== 公式サイト (ponos.jp/news) も取得して保存 =====
const officialRes = await fetch("https://www.ponos.jp/news/");
const officialHtml = await officialRes.text();

// 記事リンクを抽出（ /news/年/月/ のURL ）
const officialRegex = /<a[^>]+href="(https?:\/\/www\.ponos\.jp\/news\/\d{4}\/\d{2}\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
let oMatch;
const seen = new Set();

while ((oMatch = officialRegex.exec(officialHtml)) !== null) {
  const link = oMatch[1].trim();
  let title = oMatch[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

  if (!title || title.length < 5 || seen.has(link)) continue;
  if (link.includes("/page/")) continue; // ページネーションを除外
  seen.add(link);

  // URLから日付を作る（例: /2026/12/ → 2026-12-01）
  const dateMatch = link.match(/\/news\/(\d{4})\/(\d{2})\//);
  const date = dateMatch ? `\( {dateMatch[1]}- \){dateMatch[2]}-01` : "";

  await env.DB.prepare(
    `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
  ).bind(title, link, date, "official").run();
}
