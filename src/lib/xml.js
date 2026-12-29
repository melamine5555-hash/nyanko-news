// item 抽出と CDATA 除去を共通化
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
  const itemRegex = /<item[^>]*>([\s\S]*?)<\/item>/gi;
  const blocks = [];
  let match;
  while ((match = itemRegex.exec(xmlText)) !== null) {
    blocks.push(match[1]);
  }
  return blocks;
}
