import type { PluginServerContext } from "@amble/plugin/server";
import { createService, createStore } from "./server/index";
import * as a from "./shared/actions";
import { reference } from "./shared/notes";
import { sourceReference } from "./shared/sources";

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
  server.handle(a.listSources, (i, c) => service.listSources(i, c, i.ids));
  server.handle(a.searchSources, (i, c) => service.searchSources(i, c, i));
  server.handle(a.readSource, (i, c) => service.readSourceForAgent(i, c, i));
  server.handle(a.addSource, (i, c) => service.addSource(i, c, i));
  server.handle(a.saveInsight, (i, c) => service.saveInsight(i, c, i));
  server.handle(a.listInsights, (i, c) => service.listInsights(i, c, i));
  server.handle(a.readInsight, (i, c) => service.readInsightForAgent(i, c, i));
  server.handle(a.sourcesSnapshot, (i, c) => service.sourceSnapshot(i, c));
  server.handle(a.readSourcePanel, (i, c) => service.readSourcePanel(i, c, i.id));
  server.handle(a.readInsightPanel, (i, c) => service.readInsightPanel(i, c, i.id));
  server.handle(a.saveSource, (i, c) =>
    service.changeSource(i, c, i.id, i.expectedRevision, "save", {
      title: i.title,
      context: i.context,
    }),
  );
  server.handle(a.trashSource, (i, c) =>
    service.changeSource(i, c, i.id, i.expectedRevision, "trash"),
  );
  server.handle(a.restoreSource, (i, c) =>
    service.changeSource(i, c, i.id, i.expectedRevision, "restore"),
  );
  server.handle(a.deleteInsight, (i, c) => service.deleteInsight(i, c, i.id, i.expectedRevision));
  server.handle(a.sourceAttachments.search, async (i, c) => {
    const workspace = await c.paseo.workspaces.ref(i.workspaceId).refresh();
    if (!workspace || workspace.archivingAt) throw new Error("NOTEBOOKS_SCOPE_DENIED");
    const sources = await service.attachableSources(
      { workspaceId: i.workspaceId, projectId: workspace.projectId },
      c,
      i.query,
    );
    return {
      items: sources.slice(0, 50).map((source) => ({
        id: source.id,
        title: source.title,
        subtitle: source.origin || "Source",
        url: `amble-notebooks://${encodeURIComponent(i.workspaceId)}/sources/${source.id}`,
        identifier: source.id,
        resourceType: "Amble source",
        text: sourceReference(source, i.workspaceId),
      })),
    };
  });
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
