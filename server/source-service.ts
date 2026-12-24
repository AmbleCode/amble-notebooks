import { randomUUID } from "node:crypto";
import type { PluginHandlerContext } from "@amble/plugin/server";
import type { NoteStore } from "./store";
import { page, queryWords, score, snippet } from "./ranking";
import type { Scope } from "../shared/notes";
import {
  MAX_INSIGHTS,
  MAX_SOURCES,
  SUMMARY_TRANSFORMATION,
  cite,
  insightSchema,
  previewOf,
  sourceSchema,
  sourceSummary,
  type AgentSource,
  type ContextLevel,
  type Hit,
  type Insight,
  type InsightSummary,
  type ReadSourceOutput,
  type Source,
  type SourceKind,
  type SourceSnapshot,
  type SourceSummary,
} from "../shared/sources";

export interface SourceDeps {
  run<T>(
    scope: Scope,
    context: PluginHandlerContext,
    body: (projectId: string) => Promise<T>,
  ): Promise<T>;
  authorize(scope: Scope, context: PluginHandlerContext): Promise<string>;
  store: NoteStore;
  now(): string;
}
const notFound = (what: string) => new Error(`NOTEBOOKS_NOT_FOUND: This ${what} is unavailable.`);
const conflict = () =>
  new Error("NOTEBOOKS_CONFLICT: This item changed elsewhere. Reload it and try again.");
const contextOff = () =>
  new Error(
    "NOTEBOOKS_CONTEXT_OFF: The person turned this source's context off. Ask them to name it, then retry with named=true.",
  );

/** Which insights of a source an agent may see at that source's context level. */
function insightAllowed(source: SourceSummary, insight: InsightSummary, named: boolean) {
  if (source.context === "off") return named;
  if (source.context === "summary") return insight.transformation === SUMMARY_TRANSFORMATION;
  return true;
}
function latestSummary<T extends InsightSummary>(insights: T[], sourceId: string): T | undefined {
  return insights
    .filter((i) => i.sourceId === sourceId && i.transformation === SUMMARY_TRANSFORMATION)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}
const agentSource = (source: SourceSummary, summaries: Set<string>): AgentSource => ({
  ...source,
  hasSummary: summaries.has(source.id),
});

