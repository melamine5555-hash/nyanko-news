// RSS 系の取得・パース・JST 日付変換
import { toJstDateString } from "../lib/date.js";
import { fetchWithRetry } from "../lib/http.js";
import { extractItems, extractTag } from "../lib/xml.js";

export async function fetchRssItems(sourceConfig) {
  const res = await fetchWithRetry(sourceConfig.url, sourceConfig.fetchOptions);
  const xmlText = await res.text();
  const blocks = extractItems(xmlText);

  const items = [];
  for (const block of blocks) {
    const title = extractTag(block, "title");
    const link = extractTag(block, "link");
    const rawDate =
      extractTag(block, "pubDate") ||
      extractTag(block, "dc:date") ||
      extractTag(block, "updated");

    if (!title || !link) continue;
    items.push({
      title,
      link,
      date: toJstDateString(rawDate),
    });
  }

  return typeof sourceConfig.filterItems === "function"
    ? sourceConfig.filterItems(items, xmlText)
    : items;
}
