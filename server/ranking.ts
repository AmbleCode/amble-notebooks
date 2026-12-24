/** Plain-text ranking for agent search. No index and no embeddings: a few hundred files at most. */
export function queryWords(query: string): string[] {
  const words = query
    .toLocaleLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 2);
  return [...new Set(words)].slice(0, 12);
}
function occurrences(haystack: string, word: string, cap: number) {
  let count = 0;
  let at = haystack.indexOf(word);
  while (at >= 0 && count < cap) {
    count += 1;
    at = haystack.indexOf(word, at + word.length);
  }
  return count;
}
/** A title hit counts five times a body hit, and a word counts at most ten times in the body. */
export function score(title: string, text: string, words: string[]): number {
  const t = title.toLocaleLowerCase();
  const b = text.toLocaleLowerCase();
  let total = 0;
  for (const word of words) {
    total += (t.includes(word) ? 5 : 0) + occurrences(b, word, 10);
  }
  return total;
}
export function snippet(text: string, words: string[], width = 240): string {
  const lower = text.toLocaleLowerCase();
  let at = -1;
  for (const word of words) {
    const found = lower.indexOf(word);
    if (found >= 0 && (at < 0 || found < at)) at = found;
  }
  const start = Math.max(0, (at < 0 ? 0 : at) - Math.floor(width / 4));
  const piece = text
    .slice(start, start + width)
    .replace(/\s+/g, " ")
    .trim();
  return `${start > 0 ? "…" : ""}${piece}${start + width < text.length ? "…" : ""}`;
}
/** One page of a long text, with the offset that continues it. */
export function page(text: string, offset: number, limit: number) {
  const content = text.slice(offset, offset + limit);
  const end = offset + content.length;
  return { content, nextOffset: end < text.length ? end : null };
}
