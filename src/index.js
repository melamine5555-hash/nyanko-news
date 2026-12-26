export default {
  // ===== ページ表示 =====
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;

      // ページ番号
      const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));

      // 表示件数（10 / 30 / 100 のみ許可、デフォルト10）
      const allowedLimits = [10, 30, 100];
      let perPage = parseInt(url.searchParams.get("limit") || "10", 10);
      if (!allowedLimits.includes(perPage)) {
        perPage = 10;
      }
      const offset = (page - 1) * perPage;

      // ----- ルーティング -----
      let sourceFilter = null; // null = 全ソース
      let pageTitle = "ポノス・にゃんこニュースまとめ";
      let isMainPage = false;
      let isProfilePage = false;

      if (path === "/" || path === "") {
        isMainPage = true;
        sourceFilter = null;
      } else if (path === "/all") {
        sourceFilter = null;
        pageTitle = "すべてのニュース";
      } else if (path === "/ponosjp") {
        sourceFilter = "ponosjp";
        pageTitle = "ポノス公式ニュース";
      } else if (path === "/prtimes") {
        sourceFilter = "prtimes";
        pageTitle = "PR TIMES ニュース";
      } else if (path === "/profile") {
        isProfilePage = true;
        pageTitle = "管理人プロフィール";
      } else {
        return new Response("ページが見つかりません", { status: 404 });
      }

      // 共通フッター
      const footerHtml = `
        <div class="footer">
          データ提供：<a href="https://www.ponos.jp/news/" target="_blank">ポノス公式HP</a><br>
          <a href="https://prtimes.jp/main/html/searchrlp/company_id/36495" target="_blank">PR TIMES（ポノス株式会社）</a>
          <br><br>
          <a href="/profile">管理人プロフィール</a>
        </div>
      `;
      
      // プロフィールページの場合
      if (isProfilePage) {
        const profileHtml = `<!DOCTYPE html>
      <html lang="ja">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>管理人プロフィール</title>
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
          .nav {
            display: flex;
            gap: 10px;
            margin-bottom: 24px;
            flex-wrap: wrap;
          }
          .nav a {
            padding: 6px 14px;
            background: #eee;
            border-radius: 20px;
            text-decoration: none;
            color: #555;
            font-size: 0.9em;
          }
          .nav a.active {
            background: #e67e22;
            color: white;
          }
          .profile-card {
            background: white;
            padding: 28px 24px;
            border-radius: 8px;
            box-shadow: 0 1px 4px rgba(0,0,0,0.08);
          }
          .profile-name {
            font-size: 1.4em;
            font-weight: bold;
            margin-bottom: 8px;
          }
          .profile-section {
            margin-top: 24px;
          }
          .profile-section h2 {
            font-size: 1.1em;
            color: #e67e22;
            margin-bottom: 8px;
          }
          .sns-links {
            display: flex;
            gap: 12px;
            margin-top: 12px;
          }
          .sns-links a {
            display: inline-block;
            padding: 8px 16px;
            background: #eee;
            border-radius: 20px;
            text-decoration: none;
            color: #333;
            font-size: 0.9em;
          }
          .sns-links a:hover {
            background: #e67e22;
            color: white;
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
        <h1>管理人プロフィール</h1>
      
        <nav class="nav">
          <a href="/">最新</a>
          <a href="/ponosjp">ポノス公式</a>
          <a href="/prtimes">PR TIMES</a>
          <a href="/all">すべて</a>
        </nav>
      
        <div class="profile-card">
          <div class="profile-name">（名前をここに書く）</div>
          <p>（一言自己紹介をここに書く）</p>
      
          <div class="profile-section">
            <h2>このサイトについて</h2>
            <p>（サイトを作った理由などをここに書く）</p>
          </div>
      
          <div class="profile-section">
            <h2>SNS</h2>
            <div class="sns-links">
              <a href="https://x.com/あなたのID" target="_blank" rel="noopener">X</a>
              <a href="https://www.youtube.com/@あなたのID" target="_blank" rel="noopener">YouTube</a>
            </div>
          </div>
        </div>
      
        ${footerHtml}
      </body>
      </html>`;
      
        return new Response(profileHtml, {
          headers: {
            "content-type": "text/html;charset=UTF-8",
            "Cache-Control": "public, max-age=300",
          },
        });
      }
      
      // ----- データ取得 -----
      let query, countQuery, binds = [], countBinds = [];

      if (isMainPage) {
        // トップは常に最新10件
        query = `
          SELECT title, link, date, source 
          FROM news 
          ORDER BY date DESC, id DESC 
          LIMIT 10
        `;
      } else if (sourceFilter) {
        query = `
          SELECT title, link, date, source 
          FROM news 
          WHERE source = ? 
          ORDER BY date DESC, id DESC 
          LIMIT ? OFFSET ?
        `;
        countQuery = `SELECT COUNT(*) as total FROM news WHERE source = ?`;
        binds = [sourceFilter, perPage, offset];
        countBinds = [sourceFilter];
      } else {
        // /all
        query = `
          SELECT title, link, date, source 
          FROM news 
          ORDER BY date DESC, id DESC 
          LIMIT ? OFFSET ?
        `;
        countQuery = `SELECT COUNT(*) as total FROM news`;
        binds = [perPage, offset];
      }

      const { results } = await env.DB.prepare(query).bind(...binds).all();

      // 総件数（ページネーション用）
      let total = 0;
      let totalPages = 1;
      if (!isMainPage) {
        const countResult = await env.DB.prepare(countQuery).bind(...countBinds).first();
        total = countResult?.total || 0;
        totalPages = Math.ceil(total / perPage) || 1;
      }

      // ----- ニュースHTML -----
      let newsHtml = "";
      if (!results || results.length === 0) {
        newsHtml = "<p>ニュースを取得できませんでした。</p>";
      } else {
      results.forEach((item) => {
        const sourceLabel = item.source === "ponosjp" ? "ポノス公式HP" : "PR TIMES";
      
        // 1週間以内かどうか判定
        let isNew = false;
        if (item.date) {
          const itemDate = new Date(item.date);
          const now = new Date();
          const diffDays = (now - itemDate) / (1000 * 60 * 60 * 24);
          isNew = diffDays <= 7 && diffDays >= 0; // 未来の日付は除外
        }
      
        newsHtml += `
          <div class="news-item">
            <div class="date">
              ${item.date || ""} · ${sourceLabel}
              ${isNew ? `<span class="new-mark">NEW!</span>` : ""}
            </div>
            <a href="${item.link}" target="_blank" rel="noopener">${item.title}</a>
          </div>
        `;
      });
    }

      // ----- 「もっと見る」ボタン（トップのみ） -----
      let moreButtonHtml = "";
      if (isMainPage) {
        moreButtonHtml = `
          <div class="more-button">
            <a href="/all">もっと見る</a>
          </div>
        `;
      }

      // ----- 表示件数切り替えボタン（トップ以外） -----
      let limitButtonsHtml = "";
      if (!isMainPage) {
        limitButtonsHtml = `
          <div class="limit-buttons">
            表示件数：
            <a href="?limit=10" class="${perPage === 10 ? 'active' : ''}">10件</a>
            <a href="?limit=30" class="${perPage === 30 ? 'active' : ''}">30件</a>
            <a href="?limit=100" class="${perPage === 100 ? 'active' : ''}">100件</a>
          </div>
        `;
      }

      // ----- ページネーション -----
      let paginationHtml = "";
      if (!isMainPage && totalPages > 1) {
        const limitParam = `&limit=${perPage}`;

        // 表示するページ番号を計算（現在ページの前後2ページ + 最初と最後）
        const pages = [];
        const delta = 2; // 現在ページの前後に何個出すか

        for (let i = 1; i <= totalPages; i++) {
          if (
            i === 1 ||                          // 最初
            i === totalPages ||                 // 最後
            (i >= page - delta && i <= page + delta)  // 現在の前後
          ) {
            pages.push(i);
          }
        }

        // 番号の間に「…」を入れる
        let paginationLinks = "";
        let prevPage = 0;

        pages.forEach((p) => {
          if (prevPage && p - prevPage > 1) {
            paginationLinks += `<span class="ellipsis">…</span>`;
          }
          if (p === page) {
            paginationLinks += `<span class="current">${p}</span>`;
          } else {
            paginationLinks += `<a href="?page=${p}${limitParam}">${p}</a>`;
          }
          prevPage = p;
        });

        paginationHtml = `
          <div class="pagination">
            ${page > 1 ? `<a href="?page=1${limitParam}">最初へ</a>` : `<span class="disabled">最初へ</span>`}
            ${page > 1 ? `<a href="?page=${page - 1}${limitParam}">← 前へ</a>` : `<span class="disabled">← 前へ</span>`}

            <div class="page-numbers">
              ${paginationLinks}
            </div>

            ${page < totalPages ? `<a href="?page=${page + 1}${limitParam}">次へ →</a>` : `<span class="disabled">次へ →</span>`}
            ${page < totalPages ? `<a href="?page=${totalPages}${limitParam}">最後へ</a>` : `<span class="disabled">最後へ</span>`}
          </div>
        `;
      }

      // ----- ナビゲーション -----
      const navHtml = `
        <nav class="nav">
          <a href="/" class="${path === '/' ? 'active' : ''}">最新</a>
          <a href="/ponosjp" class="${path === '/ponosjp' ? 'active' : ''}">ポノス公式</a>
          <a href="/prtimes" class="${path === '/prtimes' ? 'active' : ''}">PR TIMES</a>
          <a href="/all" class="${path === '/all' ? 'active' : ''}">すべて</a>
        </nav>
      `;

      const html = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${pageTitle}</title>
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
    .nav {
      display: flex;
      gap: 10px;
      margin-bottom: 20px;
      flex-wrap: wrap;
    }
    .nav a {
      padding: 6px 14px;
      background: #eee;
      border-radius: 20px;
      text-decoration: none;
      color: #555;
      font-size: 0.9em;
    }
    .nav a.active {
      background: #e67e22;
      color: white;
    }
    .limit-buttons {
      margin-bottom: 20px;
      font-size: 0.9em;
      color: #666;
    }
    .limit-buttons a {
      display: inline-block;
      padding: 4px 12px;
      margin-left: 6px;
      background: #eee;
      border-radius: 12px;
      text-decoration: none;
      color: #555;
    }
    .limit-buttons a.active {
      background: #e67e22;
      color: white;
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
    .more-button {
      text-align: center;
      margin: 30px 0;
    }
    .more-button a {
      display: inline-block;
      padding: 12px 32px;
      background: #e67e22;
      color: white;
      text-decoration: none;
      border-radius: 8px;
      font-weight: bold;
    }
    .more-button a:hover {
      background: #d35400;
    }
    .pagination {
      display: flex;
      justify-content: center;
      align-items: center;
      gap: 12px;
      margin: 30px 0;
      flex-wrap: wrap;
    }
    .pagination a {
      color: #e67e22;
      text-decoration: none;
      font-weight: bold;
      padding: 4px 8px;
    }
    .pagination a:hover {
      text-decoration: underline;
    }
    .pagination .disabled {
      color: #ccc;
      padding: 4px 8px;
    }
    .page-numbers {
      display: flex;
      gap: 6px;
      align-items: center;
    }
    .page-numbers a,
    .page-numbers .current {
      padding: 4px 10px;
      border-radius: 6px;
    }
    .page-numbers .current {
      background: #e67e22;
      color: white;
      font-weight: bold;
    }
    .page-numbers .ellipsis {
      color: #999;
      padding: 0 4px;
    }
    .page-info {
      color: #666;
    }
    .footer {
      margin-top: 40px;
      font-size: 0.85em;
      color: #999;
      text-align: center;
    }
    .new-mark {
      display: inline-block;
      background: #e74c3c;
      color: white;
      font-size: 0.75em;
      font-weight: bold;
      padding: 2px 6px;
      border-radius: 4px;
      margin-left: 8px;
      vertical-align: middle;
    }
  </style>
</head>
<body>
  <h1>${pageTitle}</h1>
  <p>本サイトは非公式ファンサイトです。<br>ポノス公式や各種ニュースサイトを自動でまとめています。</p>

  ${navHtml}

  ${limitButtonsHtml}

  ${newsHtml}

  ${moreButtonHtml}
  ${paginationHtml}

  ${footerHtml}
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

  // ===== Cron で収集のみ実行 =====
  async scheduled(event, env, ctx) {
    ctx.waitUntil(collectNews(env));
  },
};

