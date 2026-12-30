// ============================================================================
// nyanko-news (Cloudflare Workers + D1 単一ファイル構成)
// - HTTPルーティング: トップ(/), ソース別フィルタ, 一覧(/all), 提供元, プロフィール, RSS(/feed.xml)
// - 検証用エンドポイント: POST /__dev/ingest (staging環境かつSYNC_TOKEN一致時のみ)
// - 定期実行: scheduled() -> collectNews() で DATA_SOURCES を巡回し D1(news / ingest_runs) へ保存
// ============================================================================

// ===== ニュース提供元マスタ（新規追加時はここを起点にする） =====
// - priority: 重複排除時の優先度（小さいほど優先、未指定は末尾）
// - shortName: 記事カードやRSSカテゴリに出す短縮名
// - navLabel: ヘッダーナビ用ラベル（未指定時は shortName / name）
// - reason: プロフィールページに掲載する選定理由
// - ingestOptions: runSourceIngest に渡す追加オプション（例: gamebizjp の二重照合スキップ）
const DATA_SOURCES = [
  {
    key: "battlecatsclub",
    priority: 1,
    name: "にゃんこポータル",
    shortName: "にゃんこポータル",
    navLabel: "にゃんこポータル",
    url: "https://battlecats.club/news/",
    description: "にゃんこ大戦争公式サイト「にゃんこポータル」のニュース一覧を取得しています。",
    reason: "当然",
    filterPath: "/battlecatsclub",
  },
  {
    key: "ponosjp",
    priority: 2,
    name: "ポノス公式HP",
    shortName: "ポノス公式HP",
    navLabel: "ポノス公式",
    url: "https://www.ponos.jp/news/",
    description: "ポノス株式会社（にゃんこ大戦争の運営）公式サイトのニュース一覧を取得しています。",
    reason: "当然",
    filterPath: "/ponosjp",
  },
  {
    key: "prtimescom",
    priority: 3,
    name: "PR TIMES（ポノス株式会社）",
    shortName: "PR TIMES",
    navLabel: "PR TIMES",
    url: "https://prtimes.com/main/html/searchrlp/company_id/36495",
    description: "プレスリリース配信サービス「PR TIMES」に配信されたポノス株式会社の公式リリースを取得しています。",
    reason: "ポノス公式とにゃんこポータルとほぼ被りそうだけど念のため",
    filterPath: "/prtimescom",
  },
  {
    key: "gamebizjp",
    priority: 4,
    name: "gamebiz",
    shortName: "gamebiz",
    navLabel: "gamebiz",
    url: "https://gamebiz.jp/news/company/3559",
    description: "ゲーム業界メディア「gamebiz」のにゃんこ大戦争・ポノス関連の記事を取得しています。",
    reason: "ポノスへのインタビュー記事があるのが魅力",
    filterPath: "/gamebizjp",
    ingestOptions: { skipExistingCheck: true },
  },
  {
    key: "4gamernet",
    priority: 5,
    name: "4Gamer.net",
    shortName: "4Gamer.net",
    navLabel: "4Gamer",
    url: "https://www.4gamer.net/games/193/G019360/",
    description: "総合ゲーム情報サイト「4Gamer.net」のにゃんこ大戦争関連の記事を取得しています。",
    reason: "セルラン記事ににゃんこが載ってると嬉しいので",
    filterPath: "/4gamernet",
  },
];

const SOURCE_META_MAP = Object.fromEntries(DATA_SOURCES.map((s) => [s.key, s]));

const SOURCE_LABEL_MAP = Object.fromEntries(
  DATA_SOURCES.map((s) => [s.key, s.shortName || s.name])
);

const SOURCE_FILTER_BY_PATH = Object.fromEntries(
  DATA_SOURCES.filter((s) => s.filterPath).map((s) => [s.filterPath, s.key])
);

const DEFAULT_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-bot/1.0)",
  Accept: "application/rss+xml, application/xml, text/xml, */*",
};

function getSourcePriority(source) {
  const priority = SOURCE_META_MAP[source]?.priority;
  return typeof priority === "number" ? priority : Number.MAX_SAFE_INTEGER;
}

