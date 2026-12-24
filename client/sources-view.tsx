import type { PluginTheme } from "@amble/plugin";
import { Modal, TextInput, copyText, ScrollView } from "@amble/plugin/client/react-native";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Text, View } from "react-native";
import { message, relativeDate } from "./model";
import {
  contextHelp,
  contextLabels,
  insightsFor,
  visibleSources,
  type SourceModel,
  type SourceState,
} from "./source-model";
import { Button, Empty, NoteRow, type Styles } from "./ui";
import { Markdown } from "./markdown";
import {
  CUSTOM_TRANSFORMATION,
  contextSchema,
  sourceReference,
  transformations,
  type ContextLevel,
  type InsightSummary,
  type Source,
  type SourceSummary,
  type Transformation,
} from "../shared/sources";

const SHOWN_STEP = 20_000;
const REFRESH_MS = 5000;
type Dialog = "add" | "ask" | "custom" | "rename" | "delete";
type Pane = "folders" | "list" | "editor";
interface Common {
  s: Styles;
  theme: PluginTheme;
}
interface Form {
  title: string;
  origin: string;
  text: string;
  question: string;
}
const emptyForm: Form = { title: "", origin: "", text: "", question: "" };
const dialogTitles: Record<Dialog, string> = {
  add: "Add a source",
  ask: "Ask about sources",
  custom: "Custom transformation",
  rename: "Rename source",
  delete: "Delete source?",
};
const dialogActions: Record<Dialog, string> = {
  add: "Add source",
  ask: "Add to chat",
  custom: "Add to chat",
  rename: "Rename",
  delete: "Delete source",
};
const kindLabels = { url: "Web page", file: "File", text: "Text" } as const;

function emptyCopy(query: string, trash: boolean) {
  if (query) return { title: "No matching sources", detail: "Try another word." };
  if (trash)
    return {
      title: "No deleted sources",
      detail: "Deleted sources stay here until you restore them.",
    };
  return {
    title: "Add your first source",
    detail:
      "Paste text, or ask an agent to add a web page or file as a source. Then ask questions with citations.",
  };
}
function metaLine(source: SourceSummary) {
  const origin = source.origin ? ` · ${source.origin}` : "";
  return `${kindLabels[source.kind]}${origin} · ${source.length.toLocaleString()} characters · added ${relativeDate(source.createdAt)}`;
}
function rowDetail(source: SourceSummary) {
  const origin = source.origin ? ` · ${source.origin}` : "";
  return `${relativeDate(source.updatedAt)} · ${contextLabels[source.context]}${origin}`;
}

function Input({
  c,
  label,
  value,
  onChange,
  placeholder,
  multiline = false,
  autoFocus = false,
  maxLength,
}: {
  c: Common;
  label: string;
  value: string;
  onChange(value: string): void;
  placeholder?: string;
  multiline?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
}) {
  const tall = multiline ? { minHeight: 120, textAlignVertical: "top" as const } : null;
  return (
    <TextInput
      autoFocus={autoFocus}
      accessibilityLabel={label}
      placeholder={placeholder}
      placeholderTextColor={c.theme.colors.foregroundMuted}
      multiline={multiline}
      maxLength={maxLength}
      value={value}
      onChangeText={onChange}
      style={[c.s.input, tall]}
    />
  );
}

function ListHeader({
  c,
  compact,
  trash,
  query,
  setQuery,
  count,
  picked,
  busy,
  hasSources,
  onFolders,
  onAdd,
  onAsk,
  onToggleTrash,
}: {
  c: Common;
  compact: boolean;
  trash: boolean;
  query: string;
  setQuery(value: string): void;
  count: number;
  picked: number;
  busy: boolean;
  hasSources: boolean;
  onFolders(): void;
  onAdd(): void;
  onAsk(): void;
  onToggleTrash(): void;
}) {
  const { s, theme } = c;
  const selected = picked && !trash ? ` · ${picked} selected` : "";
  return (
    <View style={s.toolbar}>
      {compact && <Button {...c} label="Folders" icon="ChevronLeft" onPress={onFolders} />}
      <View style={s.row}>
        <Text style={[s.heading, s.fill]} numberOfLines={2}>
          {trash ? "Deleted sources" : "Sources"}
        </Text>
        {!trash && (
          <Button
            {...c}
            label="Add source"
            icon="FilePlus"
            primary
            disabled={busy}
            onPress={onAdd}
          />
        )}
      </View>
      <TextInput
        accessibilityLabel="Search sources"
        placeholder="Search sources"
        placeholderTextColor={theme.colors.foregroundMuted}
        value={query}
        onChangeText={setQuery}
        style={s.input}
      />
      <View style={s.row}>
        <Text style={[s.muted, s.fill]}>
          {count} {count === 1 ? "source" : "sources"}
          {selected}
        </Text>
        {!trash && (
          <Button
            {...c}
            label="Ask about sources"
            icon="MessageSquareText"
            disabled={busy || !hasSources}
            onPress={onAsk}
          />
        )}
        <Button
          {...c}
          label={trash ? "Back to sources" : "Show deleted sources"}
          icon={trash ? "Library" : "Trash2"}
          iconOnly={!trash}
          onPress={onToggleTrash}
        />
      </View>
    </View>
  );
}

