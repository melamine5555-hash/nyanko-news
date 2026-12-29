// ソース定義と filterPath をここに閉じ込める。
import { fetchGamebizItems } from "../ingest/gamebiz.js";

const FOUR_GAMER_ROOTS = new Set([
  "https://www.4gamer.net",
  "https://www.4gamer.net/",
]);

export const DATA_SOURCES = [
  {
    key: "prtimesjp",
    label: "PR TIMES",
    filterPath: "/prtimesjp",
    mode: "rss",
    url: "https://prtimes.jp/company_id=36495.rss",
  },
  {
    key: "ponosjp",
    label: "ponosjp",
    filterPath: "/ponosjp",
    mode: "rss",
    url: "https://www.ponos.jp/feed/",
  },
  {
    key: "battlecatsclub",
    label: "battlecatsclub",
    filterPath: "/battlecatsclub",
    mode: "rss",
    url: "https://battlecats.club/feed/",
  },
  {
    key: "4Gamernet",
    label: "4Gamernet",
    filterPath: "/4Gamernet",
    mode: "rss",
    url: "https://www.4gamer.net/rss/index.xml",
    filterItems: (items) =>
      items.filter((item) => {
        const normalized = item.link.replace(/\/+$/, "");
        return !FOUR_GAMER_ROOTS.has(item.link) && !FOUR_GAMER_ROOTS.has(normalized);
      }),
  },
  {
    key: "gamebizjp",
    label: "gamebizjp",
    filterPath: "/gamebizjp",
    mode: "custom",
    url: "https://gamebiz.jp/feed",
    fetchItems: fetchGamebizItems,
  },
];
