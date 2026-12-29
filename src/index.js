// ============================================================================
// nyanko-news (Cloudflare Workers + D1 単一ファイル構成)
// - HTTPルーティング: トップ(/), ソース別フィルタ, 一覧(/all), 提供元, プロフィール, RSS(/feed.xml)
// - 検証用エンドポイント: POST /__dev/ingest (staging環境かつSYNC_TOKEN一致時のみ)
// - 定期実行: scheduled() -> collectNews() で5ソースを巡回し D1(news / ingest_runs) へ保存
// ============================================================================

// ===== ニュース提供元マスタ（新規追加時はここを起点にする） =====
// - name: 提供元一覧ページなどに表示する正式名称
// - shortName: 記事カードやRSSのカテゴリに出す短縮名（置換処理を避けるため明示）
// - navLabel: ヘッダーナビ用の短いラベル（未指定時は shortName / name にフォールバック）
// - filterPath: ソース別フィルタのURLパス（SOURCE_FILTER_BY_PATH とナビ生成に連動）
const DATA_SOURCES = [
  {
    key: "ponosjp",
    name: "ポノス公式HP",
    shortName: "ポノス公式HP",
    navLabel: "ポノス公式",
    url: "https://www.ponos.jp/news/",
    description: "ポノス株式会社（にゃんこ大戦争の運営）公式サイトのニュース一覧を取得しています。",
    filterPath: "/ponosjp",
  },
  {
    key: "battlecatsclub",
    name: "にゃんこポータル",
    shortName: "にゃんこポータル",
    navLabel: "にゃんこポータル",
    url: "https://battlecats.club/news/",
    description: "にゃんこ大戦争公式サイト「にゃんこポータル」のニュース一覧を取得しています。",
    filterPath: "/battlecatsclub",
  },
  {
    key: "prtimescom",
    name: "PR TIMES（ポノス株式会社）",
    shortName: "PR TIMES",
    navLabel: "PR TIMES",
    url: "https://prtimes.com/main/html/searchrlp/company_id/36495",
    description: "プレスリリース配信サービス「PR TIMES」に配信されたポノス株式会社の公式リリースを取得しています。",
    filterPath: "/prtimescom",
  },
  {
    key: "gamebizjp",
    name: "gamebiz",
    shortName: "gamebiz",
    navLabel: "gamebiz",
    url: "https://gamebiz.jp/news/company/3559",
    description: "ゲーム業界メディア「gamebiz」のにゃんこ大戦争・ポノス関連の記事を取得しています。",
    filterPath: "/gamebizjp",
  },
  {
    key: "4gamernet",
    name: "4Gamer.net",
    shortName: "4Gamer.net",
    navLabel: "4Gamer",
    url: "https://www.4gamer.net/games/193/G019360/",
    description: "総合ゲーム情報サイト「4Gamer.net」のにゃんこ大戦争関連の記事を取得しています。",
    filterPath: "/4gamernet",
  },
];

// DBの source キー -> 表示ラベルの逆引きマップ
const SOURCE_LABEL_MAP = Object.fromEntries(
  DATA_SOURCES.map((s) => [s.key, s.shortName || s.name])
);

// リクエストパス -> DBの source キーのルーティングマップ
const SOURCE_FILTER_BY_PATH = Object.fromEntries(
  DATA_SOURCES.filter((s) => s.filterPath).map((s) => [s.filterPath, s.key])
);

// ===== 表示優先度（先頭ほど優先：同一タイトルとみなされた場合に残す） =====
const SOURCE_PRIORITY = [
  "battlecatsclub", // にゃんこポータル
  "ponosjp",        // ポノス公式HP
  "prtimescom",     // PR TIMES
  "gamebizjp",      // gamebiz
  "4gamernet",      // 4Gamer.net
];

// フィード取得時の共通ヘッダー（Botブロック回避のため最低限のUAとXML系Acceptを指定）
const DEFAULT_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-bot/1.0)",
  Accept: "application/rss+xml, application/xml, text/xml, */*",
};

