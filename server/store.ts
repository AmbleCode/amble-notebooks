import { createHash, randomUUID } from "node:crypto";
import { mkdir, lstat, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { noteSchema, type Note, folderSchema } from "../shared/notes";

/** No client paths: only the host-provided plugin root, hashed scopes and validated segments. */
export function createStore(root: string) {
  const scopePath = (workspaceId: string, projectId: string) =>
    path.join(
      root,
      createHash("sha256")
        .update(JSON.stringify([projectId, workspaceId]))
        .digest("hex"),
    );
  async function directory(target: string, create = false) {
    if (create) await mkdir(target, { recursive: true, mode: 0o700 });
    const info = await lstat(target);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error("NOTEBOOKS_STORAGE_UNSAFE: Storage directory is not a regular directory.");
  }
  async function ensure(target: string) {
    try {
      await directory(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await directory(target, true);
    }
  }
  async function base(w: string, p: string) {
    await ensure(root);
    const target = scopePath(w, p);
    await ensure(target);
    return target;
  }
  async function folders(w: string, p: string) {
    const target = await base(w, p);
    const entries = await readdir(target, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && folderSchema.safeParse(e.name).success)
      .map((e) => e.name)
      .sort();
  }
  async function read(w: string, p: string): Promise<Note[]> {
    const target = await base(w, p);
    const result: Note[] = [];
    for (const folder of ["", ...(await folders(w, p))]) {
      const dir = path.join(target, folder);
      await directory(dir);
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (!/^[0-9a-f-]{36}\.md$/.test(entry.name)) continue;
        const file = path.join(dir, entry.name);
        const info = await lstat(file);
        if (!info.isFile() || info.isSymbolicLink() || info.size > 500_000)
          throw new Error(
            "NOTEBOOKS_STORAGE_INVALID: A note could not be read. Existing files have been retained.",
          );
        const contents = await readFile(file, "utf8");
        const end = contents.indexOf(" -->\n");
        if (!contents.startsWith("<!-- amble-notebooks ") || end < 0)
          throw new Error("NOTEBOOKS_STORAGE_INVALID: Note metadata is unreadable.");
        let note: Note;
        try {
          note = noteSchema.parse({
            ...JSON.parse(contents.slice(20, end)),
            markdown: contents.slice(end + 5),
          });
        } catch (error) {
          throw new Error(
            "NOTEBOOKS_STORAGE_INVALID: Note metadata is unreadable. Existing files have been retained.",
            { cause: error },
          );
        }
        if (
          `${note.id}.md` !== entry.name ||
          note.folder !== folder ||
          result.some((n) => n.id === note.id)
        )
          throw new Error("NOTEBOOKS_STORAGE_INVALID: Note identity mismatch.");
        result.push(note);
        if (result.length > 500)
          throw new Error("NOTEBOOKS_LIMIT: At most 500 notes per workspace.");
      }
    }
    return result;
  }
  return {
    read,
    folders,
    async folder(w: string, p: string, name: string) {
      const parsed = folderSchema.parse(name);
      if (!parsed) throw new Error("NOTEBOOKS_FOLDER_INVALID");
      await ensure(path.join(await base(w, p), parsed));
    },
    async write(w: string, p: string, note: Note, previous?: Note) {
      noteSchema.parse(note);
      if (previous && previous.folder !== note.folder)
        throw new Error("NOTEBOOKS_FOLDER_MOVE_UNSUPPORTED");
      const target = await base(w, p);
      const dir = path.join(target, note.folder);
      await ensure(dir);
      const file = path.join(dir, `${note.id}.md`);
      const temporary = path.join(dir, `${randomUUID()}.tmp`);
      const { markdown, ...metadata } = note;
      try {
        await writeFile(
          temporary,
          `<!-- amble-notebooks ${JSON.stringify(metadata).replace(/</g, "\\u003c")} -->\n${markdown}`,
          { flag: "wx", mode: 0o600 },
        );
        await rename(temporary, file);
      } finally {
        await unlink(temporary).catch(() => {});
      }
    },
  };
}
export type NoteStore = ReturnType<typeof createStore>;
