import type { PluginTheme } from "@amble/plugin";
import { Modal, TextInput, copyText, ScrollView } from "@amble/plugin/client/react-native";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Text, View, type TextInput as NativeInput } from "react-native";
import { type NotebookModel, message, relativeDate, visibleNotes } from "./model";
import { Button, Empty, NoteRow, styles } from "./ui";
import { Markdown } from "./markdown";
import { formatMarkdown, type Format } from "./format";
import { shortcuts } from "./web";
import { SourcesPanes } from "./sources-view";
import type { SourceModel } from "./source-model";
import { folderSchema, reference, type NoteSummary } from "../shared/notes";
import type { SourceSummary, Transformation } from "../shared/sources";

const formats: { kind: Format; label: string; icon: string }[] = [
  { kind: "heading", label: "Heading", icon: "Heading2" },
  { kind: "bold", label: "Bold", icon: "Bold" },
  { kind: "italic", label: "Italic", icon: "Italic" },
  { kind: "checklist", label: "Checklist", icon: "ListChecks" },
  { kind: "list", label: "List", icon: "List" },
  { kind: "code", label: "Code", icon: "Code" },
];

const noteId = (item: NoteSummary) => item.id;
export function NotebookView({
  model,
  sources,
  ask,
  transform,
  theme,
  compact,
  workspaceId,
  search,
  visible = true,
}: {
  model: NotebookModel;
  sources: SourceModel;
  ask(sourceIds: string[], question: string): Promise<string>;
  transform(
    source: SourceSummary,
    transformation: Transformation,
    instruction?: string,
  ): Promise<string>;
  theme: PluginTheme;
  compact: boolean;
  workspaceId: string;
  visible?: boolean;
  search(query: string): Promise<NoteSummary[]>;
}) {
  const state = useSyncExternalStore(model.subscribe, model.getSnapshot);
  const s = useMemo(() => styles(theme), [theme]);
  const [pane, setPane] = useState<"folders" | "list" | "editor">("list");
  const [section, setSection] = useState<"notes" | "sources">("notes");
  const sourceCount = useSyncExternalStore(
    sources.subscribe,
    sources.getSnapshot,
  ).snapshot.sources.filter((x) => !x.deletedAt).length;
  const [folder, setFolder] = useState("@all");
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<string[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [editing, setEditing] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<
    "delete" | "rename" | "folder" | "shortcuts" | "reload" | null
  >(null);
  const [dialogValue, setDialogValue] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [titleHeight, setTitleHeight] = useState(44);
  const [focusSearch, setFocusSearch] = useState(false);
  const [focusTitle, setFocusTitle] = useState(false);
  const input = useRef<NativeInput>(null);
  const root = useRef<View>(null);
  const searchInput = useRef<NativeInput>(null);
  const titleInput = useRef<NativeInput>(null);
  const selection = useRef({ start: 0, end: 0 });
  const draft = selected ? state.drafts[selected] : undefined;
  const note = draft?.note;
  const trash = folder === "@trash";
  const list = visibleNotes(state.snapshot, folder, "").filter((n) =>
    !query.trim() || trash
      ? !query.trim() ||
        `${n.title} ${n.preview}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
      : results?.includes(n.id),
  );
  const folderLabel =
    folder === "@all" ? "All notes" : trash ? "Recently deleted" : folder || "Notes";
  const button = { s, theme };

  useEffect(() => {
    void model.load();
  }, [model]);
  useEffect(() => {
    void sources.load();
  }, [sources]);
  useEffect(() => {
    if (pane === "list" && focusSearch) {
      searchInput.current?.focus();
      setFocusSearch(false);
    }
  }, [pane, focusSearch]);
  useEffect(() => {
    if (pane === "editor" && focusTitle && note) {
      titleInput.current?.focus();
      setFocusTitle(false);
    }
  }, [pane, focusTitle, note]);
  useEffect(() => {
    let active = true;
    if (!query.trim() || trash) {
      setResults(null);
      setSearching(false);
      setSearchError(null);
      return;
    }
    setResults(null);
    setSearching(true);
    setSearchError(null);
    const timer = setTimeout(() => {
      void search(query).then(
        (notes) => {
          if (active) {
            setResults(notes.map(noteId));
            setSearching(false);
          }
          return undefined;
        },
        (error) => {
          if (active) {
            setSearchError(message(error));
            setSearching(false);
          }
          return undefined;
        },
      );
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, trash, search, state.snapshot]);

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
  function open(id: string) {
    setSection("notes");
    setSelected(id);
    setPane("editor");
    setEditing(true);
    setNotice(null);
    selection.current = { start: 0, end: 0 };
    void model.open(id);
  }
  function newNote() {
    setSection("notes");
    void perform(async () => {
      const id = await model.create(folder.startsWith("@") ? "" : folder);
      open(id);
      setFocusTitle(true);
    });
  }
  function format(kind: Format) {
    if (!note) return;
    const result = formatMarkdown(
      note.markdown,
      selection.current.start,
      selection.current.end,
      kind,
    );
    model.edit(note.id, { markdown: result.text });
    selection.current = { start: result.start, end: result.end };
    setEditing(true);
    input.current?.focus();
  }
  useEffect(
    () =>
      visible
        ? shortcuts(root.current, (key, shift) => {
            if (key === "n" && shift) {
              newNote();
              return true;
            }
            if (key === "f" && shift) {
              setPane("list");
              setFocusSearch(true);
              return true;
            }
            if (pane !== "editor" || !note) return false;
            if (key === "s") {
              void model.flush(note.id);
              return true;
            }
            if ((key === "b" || key === "i") && input.current?.isFocused()) {
              format(key === "b" ? "bold" : "italic");
              return true;
            }
            return false;
          })
        : undefined,
    [pane, note, folder, busy, visible],
  );

  async function copyReference() {
    if (!note) return;
    await model.flush(note.id);
    if (model.getSnapshot().drafts[note.id]?.status !== "saved")
      throw new Error(
        "Save this draft before referencing it. You can copy the draft to preserve it.",
      );
    await copyText(reference(model.getSnapshot().drafts[note.id]!.saved, workspaceId));
    setNotice("Reference copied. Paste it into your agent's chat.");
  }
  function showDialog(kind: typeof dialog) {
    setDialog(kind);
    setDialogValue(kind === "rename" ? (note?.title ?? "") : "");
    setDialogError(null);
  }
  async function submitDialog() {
    setDialogError(null);
    try {
      if (dialog === "folder") {
        const name = folderSchema.parse(dialogValue);
        if (!name) throw new Error("Enter a folder name.");
        await model.folder(name);
        setFolder(name);
        setPane("list");
      }
      if (dialog === "rename" && note) {
        if (!dialogValue.trim() || dialogValue.trim().length > 240)
          throw new Error("Use a title between 1 and 240 characters.");
        model.edit(note.id, { title: dialogValue.trim() });
        await model.flush(note.id);
        if (model.getSnapshot().drafts[note.id]?.status !== "saved")
          throw new Error(
            model.getSnapshot().drafts[note.id]?.error ?? "This note has not saved yet.",
          );
      }
      if (dialog === "delete" && note) {
        await model.trash(note.id);
        setSelected(null);
        setPane("list");
      }
      if (dialog === "reload" && note) await model.reload(note.id);
      setDialog(null);
    } catch (error) {
      setDialogError(message(error));
    }
  }
  function chooseFolder(value: string) {
    setSection("notes");
    setFolder(value);
    setSelected(null);
    setPane("list");
    setQuery("");
  }
  return (
    <View ref={root} style={s.root}>
      <View style={s.split}>
        {(!compact || pane === "folders") && (
          <View style={compact ? s.fill : s.sidebar}>
            <ScrollView contentContainerStyle={compact ? s.content : { gap: 24 }}>
              <View style={s.row}>
                <Text style={[s.heading, s.fill]}>Notebooks</Text>
                <Button
                  {...button}
                  icon="Keyboard"
                  iconOnly
                  label="Keyboard shortcuts"
                  onPress={() => showDialog("shortcuts")}
                />
              </View>
              <View style={{ gap: 4 }}>
                <Button
                  {...button}
                  label="All notes"
                  icon="Layers"
                  selected={section === "notes" && folder === "@all"}
                  onPress={() => chooseFolder("@all")}
                />
                <Button
                  {...button}
                  label="Notes"
                  icon="NotebookPen"
                  selected={section === "notes" && folder === ""}
                  onPress={() => chooseFolder("")}
                />
              </View>
              <View style={{ gap: 4 }}>
                <Text style={s.muted}>Folders</Text>
                {state.snapshot.folders.map((name) => (
                  <Button
                    {...button}
                    key={name}
                    label={name}
                    icon="Folder"
                    selected={section === "notes" && folder === name}
                    onPress={() => chooseFolder(name)}
                  />
                ))}
                <Button
                  {...button}
                  label="New folder"
                  icon="FolderPlus"
                  onPress={() => showDialog("folder")}
                />
              </View>
              <Button
                {...button}
                label="Recently deleted"
                icon="Trash2"
                selected={section === "notes" && trash}
                onPress={() => chooseFolder("@trash")}
              />
              <View style={{ gap: 4 }}>
                <Text style={s.muted}>Research</Text>
                <Button
                  {...button}
                  label={sourceCount ? `Sources (${sourceCount})` : "Sources"}
                  icon="Library"
                  selected={section === "sources"}
                  onPress={() => {
                    setSection("sources");
                    setPane("list");
                  }}
                />
              </View>
            </ScrollView>
          </View>
        )}
        {section === "sources" && (
          <SourcesPanes
            model={sources}
            theme={theme}
            s={s}
            compact={compact}
            pane={pane}
            setPane={setPane}
            workspaceId={workspaceId}
            visible={visible}
            ask={ask}
            transform={transform}
          />
        )}
        {section === "notes" && (!compact || pane === "list") && (
          <View style={compact ? s.fill : s.list}>
            <View style={s.toolbar}>
              {compact && (
                <Button
                  {...button}
                  label="Folders"
                  icon="ChevronLeft"
                  onPress={() => setPane("folders")}
                />
              )}
              <View style={s.row}>
                <Text style={[s.heading, s.fill]} numberOfLines={2}>
                  {folderLabel}
                </Text>
                {!trash && (
                  <Button
                    {...button}
                    label="New note"
                    icon="SquarePen"
                    primary
                    disabled={busy || state.loading}
                    onPress={newNote}
                  />
                )}
              </View>
              <TextInput
                ref={searchInput}
                accessibilityLabel="Search notes"
                placeholder="Search notes"
                placeholderTextColor={theme.colors.foregroundMuted}
                value={query}
                onChangeText={setQuery}
                style={s.input}
              />
              <Text style={s.muted}>
                {searching
                  ? "Searching..."
                  : `${list.length} ${list.length === 1 ? "note" : "notes"}`}
              </Text>
            </View>
            {state.loading ? (
              <Empty title="Loading notes..." s={s} />
            ) : state.error ? (
              <Empty title="Notes unavailable" detail={state.error} s={s}>
                <Button {...button} label="Try again" onPress={() => void model.load()} />
              </Empty>
            ) : searchError ? (
              <Empty title="Search unavailable" detail={searchError} s={s}>
                <Button {...button} label="Clear search" onPress={() => setQuery("")} />
              </Empty>
            ) : !list.length && !searching ? (
              <Empty
                title={
                  query
                    ? "No matching notes"
                    : trash
                      ? "No deleted notes"
                      : "A place for your thoughts"
                }
                detail={
                  query
                    ? "Try another word or folder."
                    : trash
                      ? "Deleted notes stay here until you restore them."
                      : "Write a note, then reference it in an Amble chat."
                }
                s={s}
              />
            ) : (
              <ScrollView>
                {list.map((n, i) => (
                  <View key={n.id}>
                    {(i === 0 || list[i - 1]?.pinned !== n.pinned) && (
                      <Text style={s.section}>
                        {trash ? "Deleted notes" : n.pinned ? "Pinned" : "Notes"}
                      </Text>
                    )}
                    <NoteRow
                      label={n.title}
                      selected={selected === n.id}
                      onPress={() =>
                        trash
                          ? void perform(async () => {
                              await model.restore(n.id);
                              setNotice("Note restored to its folder.");
                            })
                          : open(n.id)
                      }
                      s={s}
                    >
                      <Text style={s.title} numberOfLines={1}>
                        {n.title}
                      </Text>
                      <Text style={s.muted}>
                        {relativeDate(n.updatedAt)}
                        {n.folder ? ` · ${n.folder}` : ""}
                      </Text>
                      <Text style={s.text} numberOfLines={1}>
                        {trash ? "Select to restore" : n.preview || "No additional text"}
                      </Text>
                    </NoteRow>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
        )}
        {section === "notes" && (!compact || pane === "editor") && (
          <View style={s.fill}>
            <View style={s.toolbar}>
              <View style={s.row}>
                {compact && (
                  <Button
                    {...button}
                    label="Notes"
                    icon="ChevronLeft"
                    onPress={() => {
                      if (selected) void model.flush(selected);
                      setPane("list");
                    }}
                  />
                )}
                <Text accessibilityLiveRegion="polite" style={[s.muted, s.fill]}>
                  {draft
                    ? draft.status === "saved"
                      ? "Saved on this computer"
                      : draft.status === "saving"
                        ? "Saving..."
                        : draft.status === "pending"
                          ? "Unsaved changes"
                          : "Not saved"
                    : "Amble Notebooks"}
                </Text>
                {note && (
                  <>
                    <Button
                      {...button}
                      label={note.pinned ? "Unpin note" : "Pin note"}
                      icon={note.pinned ? "PinOff" : "Pin"}
                      iconOnly
                      selected={note.pinned}
                      onPress={() => model.edit(note.id, { pinned: !note.pinned })}
                    />
                    <Button
                      {...button}
                      label="Rename note"
                      icon="Pencil"
                      iconOnly
                      onPress={() => showDialog("rename")}
                    />
                    <Button
                      {...button}
                      label="Delete note"
                      icon="Trash2"
                      iconOnly
                      onPress={() => showDialog("delete")}
                    />
                  </>
                )}
              </View>
              {note && (
                <View style={s.row}>
                  <Button
                    {...button}
                    label="Reference in chat"
                    icon="MessageSquareQuote"
                    onPress={() => void perform(copyReference)}
                    disabled={busy}
                  />
                  <View style={s.fill} />
                  <Button
                    {...button}
                    label={editing ? "Read note" : "Edit note"}
                    icon={editing ? "BookOpen" : "SquarePen"}
                    onPress={() => setEditing(!editing)}
                  />
                </View>
              )}
            </View>
            {draft?.error && (
              <View style={s.notice}>
                <Text accessibilityRole="alert" style={s.error}>
                  {draft.error}
                </Text>
                <View style={s.row}>
                  <Button
                    {...button}
                    label="Copy draft"
                    icon="Copy"
                    onPress={() =>
                      void perform(async () => {
                        await copyText(`${note?.title}\n\n${note?.markdown}`);
                        setNotice("Draft copied.");
                      })
                    }
                  />
                  <Button
                    {...button}
                    label="Reload saved note"
                    icon="RefreshCw"
                    onPress={() => showDialog("reload")}
                  />
                  {!draft.error.includes("NOTEBOOKS_CONFLICT") && (
                    <Button
                      {...button}
                      label="Retry save"
                      onPress={() => {
                        if (selected) void model.flush(selected);
                      }}
                    />
                  )}
                </View>
              </View>
            )}
            {selected && state.reading === selected ? (
              <Empty title="Opening note..." s={s} />
            ) : state.error && selected && !note ? (
              <Empty title="Note unavailable" detail={state.error} s={s}>
                <Button {...button} label="Try again" onPress={() => void model.open(selected)} />
              </Empty>
            ) : !note ? (
              <Empty
                title={trash ? "Recently deleted" : "Your next thought starts here"}
                detail={
                  trash
                    ? "Select a deleted note to restore it."
                    : "Choose a note or start a new one."
                }
                s={s}
              />
            ) : (
              <>
                {editing && (
                  <View style={[s.row, { paddingHorizontal: 16, paddingVertical: 8 }]}>
                    {formats.map((f) => (
                      <Button
                        {...button}
                        key={f.kind}
                        label={f.label}
                        icon={f.icon}
                        iconOnly
                        onPress={() => format(f.kind)}
                      />
                    ))}
                  </View>
                )}
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={s.editorContent}
                >
                  <Text style={s.muted}>
                    {new Date(note.updatedAt).toLocaleString(undefined, {
                      dateStyle: "long",
                      timeStyle: "short",
                    })}{" "}
                    · {note.folder || "Notes"}
                  </Text>
                  {editing ? (
                    <>
                      <TextInput
                        ref={titleInput}
                        accessibilityLabel="Note title"
                        multiline
                        scrollEnabled={false}
                        value={note.title}
                        maxLength={240}
                        onChangeText={(title) => model.edit(note.id, { title })}
                        onContentSizeChange={(event) =>
                          setTitleHeight(Math.max(44, event.nativeEvent.contentSize.height))
                        }
                        placeholder="Note title"
                        placeholderTextColor={theme.colors.foregroundMuted}
                        style={[s.titleInput, { height: titleHeight }]}
                      />
                      <TextInput
                        ref={input}
                        accessibilityLabel="Note Markdown"
                        multiline
                        value={note.markdown}
                        maxLength={100000}
                        onChangeText={(markdown) => model.edit(note.id, { markdown })}
                        onSelectionChange={(event) => {
                          selection.current = event.nativeEvent.selection;
                        }}
                        placeholder="Start writing..."
                        placeholderTextColor={theme.colors.foregroundMuted}
                        style={s.editor}
                      />
                    </>
                  ) : (
                    <>
                      <Text style={s.heading}>{note.title}</Text>
                      <Markdown
                        markdown={note.markdown}
                        onChange={(markdown) => model.edit(note.id, { markdown })}
                        s={s}
                        theme={theme}
                      />
                    </>
                  )}
                </ScrollView>
              </>
            )}
          </View>
        )}
      </View>
      {notice && (
        <View style={s.notice}>
          <Text accessibilityLiveRegion="polite" selectable style={s.text}>
            {notice}
          </Text>
          <Button {...button} label="Dismiss" onPress={() => setNotice(null)} />
        </View>
      )}
      <Modal
        open={dialog !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !busy) setDialog(null);
        }}
        title={
          dialog === "delete"
            ? "Delete note?"
            : dialog === "reload"
              ? "Reload saved note?"
              : dialog === "rename"
                ? "Rename note"
                : dialog === "folder"
                  ? "New folder"
                  : "Keyboard shortcuts"
        }
      >
        <Modal.Content>
          {dialog === "shortcuts" ? (
            <Text style={s.text}>
              Ctrl / Command + Shift + N: New note{"\n"}Ctrl / Command + Shift + F: Search notes
              {"\n"}Ctrl / Command + S: Save{"\n"}Ctrl / Command + B: Bold{"\n"}Ctrl / Command + I:
              Italic
            </Text>
          ) : dialog === "reload" ? (
            <Text style={s.text}>
              Replace your unsaved draft with the saved note? Copy your draft first if you want to
              keep it.
            </Text>
          ) : dialog === "delete" ? (
            <Text style={s.text}>
              Move “{note?.title}” to Recently deleted? You can restore it later. Agents will no
              longer be able to read it.
            </Text>
          ) : (
            <TextInput
              autoFocus
              accessibilityLabel={dialog === "folder" ? "Folder name" : "New note title"}
              value={dialogValue}
              onChangeText={setDialogValue}
              style={s.input}
              placeholderTextColor={theme.colors.foregroundMuted}
            />
          )}
          {dialogError && (
            <Text accessibilityRole="alert" style={s.error}>
              {dialogError}
            </Text>
          )}
          <View style={s.row}>
            <Button
              {...button}
              label={dialog === "shortcuts" ? "Done" : "Cancel"}
              disabled={busy}
              onPress={() => setDialog(null)}
            />
            {dialog !== "shortcuts" && (
              <Button
                {...button}
                primary
                label={
                  dialog === "delete"
                    ? "Delete note"
                    : dialog === "reload"
                      ? "Reload saved note"
                      : dialog === "rename"
                        ? "Rename"
                        : "Create folder"
                }
                disabled={busy}
                onPress={() => void perform(submitDialog)}
              />
            )}
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
