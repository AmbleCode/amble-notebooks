import { useMemo, useRef, useState } from "react";
import {
  useComposers,
  useRpc,
  useWorkspace,
  type PluginWorkspacePanelProps,
  type PluginScreenProps,
} from "@amble/plugin/client";
import { copyText } from "@amble/plugin/client/react-native";
import { Text, View, useWindowDimensions } from "react-native";
import * as a from "../shared/actions";
import { createModel, type NotebookModel } from "./model";
import { NotebookView } from "./view";
import { createSourceModel, type SourceModel } from "./source-model";
import { deliverPrompt, deliveryNotice, type Delivery } from "./delivery";
import {
  askPrompt,
  transformationPrompt,
  type SourceSummary,
  type Transformation,
} from "../shared/sources";

const models = new Map<string, NotebookModel>();
const sourceModels = new Map<string, SourceModel>();
export async function clearModels() {
  await Promise.all([...models.values()].map((m) => m.dispose()));
  models.clear();
  sourceModels.forEach((m) => m.dispose());
  sourceModels.clear();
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
  const sourcesSnapshot = useRpc(a.sourcesSnapshot);
  const readSource = useRpc(a.readSourcePanel);
  const readInsight = useRpc(a.readInsightPanel);
  const addSource = useRpc(a.addSource);
  const saveSource = useRpc(a.saveSource);
  const trashSource = useRpc(a.trashSource);
  const restoreSource = useRpc(a.restoreSource);
  const deleteInsight = useRpc(a.deleteInsight);
  const composers = useComposers({ focused: true });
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
  // The model outlives renders, so it reaches the latest RPC functions through a ref.
  const rpc = useRef({
    sourcesSnapshot,
    readSource,
    readInsight,
    addSource,
    saveSource,
    trashSource,
    restoreSource,
    deleteInsight,
  });
  rpc.current = {
    sourcesSnapshot,
    readSource,
    readInsight,
    addSource,
    saveSource,
    trashSource,
    restoreSource,
    deleteInsight,
  };
  const sources = useMemo(() => {
    const existing = sourceModels.get(key);
    if (existing) return existing;
    const scope = { projectId, workspaceId: w };
    const next = createSourceModel({
      snapshot: () => rpc.current.sourcesSnapshot(scope),
      read: (id) => rpc.current.readSource({ ...scope, id }),
      readInsight: (id) => rpc.current.readInsight({ ...scope, id }),
      add: (input) => rpc.current.addSource({ ...scope, ...input }),
      save: (x) =>
        rpc.current.saveSource({
          ...scope,
          id: x.id,
          title: x.title,
          context: x.context,
          expectedRevision: x.revision,
        }),
      trash: (x) => rpc.current.trashSource({ ...scope, id: x.id, expectedRevision: x.revision }),
      restore: (x) =>
        rpc.current.restoreSource({ ...scope, id: x.id, expectedRevision: x.revision }),
      deleteInsight: (x) =>
        rpc.current.deleteInsight({ ...scope, id: x.id, expectedRevision: x.revision }),
    });
    sourceModels.set(key, next);
    return next;
  }, [key, projectId, w]);
  // The composer list changes as the person moves between chats; the callbacks read the latest.
  const composersRef = useRef(composers);
  composersRef.current = composers;
  const deliver = useMemo(
    () =>
      (prompt: string): Promise<Delivery> =>
        deliverPrompt(prompt, composersRef.current, copyText),
    [],
  );
  const ask = useMemo(
    () => async (sourceIds: string[], question: string) => {
      const known = sources.getSnapshot().snapshot.sources;
      const chosen = sourceIds.flatMap((id) => known.filter((x) => x.id === id && !x.deletedAt));
      return deliveryNotice(await deliver(askPrompt({ sources: chosen, question })), "Question");
    },
    [sources, deliver],
  );
  const transform = useMemo(
    () => async (source: SourceSummary, transformation: Transformation, instruction?: string) =>
      deliveryNotice(
        await deliver(transformationPrompt({ source, transformation, instruction })),
        `"${transformation.title}" request`,
      ),
    [deliver],
  );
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
        sources={sources}
        ask={ask}
        transform={transform}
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
