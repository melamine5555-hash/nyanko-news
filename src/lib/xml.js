export function stripCdata(value = "") {
  return value.replace(/<!\[CDATA\[|\]\]>/g, "").trim();
}

export function extractTag(xml, tagName) {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = xml.match(
    new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i")
  );
  return match ? stripCdata(match[1]) : "";
}

export function extractItems(xmlText) {
  return extractItemEntries(xmlText).map((entry) => entry.innerXml);
}

export function extractItemEntries(xmlText) {
  const itemRegex = /<item([^>]*)>([\s\S]*?)<\/item>/gi;
  const entries = [];
  let match;
  while ((match = itemRegex.exec(xmlText)) !== null) {
    const attrs = match[1] || "";
    const aboutMatch = attrs.match(/\srdf:about=["']([^"']+)["']/i);
    entries.push({
      innerXml: match[2],
      about: aboutMatch ? aboutMatch[1].trim() : "",
    });
  }
  return entries;
}
