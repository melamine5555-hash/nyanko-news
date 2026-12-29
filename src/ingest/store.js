export async function findExistingLinks(env, links, chunkSize = 50) {
  const existing = new Set();
  const uniqueLinks = Array.from(new Set((links || []).filter(Boolean)));

  for (let i = 0; i < uniqueLinks.length; i += chunkSize) {
    const chunk = uniqueLinks.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    const { results } = await env.DB.prepare(
      `SELECT link FROM news WHERE link IN (${placeholders})`
    )
      .bind(...chunk)
      .all();

    for (const row of results || []) {
      if (row?.link) existing.add(row.link);
    }
  }

  return existing;
}
