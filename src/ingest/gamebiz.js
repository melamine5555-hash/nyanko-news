// gamebizjp 向け抽出・企業/タグ判定をここに隔離
import { toJstDateString } from "../lib/date.js";
import { fetchWithRetry } from "../lib/http.js";
import { extractItems, extractTag } from "../lib/xml.js";

export async function fetchGamebizItems(sourceConfig, env) {
  void env;
  const res = await fetchWithRetry(sourceConfig.url, sourceConfig.fetchOptions);
  const xmlText = await res.text();

  // 現行のスコープ抽出・タグ/企業判定をここに移植する
  return extractItems(xmlText)
    .map((block) => ({
      title: extractTag(block, "title"),
      link: extractTag(block, "link"),
      date: toJstDateString(extractTag(block, "pubDate")),
    }))
    .filter((item) => item.title && item.link);
}
