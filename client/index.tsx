import { useMemo, useState } from "react";
import {
  useRpc,
  useWorkspace,
  type PluginWorkspacePanelProps,
  type PluginScreenProps,
} from "@amble/plugin/client";
import { Text, View, useWindowDimensions } from "react-native";
import * as a from "../shared/actions";
import { createModel, type NotebookModel } from "./model";
import { NotebookView } from "./view";

const models = new Map<string, NotebookModel>();
export async function clearModels() {
  await Promise.all([...models.values()].map((m) => m.dispose()));
  models.clear();
}
export function NotebookPanel(props: PluginWorkspacePanelProps) {
  const projectId = useWorkspace(props.workspaceId, (workspace) => workspace.projectId);
  if (!projectId)
    return <Text style={{ color: props.theme.colors.foreground }}>Workspace unavailable.</Text>;
  return (
    <Connected projectId={projectId} key={`${props.host.id}:${props.workspaceId}`} {...props} />
  );
}
function Connected(props: PluginWorkspacePanelProps & { projectId: string }) {
  const snapshot = useRpc(a.notebookSnapshot);
  const read = useRpc(a.readNote);
  const create = useRpc(a.createNote);
  const save = useRpc(a.saveNote);
  const trash = useRpc(a.trashNote);
  const restore = useRpc(a.restoreNote);
  const folder = useRpc(a.addFolder);
  const search = useRpc(a.searchNotes);
  const w = props.workspaceId;
  const projectId = props.projectId;
  const windowSize = useWindowDimensions();
  const [width, setWidth] = useState(windowSize.width);
  const key = `${props.host.id}:${projectId}:${w}`;
  const model = useMemo(() => {
    const existing = models.get(key);
    if (existing) return existing;
    const next = createModel({
      snapshot: () => snapshot({ projectId, workspaceId: w }),
      read: (id) => read({ projectId, workspaceId: w, id }),
      create: (input) => create({ ...input, projectId, workspaceId: w }),
      save: (note) =>
        save({
          projectId,
          workspaceId: w,
          id: note.id,
          title: note.title,
          folder: note.folder,
          markdown: note.markdown,
          pinned: note.pinned,
          expectedRevision: note.revision,
        }),
      trash: (note) =>
        trash({ projectId, workspaceId: w, id: note.id, expectedRevision: note.revision }),
      restore: (note) =>
        restore({ projectId, workspaceId: w, id: note.id, expectedRevision: note.revision }),
      folder: (name) => folder({ projectId, workspaceId: w, folder: name }),
    });
    models.set(key, next);
    return next;
  }, [key]);
  const searchNotes = useMemo(
    () => (query: string) => search({ projectId, workspaceId: w, query }),
    [search, w, projectId],
  );
  return (
    <View
      style={{ flex: 1, minWidth: 0 }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <NotebookView
        model={model}
        workspaceId={w}
        theme={props.theme}
        compact={props.layout.compact || width < 1000}
        visible={props.layout.visible}
        search={searchNotes}
      />
    </View>
  );
}
export function NotebookScreen(props: PluginScreenProps) {
  const workspaceId = props.params.workspaceId;
  if (!workspaceId)
    return (
      <View style={{ flex: 1, padding: 24, backgroundColor: props.theme.colors.surface0 }}>
        <Text style={{ color: props.theme.colors.foreground }}>
          Open Notebooks from a workspace or its Command Center.
        </Text>
      </View>
    );
  return <NotebookPanel {...props} context="workspace" workspaceId={workspaceId} />;
}