/**
 * ソースの優先度インデックスを返す。未定義キーは末尾へ回す。
 */
function getSourcePriority(source) {
  const idx = SOURCE_PRIORITY.indexOf(source);
  return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
}

/**
 * タイトル表記ゆれを吸収して重複判定キーを作る。
 * 括弧書き注釈・末尾記号・空白を落とし、NFKC正規化＋小文字化する。
 */
function normalizeTitle(title = "") {
  return title
    .normalize("NFKC")
    .replace(/[（(【\[〔〈《「『][^）)】\]〕〉》」』]*[）)】\]〕〉》」』]/g, " ")
    .replace(/[!"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~、。・「」『』【】〔〕〈〉《》〜～！？…・]+$/g, "")
    .replace(/\s+/g, "")
    .trim()
    .toLowerCase();
}

/**
 * 直近ニュース配列から正規化タイトル単位で重複をまとめ、上位 limit 件を返す。
 * 複数ソースに跨る場合は primary 側に hasDuplicates: true を付与する。
 */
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
    // 優先度順 -> 同優先度なら日付降順で代表記事を決定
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

// XML要素テキスト・属性用の最低限エスケープ
function escapeXml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * RSS 2.0 XML文字列を組み立てる。
 */
function buildRssXml(items, options) {
  const { title, link, description, feedUrl } = options;

  const itemsXml = (items || [])
    .map((item) => {
      // DBの date は YYYY-MM-DD 想定。UTC 00:00:00 として RFC 2822 形式へ変換
      const pubDate = item.date
        ? new Date(`${item.date}T00:00:00Z`).toUTCString()
        : "";
      const baseLabel = SOURCE_LABEL_MAP[item.source] || item.source || "";
      const sourceLabel = item.hasDuplicates ? `${baseLabel} 他` : baseLabel;

      return `
    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.link)}</link>
      <guid isPermaLink="true">${escapeXml(item.link)}</guid>
      ${pubDate ? `<pubDate>${pubDate}</pubDate>` : ""} ${sourceLabel ? `<category>${escapeXml(sourceLabel)}</category>` : ""}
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

      // ===== staging専用：手動取り込みトリガー =====
      // 本番誤爆を防ぐため ENVIRONMENT === "production" または SYNC_TOKEN 未設定時は 404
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

      // ページネーションパラメータ（不正値・未指定は安全側へフォールバック）
      const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));

      const allowedLimits = [10, 30, 100];
      let perPage = parseInt(url.searchParams.get("limit") || "10", 10);
      if (!allowedLimits.includes(perPage)) {
        perPage = 10;
      }
      const offset = (page - 1) * perPage;

      // ブラウザの favicon 要求で 404 ログが増えないよう 204 を返す
      if (path === "/favicon.ico") {
        return new Response(null, {
          status: 204,
          headers: { "Cache-Control": "public, max-age=86400" },
        });
      }

      // RSS配信エンドポイント（直近50件から重複除外して15件掲載）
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

      // ===== ページ種別・ソースフィルタの解決 =====
      let sourceFilter = null;
      let pageTitle = "ポノス・にゃんこニュースまとめ";
      let isMainPage = false;
      let isProfilePage = false;
      let isSourcesPage = false;

      if (path === "/" || path === "") {
        isMainPage = true;
        sourceFilter = null;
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

      // 共通フッター・共通スタイル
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

      // ===== 提供元一覧ページ =====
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

      // ===== 管理人プロフィールページ =====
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

      // ===== ニュース一覧クエリ組み立て =====
      // トップ(/)は重複除去後に10件へ絞るため、余裕を持って50件取得する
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

      // 記事カードHTML生成
      let newsHtml = "";
      if (!results || results.length === 0) {
        newsHtml = "<p>ニュースを取得できませんでした。</p>";
      } else {
        const displayItems = isMainPage
          ? deduplicateLatestNews(results, 10)
          : results;