// ==============================
// 収集処理（PR TIMES + 公式）
// ==============================
async function collectNews(env) {
  let prCount = 0;
  let ponosjpCount = 0;

  // ----- 1. PR TIMES -----
  try {
    const rssUrl = "https://prtimes.jp/companyrdf.php?company_id=36495";
    const response = await fetch(rssUrl);
    const xmlText = await response.text();

    const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
    let match;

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

        prCount++;
      }
    }
  } catch (e) {
    console.error("PR TIMES fetch error:", e);
  }

  // ----- 2. 公式RSS -----
  try {
    const ponosjpRssUrl = "https://www.ponos.jp/feed/";
    const ponosjpRes = await fetch(ponosjpRssUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "application/rss+xml, application/xml, text/xml, */*",
      },
    });
    const ponosjpXml = await ponosjpRes.text();

    const ponosjpItemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
    let pMatch;

    while ((pMatch = ponosjpItemRegex.exec(ponosjpXml)) !== null) {
      const itemContent = pMatch[1];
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
          `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
        )
          .bind(title, link, date, "ponosjp")
          .run();

        ponosjpCount++;
      }
    }
  } catch (e) {
    console.error("ponosjp RSS fetch error:", e);
  }

  console.log(`Collected: PR TIMES=${prCount}, ponosjp=${ponosjpCount}`);
}