function SourceRow({
  c,
  source,
  trash,
  selected,
  picked,
  onOpen,
  onPick,
}: {
  c: Common;
  source: SourceSummary;
  trash: boolean;
  selected: boolean;
  picked: boolean;
  onOpen(): void;
  onPick(): void;
}) {
  const { s } = c;
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <View style={s.fill}>
        <NoteRow label={source.title} selected={selected} onPress={onOpen} s={s}>
          <Text style={s.title} numberOfLines={1}>
            {source.title}
          </Text>
          <Text style={s.muted} numberOfLines={1}>
            {rowDetail(source)}
          </Text>
          <Text style={s.text} numberOfLines={1}>
            {trash ? "Select to restore" : source.preview || "No text"}
          </Text>
        </NoteRow>
      </View>
      {!trash && (
        <Button
          {...c}
          label={`${picked ? "Unselect" : "Select"} ${source.title}`}
          icon={picked ? "SquareCheck" : "Square"}
          iconOnly
          selected={picked}
          onPress={onPick}
        />
      )}
    </View>
  );
}

function ListBody({
  c,
  state,
  list,
  query,
  trash,
  selected,
  picked,
  onOpen,
  onPick,
  onRetry,
}: {
  c: Common;
  state: SourceState;
  list: SourceSummary[];
  query: string;
  trash: boolean;
  selected: string | null;
  picked: string[];
  onOpen(source: SourceSummary): void;
  onPick(id: string): void;
  onRetry(): void;
}) {
  const { s } = c;
  if (state.loading) return <Empty title="Loading sources..." s={s} />;
  if (state.error && !state.snapshot.sources.length)
    return (
      <Empty title="Sources unavailable" detail={state.error} s={s}>
        <Button {...c} label="Try again" onPress={onRetry} />
      </Empty>
    );
  if (!list.length) return <Empty {...emptyCopy(query, trash)} s={s} />;
  return (
    <ScrollView>
      {list.map((x) => (
        <SourceRow
          key={x.id}
          c={c}
          source={x}
          trash={trash}
          selected={selected === x.id}
          picked={picked.includes(x.id)}
          onOpen={() => onOpen(x)}
          onPick={() => onPick(x.id)}
        />
      ))}
    </ScrollView>
  );
}

function ContextPicker({
  c,
  source,
  onChange,
}: {
  c: Common;
  source: SourceSummary;
  onChange(level: ContextLevel): void;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={c.s.section}>What agents can see</Text>
      <View style={c.s.row}>
        {contextSchema.options.map((level) => (
          <Button
            {...c}
            key={level}
            label={contextLabels[level]}
            selected={source.context === level}
            onPress={() => onChange(level)}
          />
        ))}
      </View>
      <Text style={c.s.muted}>{contextHelp[source.context]}</Text>
    </View>
  );
}

function TransformationBar({
  c,
  busy,
  onRun,
  onCustom,
}: {
  c: Common;
  busy: boolean;
  onRun(transformation: Transformation): void;
  onCustom(): void;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={c.s.section}>Transformations</Text>
      <View style={c.s.row}>
        {transformations.map((t) => (
          <Button
            {...c}
            key={t.id}
            label={t.title}
            icon="Sparkles"
            disabled={busy}
            onPress={() => onRun(t)}
          />
        ))}
        <Button
          {...c}
          label="Custom prompt"
          icon="WandSparkles"
          disabled={busy}
          onPress={onCustom}
        />
      </View>
    </View>
  );
}

