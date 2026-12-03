# Amble (formerly Amble) Notebooks

A local notebook for thoughts, plans and reference material you want your Amble agents to read.

Open **Notebooks** from a workspace's panel picker or Command Center, or use `/notebooks` in its agent composer. The panel can sit beside an agent conversation. Notes belong to the selected computer, project and workspace; opening another workspace does not expose them.

Wide panels show folders, a note list and an editor. Panels below 1000px and compact clients use one pane at a time, with **Notes** and **Folders** back actions. All colors come from the host theme. Light and dark are supported; executable client catalog loading on native store apps remains subject to Amble's existing platform support.

## Writing

- **New note** creates a Markdown note in the selected folder. Choose **New folder** in Folders to organize later notes. A note stays in its original folder in this first version.
- The title is directly editable; **Rename note** offers a focused confirmation flow. Pin/unpin keeps important notes at the top.
- Write Markdown, or use Heading, Bold, Italic, Checklist, List and Code in the formatting toolbar. **Read note** shows formatted content with interactive checklist items; **Edit note** returns to source. Uncommon Markdown structures retain their source rather than disappearing. Images and links are text only; they do not load remote content or navigate.
- Changes autosave after 600ms. The status distinguishes unsaved changes, saving, saved and failed saves. An empty title stays visible with an error. Failed drafts survive note selection, folder navigation and closing/reopening the panel in the same client installation session.
- A revision conflict retains your draft. **Copy draft** preserves it on the clipboard. **Reload saved note** asks before replacing the draft. Other save failures offer **Retry save**. Unsaved drafts live in client memory; copy them before disconnecting, reloading or disabling the add-on if a save has failed.
- **Delete note** asks for confirmation and moves the note to **Recently deleted**, where selecting its row restores it. There is no automatic expiry or permanent-delete action in this version. Existing files are preserved on add-on removal by the host.
- Search reads the entire active Markdown, including content beyond the note-list preview. Trash search filters its retained title/preview without exposing deleted note bodies.

Web/desktop keyboard shortcuts are scoped to focus inside the notebook. **Ctrl/Command + Shift + N** creates a note; **Ctrl/Command + Shift + F** opens and focuses search; **Ctrl/Command + S** saves. **Ctrl/Command + B/I** formats the body selection. Native clients retain the visible toolbar. The keyboard button in Folders lists shortcuts.

## Referencing notes from agents

**Reference in chat** first saves the note, then copies its title, workspace/id reference and tool instructions. Paste it into your current agent composer. It does not start an agent, submit a message or bypass permissions. The public plugin API does not offer a general composer-insertion API for this panel. The composer attachment picker also offers **Amble notes**, following Amble Context's attachment-source pattern and supplying references without inlining note bodies.

The add-on advertises five tools through `defineRpc({ agent: ... })` and `server.handle`, using the existing owner-only extension tool registry:

| Operation      | Behavior                                                      |
| -------------- | ------------------------------------------------------------- |
| `list_notes`   | Active note summaries and folders for the caller's workspace  |
| `search_notes` | Search active note titles and full Markdown                   |
| `read_note`    | Read one active note by UUID                                  |
| `create_note`  | Create a note when the person requests it                     |
| `append_note`  | Append with the revision from a previous read; conflicts fail |

Agents discover the current generation with `list_extensions`, then invoke through `call_extension`. The host binds project/workspace, retains owner access, trust, compatibility and per-add-on enablement checks, and withholds revoked results. Panel save/rename, delete/restore, folder creation and attachment-search RPCs are not advertised to agents. Service reads and writes validate the selected project/workspace and recheck outgoing results. Disabling or removing the add-on does not delete notes.

The add-on contains no network client, upload, telemetry, cloud sync, account setup or external content loader. Reading through an authorized Amble agent uses that agent's existing provider and permissions; the add-on itself makes no external requests.

## Files and limits

Following Amble Context, storage uses only the host-supplied private `server.host.dataDirectory`. It never accepts an absolute or relative filesystem path from a client or agent and does not write project files. There is no public plugin-private filesystem gateway; trusted server code uses a contained adapter over this host-owned directory. A future project-file import/export must use the existing project filesystem gateway.

```text
<host plugin dataDirectory>/
  <sha256([projectId, workspaceId])>/
    <note UUID>.md
    Research/
      <note UUID>.md
```

Each file contains a small JSON metadata comment followed by the exact Markdown body. Folders are physical directories. Writes use a private temporary file and atomic rename. Folder names and note IDs are validated; symlink directories/files, invalid metadata, identity mismatches and oversized files fail closed. No arbitrary traversal or source filename is accepted. The service serializes operations and uses optimistic revisions for panel/agent conflicts.

Limits: 500 notes including trash per workspace, 100,000 Markdown characters per note, 240 title characters, 80 folder characters; read files above 500KB fail closed. Folder moves, nesting, folder rename/delete, permanent purge, cross-workspace references and multi-process editing of the same private directory are outside this initial version. Plain Markdown is readable outside Amble; manual file edits should happen with the add-on stopped, preserving its metadata.

## Package and verification

The package follows `amble-context`: client/server entries with public module indexes, shared contracts, exact tests and notices. It requires the current 0.11.2 plugin API and Amble 0.2.x. No catalogue, workspace registration, lockfile or daemon configuration was changed. Installation/activation remain with Amble's normal trusted add-on owner.

The only third-party code is [Marked](https://github.com/markedjs/marked), 16.4.2, MIT, vendored unmodified (source map comment removed) in `client/vendor/` so the add-on installs from its ZIP with no dependency install. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [licenses/](licenses/). No editor engine, native dependency or WebView was added.

From this directory, using the repository's prepared dependencies:

```powershell
node ../../node_modules/typescript/bin/tsc -p tsconfig.json --pretty false
node ../../node_modules/vitest/vitest.mjs run tests/storage.test.ts tests/tools.test.ts tests/model.test.ts tests/host-tools.test.ts tests/rpc.test.ts --maxWorkers=1 --no-file-parallelism
node tests/browser.mjs
```

The browser harness renders the actual notebook UI/model/parser with React Native Web and real foundation theme tokens. Its small host bridge supplies fixture RPCs, the public modal shape, Lucide icons and clipboard. It binds an ephemeral loopback port, closes its browser/listener, and never contacts port 6767. Captures and source-hashed receipts live in [screenshots/](screenshots/). They establish browser-fixture behavior, not installed desktop, native-device, pairing or mixed-peer acceptance. See [VERIFICATION.md](VERIFICATION.md) for attempts, reusable evidence and integration work.
