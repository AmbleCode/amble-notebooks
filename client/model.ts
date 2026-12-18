import type { Note, Snapshot } from "../shared/notes";
import { summary } from "../shared/notes";

export interface Draft {
  note: Note;
  saved: Note;
  status: "saved" | "pending" | "saving" | "error";
  error: string | null;
}
export interface NotebookApi {
  snapshot(): Promise<Snapshot>;
  read(id: string): Promise<Note>;
  create(input: { title: string; folder: string; markdown: string }): Promise<Note>;
  save(note: Note): Promise<Note>;
  trash(note: Note): Promise<Note>;
  restore(note: Pick<Note, "id" | "revision">): Promise<Note>;
  folder(name: string): Promise<unknown>;
}
export interface ModelState {
  snapshot: Snapshot;
  drafts: Record<string, Draft>;
  loading: boolean;
  error: string | null;
  reading: string | null;
}
export function createModel(api: NotebookApi, delay = 600) {
  let state: ModelState = {
    snapshot: { notes: [], folders: [] },
    drafts: {},
    loading: true,
    error: null,
    reading: null,
  };
  let disposed = false;
  let disposing = false;
  let readGeneration = 0;
  const listeners = new Set<() => void>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const saves = new Map<string, Promise<void>>();
  const update = (patch: Partial<ModelState>) => {
    if (!disposed) {
      state = { ...state, ...patch };
      listeners.forEach((fn) => fn());
    }
  };
  const draft = (id: string, d: Draft) => update({ drafts: { ...state.drafts, [id]: d } });
  const upsert = (note: Note) =>
    update({
      snapshot: {
        ...state.snapshot,
        notes: [...state.snapshot.notes.filter((n) => n.id !== note.id), summary(note)],
      },
    });
  async function flush(id: string): Promise<void> {
    clearTimeout(timers.get(id));
    timers.delete(id);
    if (saves.has(id)) {
      await saves.get(id);
      return;
    }
    const current = state.drafts[id];
    if (!current || current.status === "saved") return;
    if (!current.note.title.trim()) {
      draft(id, {
        ...current,
        status: "error",
        error: "Give this note a title to save it. Your draft is retained.",
      });
      return;
    }
    const captured = current.note;
    draft(id, { ...current, status: "saving", error: null });
    const task = (async () => {
      try {
        const saved = await api.save({ ...captured, revision: current.saved.revision });
        const latest = state.drafts[id]!;
        const unchanged = latest.note === captured;
        draft(id, {
          note: unchanged ? saved : { ...latest.note, revision: saved.revision },
          saved,
          status: unchanged ? "saved" : "pending",
          error: null,
        });
        upsert(saved);
        if (!unchanged && !disposed && !disposing)
          timers.set(
            id,
            setTimeout(() => void flush(id), delay),
          );
      } catch (error) {
        draft(id, { ...state.drafts[id]!, status: "error", error: message(error) });
      }
    })();
    saves.set(id, task);
    await task;
    saves.delete(id);
  }
  return {
    getSnapshot: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    async load() {
      update({ loading: true, error: null });
      try {
        update({ snapshot: await api.snapshot(), loading: false });
      } catch (error) {
        update({ loading: false, error: message(error) });
      }
    },
    async open(id: string) {
      const generation = ++readGeneration;
      if (state.drafts[id]) {
        update({ reading: null, error: null });
        return;
      }
      update({ reading: id, error: null });
      try {
        const note = await api.read(id);
        if (generation === readGeneration) {
          draft(id, { note, saved: note, status: "saved", error: null });
          update({ reading: null });
        }
      } catch (error) {
        if (generation === readGeneration) update({ reading: null, error: message(error) });
      }
    },
    edit(id: string, patch: Partial<Pick<Note, "title" | "markdown" | "pinned">>) {
      const current = state.drafts[id];
      if (!current) return;
      const conflicted = current.error?.includes("NOTEBOOKS_CONFLICT") ?? false;
      draft(id, {
        ...current,
        note: { ...current.note, ...patch },
        status: conflicted ? "error" : "pending",
        error: conflicted ? current.error : null,
      });
      clearTimeout(timers.get(id));
      if (!conflicted)
        timers.set(
          id,
          setTimeout(() => void flush(id), delay),
        );
    },
    async reload(id: string) {
      clearTimeout(timers.get(id));
      timers.delete(id);
      if (saves.has(id)) await saves.get(id);
      const drafts = { ...state.drafts };
      delete drafts[id];
      update({ drafts });
      await this.open(id);
    },
    flush,
    async create(folder: string) {
      const note = await api.create({ title: "Untitled note", folder, markdown: "" });
      draft(note.id, { note, saved: note, status: "saved", error: null });
      upsert(note);
      return note.id;
    },
    async trash(id: string) {
      await flush(id);
      const d = state.drafts[id];
      if (!d || d.status !== "saved")
        throw new Error("Save or copy your draft before deleting this note.");
      const note = await api.trash(d.saved);
      upsert(note);
      const drafts = { ...state.drafts };
      delete drafts[id];
      update({ drafts });
    },
    async restore(id: string) {
      const meta = state.snapshot.notes.find((n) => n.id === id);
      if (!meta) return;
      const note = await api.restore(meta);
      upsert(note);
    },
    async folder(name: string) {
      await api.folder(name);
      await this.load();
    },
    async dispose() {
      disposing = true;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      for (const id of Object.keys(state.drafts)) await flush(id);
      disposed = true;
      listeners.clear();
    },
  };
}
export type NotebookModel = ReturnType<typeof createModel>;
export const message = (error: unknown) =>
  error instanceof Error ? error.message : "Amble Notebooks is unavailable. Try again.";
export function relativeDate(iso: string, now = Date.now()): string {
  const days = Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000));
  return days === 0
    ? "Today"
    : days === 1
      ? "Yesterday"
      : days < 7
        ? `${days} days ago`
        : new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
export function visibleNotes(snapshot: Snapshot, folder: string, query: string) {
  const needle = query.trim().toLocaleLowerCase();
  return snapshot.notes
    .filter((n) =>
      folder === "@trash"
        ? !!n.deletedAt
        : !n.deletedAt && (folder === "@all" || n.folder === folder),
    )
    .filter((n) => `${n.title} ${n.preview}`.toLocaleLowerCase().includes(needle))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
}
