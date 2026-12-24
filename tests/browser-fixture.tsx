import { createRoot } from "react-dom/client";
import { useWindowDimensions } from "react-native";
import { lightTheme, darkTheme } from "../../../packages/app/src/styles/theme";
import { NotebookView } from "../client/view";
import { createModel } from "../client/model";
import { createSourceModel } from "../client/source-model";
import { deliverPrompt, deliveryNotice } from "../client/delivery";
import { copyText } from "@amble/plugin/client/react-native";
import { summary, type Note } from "../shared/notes";
import { askPrompt, transformationPrompt } from "../shared/sources";
import {
  insightSummary,
  previewOf,
  sourceSummary,
  type Insight,
  type Source,
} from "../shared/sources";

const params = new URLSearchParams(location.search);
const theme = params.get("theme") === "dark" ? darkTheme : lightTheme;
document.documentElement.style.colorScheme = params.get("theme") === "dark" ? "dark" : "light";
const stamp = new Date().toISOString();
const notes: Note[] = [
  {
    id: "bca3ea86-6c9b-431e-a31e-01495c248453",
    title: "A quieter way to work",
    folder: "Ideas",
    pinned: true,
    markdown:
      "## Make room for a good thought\n\nKeep the things you want to come back to. A small idea, a useful detail, a plan for **what comes next**.\n\n## Before the next conversation\n\n- [x] Gather the loose ideas\n- [ ] Choose one thing to explore\n- [ ] Reference this note in an Amble chat\n\nA note can be a starting point. It doesn't need to be a finished thought.\n\n`Keep it simple.`",
    revision: 1,
    deletedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
  },
  {
    id: "e26e7260-305b-411e-9ebf-10522015385c",
    title: "A few things for Friday",
    folder: "",
    pinned: false,
    markdown:
      "Pick up where we left off. Review the draft and leave a little space for the unexpected.",
    revision: 1,
    deletedAt: null,
    createdAt: stamp,
    updatedAt: new Date(Date.now() - 86400000).toISOString(),
  },
  {
    id: "72107bcf-58d4-4698-884f-bba9f463f148",
    title:
      "The longer title that keeps every useful detail without pushing the actions off a small screen",
    folder: "Ideas",
    pinned: false,
    markdown:
      "An observation about the next version.\n\n" +
      "Context beyond the visible preview. ".repeat(10) +
      "astronomy",
    revision: 1,
    deletedAt: null,
    createdAt: stamp,
    updatedAt: new Date(Date.now() - 172800000).toISOString(),
  },
];
let sequence = 0;
const folders = ["Ideas", "Work"];
const model = createModel({
  snapshot: async () => {
    if (params.get("state") === "loading")
      await new Promise((resolve) => setTimeout(resolve, 30000));
    if (params.get("state") === "error")
      throw new Error("This computer is offline. Reconnect, then try again.");
    return {
      notes: params.get("state") === "empty" ? [] : notes.map(summary),
      folders: [...folders],
    };
  },
  read: async (id) => {
    if (params.get("state") === "read-error")
      throw new Error("This note is unavailable. Reconnect and try again.");
    return { ...notes.find((n) => n.id === id)! };
  },
  create: async (input) => {
    const n = {
      ...notes[0]!,
      ...input,
      id: `2be36a97-8f5d-45de-b6db-${String(++sequence).padStart(12, "0")}`,
      pinned: false,
    };
    notes.push(n);
    return { ...n };
  },
  save: async (note) => {
    if (params.get("state") === "conflict")
      throw new Error(
        "NOTEBOOKS_CONFLICT: This note changed elsewhere. Your draft is retained. Copy it before reloading.",
      );
    const next = { ...note, revision: note.revision + 1, updatedAt: new Date().toISOString() };
    notes.splice(
      notes.findIndex((entry) => entry.id === note.id),
      1,
      next,
    );
    return next;
  },
  trash: async (note) => {
    const n = { ...note, revision: note.revision + 1, deletedAt: stamp };
    notes.splice(
      notes.findIndex((entry) => entry.id === note.id),
      1,
      n,
    );
    return n;
  },
  restore: async (note) => {
    const n = {
      ...notes.find((entry) => entry.id === note.id)!,
      deletedAt: null,
      revision: note.revision + 1,
    };
    notes.splice(
      notes.findIndex((entry) => entry.id === note.id),
      1,
      n,
    );
    return n;
  },
  folder: async (name) => {
    folders.push(name);
    return null;
  },
});
function makeSource(fields: Omit<Source, "length" | "preview">): Source {
  const { text, ...rest } = fields;
  return { ...rest, text, length: text.length, preview: previewOf(text) };
}
function makeInsight(fields: Omit<Insight, "length" | "preview">): Insight {
  const { markdown, ...rest } = fields;
  return { ...rest, markdown, length: markdown.length, preview: previewOf(markdown) };
}
const sources: Source[] = [
  makeSource({
    id: "5b3c1a3e-9a4d-4b43-8f5e-0a9a7d3f6c01",
    title: "Coastal erosion study",
    kind: "url",
    origin: "https://example.com/erosion",
    context: "full",
    deletedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
    revision: 1,
    text: "Erosion along the northern coast accelerated after 2015.\n\nThe study compares shoreline surveys from 2010 and 2024.",
  }),
  makeSource({
    id: "7d2f6f0e-3c1b-4f70-9a44-2a0f9e5b8d02",
    title: "Interview notes",
    kind: "text",
    origin: "",
    context: "off",
    deletedAt: null,
    createdAt: stamp,
    updatedAt: new Date(Date.now() - 86400000).toISOString(),
    revision: 1,
    text: "Private interview transcript used only when named.",
  }),
];
const insights: Insight[] = [
  makeInsight({
    id: "9a1e2b3c-4d5f-4a6b-8c7d-1e2f3a4b5c03",
    sourceId: sources[0]!.id,
    title: "Summary",
    transformation: "summary",
    createdAt: stamp,
    revision: 1,
    markdown: "Erosion **accelerated** after 2015, according to two surveys.",
  }),
];
const sourceModel = createSourceModel({
  snapshot: async () => ({
    sources: params.get("state") === "empty" ? [] : sources.map(sourceSummary),
    insights: params.get("state") === "empty" ? [] : insights.map(insightSummary),
  }),
  read: async (id) => ({ ...sources.find((x) => x.id === id)! }),
  readInsight: async (id) => ({ ...insights.find((x) => x.id === id)! }),
  add: async (input) => {
    const next = {
      ...sources[0]!,
      ...input,
      id: `3be36a97-8f5d-45de-b6db-${String(++sequence).padStart(12, "0")}`,
    };
    sources.push(next);
    return sourceSummary(next);
  },
  save: async (x) => ({
    ...sourceSummary(sources.find((s) => s.id === x.id)!),
    ...x,
    revision: x.revision + 1,
  }),
  trash: async (x) => ({
    ...sourceSummary(sources.find((s) => s.id === x.id)!),
    deletedAt: stamp,
    revision: x.revision + 1,
  }),
  restore: async (x) => ({
    ...sourceSummary(sources.find((s) => s.id === x.id)!),
    revision: x.revision + 1,
  }),
  deleteInsight: async () => null,
});
const search = async (query: string) =>
  notes
    .filter(
      (n) => !n.deletedAt && `${n.title} ${n.markdown}`.toLowerCase().includes(query.toLowerCase()),
    )
    .map(summary);
