export type Format = "heading" | "bold" | "italic" | "list" | "checklist" | "code";
export function formatMarkdown(text: string, start: number, end: number, kind: Format) {
  const selected = text.slice(start, end);
  const wraps: Record<Format, [string, string]> = {
    heading: ["## ", ""],
    bold: ["**", "**"],
    italic: ["_", "_"],
    list: ["- ", ""],
    checklist: ["- [ ] ", ""],
    code: ["`", "`"],
  };
  const [before, after] = wraps[kind];
  const block = ["heading", "list", "checklist"].includes(kind);
  const at = block ? text.lastIndexOf("\n", Math.max(0, start - 1)) + 1 : start;
  const content = block
    ? text
        .slice(at, end)
        .split("\n")
        .map((line) => before + line)
        .join("\n")
    : before + selected + after;
  return {
    text: text.slice(0, at) + content + text.slice(end),
    start: block ? at + before.length : start + before.length,
    end: block ? at + content.length : start + before.length + selected.length,
  };
}
export function toggleChecklist(text: string, line: number) {
  return text
    .split("\n")
    .map((value, i) =>
      i === line
        ? value.replace(
            /^(\s*[-*+] \[)([ xX])(\])/,
            (_, a, checked, b) => a + (checked === " " ? "x" : " ") + b,
          )
        : value,
    )
    .join("\n");
}