function buildQuery({ page = 1, limit = 10 }) {
  const params = new URLSearchParams();
  if (page > 1) params.set("page", String(page));
  if (limit !== 10) params.set("limit", String(limit));
  const query = params.toString();
  return query ? `?${query}` : "";
}

function normalizeTitle(title = "") {
  return title
    .normalize("NFKC")
    .replace(/[（(【\[〔〈《「『][^）)】\]〕〉》」』]*[）)】\]〕〉》」』]/g, " ")
    .replace(/[!"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~、。・「」『』【】〔〕〈〉《》〜～！？…・]+$/g, "")
    .replace(/\s+/g, "")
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

function escapeXml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildRssXml(items, options) {
  const { title, link, description, feedUrl } = options;

  const itemsXml = (items || [])
    .map((item) => {
      const pubDate = item.date
        ? new Date(`${item.date}T00:00:00+09:00`).toUTCString()
        : "";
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
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;

      if (path === "/__dev/ingest" && request.method === "POST") {
        if (env.ENVIRONMENT === "production" || !env.SYNC_TOKEN) {
          return new Response("Not found", { status: 404 });
        }

        const token = request.headers.get("x-sync-token");
        if (!token || token !== env.SYNC_TOKEN) {
          return new Response("Unauthorized", { status: 401 });
        }

        ctx.waitUntil(collectNews(env, "manual"));
        return new Response("Queued", { status: 202 });
      }

      const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));

      const allowedLimits = [10, 30, 100];
      let perPage = parseInt(url.searchParams.get("limit") || "10", 10);
      if (!allowedLimits.includes(perPage)) {
        perPage = 10;
      }
      const offset = (page - 1) * perPage;

      if (path === "/favicon.ico") {
        return new Response(null, {
          status: 204,
          headers: { "Cache-Control": "public, max-age=86400" },
        });
      }

      if (path === "/feed.xml") {
        const { results } = await env.DB.prepare(
          `SELECT title, link, date, source FROM news ORDER BY date DESC, id DESC LIMIT 50`
        ).all();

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
            "content-type": "application/rss+xml; charset=UTF-8",
            "cache-control": "public, max-age=300",
          },
        });
      }

      let sourceFilter = null;
      let pageTitle = "ポノス・にゃんこニュースまとめ";
      let isMainPage = false;
      let isProfilePage = false;
      let isSourcesPage = false;

      if (path === "/" || path === "") {
        isMainPage = true;
      } else if (path === "/all") {
        sourceFilter = null;
      } else if (Object.prototype.hasOwnProperty.call(SOURCE_FILTER_BY_PATH, path)) {
        sourceFilter = SOURCE_FILTER_BY_PATH[path];
      } else if (path === "/sources") {
        isSourcesPage = true;
        pageTitle = "ニュース提供元一覧";
      } else if (path === "/profile") {
        isProfilePage = true;
        pageTitle = "管理人プロフィール";
      } else {
        return new Response("ページが見つかりません", { status: 404 });
      }

      const footerHtml = `
        <div class="footer">
          <a href="/sources">ニュース提供元一覧</a> ·
          <a href="/profile">管理人プロフィール</a>
          <br><a href="/feed.xml">RSSフィード</a>
        </div>
      `;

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

      if (isProfilePage) {
        const sourceNotesHtml = DATA_SOURCES.map(
          (src) => `
              <div class="source-note-item">
                <h3>${src.name}</h3>
                <p>${src.reason || ""}</p>
              </div>
            `
        ).join("");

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
              ${sourceNotesHtml}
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

      let query, countQuery, binds = [], countBinds = [];

      if (isMainPage) {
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

      let total = 0;
      let totalPages = 1;
      if (!isMainPage) {
        const countResult = await env.DB.prepare(countQuery).bind(...countBinds).first();
        total = countResult?.total || 0;
        totalPages = Math.ceil(total / perPage) || 1;
      }

      const nowJstMs = Date.now() + 9 * 60 * 60 * 1000;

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
            const itemJstMs = new Date(`${item.date}T00:00:00+09:00`).getTime();
            if (!Number.isNaN(itemJstMs)) {
              const diffDays = (nowJstMs - itemJstMs) / (1000 * 60 * 60 * 24);
              isNew = diffDays <= 7 && diffDays >= 0;
            }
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

      let moreButtonHtml = "";
      if (isMainPage) {
        moreButtonHtml = `
          <div class="more-button">
            <a href="/all">もっと見る</a>
          </div>
        `;
      }

      let limitButtonsHtml = "";
      if (!isMainPage) {
        limitButtonsHtml = `
          <div class="limit-buttons">
            表示件数：
            <a href="${buildQuery({ page: 1, limit: 10 })}" class="${perPage === 10 ? "active" : ""}">10件</a>
            <a href="${buildQuery({ page: 1, limit: 30 })}" class="${perPage === 30 ? "active" : ""}">30件</a>
            <a href="${buildQuery({ page: 1, limit: 100 })}" class="${perPage === 100 ? "active" : ""}">100件</a>
          </div>
        `;
      }

      let paginationHtml = "";
      if (!isMainPage && totalPages > 1) {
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
            paginationLinks += `<a href="${buildQuery({ page: p, limit: perPage })}">${p}</a>`;
          }
          prevPage = p;
        });

        paginationHtml = `
          <div class="pagination">
            ${page > 1 ? `<a href="${buildQuery({ page: 1, limit: perPage })}">最初へ</a>` : `<span class="disabled">最初へ</span>`}
            ${page > 1 ? `<a href="${buildQuery({ page: page - 1, limit: perPage })}">← 前へ</a>` : `<span class="disabled">← 前へ</span>`}
            <div class="page-numbers">
              ${paginationLinks}
            </div>
            ${page < totalPages ? `<a href="${buildQuery({ page: page + 1, limit: perPage })}">次へ →</a>` : `<span class="disabled">次へ →</span>`}
            ${page < totalPages ? `<a href="${buildQuery({ page: totalPages, limit: perPage })}">最後へ</a>` : `<span class="disabled">最後へ</span>`}
          </div>
        `;
      }

      const sourceNavLinks = DATA_SOURCES.filter((s) => s.filterPath)
        .map(
          (src) =>
            `<a href="${src.filterPath}" class="${path === src.filterPath ? "active" : ""}">${src.navLabel || src.shortName || src.name}</a>`
        )
        .join("\n          ");

      const navHtml = `
        <nav class="nav">
          <a href="/" class="${path === "/" ? "active" : ""}">最新</a>
          ${sourceNavLinks}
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

  async scheduled(event, env, ctx) {
    void event;
    ctx.waitUntil(collectNews(env, "scheduled"));
  },
};

// ============================================================================
// 収集処理（共通ヘルパー群）
// ============================================================================

// XML の CDATA ラッパー（<![CDATA[ ... ]]>）を取り除いて前後空白を削る
function stripCdata(text = "") {
  return text.replace(/<!\[CDATA\[|\]\]>/g, "").trim();
}

// 方針: 日付のみ（YYYY-MM-DD）はJST日付としてそのまま扱い、
// タイムゾーン付きや日時文字列は JST(+9h) へ変換する。
function toJstDateString(rawDate = "") {
  const cleaned = stripCdata(rawDate);
  if (!cleaned) return "";

  // タイムゾーン指定がない YYYY-MM-DD はそのまま返す
  const isoMatch = cleaned.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch && !cleaned.includes("T") && !cleaned.includes("+") && !cleaned.endsWith("Z")) {
    return isoMatch[1];
  }

  // 有効な日時文字列なら +9時間して JST の日付部分を切り出す
  const parsed = new Date(cleaned);
  if (!Number.isNaN(parsed.getTime())) {
    return new Date(parsed.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }
  return cleaned.slice(0, 10);
}

// 指定ミリ秒だけ待機する
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 429 や 5xx 系をリトライしつつテキストを取得する
// XML 宣言の encoding（例: EUC-JP / Shift_JIS）があれば ArrayBuffer から再デコードする
async function fetchTextWithCheck(
  url,
  headers = DEFAULT_HEADERS,
  { retries = 2, baseDelayMs = 400 } = {}
) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, { headers });
      if (response.ok) {
        const buffer = await response.arrayBuffer();
        const asciiHead = new TextDecoder("ascii", { fatal: false }).decode(buffer.slice(0, 256));
        const encMatch = asciiHead.match(/encoding=["']([^"']+)["']/i);
        const encoding = encMatch?.[1]?.trim();

        if (encoding && !/^utf-?8$/i.test(encoding)) {
          try {
            return new TextDecoder(encoding).decode(buffer);
          } catch {
            // 未対応エンコーディングなら UTF-8 へフォールバック
          }
        }
        return new TextDecoder("utf-8").decode(buffer);
      }
      const isRetryable = response.status === 429 || response.status >= 500;
      const err = new Error(`HTTP ${response.status}`);
      if (!isRetryable || attempt === retries) {
        throw err;
      }
      lastError = err;
    } catch (err) {
      lastError = err;
      if (attempt === retries) {
        throw err;
      }
    }
    await sleep(baseDelayMs * (attempt + 1));
  }
  throw lastError;
}

// RSS / RDF の <item> 群からタイトル・URL・日付を抽出する
function parseRssOrRdfItems(
  xmlText,
  baseUrl,
  { allowRdfAbout = false, excludeRoot4Gamer = false, debugLabel = "" } = {}
) {
  const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
  const candidates = [];
  let match;
  let idx = 0;

  while ((match = itemRegex.exec(xmlText)) !== null) {
    idx += 1;
    const itemTag = match[0];
    const itemContent = match[1];

    const aboutMatch = allowRdfAbout ? itemTag.match(/\srdf:about=["']([^"']+)["']/i) : null;
    const titleMatch = itemContent.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = itemContent.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const dateMatch =
      itemContent.match(/<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i) ||
      itemContent.match(/<date[^>]*>([\s\S]*?)<\/date>/i) ||
      itemContent.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i);

    const title = titleMatch ? stripCdata(titleMatch[1]) : "";
    const rawLink =
      (linkMatch && stripCdata(linkMatch[1])) ||
      (aboutMatch && aboutMatch[1].trim()) ||
      "";

    if (!title || !rawLink) {
      if (debugLabel) {
        console.log(
          `${debugLabel} skip#${idx} reason=empty titleLen=${title.length} rawLink=${JSON.stringify(rawLink)}`
        );
      }
      continue;
    }

    let link = "";
    try {
      const parsed = new URL(rawLink, baseUrl);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        if (debugLabel) {
          console.log(`${debugLabel} skip#${idx} reason=protocol rawLink=${JSON.stringify(rawLink)}`);
        }
        continue;
      }
      if (excludeRoot4Gamer && parsed.hostname === "www.4gamer.net" && parsed.pathname === "/") {
        if (debugLabel) {
          console.log(`${debugLabel} skip#${idx} reason=root4gamer link=${parsed.toString()}`);
        }
        continue;
      }
      link = parsed.toString();
    } catch (err) {
      if (debugLabel) {
        console.log(
          `${debugLabel} skip#${idx} reason=url_error rawLink=${JSON.stringify(rawLink)} err=${err?.message || err}`
        );
      }
      continue;
    }

    const date = dateMatch ? toJstDateString(dateMatch[1]) : "";
    candidates.push({ title, link, date });
  }

  return candidates;
}