function InsightBody({
  c,
  body,
  busy,
  onCopy,
  onDelete,
}: {
  c: Common;
  body: string;
  busy: boolean;
  onCopy(text: string): void;
  onDelete(): void;
}) {
  return (
    <View style={{ gap: 8, paddingHorizontal: 16 }}>
      <Markdown markdown={body} onChange={() => {}} s={c.s} theme={c.theme} />
      <View style={c.s.row}>
        <Button {...c} label="Copy insight" icon="Copy" onPress={() => onCopy(body)} />
        <Button {...c} label="Delete insight" icon="Trash2" disabled={busy} onPress={onDelete} />
      </View>
    </View>
  );
}

function InsightItem({
  c,
  insight,
  body,
  expanded,
  busy,
  onToggle,
  onCopy,
  onDelete,
}: {
  c: Common;
  insight: InsightSummary;
  body: string | undefined;
  expanded: boolean;
  busy: boolean;
  onToggle(): void;
  onCopy(text: string): void;
  onDelete(): void;
}) {
  const { s } = c;
  return (
    <View style={{ gap: 4 }}>
      <NoteRow label={insight.title} selected={expanded} onPress={onToggle} s={s}>
        <Text style={s.title} numberOfLines={1}>
          {insight.title}
        </Text>
        <Text style={s.muted}>
          {insight.transformation} · {relativeDate(insight.createdAt)}
        </Text>
        {!expanded && (
          <Text style={s.text} numberOfLines={2}>
            {insight.preview}
          </Text>
        )}
      </NoteRow>
      {expanded && body === undefined && <Text style={s.muted}>Opening insight...</Text>}
      {expanded && body !== undefined && (
        <InsightBody c={c} body={body} busy={busy} onCopy={onCopy} onDelete={onDelete} />
      )}
    </View>
  );
}

function SourceText({
  c,
  full,
  shown,
  onMore,
}: {
  c: Common;
  full?: Source;
  shown: number;
  onMore(): void;
}) {
  if (!full) return <Text style={c.s.muted}>Opening...</Text>;
  const left = full.text.length - shown;
  return (
    <>
      <Text selectable style={c.s.body}>
        {full.text.slice(0, shown)}
      </Text>
      {left > 0 && (
        <Button
          {...c}
          label={`Show more (${left.toLocaleString()} characters left)`}
          onPress={onMore}
        />
      )}
    </>
  );
}

function DetailToolbar({
  c,
  compact,
  hasSource,
  busy,
  onBack,
  onRename,
  onDelete,
  onReference,
}: {
  c: Common;
  compact: boolean;
  hasSource: boolean;
  busy: boolean;
  onBack(): void;
  onRename(): void;
  onDelete(): void;
  onReference(): void;
}) {
  const { s } = c;
  return (
    <View style={s.toolbar}>
      <View style={s.row}>
        {compact && <Button {...c} label="Sources" icon="ChevronLeft" onPress={onBack} />}
        <Text style={[s.muted, s.fill]}>{hasSource ? "Source" : "Amble Notebooks"}</Text>
        {hasSource && (
          <Button {...c} label="Rename source" icon="Pencil" iconOnly onPress={onRename} />
        )}
        {hasSource && (
          <Button {...c} label="Delete source" icon="Trash2" iconOnly onPress={onDelete} />
        )}
      </View>
      {hasSource && (
        <View style={s.row}>
          <Button
            {...c}
            label="Reference in chat"
            icon="MessageSquareQuote"
            disabled={busy}
            onPress={onReference}
          />
        </View>
      )}
    </View>
  );
}

interface DetailActions {
  onContext(level: ContextLevel): void;
  onRun(transformation: Transformation): void;
  onCustom(): void;
  onToggleInsight(id: string): void;
  onCopy(text: string): void;
  onDeleteInsight(id: string): void;
  onMore(): void;
}
function InsightList({
  c,
  insights,
  bodies,
  openInsight,
  busy,
  actions,
}: {
  c: Common;
  insights: InsightSummary[];
  bodies: SourceState["insightBodies"];
  openInsight: string | null;
  busy: boolean;
  actions: DetailActions;
}) {
  const count = insights.length ? ` (${insights.length})` : "";
  return (
    <View style={{ gap: 4 }}>
      <Text style={c.s.section}>Insights{count}</Text>
      {!insights.length && (
        <Text style={c.s.muted}>
          None yet. A transformation saves its result here as an insight.
        </Text>
      )}
      {insights.map((i) => (
        <InsightItem
          key={i.id}
          c={c}
          insight={i}
          body={bodies[i.id]?.markdown}
          expanded={openInsight === i.id}
          busy={busy}
          onToggle={() => actions.onToggleInsight(i.id)}
          onCopy={actions.onCopy}
          onDelete={() => actions.onDeleteInsight(i.id)}
        />
      ))}
    </View>
  );
}

