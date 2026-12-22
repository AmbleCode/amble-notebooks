// @vitest-environment jsdom
// Examples from markedjs/marked v16.4.2 (MIT), see tests/upstream/marked/README.md.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { marked } from "../client/vendor/marked.esm.js";

interface Example {
  markdown: string;
  html: string;
  example: number;
  section: string;
  shouldFail?: boolean;
}
const load = (name: string): Example[] =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, "upstream/marked", name), "utf8"));

/** Compare HTML structurally: ignore whitespace between elements and attribute order. */
function canonical(html: string): string {
  const root = document.createElement("div");
  root.innerHTML = html;
  const walk = (node: Node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 3) {
        const text = (child.textContent ?? "").replace(/\s+/g, " ").trim();
        if (text) child.textContent = text;
        else child.remove();
      } else walk(child);
    }
  };
  walk(root);
  root.normalize();
  return root.innerHTML;
}
function renders(example: Example, gfm: boolean): boolean {
  try {
    return (
      canonical(marked(example.markdown, { gfm, pedantic: false }) as string) ===
      canonical(example.html)
    );
  } catch {
    return false;
  }
}

for (const [file, gfm] of [
  ["commonmark.0.31.2.json", false],
  ["gfm.0.29.json", true],
] as const) {
  const examples = load(file);
  const sections = Map.groupBy(examples, (example) => example.section);
  describe(`marked ${file}`, () => {
    it("ships the full upstream example set", () => {
      expect(examples.length).toBe(file.startsWith("commonmark") ? 652 : 28);
    });
    for (const [section, group] of sections) {
      it(`${section} (${group.length})`, () => {
        const wrong = group
          .filter((example) => renders(example, gfm) === Boolean(example.shouldFail))
          .map((example) => example.example);
        expect(wrong, `examples that disagree with upstream's expectation`).toEqual([]);
      });
    }
  });
}
