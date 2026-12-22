import type { PluginServerContext } from "@amble/plugin/server";
import { createService, createStore } from "./server/index";
import * as a from "./shared/actions";
import { reference } from "./shared/notes";

export default function contribute(server: PluginServerContext) {
  if (!server.host?.dataDirectory)
    throw new Error("NOTEBOOKS_STORAGE_UNAVAILABLE: Update this computer to use Amble Notebooks.");
  const service = createService(createStore(server.host.dataDirectory));
  server.handle(a.listNotes, (i, c) => service.snapshot(i, c));
  server.handle(a.notebookSnapshot, (i, c) => service.snapshot(i, c, true));
  server.handle(a.searchNotes, (i, c) => service.search(i, c, i.query));
  server.handle(a.readNote, (i, c) => service.read(i, c, i.id));
  server.handle(a.createNote, (i, c) => service.create(i, c, i));
  server.handle(a.appendNote, (i, c) =>
    service.change(i, c, i.id, i.expectedRevision, "append", { markdown: i.markdown }),
  );
  server.handle(a.saveNote, (i, c) => service.change(i, c, i.id, i.expectedRevision, "save", i));
  server.handle(a.trashNote, (i, c) => service.change(i, c, i.id, i.expectedRevision, "trash"));
  server.handle(a.restoreNote, (i, c) => service.change(i, c, i.id, i.expectedRevision, "restore"));
  server.handle(a.addFolder, (i, c) => service.folder(i, c, i.folder));
  server.handle(a.noteAttachments.search, async (i, c) => {
    // The public attachment picker supplies workspaceId and query, never projectId.
    const workspace = await c.paseo.workspaces.ref(i.workspaceId).refresh();
    if (!workspace || workspace.archivingAt) throw new Error("NOTEBOOKS_SCOPE_DENIED");
    const notes = await service.search(
      { workspaceId: i.workspaceId, projectId: workspace.projectId },
      c,
      i.query,
    );
    return {
      items: notes.slice(0, 50).map((note) => ({
        id: note.id,
        title: note.title,
        subtitle: note.folder || "Notes",
        url: `amble-notebooks://${encodeURIComponent(i.workspaceId)}/${note.id}`,
        identifier: note.id,
        resourceType: "Amble note",
        text: reference(note, i.workspaceId),
      })),
    };
  });
  return () => service.dispose();
}
