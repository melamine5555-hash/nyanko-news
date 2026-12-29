// 収集時の重複除外はリンク単位（INSERT OR IGNORE）に留め、タイトル正規化によるまとめ処理は表示側へ残す
export async function insertNewItems(env, source, items, chunkSize = 50) {
  const uniqueMap = new Map();
  for (const item of items) {
    if (item?.link && !uniqueMap.has(item.link)) {
      uniqueMap.set(item.link, item);
    }
  }
  const uniqueItems = Array.from(uniqueMap.values());
  if (uniqueItems.length === 0) return 0;

  const existingLinks = new Set();
  for (let i = 0; i < uniqueItems.length; i += chunkSize) {
    const links = uniqueItems.slice(i, i + chunkSize).map((x) => x.link);
    const placeholders = links.map(() => "?").join(", ");
    const { results } = await env.DB.prepare(
      `SELECT link FROM news WHERE link IN (${placeholders})`
    )
      .bind(...links)
      .all();

    for (const row of results || []) {
      if (row?.link) existingLinks.add(row.link);
    }
  }

  const newItems = uniqueItems.filter((item) => !existingLinks.has(item.link));
  let inserted = 0;

  for (let i = 0; i < newItems.length; i += chunkSize) {
    const chunk = newItems.slice(i, i + chunkSize);
    const statements = chunk.map((item) =>
      env.DB.prepare(
        `INSERT OR IGNORE INTO news (title, link, date, source) VALUES (?, ?, ?, ?)`
      ).bind(item.title, item.link, item.date, source)
    );
    const batchResults = await env.DB.batch(statements);
    for (const res of batchResults || []) {
      inserted += res?.meta?.changes ?? 0;
    }
  }

  return inserted;
}

export async function recordIngestRun(env, entry) {
  if (!env.DB) return;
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
