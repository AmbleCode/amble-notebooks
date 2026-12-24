import {
  SUMMARY_TRANSFORMATION,
  type ContextLevel,
  type Insight,
  type InsightSummary,
  type Source,
  type SourceKind,
  type SourceSnapshot,
  type SourceSummary,
} from "../shared/sources";
import { message } from "./model";

export interface SourceApi {
  snapshot(): Promise<SourceSnapshot>;
  read(id: string): Promise<Source>;
  readInsight(id: string): Promise<Insight>;
  add(input: {
    title: string;
    kind: SourceKind;
    origin: string;
    text: string;
    context: ContextLevel;
  }): Promise<SourceSummary>;
  save(
    source: Pick<SourceSummary, "id" | "revision" | "title" | "context">,
  ): Promise<SourceSummary>;
  trash(source: Pick<SourceSummary, "id" | "revision">): Promise<SourceSummary>;
  restore(source: Pick<SourceSummary, "id" | "revision">): Promise<SourceSummary>;
  deleteInsight(insight: Pick<InsightSummary, "id" | "revision">): Promise<unknown>;
}
export interface SourceState {
  snapshot: SourceSnapshot;
  /** Full texts the person opened, dropped when the source's revision moves on. */
  opened: Record<string, Source>;
  insightBodies: Record<string, Insight>;
  loading: boolean;
  error: string | null;
  reading: string | null;
}
const empty: SourceSnapshot = { sources: [], insights: [] };
const bySource = (a: SourceSummary, b: SourceSummary) => b.updatedAt.localeCompare(a.updatedAt);

export function createSourceModel(api: SourceApi) {
  let state: SourceState = {
    snapshot: empty,
    opened: {},
    insightBodies: {},
    loading: true,
    error: null,
    reading: null,
  };
  let disposed = false;
  let generation = 0;
  const listeners = new Set<() => void>();
  const update = (patch: Partial<SourceState>) => {
    if (disposed) return;
    state = { ...state, ...patch };
    listeners.forEach((fn) => fn());
  };
  const upsert = (source: SourceSummary) => {
    const opened = { ...state.opened };
    const known = opened[source.id];
    if (known && known.revision !== source.revision) delete opened[source.id];
    update({
      opened,
      snapshot: {
        ...state.snapshot,
        sources: [...state.snapshot.sources.filter((s) => s.id !== source.id), source],
      },
    });
  };
  return {
    getSnapshot: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    /** `quiet` refreshes in place, for agents that added sources or insights meanwhile. */
    async load(quiet = false) {
      const mine = ++generation;
      if (!quiet) update({ loading: true, error: null });
      try {
        const snapshot = await api.snapshot();
        if (mine !== generation) return;
        const opened = { ...state.opened };
        for (const source of snapshot.sources) {
          const known = opened[source.id];
          if (known && known.revision !== source.revision) delete opened[source.id];
        }
        const ids = new Set(snapshot.insights.map((i) => i.id));
        const insightBodies = Object.fromEntries(
          Object.entries(state.insightBodies).filter(([id]) => ids.has(id)),
        );
        update({ snapshot, opened, insightBodies, loading: false, error: null });
      } catch (error) {
        if (mine === generation && !quiet) update({ loading: false, error: message(error) });
      }
    },
    async open(id: string) {
      if (state.opened[id]) return;
      update({ reading: id, error: null });
      try {
        const source = await api.read(id);
        update({ opened: { ...state.opened, [id]: source }, reading: null });
      } catch (error) {
        update({ reading: null, error: message(error) });
      }
    },
    async openInsight(id: string) {
      if (state.insightBodies[id]) return;
      try {
        const insight = await api.readInsight(id);
        update({ insightBodies: { ...state.insightBodies, [id]: insight } });
      } catch (error) {
        update({ error: message(error) });
      }
    },
    async add(input: Parameters<SourceApi["add"]>[0]) {
      const source = await api.add(input);
      upsert(source);
      return source.id;
    },
    async setContext(id: string, context: ContextLevel) {
      const meta = state.snapshot.sources.find((s) => s.id === id);
      if (!meta || meta.context === context) return;
      upsert(await api.save({ ...meta, context }));
    },
    async rename(id: string, title: string) {
      const meta = state.snapshot.sources.find((s) => s.id === id);
      if (!meta) return;
      upsert(await api.save({ ...meta, title }));
    },
    async trash(id: string) {
      const meta = state.snapshot.sources.find((s) => s.id === id);
      if (meta) upsert(await api.trash(meta));
    },
    async restore(id: string) {
      const meta = state.snapshot.sources.find((s) => s.id === id);
      if (meta) upsert(await api.restore(meta));
    },
    async deleteInsight(id: string) {
      const meta = state.snapshot.insights.find((i) => i.id === id);
      if (!meta) return;
      await api.deleteInsight(meta);
      const insightBodies = { ...state.insightBodies };
      delete insightBodies[id];
      update({
        insightBodies,
        snapshot: {
          ...state.snapshot,
          insights: state.snapshot.insights.filter((i) => i.id !== id),
        },
      });
    },
    dispose() {
      disposed = true;
      listeners.clear();
    },
  };
}
export type SourceModel = ReturnType<typeof createSourceModel>;

export function visibleSources(snapshot: SourceSnapshot, query: string, trash: boolean) {
  const needle = query.trim().toLocaleLowerCase();
  return snapshot.sources
    .filter((s) => Boolean(s.deletedAt) === trash)
    .filter((s) => `${s.title} ${s.origin} ${s.preview}`.toLocaleLowerCase().includes(needle))
    .sort(bySource);
}
export function insightsFor(snapshot: SourceSnapshot, sourceId: string) {
  return snapshot.insights
    .filter((i) => i.sourceId === sourceId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export const hasSummary = (snapshot: SourceSnapshot, sourceId: string) =>
  snapshot.insights.some(
    (i) => i.sourceId === sourceId && i.transformation === SUMMARY_TRANSFORMATION,
  );
export const contextLabels: Record<ContextLevel, string> = {
  off: "Off",
  summary: "Summary only",
  full: "Full text",
};
export const contextHelp: Record<ContextLevel, string> = {
  off: "Agents cannot see this source unless you name it.",
  summary: "Agents see only its saved summary.",
  full: "Agents can read the whole text.",
};
