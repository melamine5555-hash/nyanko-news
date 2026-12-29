// 全ソースで User-Agent を揃え、一時的な 429 / 5xx / ネットワーク例外だけ短く再試行
const DEFAULT_HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; nyanko-news-bot/1.0)",
  Accept: "application/rss+xml, application/xml, text/xml, */*",
};

export async function fetchWithRetry(url, options = {}, retries = 2) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...options,
        headers: { ...DEFAULT_HEADERS, ...(options.headers || {}) },
      });
      if (res.ok) return res;
      if (res.status !== 429 && res.status < 500) {
        throw new Error(`HTTP ${res.status}`);
      }
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    if (attempt < retries) {
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
  throw lastError;
}
