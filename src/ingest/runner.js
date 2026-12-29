// src/ingest/runner.js
import { DATA_SOURCES } from "../config/sources.js";
import { fetchRssItems } from "./rss.js";
import { insertNewItems, recordIngestRun } from "./store.js";

export async function runIngestion(env, triggerType = "scheduled") {
  const runAt = new Date().toISOString();
  const counts = {};
  const failures = [];

  for (const sourceConfig of DATA_SOURCES) {
    try {
      const items =
        sourceConfig.mode === "custom"
          ? await sourceConfig.fetchItems(sourceConfig, env)
          : await fetchRssItems(sourceConfig);

      const inserted = await insertNewItems(env, sourceConfig.key, items);
      counts[sourceConfig.label] = inserted;

      await recordIngestRun(env, {
        runAt,
        triggerType,
        source: sourceConfig.key,
        fetchedCount: items.length,
        insertedCount: inserted,
        status: "ok",
        errorMessage: null,
      });
    } catch (err) {
      const message = String(err?.message || err);
      counts[sourceConfig.label] = 0;
      failures.push(`${sourceConfig.key}: ${message}`);
      console.error(`ingest failed [${sourceConfig.key}]:`, message);

      await recordIngestRun(env, {
        runAt,
        triggerType,
        source: sourceConfig.key,
        fetchedCount: 0,
        insertedCount: 0,
        status: "error",
        errorMessage: message.slice(0, 500),
      });
    }
  }

  const summary = Object.entries(counts)
    .map(([label, cnt]) => `${label}=${cnt}`)
    .join(", ");
  console.log(`Collected: ${summary}`);

  return { counts, failures };
}
