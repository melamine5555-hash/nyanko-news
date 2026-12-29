// ===== ニュース提供元マスタ（ここに追加していく） =====
const DATA_SOURCES = [
  {
    key: "ponosjp",
    name: "ポノス公式HP",
    url: "https://www.ponos.jp/news/",
    description: "ポノス株式会社（にゃんこ大戦争の運営）公式サイトのニュース一覧を取得しています。",
    filterPath: "/ponosjp",
  },
  {
    key: "battlecatsclub",
    name: "にゃんこポータル",
    url: "https://battlecats.club/news/",
    description: "にゃんこ大戦争公式サイト「にゃんこポータル」のニュース一覧を取得しています。",
    filterPath: "/battlecatsclub",
  },
  {
    key: "prtimescom",
    name: "PR TIMES（ポノス株式会社）",
    url: "https://prtimes.com/main/html/searchrlp/company_id/36495",
    description: "プレスリリース配信サービス「PR TIMES」に配信されたポノス株式会社の公式リリースを取得しています。",
    filterPath: "/prtimescom",
  },
  {
  key: "gamebizjp",
  name: "gamebiz",
  url: "https://gamebiz.jp/news/company/3559",
  description: "ゲーム業界メディア「gamebiz」のにゃんこ大戦争・ポノス関連の記事を取得しています。",
  filterPath: "/gamebizjp",
  },
  {
    key: "4gamernet",
    name: "4Gamer.net",
    url: "https://www.4gamer.net/games/193/G019360/",
    description: "総合ゲーム情報サイト「4Gamer.net」のにゃんこ大戦争関連の記事を取得しています。",
    filterPath: "/4gamernet",
  },
];

const SOURCE_LABEL_MAP = Object.fromEntries(
  DATA_SOURCES.map((s) => [s.key, s.name.replace("（ポノス株式会社）", "")])
);

// ===== 表示優先度（先頭ほど優先：被った場合はこちらを残す） =====
const SOURCE_PRIORITY = [
  "battlecatsclub", // にゃんこポータル
  "ponosjp",        // ポノス公式HP
  "prtimescom",     // PR TIMES
  "gamebizjp",      // gamebiz
  "4gamernet",      // 4Gamer.net
];

function getSourcePriority(source) {
  const idx = SOURCE_PRIORITY.indexOf(source);
  return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
}

