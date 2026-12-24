import { randomUUID } from "node:crypto";
import type { PluginHandlerContext } from "@amble/plugin/server";
import type { NoteStore } from "./store";
import { createSourceMethods } from "./source-service";
import {
  summary,
  type Note,
  type Snapshot,
  type Scope,
  scopeSchema,
  noteSchema,
} from "../shared/notes";

export function createService(store: NoteStore, now = () => new Date().toISOString()) {
  let tail: Promise<unknown> = Promise.resolve();
  let stopped = false;
  async function authorize(scope: Scope, context: PluginHandlerContext) {
    if (stopped) throw new Error("NOTEBOOKS_STOPPED: The add-on has stopped.");
    scopeSchema.parse(scope);
    const workspace = await context.paseo.workspaces.ref(scope.workspaceId).refresh();
    if (
      !workspace ||
      workspace.id !== scope.workspaceId ||
      workspace.projectId !== scope.projectId ||
      workspace.archivingAt
    )
      throw new Error("NOTEBOOKS_SCOPE_DENIED: Select an active, authorized workspace.");
    return workspace.projectId;
  }
  function run<T>(
    scope: Scope,
    context: PluginHandlerContext,
    body: (projectId: string) => Promise<T>,
  ) {
    const task = tail.then(async () => {
      const projectId = await authorize(scope, context);
      const result = await body(projectId);
      if ((await authorize(scope, context)) !== projectId)
        throw new Error("NOTEBOOKS_SCOPE_DENIED: Workspace access changed.");
      return result;
    });
    tail = task.catch(() => {
      return undefined;
    });
    return task;
  }
  const find = (notes: Note[], id: string, deleted = false) => {
    const note = notes.find((n) => n.id === id && Boolean(n.deletedAt) === deleted);
    if (!note) throw new Error("NOTEBOOKS_NOT_FOUND: This note is unavailable.");
    return note;
  };
  const sources = createSourceMethods({ run, authorize, store, now });
  return {
    ...sources,
    snapshot(w: Scope, c: PluginHandlerContext, includeTrash = false): Promise<Snapshot> {
      return run(w, c, async (p) => ({
        notes: (await store.read(w.workspaceId, p))
          .filter((n) => includeTrash || !n.deletedAt)
          .map(summary),
        folders: await store.folders(w.workspaceId, p),
      }));
    },
    read(w: Scope, c: PluginHandlerContext, id: string) {
      return run(w, c, async (p) => find(await store.read(w.workspaceId, p), id));
    },
    search(w: Scope, c: PluginHandlerContext, query: string) {
      return run(w, c, async (p) => {
        const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
        return (await store.read(w.workspaceId, p))
          .filter(
            (n) =>
              !n.deletedAt &&
              words.every((word) => `${n.title}\n${n.markdown}`.toLocaleLowerCase().includes(word)),
          )
          .map(summary);
      });
    },
    create(
      w: Scope,
      c: PluginHandlerContext,
      input: { title: string; markdown: string; folder: string },
    ) {
      return run(w, c, async (p) => {
        if ((await store.read(w.workspaceId, p)).length >= 500)
          throw new Error("NOTEBOOKS_LIMIT: At most 500 notes per workspace.");
        const date = now();
        // Windows folder casing must match the physical directory's retained name.
        const folders = await store.folders(w.workspaceId, p);
        const folder =
          folders.find((name) => name.toLocaleLowerCase() === input.folder.toLocaleLowerCase()) ??
          input.folder;
        const note = noteSchema.parse({
          ...input,
          folder,
          id: randomUUID(),
          pinned: false,
          deletedAt: null,
          revision: 1,
          createdAt: date,
          updatedAt: date,
        });
        await authorize(w, c);
        await store.write(w.workspaceId, p, note);
        return note;
      });
    },
    change(
      w: Scope,
      c: PluginHandlerContext,
      id: string,
      expected: number,
      action: "save" | "append" | "trash" | "restore",
      patch: Partial<Pick<Note, "title" | "markdown" | "folder" | "pinned">> = {},
    ) {
      return run(w, c, async (p) => {
        const old = find(await store.read(w.workspaceId, p), id, action === "restore");
        if (old.revision !== expected)
          throw new Error(
            "NOTEBOOKS_CONFLICT: This note changed elsewhere. Your draft is retained. Copy it before reloading.",
          );
        if (patch.folder !== undefined && patch.folder !== old.folder)
          throw new Error("NOTEBOOKS_FOLDER_MOVE_UNSUPPORTED: Notes keep their original folder.");
        const note = noteSchema.parse({
          ...old,
          ...patch,
          markdown:
            action === "append"
              ? `${old.markdown}${old.markdown ? "\n\n" : ""}${patch.markdown}`
              : (patch.markdown ?? old.markdown),
          deletedAt: action === "trash" ? now() : action === "restore" ? null : old.deletedAt,
          revision: old.revision + 1,
          updatedAt: now(),
        });
        if ((await authorize(w, c)) !== p) throw new Error("NOTEBOOKS_SCOPE_DENIED");
        await store.write(w.workspaceId, p, note, old);
        return note;
      });
    },
    folder(w: Scope, c: PluginHandlerContext, folder: string) {
      return run(w, c, async (p) => {
        await authorize(w, c);
        await store.folder(w.workspaceId, p, folder);
        return null;
      });
    },
    dispose() {
      stopped = true;
      return tail.then(() => {
        return undefined;
      });
    },
  };
}
