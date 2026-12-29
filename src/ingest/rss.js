// src/ingest/rss.js
import { toJstDateString } from "../lib/date.js";
import { fetchWithRetry } from "../lib/http.js";
import { extractItemEntries, extractTag } from "../lib/xml.js";

function normalizeFeedDate(rawDate) {
  if (!rawDate) return "";
  const isoMatch = rawDate.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  return toJstDateString(rawDate);
}

export async function fetchRssItems(sourceConfig) {
  const urls = Array.isArray(sourceConfig.urls)
    ? sourceConfig.urls
    : sourceConfig.url
      ? [sourceConfig.url]
      : [];

  const byLink = new Map();

  for (const url of urls) {
    const res = await fetchWithRetry(url, sourceConfig.fetchOptions);
    const xmlText = await res.text();
    const entries = extractItemEntries(xmlText);

    for (const { innerXml, about } of entries) {
      const title = extractTag(innerXml, "title");
      const rawLink = extractTag(innerXml, "link") || about;
      const rawDate =
        extractTag(innerXml, "pubDate") ||
        extractTag(innerXml, "dc:date") ||
        extractTag(innerXml, "date") ||
        extractTag(innerXml, "updated");

      if (!title || !rawLink) continue;

      let link = rawLink;
      try {
        link = new URL(rawLink, url).toString();
      } catch {
        continue;
      }

      if (!byLink.has(link)) {
        byLink.set(link, {
          title,
          link,
          date: normalizeFeedDate(rawDate),
        });
      }
    }
  }

  const items = Array.from(byLink.values());
  return typeof sourceConfig.filterItems === "function"
    ? sourceConfig.filterItems(items, "")
    : items;
}
