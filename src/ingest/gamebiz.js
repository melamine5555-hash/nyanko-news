import { toJstDateString } from "../lib/date.js";
import { fetchWithRetry } from "../lib/http.js";
import { extractItems, extractTag } from "../lib/xml.js";

const MARKERS = ["/companies/3559", "/news/tag/2097"];
const CANDIDATE_LIMIT = 20;
const FETCH_CONCURRENCY = 5;

function extractScopeHtml(html) {
  const scopePatterns = [
    /<div[^>]*class=["'][^"']*article__companies[^"']*["'][^>]*>[\s\S]*?(?:<\/article>|<\/main>|<section|<footer|$)/i,
    /<(?:div|ul|section)[^>]*class=["'][^"']*(?:article__tags|tag-list|tags-list|entry-tags)[^"']*["'][^>]*>[\s\S]*?<\/(?:div|ul|section)>/i,
  ];

  const scopes = [];
  for (const pattern of scopePatterns) {
    const match = html.match(pattern);
    if (match?.[0]) scopes.push(match[0]);
  }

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

export async function fetchGamebizItems(sourceConfig, env) {
  void env;
  const res = await fetchWithRetry(
    sourceConfig.url,
    sourceConfig.fetchOptions
  );
  const xmlText = await res.text();

  const candidatesMap = new Map();
  for (const block of extractItems(xmlText)) {
    if (candidatesMap.size >= CANDIDATE_LIMIT) break;
    const title = extractTag(block, "title");
    const link = extractTag(block, "link");
    const rawDate = extractTag(block, "pubDate") || extractTag(block, "dc:date");
    if (!title || !link || candidatesMap.has(link)) continue;

    candidatesMap.set(link, {
      title,
      link,
      date: toJstDateString(rawDate),
    });
  }

  const candidates = Array.from(candidatesMap.values());
  const matched = [];

  for (let i = 0; i < candidates.length; i += FETCH_CONCURRENCY) {
    const batch = candidates.slice(i, i + FETCH_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (item) => {
        try {
          const articleRes = await fetchWithRetry(
            item.link,
            sourceConfig.fetchOptions,
            1
          );
          const html = await articleRes.text();
          const scopeHtml = extractScopeHtml(html);
          const targetText = scopeHtml || html;

          if (!MARKERS.some((marker) => targetText.includes(marker))) {
            return null;
          }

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
      if (row) matched.push(row);
    }
  }

  return matched;
}