function SourceView({
  c,
  source,
  state,
  openInsight,
  shown,
  busy,
  actions,
}: {
  c: Common;
  source: SourceSummary;
  state: SourceState;
  openInsight: string | null;
  shown: number;
  busy: boolean;
  actions: DetailActions;
}) {
  const { s } = c;
  return (
    <ScrollView contentContainerStyle={s.editorContent}>
      <Text style={s.heading}>{source.title}</Text>
      <Text style={s.muted}>{metaLine(source)}</Text>
      <ContextPicker c={c} source={source} onChange={actions.onContext} />
      <TransformationBar c={c} busy={busy} onRun={actions.onRun} onCustom={actions.onCustom} />
      <InsightList
        c={c}
        insights={insightsFor(state.snapshot, source.id)}
        bodies={state.insightBodies}
        openInsight={openInsight}
        busy={busy}
        actions={actions}
      />
      <View style={{ gap: 4 }}>
        <Text style={s.section}>Text</Text>
        <SourceText c={c} full={state.opened[source.id]} shown={shown} onMore={actions.onMore} />
      </View>
    </ScrollView>
  );
}

function DetailBody({
  c,
  state,
  source,
  openInsight,
  shown,
  busy,
  actions,
}: {
  c: Common;
  state: SourceState;
  source: SourceSummary | undefined;
  openInsight: string | null;
  shown: number;
  busy: boolean;
  actions: DetailActions;
}) {
  if (source && state.reading === source.id) return <Empty title="Opening source..." s={c.s} />;
  if (!source)
    return (
      <Empty
        title="Research with sources"
        detail="Choose a source to read it, set what agents can see, and save insights from it."
        s={c.s}
      />
    );
  return (
    <SourceView
      c={c}
      source={source}
      state={state}
      openInsight={openInsight}
      shown={shown}
      busy={busy}
      actions={actions}
    />
  );
}

function AddFields({
  c,
  form,
  setField,
}: {
  c: Common;
  form: Form;
  setField(name: keyof Form, value: string): void;
}) {
  return (
    <>
      <Text style={c.s.muted}>
        Amble never fetches pages or reads files here. Paste the text, or ask an agent to fetch a
        page or read a file and add it as a source.
      </Text>
      <Input
        c={c}
        autoFocus
        label="Source title"
        placeholder="Title"
        maxLength={240}
        value={form.title}
        onChange={(v) => setField("title", v)}
      />
      <Input
        c={c}
        label="Where the text came from"
        placeholder="Where it came from (optional web address or file name)"
        maxLength={2000}
        value={form.origin}
        onChange={(v) => setField("origin", v)}
      />
      <Input
        c={c}
        multiline
        label="Source text"
        placeholder="Paste the text"
        maxLength={400000}
        value={form.text}
        onChange={(v) => setField("text", v)}
      />
    </>
  );
}
function AskFields({
  c,
  form,
  setField,
  pickedCount,
}: {
  c: Common;
  form: Form;
  setField(name: keyof Form, value: string): void;
  pickedCount: number;
}) {
  const plural = pickedCount === 1 ? "" : "s";
  return (
    <>
      <Text style={c.s.muted}>
        {pickedCount
          ? `The prompt names the ${pickedCount} source${plural} you selected.`
          : "No sources selected: the agent searches all sources whose context is on."}
      </Text>
      <Input
        c={c}
        autoFocus
        multiline
        label="Question"
        placeholder="What do you want to know?"
        value={form.question}
        onChange={(v) => setField("question", v)}
      />
    </>
  );
}
function CustomFields({
  c,
  form,
  setField,
}: {
  c: Common;
  form: Form;
  setField(name: keyof Form, value: string): void;
}) {
  return (
    <>
      <Input
        c={c}
        label="Transformation name"
        placeholder="Name (optional)"
        maxLength={80}
        value={form.title}
        onChange={(v) => setField("title", v)}
      />
      <Input
        c={c}
        autoFocus
        multiline
        label="What the agent should do"
        placeholder="What should the agent do with this source?"
        value={form.question}
        onChange={(v) => setField("question", v)}
      />
    </>
  );
}
function DialogFields({
  c,
  dialog,
  form,
  setField,
  sourceTitle,
  pickedCount,
}: {
  c: Common;
  dialog: Dialog;
  form: Form;
  setField(name: keyof Form, value: string): void;
  sourceTitle: string;
  pickedCount: number;
}) {
  if (dialog === "delete")
    return (
      <Text style={c.s.text}>
        Move “{sourceTitle}” to Recently deleted? You can restore it later. Agents will no longer be
        able to read it.
      </Text>
    );
  if (dialog === "rename")
    return (
      <Input
        c={c}
        autoFocus
        label="New source title"
        value={form.title}
        onChange={(v) => setField("title", v)}
      />
    );
  if (dialog === "ask")
    return <AskFields c={c} form={form} setField={setField} pickedCount={pickedCount} />;
  if (dialog === "custom") return <CustomFields c={c} form={form} setField={setField} />;
  return <AddFields c={c} form={form} setField={setField} />;
}

