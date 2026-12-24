import { createHash, randomUUID } from "node:crypto";
import { mkdir, lstat, open, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ZodType } from "zod";
import { noteSchema, type Note, folderSchema } from "../shared/notes";
import {
  MAX_INSIGHTS,
  MAX_SOURCES,
  insightSchema,
  insightSummarySchema,
  sourceSchema,
  sourceSummarySchema,
  insightSummary,
  sourceSummary,
  type Insight,
  type InsightSummary,
  type Source,
  type SourceSummary,
} from "../shared/sources";

/** Source and insight files live in dot directories, which are never note folders. */
const SOURCES_DIR = ".sources";
const INSIGHTS_DIR = ".insights";
const HEADER_BYTES = 32_768;
const SOURCE_FILE_BYTES = 2_000_000;
const INSIGHT_FILE_BYTES = 500_000;
const FILE_NAME = /^[0-9a-f-]{36}\.md$/;
interface Kind<Meta, Full> {
  dir: string;
  prefix: string;
  maxBytes: number;
  limit: number;
  noun: string;
  meta: ZodType<Meta>;
  full: ZodType<Full>;
  id(meta: Meta): string;
  /** Splits a full record into its metadata line and its body. */
  split(value: Full): { meta: Meta; body: string };
  join(meta: Meta, body: string): unknown;
  /** The stored length must match the body so a truncated or edited file fails closed. */
  length(meta: Meta): number;
}
const sourceKind: Kind<SourceSummary, Source> = {
  dir: SOURCES_DIR,
  prefix: "amble-notebooks-source",
  maxBytes: SOURCE_FILE_BYTES,
  limit: MAX_SOURCES,
  noun: "sources",
  meta: sourceSummarySchema,
  full: sourceSchema,
  id: (m) => m.id,
  split: (v) => ({ meta: sourceSummary(v), body: v.text }),
  join: (m, body) => ({ ...m, text: body }),
  length: (m) => m.length,
};
const insightKind: Kind<InsightSummary, Insight> = {
  dir: INSIGHTS_DIR,
  prefix: "amble-notebooks-insight",
  maxBytes: INSIGHT_FILE_BYTES,
  limit: MAX_INSIGHTS,
  noun: "insights",
  meta: insightSummarySchema,
  full: insightSchema,
  id: (m) => m.id,
  split: (v) => ({ meta: insightSummary(v), body: v.markdown }),
  join: (m, body) => ({ ...m, markdown: body }),
  length: (m) => m.length,
};
const invalid = (noun: string) =>
  new Error(
    `NOTEBOOKS_STORAGE_INVALID: A saved ${noun} item could not be read. Existing files have been retained.`,
  );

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
  async function recordDirectory(w: string, p: string, kind: { dir: string }) {
    const dir = path.join(await base(w, p), kind.dir);
    await ensure(dir);
    return dir;
  }
  /** Reads either the metadata header only or the whole file; both fail closed. */
  async function readRecord<Meta, Full>(
    kind: Kind<Meta, Full>,
    dir: string,
    name: string,
    full: boolean,
  ): Promise<{ meta: Meta; body?: string }> {
    const file = path.join(dir, name);
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > kind.maxBytes)
      throw invalid(kind.noun);
    let contents: string;
    if (full) contents = await readFile(file, "utf8");
    else {
      const handle = await open(file, "r");
      try {
        const buffer = Buffer.alloc(Math.min(HEADER_BYTES, info.size));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        contents = buffer.subarray(0, bytesRead).toString("utf8");
      } finally {
        await handle.close();
      }
    }
    const open_ = `<!-- ${kind.prefix} `;
    const end = contents.indexOf(" -->\n");
    if (!contents.startsWith(open_) || end < 0) throw invalid(kind.noun);
    let meta: Meta;
    try {
      meta = kind.meta.parse(JSON.parse(contents.slice(open_.length, end)));
    } catch (error) {
      throw new Error(invalid(kind.noun).message, { cause: error });
    }
    if (`${kind.id(meta)}.md` !== name) throw invalid(kind.noun);
    if (!full) return { meta };
    const body = contents.slice(end + 5);
    if (body.length !== kind.length(meta)) throw invalid(kind.noun);
    return { meta, body };
  }
  async function listRecords<Meta, Full>(
    kind: Kind<Meta, Full>,
    w: string,
    p: string,
    full: false,
  ): Promise<Meta[]>;
  async function listRecords<Meta, Full>(
    kind: Kind<Meta, Full>,
    w: string,
    p: string,
    full: true,
  ): Promise<Full[]>;
  async function listRecords<Meta, Full>(
    kind: Kind<Meta, Full>,
    w: string,
    p: string,
    full: boolean,
  ) {
    const dir = await recordDirectory(w, p, kind);
    const names = (await readdir(dir, { withFileTypes: true }))
      .filter((e) => FILE_NAME.test(e.name))
      .map((e) => e.name);
    if (names.length > kind.limit)
      throw new Error(`NOTEBOOKS_LIMIT: At most ${kind.limit} ${kind.noun} per workspace.`);
    const result: unknown[] = [];
    for (const name of names) {
      const record = await readRecord(kind, dir, name, full);
      result.push(full ? kind.join(record.meta, record.body!) : record.meta);
    }
    return result;
  }
  async function oneRecord<Meta, Full>(kind: Kind<Meta, Full>, w: string, p: string, id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) return undefined;
    const dir = await recordDirectory(w, p, kind);
    try {
      const record = await readRecord(kind, dir, `${id}.md`, true);
      return kind.full.parse(kind.join(record.meta, record.body!)) as Full;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }
  async function writeRecord<Meta, Full>(
    kind: Kind<Meta, Full>,
    w: string,
    p: string,
    value: Full,
  ) {
    const parsed = kind.full.parse(value);
    const { meta, body } = kind.split(parsed);
    const dir = await recordDirectory(w, p, kind);
    const id = kind.id(meta);
    const file = path.join(dir, `${id}.md`);
    const temporary = path.join(dir, `${randomUUID()}.tmp`);
    try {
      await writeFile(
        temporary,
        `<!-- ${kind.prefix} ${JSON.stringify(meta).replace(/</g, "\\u003c")} -->\n${body}`,
        { flag: "wx", mode: 0o600 },
      );
      await rename(temporary, file);
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }
  return {
    read,
    folders,
    async folder(w: string, p: string, name: string) {
      const parsed = folderSchema.parse(name);
      if (!parsed) throw new Error("NOTEBOOKS_FOLDER_INVALID");
      await ensure(path.join(await base(w, p), parsed));
    },
    sources: (w: string, p: string) => listRecords(sourceKind, w, p, false),
    allSources: (w: string, p: string) => listRecords(sourceKind, w, p, true),
    source: (w: string, p: string, id: string) => oneRecord(sourceKind, w, p, id),
    writeSource: (w: string, p: string, source: Source) => writeRecord(sourceKind, w, p, source),
    insights: (w: string, p: string) => listRecords(insightKind, w, p, false),
    allInsights: (w: string, p: string) => listRecords(insightKind, w, p, true),
    insight: (w: string, p: string, id: string) => oneRecord(insightKind, w, p, id),
    writeInsight: (w: string, p: string, insight: Insight) =>
      writeRecord(insightKind, w, p, insight),
    async deleteInsight(w: string, p: string, id: string) {
      if (!/^[0-9a-f-]{36}$/.test(id)) return;
      const dir = await recordDirectory(w, p, insightKind);
      await unlink(path.join(dir, `${id}.md`));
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