// D1 の news テーブルに既に存在する link をチャンク単位で照会する
async function findExistingLinks(env, links, chunkSize = 50) {
  const existing = new Set();
  const uniqueLinks = Array.from(new Set((links || []).filter(Boolean)));

  for (let i = 0; i < uniqueLinks.length; i += chunkSize) {
    const chunk = uniqueLinks.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    const { results } = await env.DB.prepare(
      `SELECT link FROM news WHERE link IN (${placeholders})`
    )
      .bind(...chunk)
      .all();

    for (const row of results || []) {
      if (row?.link) existing.add(row.link);
    }
  }
  return existing;
}

// 重複を除いた記事を D1 にバッチ INSERT（INSERT OR IGNORE）する
async function insertNewsBatch(env, source, items, { chunkSize = 50, skipExistingCheck = false } = {}) {
  // 同一バッチ内のリンク重複を排除
  const uniqueByLink = new Map();
  for (const item of items || []) {
    if (item?.link && !uniqueByLink.has(item.link)) {
      uniqueByLink.set(item.link, item);
    }
  }
  const uniqueItems = Array.from(uniqueByLink.values());
  if (uniqueItems.length === 0) return { fetchedCount: 0, insertedCount: 0 };

  // 必要に応じて DB 既存リンクと突き合わせ
  let newItems = uniqueItems;
  if (!skipExistingCheck) {
    const existingLinks = await findExistingLinks(
      env,
      uniqueItems.map((x) => x.link),
      chunkSize
    );
    newItems = uniqueItems.filter((item) => !existingLinks.has(item.link));
  }

  // バッチ実行して実際の挿入件数を集計
  let insertedCount = 0;
  for (let i = 0; i < newItems.length; i += chunkSize) {
    const chunk = newItems.slice(i, i + chunkSize);
    const statements = chunk.map((item) =>
      env.DB.prepare(
        `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
      ).bind(item.title, item.link, item.date, source)
    );
    const batchResults = await env.DB.batch(statements);
    for (const res of batchResults || []) {
      insertedCount += res?.meta?.changes ?? 0;
    }
  }

  return { fetchedCount: uniqueItems.length, insertedCount };
}

// 収集実行の履歴を ingest_runs テーブルへ記録する
async function recordIngestRun(env, entry) {
  if (!env?.DB) return;
  try {
    await env.DB.prepare(
      `INSERT INTO ingest_runs
        (run_at, trigger_type, source, fetched_count, inserted_count, status, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        entry.runAt,
        entry.triggerType,
        entry.source,
        entry.fetchedCount,
        entry.insertedCount,
        entry.status,
        entry.errorMessage
      )
      .run();
  } catch (err) {
    console.error("ingest_runs log error:", err?.message || err);
  }
}

// 1ソース分の取得・保存・ログ記録をまとめて実行する
async function runSourceIngest(env, runAt, triggerType, sourceKey, loader, insertOptions = {}) {
  try {
    const items = await loader();
    const { fetchedCount, insertedCount } = await insertNewsBatch(env, sourceKey, items, insertOptions);
    await recordIngestRun(env, {
      runAt,
      triggerType,
      source: sourceKey,
      fetchedCount,
      insertedCount,
      status: "ok",
      errorMessage: null,
    });
    return insertedCount;
  } catch (err) {
    const message = String(err?.message || err);
    console.error(`${sourceKey} fetch error:`, message);
    await recordIngestRun(env, {
      runAt,
      triggerType,
      source: sourceKey,
      fetchedCount: 0,
      insertedCount: 0,
      status: "error",
      errorMessage: message.slice(0, 500),
    });
    return 0;
  }
}

// gamebiz 記事HTMLから企業・タグ判定用のスコープ部分を抽出する
function extractGamebizScopeHtml(html) {
  const scopePatterns = [
    /<div[^>]*class=["'][^"']*article__companies[^"']*["'][^>]*>[\s\S]*?(?:<\/article>|<\/main>|<section|<footer|$)/i,
    /<(?:div|ul|section)[^>]*class=["'][^"']*(?:article__tags|tag-list|tags-list|entry-tags)[^"']*["'][^>]*>[\s\S]*?<\/(?:div|ul|section)>/i,
  ];

  const scopes = [];
  for (const pattern of scopePatterns) {
    const m = html.match(pattern);
    if (m?.[0]) scopes.push(m[0]);
  }

  // 本文内の企業・タグリンクも補助的に抽出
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
}

// データソース別の取得ローダー定義
const INGEST_LOADERS = {
  // PR TIMES（ポノス company_id=36495）
  prtimescom: async () => {
    const xmlText = await fetchTextWithCheck("https://prtimes.com/companyrdf.php?company_id=36495");
    return parseRssOrRdfItems(xmlText, "https://prtimes.com/", { allowRdfAbout: true });
  },

  // ポノス公式フィード
  ponosjp: async () => {
    const xmlText = await fetchTextWithCheck("https://www.ponos.jp/feed/");
    return parseRssOrRdfItems(xmlText, "https://www.ponos.jp/");
  },

  // にゃんこポータル
  battlecatsclub: async () => {
    const xmlText = await fetchTextWithCheck("https://battlecats.club/news/feed/");
    return parseRssOrRdfItems(xmlText, "https://battlecats.club/");
  },

  // gamebiz（フィード最新20件から未登録記事のHTMLを確認し、対象マーカー一致分のみ採用）
  gamebizjp: async (env) => {
    const markers = ["/companies/3559", "/news/tag/2097"];
    const xmlText = await fetchTextWithCheck("https://gamebiz.jp/feed.rss");
    const candidates = parseRssOrRdfItems(xmlText, "https://gamebiz.jp/").slice(0, 20);

    const uniqueByLink = new Map();
    for (const item of candidates) {
      if (!uniqueByLink.has(item.link)) uniqueByLink.set(item.link, item);
    }
    const uniqueCandidates = Array.from(uniqueByLink.values());

    const existingLinks = await findExistingLinks(
      env,
      uniqueCandidates.map((x) => x.link)
    );
    const uncheckedItems = uniqueCandidates.filter((item) => !existingLinks.has(item.link));

    const matchedItems = [];
    const fetchConcurrency = 5;
    for (let i = 0; i < uncheckedItems.length; i += fetchConcurrency) {
      const batch = uncheckedItems.slice(i, i + fetchConcurrency);
      const results = await Promise.all(
        batch.map(async (item) => {
          try {
            const html = await fetchTextWithCheck(item.link, DEFAULT_HEADERS, { retries: 1 });
            const scopeHtml = extractGamebizScopeHtml(html);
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
            console.error("gamebizjp article fetch error:", item.link, err?.message || err);
            return null;
          }
        })
      );

      for (const row of results) {
        if (row) matchedItems.push(row);
      }
    }

    return matchedItems;
  },
};

// =========================================================================
// ★ 4Gamer RSS 分離ローダー（G019360 / G020293 を個別に runSourceIngest）
// =========================================================================
const FOURGAMER_FEEDS = [
  {
    label: "4gamernet:G019360",
    url: "https://www.4gamer.net/games/193/G019360/contents.xml", // iPhone/iPad G019360
  },
  {
    label: "4gamernet:G020293",
    url: "https://www.4gamer.net/games/202/G020293/contents.xml", // Android G020293
  },
];

async function collectFourGamerFeeds(env, runAt, triggerType, insertOptions = {}) {
  let totalInserted = 0;

  for (const feed of FOURGAMER_FEEDS) {
    const inserted = await runSourceIngest(
      env,
      runAt,
      triggerType,
      "4gamernet",
      async () => {
        const xmlText = await fetchTextWithCheck(feed.url);
        const rawItemCount = (xmlText.match(/<item\b/gi) || []).length;
        const xmlHas18016 = xmlText.includes("20261118016");
        const items = parseRssOrRdfItems(xmlText, feed.url, {
          allowRdfAbout: true,
          excludeRoot4Gamer: true,
          debugLabel: feed.label,
        });
        const has18016 = items.some((x) => x.link.includes("20261118016"));
        console.log(
          `${feed.label} rawItems=${rawItemCount} xmlHas18016=${xmlHas18016} parsed=${items.length} has18016=${has18016}`
        );
        
        // ここから追加：元XMLの /games/ リンクと items の差分を出す
        const rawLinks = [...xmlText.matchAll(/<item\b[\s\S]*?<link>([\s\S]*?)<\/link>/gi)].map(
          (m) => m[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim()
        );
        const parsedLinks = new Set(items.map((x) => x.link));
        const droppedLinks = rawLinks.filter((u) => u.includes("/games/") && !parsedLinks.has(u));
        if (droppedLinks.length > 0) {
          console.log(`${feed.label} droppedLinks=${JSON.stringify(droppedLinks)}`);
        }
        
        return items;
      },
      insertOptions
    );
    totalInserted += inserted;
  }

  return totalInserted;
}

// 全 DATA_SOURCES を順番に収集し、サマリーログを出力する
async function collectNews(env, triggerType = "scheduled") {
  const runAt = new Date().toISOString();
  const counts = {};

  for (const src of DATA_SOURCES) {
    if (src.key === "4gamernet") {
      counts[src.key] = await collectFourGamerFeeds(
        env,
        runAt,
        triggerType,
        src.ingestOptions || {}
      );
      continue;
    }

    const loader = INGEST_LOADERS[src.key];
    if (!loader) continue;
    counts[src.key] = await runSourceIngest(
      env,
      runAt,
      triggerType,
      src.key,
      () => loader(env),
      src.ingestOptions || {}
    );
  }

  const summary = DATA_SOURCES.map((src) => `${src.shortName || src.key}=${counts[src.key] ?? 0}`).join(", ");
  console.log(`Collected: ${summary}`);
}