function DialogShell({
  c,
  dialog,
  busy,
  error,
  onClose,
  onSubmit,
  children,
}: {
  c: Common;
  dialog: Dialog | null;
  busy: boolean;
  error: string | null;
  onClose(): void;
  onSubmit(): void;
  children: ReactNode;
}) {
  return (
    <Modal
      open={dialog !== null}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
      title={dialog ? dialogTitles[dialog] : ""}
    >
      <Modal.Content>
        {children}
        {error && (
          <Text accessibilityRole="alert" style={c.s.error}>
            {error}
          </Text>
        )}
        <View style={c.s.row}>
          <Button {...c} label="Cancel" disabled={busy} onPress={onClose} />
          <Button
            {...c}
            primary
            label={dialog ? dialogActions[dialog] : ""}
            disabled={busy}
            onPress={onSubmit}
          />
        </View>
      </Modal.Content>
    </Modal>
  );
}

export function SourcesPanes({
  model,
  theme,
  s,
  compact,
  pane,
  setPane,
  workspaceId,
  visible,
  ask,
  transform,
}: {
  model: SourceModel;
  theme: PluginTheme;
  s: Styles;
  compact: boolean;
  pane: Pane;
  setPane(pane: Pane): void;
  workspaceId: string;
  visible: boolean;
  /**
   * Puts the prompt in the person's chat (or copies it) and resolves with the notice to show.
   * Rejects with a message the person can read.
   */
  ask(sourceIds: string[], question: string): Promise<string>;
  transform(
    source: SourceSummary,
    transformation: Transformation,
    instruction?: string,
  ): Promise<string>;
}) {
  const c = useMemo(() => ({ s, theme }), [s, theme]);
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot);
  const [selected, setSelected] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [trash, setTrash] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [openInsight, setOpenInsight] = useState<string | null>(null);
  const [shown, setShown] = useState(SHOWN_STEP);
  const list = useMemo(
    () => visibleSources(state.snapshot, query, trash),
    [state.snapshot, query, trash],
  );
  const source = state.snapshot.sources.find((x) => x.id === selected && !x.deletedAt);

  useEffect(() => {
    if (!visible) return undefined;
    const timer = setInterval(() => void model.load(true), REFRESH_MS);
    return () => clearInterval(timer);
  }, [model, visible]);

  async function perform(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await fn();
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }
  function openSource(id: string) {
    setSelected(id);
    setOpenInsight(null);
    setShown(SHOWN_STEP);
    setPane("editor");
    setNotice(null);
    void model.open(id);
  }
  function showDialog(kind: Dialog) {
    setDialog(kind);
    setDialogError(null);
    setForm({ ...emptyForm, title: kind === "rename" ? (source?.title ?? "") : "" });
  }
  const setField = (name: keyof Form, value: string) => setForm((f) => ({ ...f, [name]: value }));
  const togglePicked = (id: string) =>
    setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));
  async function addSource() {
    const label = form.origin.trim();
    const kind = /^https?:\/\//i.test(label) ? "url" : label ? "file" : "text";
    const title = form.title.trim() || `Pasted text ${new Date().toLocaleDateString()}`;
    const id = await model.add({ title, kind, origin: label, text: form.text, context: "full" });
    openSource(id);
    setNotice("Source added. Run a transformation or ask about it in your chat.");
  }
  async function renameSource() {
    const title = form.title.trim();
    if (!source || !title || title.length > 240)
      throw new Error("Use a title between 1 and 240 characters.");
    await model.rename(source.id, title);
  }
  async function deleteSource() {
    if (!source) return;
    await model.trash(source.id);
    setSelected(null);
    setPane("list");
  }
  async function askAgent() {
    const ids = picked.filter((id) => state.snapshot.sources.some((x) => x.id === id));
    setNotice(await ask(ids, form.question));
  }
  async function customTransformation() {
    const instruction = form.question.trim();
    if (!source || !instruction)
      throw new Error("Write what the agent should do with this source.");
    const title = form.title.trim() || "Custom";
    setNotice(
      await transform(
        source,
        { id: CUSTOM_TRANSFORMATION, title, prompt: instruction },
        instruction,
      ),
    );
  }
  const submitters: Record<Dialog, () => Promise<void>> = {
    add: addSource,
    rename: renameSource,
    delete: deleteSource,
    ask: askAgent,
    custom: customTransformation,
  };
  async function submitDialog() {
    if (!dialog) return;
    setDialogError(null);
    try {
      await submitters[dialog]();
      setDialog(null);
    } catch (error) {
      setDialogError(message(error));
    }
  }
  async function runTransformation(t: Transformation) {
    if (!source) return;
    setNotice(await transform(source, t));
  }
  const actions: DetailActions = {
    onContext: (level) => source && void perform(() => model.setContext(source.id, level)),
    onRun: (t) => void perform(() => runTransformation(t)),
    onCustom: () => showDialog("custom"),
    onToggleInsight(id) {
      const opening = openInsight !== id;
      setOpenInsight(opening ? id : null);
      if (opening) void model.openInsight(id);
    },
    onCopy: (text) =>
      void perform(async () => {
        await copyText(text);
        setNotice("Insight copied.");
      }),
    onDeleteInsight: (id) =>
      void perform(async () => {
        await model.deleteInsight(id);
        setOpenInsight(null);
      }),
    onMore: () => setShown((n) => n + SHOWN_STEP),
  };
  const reference = () =>
    source &&
    perform(async () => {
      await copyText(sourceReference(source, workspaceId));
      setNotice("Reference copied. Paste it into your agent's chat.");
    });
  const openRow = (x: SourceSummary) =>
    trash
      ? void perform(async () => {
          await model.restore(x.id);
          setNotice("Source restored.");
        })
      : openSource(x.id);
  return (
    <>
      {(!compact || pane === "list") && (
        <View style={compact ? s.fill : s.list}>
          <ListHeader
            c={c}
            compact={compact}
            trash={trash}
            query={query}
            setQuery={setQuery}
            count={list.length}
            picked={picked.length}
            busy={busy || state.loading}
            hasSources={state.snapshot.sources.some((x) => !x.deletedAt)}
            onFolders={() => setPane("folders")}
            onAdd={() => showDialog("add")}
            onAsk={() => showDialog("ask")}
            onToggleTrash={() => {
              setTrash(!trash);
              setSelected(null);
            }}
          />
          <ListBody
            c={c}
            state={state}
            list={list}
            query={query}
            trash={trash}
            selected={selected}
            picked={picked}
            onOpen={openRow}
            onPick={togglePicked}
            onRetry={() => void model.load()}
          />
        </View>
      )}
      {(!compact || pane === "editor") && (
        <View style={s.fill}>
          <DetailToolbar
            c={c}
            compact={compact}
            hasSource={Boolean(source)}
            busy={busy}
            onBack={() => setPane("list")}
            onRename={() => showDialog("rename")}
            onDelete={() => showDialog("delete")}
            onReference={() => void reference()}
          />
          {notice && (
            <View style={s.notice}>
              <Text accessibilityLiveRegion="polite" selectable style={s.text}>
                {notice}
              </Text>
              <Button {...c} label="Dismiss" onPress={() => setNotice(null)} />
            </View>
          )}
          <DetailBody
            c={c}
            state={state}
            source={source}
            openInsight={openInsight}
            shown={shown}
            busy={busy}
            actions={actions}
          />
        </View>
      )}
      <DialogShell
        c={c}
        dialog={dialog}
        busy={busy}
        error={dialogError}
        onClose={() => setDialog(null)}
        onSubmit={() => void perform(submitDialog)}
      >
        {dialog && (
          <DialogFields
            c={c}
            dialog={dialog}
            form={form}
            setField={setField}
            sourceTitle={source?.title ?? ""}
            pickedCount={picked.length}
          />
        )}
      </DialogShell>
    </>
  );
}
