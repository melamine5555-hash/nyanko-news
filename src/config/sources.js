import { fetchGamebizItems } from "../ingest/gamebiz.js";

const FOUR_GAMER_ROOTS = new Set([
  "https://www.4gamer.net",
  "https://www.4gamer.net/",
]);

export const DATA_SOURCES = [
  {
    key: "prtimesjp",
    name: "PR TIMES（ポノス株式会社）",
    label: "PR TIMES",
    description:
      "プレスリリース配信サービス「PR TIMES」に配信されたポノス株式会社の公式リリースを取得しています。",
    filterPath: "/prtimesjp",
    mode: "rss",
    urls: ["https://prtimes.jp/companyrdf.php?company_id=36495"],
  },
  {
    key: "ponosjp",
    name: "ポノス公式HP",
    label: "ponosjp",
    description:
      "ポノス株式会社（にゃんこ大戦争の運営）公式サイトのニュース一覧を取得しています。",
    filterPath: "/ponosjp",
    mode: "rss",
    urls: ["https://www.ponos.jp/feed/"],
  },
  {
    key: "battlecatsclub",
    name: "にゃんこポータル",
    label: "battlecatsclub",
    description:
      "にゃんこ大戦争公式サイト「にゃんこポータル」のニュース一覧を取得しています。",
    filterPath: "/battlecatsclub",
    mode: "rss",
    urls: ["https://battlecats.club/news/feed/"],
  },
  {
    key: "4gamernet",
    name: "4Gamer.net",
    label: "4gamernet",
    description:
      "総合ゲーム情報サイト「4Gamer.net」のにゃんこ大戦争関連の記事を取得しています。",
    filterPath: "/4gamernet",
    mode: "rss",
    urls: [
      "https://www.4gamer.net/games/193/G019360/contents.xml",
      "https://www.4gamer.net/games/202/G020293/contents.xml",
    ],
    filterItems: (items) =>
      items.filter((item) => {
        try {
          const parsed = new URL(item.link);
          if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
            return false;
          }
          if (parsed.hostname === "www.4gamer.net" && parsed.pathname === "/") {
            return false;
          }
          const normalized = item.link.replace(/\/+$/, "");
          return (
            !FOUR_GAMER_ROOTS.has(item.link) &&
            !FOUR_GAMER_ROOTS.has(normalized)
          );
        } catch {
          return false;
        }
      }),
  },
  {
    key: "gamebizjp",
    name: "gamebiz",
    label: "gamebiz",
    description:
      "ゲーム業界メディア「gamebiz」のにゃんこ大戦争・ポノス関連の記事を取得しています。",
    filterPath: "/gamebizjp",
    mode: "custom",
    url: "https://gamebiz.jp/feed.rss",
    siteUrl: "https://gamebiz.jp/news/company/3559",
    fetchItems: fetchGamebizItems,
  },
];