export function createSourceMethods({ run, authorize, store, now }: SourceDeps) {
  const summaryIds = (insights: InsightSummary[]) =>
    new Set(
      insights.filter((i) => i.transformation === SUMMARY_TRANSFORMATION).map((i) => i.sourceId),
    );
  return {
    sourceSnapshot(w: Scope, c: PluginHandlerContext): Promise<SourceSnapshot> {
      return run(w, c, async (p) => ({
        sources: await store.sources(w.workspaceId, p),
        insights: await store.insights(w.workspaceId, p),
      }));
    },
    readSourcePanel(w: Scope, c: PluginHandlerContext, id: string): Promise<Source> {
      return run(w, c, async (p) => {
        const source = await store.source(w.workspaceId, p, id);
        if (!source || source.deletedAt) throw notFound("source");
        return source;
      });
    },
    readInsightPanel(w: Scope, c: PluginHandlerContext, id: string): Promise<Insight> {
      return run(w, c, async (p) => {
        const insight = await store.insight(w.workspaceId, p, id);
        const source = insight && (await store.source(w.workspaceId, p, insight.sourceId));
        if (!insight || !source || source.deletedAt) throw notFound("insight");
        return insight;
      });
    },
    addSource(
      w: Scope,
      c: PluginHandlerContext,
      input: {
        title: string;
        kind: SourceKind;
        origin: string;
        text: string;
        context: ContextLevel;
      },
    ): Promise<SourceSummary> {
      return run(w, c, async (p) => {
        if (!input.text.trim())
          throw new Error("NOTEBOOKS_SOURCE_EMPTY: A source needs some text.");
        if (input.kind === "url" && !/^https?:\/\/\S+$/i.test(input.origin))
          throw new Error(
            "NOTEBOOKS_SOURCE_ORIGIN: A web source needs an http or https address as its origin. It is a label only and is never fetched.",
          );
        const date = now();
        // Validate before touching storage, so a refused source leaves no trace on disk.
        const source = sourceSchema.parse({
          ...input,
          id: randomUUID(),
          deletedAt: null,
          createdAt: date,
          updatedAt: date,
          revision: 1,
          length: input.text.length,
          preview: previewOf(input.text),
        });
        if ((await store.sources(w.workspaceId, p)).length >= MAX_SOURCES)
          throw new Error(`NOTEBOOKS_LIMIT: At most ${MAX_SOURCES} sources per workspace.`);
        await authorize(w, c);
        await store.writeSource(w.workspaceId, p, source);
        return sourceSummary(source);
      });
    },
    changeSource(
      w: Scope,
      c: PluginHandlerContext,
      id: string,
      expected: number,
      action: "save" | "trash" | "restore",
      patch: { title?: string; context?: ContextLevel } = {},
    ): Promise<SourceSummary> {
      return run(w, c, async (p) => {
        const old = await store.source(w.workspaceId, p, id);
        if (!old || Boolean(old.deletedAt) !== (action === "restore")) throw notFound("source");
        if (old.revision !== expected) throw conflict();
        const source = sourceSchema.parse({
          ...old,
          ...patch,
          deletedAt: action === "trash" ? now() : action === "restore" ? null : old.deletedAt,
          revision: old.revision + 1,
          updatedAt: now(),
        });
        if ((await authorize(w, c)) !== p) throw new Error("NOTEBOOKS_SCOPE_DENIED");
        await store.writeSource(w.workspaceId, p, source);
        return sourceSummary(source);
      });
    },
    listSources(w: Scope, c: PluginHandlerContext, ids: string[]): Promise<AgentSource[]> {
      return run(w, c, async (p) => {
        const named = new Set(ids);
        const summaries = summaryIds(await store.insights(w.workspaceId, p));
        return (await store.sources(w.workspaceId, p))
          .filter((s) => !s.deletedAt && (s.context !== "off" || named.has(s.id)))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map((s) => agentSource(s, summaries));
      });
    },
    readSourceForAgent(
      w: Scope,
      c: PluginHandlerContext,
      input: { id: string; offset: number; limit: number; named: boolean },
    ): Promise<ReadSourceOutput> {
      return run(w, c, async (p) => {
        const source = await store.source(w.workspaceId, p, input.id);
        if (!source || source.deletedAt) throw notFound("source");
        if (source.context === "off" && !input.named) throw contextOff();
        const insights = await store.insights(w.workspaceId, p);
        const summary = latestSummary(insights, source.id);
        let content = source.text;
        let note = "";
        if (source.context === "summary") {
          const saved = summary && (await store.insight(w.workspaceId, p, summary.id));
          content = saved?.markdown ?? "";
          note = saved
            ? "This source is set to summary context, so this is its saved summary, not the full text."
            : "This source is set to summary context and has no saved summary yet. Ask the person to run the Summary transformation.";
        }
        const { content: chunk, nextOffset } = page(content, input.offset, input.limit);
        return {
          source: agentSource(sourceSummary(source), summaryIds(insights)),
          content: chunk,
          offset: input.offset,
          total: content.length,
          nextOffset,
          level: source.context,
          note,
        };
      });
    },
    searchSources(
      w: Scope,
      c: PluginHandlerContext,
      input: { query: string; ids: string[]; limit: number },
    ): Promise<Hit[]> {
      return run(w, c, async (p) => {
        const words = queryWords(input.query);
        if (!words.length) return [];
        const named = new Set(input.ids);
        const sources = await store.allSources(w.workspaceId, p);
        const byId = new Map(sources.map((s) => [s.id, s]));
        const ranked: { hit: Hit; updatedAt: string }[] = [];
        for (const s of sources) {
          if (s.deletedAt || s.context === "summary") continue;
          if (s.context === "off" && !named.has(s.id)) continue;
          const sc = score(s.title, s.text, words);
          if (sc > 0)
            ranked.push({
              hit: {
                type: "source",
                id: s.id,
                title: s.title,
                snippet: snippet(s.text, words),
                score: sc,
                citation: cite("source", s.title, s.id),
              },
              updatedAt: s.updatedAt,
            });
        }
        for (const i of await store.allInsights(w.workspaceId, p)) {
          const s = byId.get(i.sourceId);
          if (!s || s.deletedAt || !insightAllowed(s, i, named.has(s.id))) continue;
          const sc = score(i.title, i.markdown, words);
          if (sc > 0)
            ranked.push({
              hit: {
                type: "insight",
                id: i.id,
                sourceId: s.id,
                title: i.title,
                snippet: snippet(i.markdown, words),
                score: sc,
                citation: cite("insight", i.title, i.id),
              },
              updatedAt: i.createdAt,
            });
        }
        for (const n of await store.read(w.workspaceId, p)) {
          if (n.deletedAt) continue;
          const sc = score(n.title, n.markdown, words);
          if (sc > 0)
            ranked.push({
              hit: {
                type: "note",
                id: n.id,
                title: n.title,
                snippet: snippet(n.markdown, words),
                score: sc,
                citation: cite("note", n.title, n.id),
              },
              updatedAt: n.updatedAt,
            });
        }
        return ranked
          .sort((a, b) => b.hit.score - a.hit.score || b.updatedAt.localeCompare(a.updatedAt))
          .slice(0, input.limit)
          .map((entry) => entry.hit);
      });
    },
    saveInsight(
      w: Scope,
      c: PluginHandlerContext,
      input: { sourceId: string; title: string; transformation: string; markdown: string },
    ): Promise<Insight> {
      return run(w, c, async (p) => {
        const source = (await store.sources(w.workspaceId, p)).find((s) => s.id === input.sourceId);
        if (!source || source.deletedAt) throw notFound("source");
        if ((await store.insights(w.workspaceId, p)).length >= MAX_INSIGHTS)
          throw new Error(`NOTEBOOKS_LIMIT: At most ${MAX_INSIGHTS} insights per workspace.`);
        const insight = insightSchema.parse({
          ...input,
          id: randomUUID(),
          createdAt: now(),
          revision: 1,
          length: input.markdown.length,
          preview: previewOf(input.markdown),
        });
        await authorize(w, c);
        await store.writeInsight(w.workspaceId, p, insight);
        return insight;
      });
    },
    listInsights(
      w: Scope,
      c: PluginHandlerContext,
      input: { sourceId?: string; named: boolean },
    ): Promise<InsightSummary[]> {
      return run(w, c, async (p) => {
        const sources = new Map((await store.sources(w.workspaceId, p)).map((s) => [s.id, s]));
        if (input.sourceId) {
          const source = sources.get(input.sourceId);
          if (!source || source.deletedAt) throw notFound("source");
          if (source.context === "off" && !input.named) throw contextOff();
        }
        return (await store.insights(w.workspaceId, p))
          .filter((i) => {
            const s = sources.get(i.sourceId);
            if (!s || s.deletedAt) return false;
            if (input.sourceId && i.sourceId !== input.sourceId) return false;
            return insightAllowed(s, i, input.named && i.sourceId === input.sourceId);
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      });
    },
    readInsightForAgent(
      w: Scope,
      c: PluginHandlerContext,
      input: { id: string; named: boolean },
    ): Promise<Insight> {
      return run(w, c, async (p) => {
        const insight = await store.insight(w.workspaceId, p, input.id);
        const source = insight && (await store.source(w.workspaceId, p, insight.sourceId));
        if (!insight || !source || source.deletedAt) throw notFound("insight");
        if (source.context === "off" && !input.named) throw contextOff();
        if (!insightAllowed(source, insight, input.named))
          throw new Error(
            "NOTEBOOKS_CONTEXT_LIMITED: This source is set to summary context, so only its saved summary is available.",
          );
        return insight;
      });
    },
    deleteInsight(w: Scope, c: PluginHandlerContext, id: string, expected: number) {
      return run(w, c, async (p) => {
        const insight = await store.insight(w.workspaceId, p, id);
        if (!insight) throw notFound("insight");
        if (insight.revision !== expected) throw conflict();
        await authorize(w, c);
        await store.deleteInsight(w.workspaceId, p, id);
        return null;
      });
    },
    /** The composer picker names what it attaches, so every active source is offered. */
    attachableSources(w: Scope, c: PluginHandlerContext, query: string): Promise<SourceSummary[]> {
      return run(w, c, async (p) => {
        const words = queryWords(query);
        return (await store.sources(w.workspaceId, p))
          .filter((s) => {
            if (s.deletedAt) return false;
            const haystack = `${s.title} ${s.origin} ${s.preview}`.toLocaleLowerCase();
            return words.every((word) => haystack.includes(word));
          })
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      });
    },
  };
}