function normalizeTitle(title = "") {
  return title
    .normalize("NFKC") // 全角・半角の統一
    .replace(/[（(【\[〔〈《「『][^）)】\]〕〉》」』]*[）)】\]〕〉》」』]/g, " ") // 括弧とその中身を除去
    .replace(/[!"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~、。・「」『』【】〔〕〈〉《》〜～！？…・]+$/g, "") // 末尾の記号・句読点・波線などを除去
    .replace(/\s+/g, "") // すべての空白を除去して比較
    .trim()
    .toLowerCase();
}

function deduplicateLatestNews(items, limit = 10) {
  const groups = new Map();

  for (const item of items) {
    const key = normalizeTitle(item.title);
    if (!key) continue;

    if (!groups.has(key)) {
      groups.set(key, [item]);
    } else {
      groups.get(key).push(item);
    }
  }

  const merged = [];
  for (const group of groups.values()) {
    // 優先度順 → 日付降順で代表記事を選ぶ
    group.sort((a, b) => {
      const pDiff = getSourcePriority(a.source) - getSourcePriority(b.source);
      if (pDiff !== 0) return pDiff;
      return String(b.date || "").localeCompare(String(a.date || ""));
    });

    const primary = group[0];
    const uniqueSources = new Set(group.map((g) => g.source));

    merged.push({
      ...primary,
      hasDuplicates: uniqueSources.size > 1,
    });
  }

  merged.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  return merged.slice(0, limit);
}

// XMLとして壊れないように特殊文字をエスケープする
function escapeXml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// D1のニュース行リストから全体RSS（RSS 2.0）のXMLを組み立てる
function buildRssXml(items, options) {
  const { title, link, description, feedUrl } = options;

  // 各記事を <item> 要素へ変換
  const itemsXml = (items || [])
    .map((item) => {
      // YYYY-MM-DD を RSS標準の RFC 2822 形式（GMT）に変換
      const pubDate = item.date
        ? new Date(`${item.date}T00:00:00Z`).toUTCString()
        : "";
      // 「最新」と同じく重複があれば「他」を添える
      const baseLabel = SOURCE_LABEL_MAP[item.source] || item.source || "";
      const sourceLabel = item.hasDuplicates ? `${baseLabel} 他` : baseLabel;

      return `
    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.link)}</link>
      <guid isPermaLink="true">${escapeXml(item.link)}</guid>
      ${pubDate ? `<pubDate>${pubDate}</pubDate>` : ""}
      ${sourceLabel ? `<category>${escapeXml(sourceLabel)}</category>` : ""}
    </item>`;
    })
    .join("");

  // atom:link を入れておくとRSSリーダー側の自己参照チェックが通りやすい
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(title)}</title>
    <link>${escapeXml(link)}</link>
    <description>${escapeXml(description)}</description>
    <language>ja</language>
    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />
    ${itemsXml}
  </channel>
</rss>`;
}

export default {
  // ===== ページ表示 =====
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      
      // ===== staging専用：手動取り込みトリガー =====
      if (path === "/__dev/ingest" && request.method === "POST") {
        // 本番（main）側では無効化
        if (env.ENVIRONMENT === "production" || !env.SYNC_TOKEN) {
          return new Response("Not found", { status: 404 });
        }

        const token = request.headers.get("x-sync-token");
        if (!token || token !== env.SYNC_TOKEN) {
          return new Response("Unauthorized", { status: 401 });
        }

        ctx.waitUntil(collectNews(env));
        return new Response("Queued", { status: 202 });
      }
      
      // ページ番号
      const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));

      // 表示件数（10 / 30 / 100 のみ許可、デフォルト10）
      const allowedLimits = [10, 30, 100];
      let perPage = parseInt(url.searchParams.get("limit") || "10", 10);
      if (!allowedLimits.includes(perPage)) {
        perPage = 10;
      }
      const offset = (page - 1) * perPage;
      
      // ファビコン要求の404ログを防ぐ（空レスポンスで即返す）
      if (path === "/favicon.ico") {
        return new Response(null, {
          status: 204,
          headers: { "Cache-Control": "public, max-age=86400" },
        });
      }
      
      // 全体RSSフィード配信（/feed.xml のみ・重複除去後に直近15件）
      if (path === "/feed.xml") {
        // 重複除去後に15件そろうよう、少し多めに取得しておく
        const { results } = await env.DB.prepare(
          `SELECT title, link, date, source FROM news ORDER BY date DESC, id DESC LIMIT 50`
        ).all();
      
        // 「最新」と同じ優先度・タイトル正規化ルールで重複をまとめる
        const feedItems = deduplicateLatestNews(results || [], 15);
      
        const origin = `${url.protocol}//${url.host}`;
        const xml = buildRssXml(feedItems, {
          title: "ポノス・にゃんこニュースまとめ",
          link: `${origin}/`,
          description: "にゃんこ大戦争関連ニュースのまとめフィード",
          feedUrl: `${origin}/feed.xml`,
        });
      
        return new Response(xml, {
          headers: {
            // RSSリーダーがフィードとして認識するMIMEタイプ
            "content-type": "application/rss+xml; charset=UTF-8",
            // 5分キャッシュしてD1読み取り回数と負荷を抑える
            "cache-control": "public, max-age=300",
          },
        });
      }

      // ----- ルーティング -----
      let sourceFilter = null; // null = 全ソース
      let pageTitle = "ポノス・にゃんこニュースまとめ";
      let isMainPage = false;
      let isProfilePage = false;
      let isSourcesPage = false;

      if (path === "/" || path === "") {
        isMainPage = true;
        sourceFilter = null;
      } else if (path === "/all") {
        sourceFilter = null;
      } else if (path === "/ponosjp") {
        sourceFilter = "ponosjp";
      } else if (path === "/battlecatsclub") {
        sourceFilter = "battlecatsclub";
      } else if (path === "/prtimescom") {
        sourceFilter = "prtimescom";
      } else if (path === "/gamebizjp") {
        sourceFilter = "gamebizjp";
      } else if (path === "/4gamernet") {
        sourceFilter = "4gamernet";
      } else if (path === "/sources") {
        isSourcesPage = true;
        pageTitle = "ニュース提供元一覧";
      } else if (path === "/profile") {
        isProfilePage = true;
        pageTitle = "管理人プロフィール";
      } else {
        return new Response("ページが見つかりません", { status: 404 });
      }

      // 共通フッター
      const footerHtml = `
        <div class="footer">
          <a href="/sources">ニュース提供元一覧</a> ·
          <a href="/profile">管理人プロフィール</a>
          <br><a href="/feed.xml">RSSフィード</a>
        </div>
      `;

      // 共通ベーススタイル
      const baseStyle = `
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
        .footer {
          margin-top: 40px;
          font-size: 0.85em;
          color: #999;
          text-align: center;
        }
        .footer a {
          color: #777;
          text-decoration: none;
        }
        .footer a:hover {
          color: #e67e22;
          text-decoration: underline;
        }
      `;

      // ニュース提供元一覧ページ
      if (isSourcesPage) {
        const sourceCardsHtml = DATA_SOURCES.map(
          (src) => `
          <div class="source-card">
            <div class="source-title">${src.name}</div>
            <p class="source-desc">${src.description}</p>
            <div class="source-actions">
              <a href="${src.url}" target="_blank" rel="noopener">提供元サイトを開く ↗</a>
              ${src.filterPath ? `<a href="${src.filterPath}" class="sub-link">この提供元の記事を見る</a>` : ""}
            </div>
          </div>
        `
        ).join("");

        const sourcesHtml = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${pageTitle}</title>
  <style>
    ${baseStyle}
    .source-card {
      background: white;
      padding: 20px 24px;
      margin-bottom: 14px;
      border-radius: 8px;
      box-shadow: 0 1px 4px rgba(0,0,0,0.08);
    }
    .source-title {
      font-size: 1.15em;
      font-weight: bold;
      color: #2c3e50;
      margin-bottom: 6px;
    }
    .source-desc {
      margin: 0 0 12px;
      color: #666;
      font-size: 0.92em;
    }
    .source-actions {
      display: flex;
      gap: 12px;
      flex-wrap: wrap;
    }
    .source-actions a {
      display: inline-block;
      padding: 6px 14px;
      background: #e67e22;
      color: white;
      text-decoration: none;
      border-radius: 6px;
      font-size: 0.88em;
      font-weight: bold;
    }
    .source-actions a.sub-link {
      background: #eee;
      color: #444;
      font-weight: normal;
    }
  </style>
  
  <!-- RSS自動検出用 -->
  <link rel="alternate" type="application/rss+xml" title="ポノス・にゃんこニュースまとめ" href="/feed.xml" />

</head>
<body>
  <h1>${pageTitle}</h1>
  <p style="margin-bottom: 20px;">
    <a href="/" style="color: #e67e22; text-decoration: none;">← ニュース一覧に戻る</a>
  </p>
  <p>本サイトで収集・掲載しているニュース提供元の一覧です（順次追加予定）。</p>

  ${sourceCardsHtml}

  ${footerHtml}
</body>
</html>`;

        return new Response(sourcesHtml, {
          headers: {
            "content-type": "text/html;charset=UTF-8",
            "Cache-Control": "public, max-age=300",
          },
        });
      }

      // プロフィールページの場合
      if (isProfilePage) {
        const profileHtml = `<!DOCTYPE html>
      <html lang="ja">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>管理人プロフィール</title>
        <style>
          ${baseStyle}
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
          .source-note-lead {
            color: #666;
            font-size: 0.92em;
            margin-bottom: 14px;
          }
          .source-note-lead a {
            color: #e67e22;
            text-decoration: none;
          }
          .source-note-lead a:hover {
            text-decoration: underline;
          }
          .source-notes {
            display: flex;
            flex-direction: column;
            gap: 12px;
          }
          .source-note-item {
            padding-left: 12px;
            border-left: 3px solid #f0d5bc;
          }
          .source-note-item h3 {
            margin: 0 0 4px;
            font-size: 1em;
            color: #2c3e50;
          }
          .source-note-item p {
            margin: 0;
            font-size: 0.93em;
            color: #555;
          }
        </style>
        
        <!-- RSS自動検出用 --> 
        <link rel="alternate" type="application/rss+xml" title="ポノス・にゃんこニュースまとめ" href="/feed.xml" />
        
      </head>
      <body>
        <h1>管理人プロフィール</h1>

        <p style="margin-bottom: 24px;">
          <a href="/" style="color: #e67e22; text-decoration: none;">← ニュース一覧に戻る</a>
        </p>

        <div class="profile-card">
          <div class="profile-name">ガノ</div>
          <p>主にツイッターでにゃんこ活動をしています。</p>

            <div class="sns-links">
              <a href="https://x.com/mugitesa" target="_blank" rel="noopener">X</a>
              <a href="https://www.youtube.com/@ガノ-n7c" target="_blank" rel="noopener">YouTube</a>
            </div>

          <div class="profile-section">
            <h2>ニュース提供元の選定理由</h2>
            <p class="source-note-lead">
              バイアスが入るので一覧ページではなくこちらに。
            </p>

            <div class="source-notes">
              <div class="source-note-item">
                <h3>ポノス公式HP</h3>
                <p>当然</p>
              </div>

              <div class="source-note-item">
                <h3>にゃんこポータル</h3>
                <p>当然</p>
              </div>

              <div class="source-note-item">
                <h3>PR TIMES（ポノス株式会社）</h3>
                <p>ポノス公式とにゃんこポータルとほぼ被りそうだけど念のため</p>
              </div>

              <div class="source-note-item">
                <h3>gamebiz</h3>
                <p>ポノスへのインタビュー記事があるのが魅力</p>
              </div>

              <div class="source-note-item">
                <h3>4Gamer.net</h3>
                <p>セルラン記事ににゃんこが載ってると嬉しいので</p>
              </div>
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
        // 重複除去後に10件揃うよう余裕を持って取得
        query = `
          SELECT title, link, date, source
          FROM news
          ORDER BY date DESC, id DESC
          LIMIT 50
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
        const displayItems = isMainPage
          ? deduplicateLatestNews(results, 10)
          : results;

        displayItems.forEach((item) => {
          const baseLabel = SOURCE_LABEL_MAP[item.source] || item.source || "不明";
          const sourceLabel =
            isMainPage && item.hasDuplicates ? `${baseLabel} 他` : baseLabel;

          let isNew = false;
          if (item.date) {
            const itemDate = new Date(item.date);
            const now = new Date();
            const diffDays = (now - itemDate) / (1000 * 60 * 60 * 24);
            isNew = diffDays <= 7 && diffDays >= 0;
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
            <a href="?limit=10" class="${perPage === 10 ? "active" : ""}">10件</a>
            <a href="?limit=30" class="${perPage === 30 ? "active" : ""}">30件</a>
            <a href="?limit=100" class="${perPage === 100 ? "active" : ""}">100件</a>
          </div>
        `;
      }

      // ----- ページネーション -----
      let paginationHtml = "";
      if (!isMainPage && totalPages > 1) {
        const limitParam = `&limit=${perPage}`;
        const pages = [];
        const delta = 2;

        for (let i = 1; i <= totalPages; i++) {
          if (i === 1 || i === totalPages || (i >= page - delta && i <= page + delta)) {
            pages.push(i);
          }
        }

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
          <a href="/" class="${path === "/" ? "active" : ""}">最新</a>
          <a href="/ponosjp" class="${path === "/ponosjp" ? "active" : ""}">ポノス公式</a>
          <a href="/battlecatsclub" class="${path === "/battlecatsclub" ? "active" : ""}">にゃんこポータル</a>
          <a href="/prtimescom" class="${path === "/prtimescom" ? "active" : ""}">PR TIMES</a>
          <a href="/gamebizjp" class="${path === "/gamebizjp" ? "active" : ""}">gamebiz</a>
          <a href="/4gamernet" class="${path === "/4gamernet" ? "active" : ""}">4Gamer</a>
          <a href="/all" class="${path === "/all" ? "active" : ""}">すべて</a>
        </nav>
      `;

      const html = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${pageTitle}</title>
  <style>
    ${baseStyle}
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

   <!-- RSS自動検出用 --> 
   <link rel="alternate" type="application/rss+xml" title="ポノス・にゃんこニュースまとめ" href="/feed.xml" />
  
</head>
<body>
  <h1>${pageTitle}</h1>
  <p>にゃんこ大戦争の非公式ファンサイトです。<br>ポノス公式や各種ニュースサイトを自動でまとめています。</p>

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
// 収集処理
// ==============================
async function collectNews(env) {
  let prCount = 0;
  let ponosjpCount = 0;
  let battlecatsCount = 0;

  // ----- 1. PR TIMES -----
  try {
    const rssUrl = "https://prtimes.com/companyrdf.php?company_id=36495";
    const response = await fetch(rssUrl);
    const xmlText = await response.text();

    const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
    const candidates = [];
    let match;

    while ((match = itemRegex.exec(xmlText)) !== null) {
      const itemContent = match[1];
      const titleMatch = itemContent.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const linkMatch = itemContent.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
      const dateMatch =
        itemContent.match(/<date[^>]*>([\s\S]*?)<\/date>/i) ||
        itemContent.match(/<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i);

      if (titleMatch && linkMatch) {
        const title = titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
        const link = linkMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
        const date = dateMatch ? dateMatch[1].trim().slice(0, 10) : "";

        if (title && link) {
          candidates.push({ title, link, date });
        }
      }
    }

    // 同一フィード内の重複リンクを除外
    const uniqueByLink = new Map();
    for (const item of candidates) {
      if (!uniqueByLink.has(item.link)) {
        uniqueByLink.set(item.link, item);
      }
    }
    const uniqueItems = Array.from(uniqueByLink.values());

    // 既存 link をチャンク単位で一括照合（SQLite のバインド数上限対策）
    const existingLinks = new Set();
    const chunkSize = 50;
    for (let i = 0; i < uniqueItems.length; i += chunkSize) {
      const chunk = uniqueItems.slice(i, i + chunkSize).map((x) => x.link);
      const placeholders = chunk.map(() => "?").join(", ");
      const { results } = await env.DB.prepare(
        `SELECT link FROM news WHERE link IN (${placeholders})`
      )
        .bind(...chunk)
        .all();

      for (const row of results || []) {
        if (row?.link) existingLinks.add(row.link);
      }
    }

    const newItems = uniqueItems.filter((item) => !existingLinks.has(item.link));

    // 新規分のみバッチ INSERT
    for (let i = 0; i < newItems.length; i += chunkSize) {
      const chunk = newItems.slice(i, i + chunkSize);
      const statements = chunk.map((item) =>
        env.DB.prepare(
          `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
        ).bind(item.title, item.link, item.date, "prtimescom")
      );
      const batchResults = await env.DB.batch(statements);
      for (const res of batchResults || []) {
        prCount += res?.meta?.changes ?? 0;
      }
    }
  } catch (e) {
    console.error("PR TIMES fetch error:", e);
  }

  // ----- 2. ポノス公式 HP (ponosjp) -----
  try {
    const rssUrl = "https://www.ponos.jp/feed/";
    const response = await fetch(rssUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-bot/1.0)",
        Accept: "application/rss+xml, application/xml, text/xml, */*",
      },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const xmlText = await response.text();

    const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
    const candidates = [];
    let match;

    while ((match = itemRegex.exec(xmlText)) !== null) {
      const itemContent = match[1];
      const titleMatch = itemContent.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const linkMatch = itemContent.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
      const pubDateMatch = itemContent.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);

      if (titleMatch && linkMatch) {
        const title = titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
        const link = linkMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
        let date = "";
        if (pubDateMatch) {
          const parsed = new Date(pubDateMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim());
          if (!Number.isNaN(parsed.getTime())) {
            date = parsed.toISOString().slice(0, 10);
          }
        }

        if (title && link) {
          candidates.push({ title, link, date });
        }
      }
    }

    // 同一フィード内の重複リンクを除外
    const uniqueByLink = new Map();
    for (const item of candidates) {
      if (!uniqueByLink.has(item.link)) {
        uniqueByLink.set(item.link, item);
      }
    }
    const uniqueItems = Array.from(uniqueByLink.values());

    // 既存 link をチャンク単位で一括照合
    const existingLinks = new Set();
    const chunkSize = 50;
    for (let i = 0; i < uniqueItems.length; i += chunkSize) {
      const chunk = uniqueItems.slice(i, i + chunkSize).map((x) => x.link);
      const placeholders = chunk.map(() => "?").join(", ");
      const { results } = await env.DB.prepare(
        `SELECT link FROM news WHERE link IN (${placeholders})`
      )
        .bind(...chunk)
        .all();

      for (const row of results || []) {
        if (row?.link) existingLinks.add(row.link);
      }
    }

    const newItems = uniqueItems.filter((item) => !existingLinks.has(item.link));

    // 新規分のみバッチ INSERT
    for (let i = 0; i < newItems.length; i += chunkSize) {
      const chunk = newItems.slice(i, i + chunkSize);
      const statements = chunk.map((item) =>
        env.DB.prepare(
          `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
        ).bind(item.title, item.link, item.date, "ponosjp")
      );
      const batchResults = await env.DB.batch(statements);
      for (const res of batchResults || []) {
        ponosjpCount += res?.meta?.changes ?? 0;
      }
    }
  } catch (e) {
    console.error("ponosjp fetch error:", e?.message || e);
  }

  // ----- 3. にゃんこポータル (battlecatsclub) -----
  try {
    const rssUrl = "https://battlecats.club/news/feed/";
    const response = await fetch(rssUrl);
    const xmlText = await response.text();

    const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
    const candidates = [];
    let match;

    while ((match = itemRegex.exec(xmlText)) !== null) {
      const itemContent = match[1];
      const titleMatch = itemContent.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const linkMatch = itemContent.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
      const pubDateMatch = itemContent.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);

      if (titleMatch && linkMatch) {
        const title = titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
        const link = linkMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
        let date = "";
        if (pubDateMatch) {
          const parsed = new Date(pubDateMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim());
          if (!Number.isNaN(parsed.getTime())) {
            date = parsed.toISOString().slice(0, 10);
          }
        }

        if (title && link) {
          candidates.push({ title, link, date });
        }
      }
    }

    // 同一フィード内の重複リンクを除外
    const uniqueByLink = new Map();
    for (const item of candidates) {
      if (!uniqueByLink.has(item.link)) {
        uniqueByLink.set(item.link, item);
      }
    }
    const uniqueItems = Array.from(uniqueByLink.values());

    // 既存 link をチャンク単位で一括照合
    const existingLinks = new Set();
    const chunkSize = 50;
    for (let i = 0; i < uniqueItems.length; i += chunkSize) {
      const chunk = uniqueItems.slice(i, i + chunkSize).map((x) => x.link);
      const placeholders = chunk.map(() => "?").join(", ");
      const { results } = await env.DB.prepare(
        `SELECT link FROM news WHERE link IN (${placeholders})`
      )
        .bind(...chunk)
        .all();

      for (const row of results || []) {
        if (row?.link) existingLinks.add(row.link);
      }
    }

    const newItems = uniqueItems.filter((item) => !existingLinks.has(item.link));

    // 新規分のみバッチ INSERT
    for (let i = 0; i < newItems.length; i += chunkSize) {
      const chunk = newItems.slice(i, i + chunkSize);
      const statements = chunk.map((item) =>
        env.DB.prepare(
          `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
        ).bind(item.title, item.link, item.date, "battlecatsclub")
      );
      const batchResults = await env.DB.batch(statements);
      for (const res of batchResults || []) {
        battlecatsCount += res?.meta?.changes ?? 0;
      }
    }
  } catch (e) {
    console.error("battlecatsclub fetch error:", e);
  }

  // ----- 4. gamebizjp（企業・タグ領域スコープ判定＋一括照合・バッチINSERT） -----
  let gamebizjpCount = 0;
  try {
    const markers = ["/companies/3559", "/news/tag/2097"];
    const gamebizFeedUrl = "https://gamebiz.jp/feed.rss";
    const headers = {
      "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-bot/1.0)",
      Accept: "application/rss+xml, application/xml, text/xml, */*",
    };
  
    const extractScopeHtml = (html) => {
      const scopePatterns = [
        /<div[^>]*class=["'][^"']*article__companies[^"']*["'][^>]*>[\s\S]*?(?:<\/article>|<\/main>|<section|<footer|$)/i,
        /<(?:div|ul|section)[^>]*class=["'][^"']*(?:article__tags|tag-list|tags-list|entry-tags)[^"']*["'][^>]*>[\s\S]*?<\/(?:div|ul|section)>/i,
      ];
  
      const scopes = [];
      for (const pattern of scopePatterns) {
        const m = html.match(pattern);
        if (m?.[0]) scopes.push(m[0]);
      }
  
      // 記事本文エリア内のタグ・企業リンク群も補助的に拾う
      const articleMatch = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
      if (articleMatch?.[1]) {
        const linkMatches = articleMatch[1].match(
          /<a[^>]*href=["'][^"']*(?:\/companies\/\d+|\/news\/tag\/\d+)[^"']*["'][^>]*>[\s\S]*?<\/a>/gi
        );
        if (linkMatches?.length) {
          scopes.push(linkMatches.join(" "));
        }
      }
  
      return scopes.join("\n");
    };
  
    const feedRes = await fetch(gamebizFeedUrl, { headers });
    if (feedRes.ok) {
      const xmlText = await feedRes.text();
      const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
      const candidatesMap = new Map();
      let match;
  
      while ((match = itemRegex.exec(xmlText)) !== null && candidatesMap.size < 20) {
        const itemContent = match[1];
        const titleMatch = itemContent.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const linkMatch = itemContent.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
        const dateMatch =
          itemContent.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) ||
          itemContent.match(/<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i);
  
        if (!titleMatch || !linkMatch) continue;
  
        const title = titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
        const link = linkMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
        if (!title || !link) continue;
  
        let date = "";
        if (dateMatch) {
          const d = new Date(dateMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim());
          if (!Number.isNaN(d.getTime())) {
            date = new Date(d.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
          } else {
            date = dateMatch[1].trim().slice(0, 10);
          }
        }
  
        if (!candidatesMap.has(link)) {
          candidatesMap.set(link, { title, link, date });
        }
      }
  
      const candidates = Array.from(candidatesMap.values());
  
      // 1. 既存 link をチャンク単位で一括照合
      const existingLinks = new Set();
      const chunkSize = 50;
      for (let i = 0; i < candidates.length; i += chunkSize) {
        const chunk = candidates.slice(i, i + chunkSize).map((x) => x.link);
        const placeholders = chunk.map(() => "?").join(", ");
        const { results } = await env.DB.prepare(
          `SELECT link FROM news WHERE link IN (${placeholders})`
        )
          .bind(...chunk)
          .all();
  
        for (const row of results || []) {
          if (row?.link) existingLinks.add(row.link);
        }
      }
  
      const uncheckedItems = candidates.filter((item) => !existingLinks.has(item.link));
  
      // 2. 未登録記事のみ HTML を取得して企業・タグ領域で判定
      const matchedItems = [];
      const fetchConcurrency = 5;
      for (let i = 0; i < uncheckedItems.length; i += fetchConcurrency) {
        const batch = uncheckedItems.slice(i, i + fetchConcurrency);
        const results = await Promise.all(
          batch.map(async (item) => {
            try {
              const articleRes = await fetch(item.link, { headers });
              if (!articleRes.ok) return null;
  
              const html = await articleRes.text();
              const scopeHtml = extractScopeHtml(html);
              // スコープが取れた場合はその範囲のみ、取れなかった場合のみ全文フォールバック
              const targetText = scopeHtml || html;
              if (!markers.some((marker) => targetText.includes(marker))) return null;
  
              const pubMatch = html.match(
                /class=["'][^"']*article__published-at[^"']*["'][^>]*>[\s\S]*?(20\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})/i
              );
              const date = pubMatch
                ? `${pubMatch[1]}-${pubMatch[2].padStart(2, "0")}-${pubMatch[3].padStart(2, "0")}`
                : item.date;
  
              return { title: item.title, link: item.link, date };
            } catch (err) {
              console.error("gamebizjp article fetch error:", item.link, err);
              return null;
            }
          })
        );
  
        for (const row of results) {
          if (row) matchedItems.push(row);
        }
      }
  
      // 3. 該当記事のみバッチ INSERT
      for (let i = 0; i < matchedItems.length; i += chunkSize) {
        const chunk = matchedItems.slice(i, i + chunkSize);
        const statements = chunk.map((item) =>
          env.DB.prepare(
            `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
          ).bind(item.title, item.link, item.date, "gamebizjp")
        );
        const batchResults = await env.DB.batch(statements);
        for (const res of batchResults || []) {
          gamebizjpCount += res?.meta?.changes ?? 0;
        }
      }
    }
  } catch (e) {
    console.error("gamebizjp fetch error:", e);
  }

  // ----- 5. 4Gamer.net (4gamernet) -----
  let fourGamerCount = 0;
  try {
    const rssUrls = [
      "https://www.4gamer.net/games/193/G019360/contents.xml",
      "https://www.4gamer.net/games/202/G020293/contents.xml",
    ];

    const candidatesMap = new Map();
    const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;

    for (const rssUrl of rssUrls) {
      const response = await fetch(rssUrl);
      if (!response.ok) continue;
      const xmlText = await response.text();

      let match;
      while ((match = itemRegex.exec(xmlText)) !== null) {
        const itemTag = match[0];
        const itemContent = match[1];

        const aboutMatch = itemTag.match(/\srdf:about=["']([^"']+)["']/i);
        const titleMatch = itemContent.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const linkMatch = itemContent.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
        const dateMatch =
          itemContent.match(/<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i) ||
          itemContent.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);

        const title = titleMatch
          ? titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim()
          : "";
        const rawLink = (
          (linkMatch && linkMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim()) ||
          (aboutMatch && aboutMatch[1].trim()) ||
          ""
        );
        if (!title || !rawLink) continue;

        let link = "";
        try {
          const parsed = new URL(rawLink, rssUrl);
          if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
          if (parsed.hostname === "www.4gamer.net" && parsed.pathname === "/") continue;
          link = parsed.toString();
        } catch {
          continue;
        }

        let date = "";
        if (dateMatch) {
          const rawDate = dateMatch[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
          const isoMatch = rawDate.match(/^(\d{4}-\d{2}-\d{2})/);
          if (isoMatch) {
            date = isoMatch[1];
          } else {
            const parsed = new Date(rawDate);
            if (!Number.isNaN(parsed.getTime())) {
              date = new Date(parsed.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
            }
          }
        }

        if (!candidatesMap.has(link)) {
          candidatesMap.set(link, { title, link, date });
        }
      }
    }

    const uniqueItems = Array.from(candidatesMap.values());

    // 既存 link をチャンク単位で一括照合
    const existingLinks = new Set();
    const chunkSize = 50;
    for (let i = 0; i < uniqueItems.length; i += chunkSize) {
      const chunk = uniqueItems.slice(i, i + chunkSize).map((x) => x.link);
      const placeholders = chunk.map(() => "?").join(", ");
      const { results } = await env.DB.prepare(
        `SELECT link FROM news WHERE link IN (${placeholders})`
      )
        .bind(...chunk)
        .all();

      for (const row of results || []) {
        if (row?.link) existingLinks.add(row.link);
      }
    }

    const newItems = uniqueItems.filter((item) => !existingLinks.has(item.link));

    // 新規分のみバッチ INSERT
    for (let i = 0; i < newItems.length; i += chunkSize) {
      const chunk = newItems.slice(i, i + chunkSize);
      const statements = chunk.map((item) =>
        env.DB.prepare(
          `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
        ).bind(item.title, item.link, item.date, "4gamernet")
      );
      const batchResults = await env.DB.batch(statements);
      for (const res of batchResults || []) {
        fourGamerCount += res?.meta?.changes ?? 0;
      }
    }
  } catch (e) {
    console.error("4gamernet fetch error:", e);
  }
  
  console.log(`Collected: PR TIMES=${prCount}, ponosjp=${ponosjpCount}, battlecatsclub=${battlecatsCount}, gamebizjp=${gamebizjpCount}, 4gamernet=${fourGamerCount}`);
}