const calls: unknown[] = [];
(window as unknown as { __calls: unknown[] }).__calls = calls;
// A chat composer is reachable unless the page opens with ?composer=none; it records what it is given.
const composers =
  new URLSearchParams(location.search).get("composer") === "none"
    ? []
    : [
        {
          insertText: (text: string) => calls.push({ kind: "insert", text }),
          focus: async () => undefined,
        },
      ];
const deliver = (prompt: string) => deliverPrompt(prompt, composers, copyText);
function Fixture() {
  const { width } = useWindowDimensions();
  return (
    <NotebookView
      model={model}
      sources={sourceModel}
      ask={async (ids, question) => {
        const chosen = sourceModel.getSnapshot().snapshot.sources.filter((x) => ids.includes(x.id));
        calls.push({ kind: "ask", ids, question });
        return deliveryNotice(await deliver(askPrompt({ sources: chosen, question })), "Question");
      }}
      transform={async (source, transformation, instruction) => {
        calls.push({
          kind: "transform",
          id: source.id,
          transformation: transformation.id,
          instruction,
        });
        return deliveryNotice(
          await deliver(transformationPrompt({ source, transformation, instruction })),
          `"${transformation.title}" request`,
        );
      }}
      workspaceId="fixture-workspace"
      theme={theme}
      compact={width < 1000}
      search={search}
    />
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
