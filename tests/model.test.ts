import { afterEach, expect, test, vi } from "vitest";
import { createModel, visibleNotes, relativeDate, type NotebookApi } from "../client/model";
import { formatMarkdown, toggleChecklist } from "../client/format";
import { summary, type Note } from "../shared/notes";

const note: Note = {
  id: "bca3ea86-6c9b-431e-a31e-01495c248453",
  title: "Plan",
  folder: "",
  markdown: "First",
  pinned: false,
  deletedAt: null,
  revision: 1,
  createdAt: "2026-11-05T12:00:00.000Z",
  updatedAt: "2026-11-05T12:00:00.000Z",
};
function api(): NotebookApi {
  return {
    snapshot: vi.fn(async () => ({ notes: [summary(note)], folders: [] })),
    read: vi.fn(async () => ({ ...note })),
    create: vi.fn(async () => ({ ...note })),
    save: vi.fn(async (n) => ({ ...n, revision: n.revision + 1 })),
    trash: vi.fn(async (n) => ({ ...n, deletedAt: note.updatedAt })),
    restore: vi.fn(async () => note),
    folder: vi.fn(async () => null),
  };
}
afterEach(() => {
  vi.useRealTimers();
});
test("loading, failure and retry retain truthful state", async () => {
  const adapter = api();
  const model = createModel(adapter);
  expect(model.getSnapshot().loading).toBe(true);
  vi.mocked(adapter.snapshot).mockRejectedValueOnce(new Error("Offline"));
  await model.load();
  expect(model.getSnapshot()).toMatchObject({ loading: false, error: "Offline" });
  await model.load();
  expect(model.getSnapshot().snapshot.notes).toHaveLength(1);
  expect(model.getSnapshot().error).toBeNull();
  await model.dispose();
});
test("autosave batches typing and flushes on explicit save", async () => {
  vi.useFakeTimers();
  const adapter = api();
  const model = createModel(adapter);
  await model.open(note.id);
  model.edit(note.id, { markdown: "One" });
  model.edit(note.id, { markdown: "Two" });
  expect(model.getSnapshot().drafts[note.id]?.status).toBe("pending");
  await vi.advanceTimersByTimeAsync(600);
  expect(adapter.save).toHaveBeenCalledTimes(1);
  expect(model.getSnapshot().drafts[note.id]).toMatchObject({
    status: "saved",
    note: { markdown: "Two", revision: 2 },
  });
  model.edit(note.id, { title: "Renamed" });
  await model.flush(note.id);
  expect(adapter.save).toHaveBeenCalledTimes(2);
  await model.dispose();
});
test("typing during an in-flight save retains the later draft and uses the new revision", async () => {
  vi.useFakeTimers();
  const adapter = api();
  let resolve!: (n: Note) => void;
  vi.mocked(adapter.save).mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const model = createModel(adapter);
  await model.open(note.id);
  model.edit(note.id, { markdown: "Early" });
  const saving = model.flush(note.id);
  model.edit(note.id, { markdown: "Later" });
  resolve({ ...note, markdown: "Early", revision: 2 });
  await saving;
  expect(model.getSnapshot().drafts[note.id]).toMatchObject({
    status: "pending",
    note: { markdown: "Later", revision: 2 },
  });
  await vi.advanceTimersByTimeAsync(600);
  expect(vi.mocked(adapter.save).mock.calls[1]?.[0].revision).toBe(2);
  await model.dispose();
});
test("save conflicts retain drafts through reopening and block deletion", async () => {
  vi.useFakeTimers();
  const adapter = api();
  vi.mocked(adapter.save).mockRejectedValue(new Error("NOTEBOOKS_CONFLICT: Changed elsewhere"));
  const model = createModel(adapter);
  await model.open(note.id);
  model.edit(note.id, { markdown: "Keep my draft" });
  await model.flush(note.id);
  await model.open(note.id);
  expect(model.getSnapshot().drafts[note.id]).toMatchObject({
    status: "error",
    note: { markdown: "Keep my draft" },
  });
  await expect(model.trash(note.id)).rejects.toThrow("Save or copy");
  expect(adapter.trash).not.toHaveBeenCalled();
  await model.dispose();
});
test("invalid titles never silently submit older titles", async () => {
  const adapter = api();
  const model = createModel(adapter);
  await model.open(note.id);
  model.edit(note.id, { title: "" });
  await model.flush(note.id);
  expect(adapter.save).not.toHaveBeenCalled();
  expect(model.getSnapshot().drafts[note.id]?.error).toContain("title");
  await model.dispose();
});
test("late note reads cannot replace a newer selection", async () => {
  const adapter = api();
  let resolve!: (n: Note) => void;
  vi.mocked(adapter.read).mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const model = createModel(adapter);
  const old = model.open("old");
  await model.open("new");
  resolve(note);
  await old;
  expect(model.getSnapshot().drafts.old).toBeUndefined();
  expect(model.getSnapshot().reading).toBeNull();
  await model.dispose();
});
test("note lists pin first, filter folders and keep trash out; dates are relative", () => {
  const pinned = { ...summary(note), id: "pinned", pinned: true, folder: "Work" };
  const deleted = { ...summary(note), id: "deleted", deletedAt: note.updatedAt };
  const snapshot = { notes: [summary(note), deleted, pinned], folders: ["Work"] };
  expect(visibleNotes(snapshot, "@all", "").map((n) => n.id)).toEqual(["pinned", note.id]);
  expect(visibleNotes(snapshot, "Work", "")).toEqual([pinned]);
  expect(visibleNotes(snapshot, "@trash", "")).toEqual([deleted]);
  expect(relativeDate(note.updatedAt, Date.parse(note.updatedAt))).toBe("Today");
});
test("formatting respects selections, line starts and checklist round trips", () => {
  expect(formatMarkdown("Hello world", 6, 11, "bold").text).toBe("Hello **world**");
  expect(formatMarkdown("First\nSecond", 8, 12, "heading").text).toBe("First\n## Second");
  expect(toggleChecklist(toggleChecklist("- [ ] Ship", 0), 0)).toBe("- [ ] Ship");
});
