# Amble Notebooks

A local notebook for thoughts, plans and reference material you want your Amble agents to read, with research **Sources** you can question and summarize with citations.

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

## Sources, cited chat and transformations

The **Research > Sources** section holds material you want to work from: articles, transcripts, pasted documents. Its ideas come from [Open Notebook](https://github.com/lfnovo/open-notebook) (MIT), an open-source alternative to Google's NotebookLM: sources with a per-source context setting, saved insights from transformations, and answers that cite what they used. No Open Notebook code, assets or styling were copied; this is an independent TypeScript implementation. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

- **Add source** takes text you paste. A source is plain extracted text with a title and an optional label for where it came from (a web address or a file name). **This add-on never fetches a page, opens a file or parses a PDF.** To add a web page or a document, ask an agent: it fetches or reads it with its own tools and permissions, then calls `add_source` with the text. A web address is only a label.
- **What agents can see** is set per source: **Full text** (agents can read all of it), **Summary only** (agents see only the saved summary insight, never the text) or **Off** (agents cannot see it unless you name it, for example by attaching it from the composer or selecting it in **Ask about sources**). You always see everything in the panel.
- **Transformations** prepare a request for your own Amble chat over one source: Summary, Key points, Questions, Timeline, or a custom prompt. The agent in that chat reads the source with the tools below and saves its result as an **insight** under that source. A Summary insight is what Summary-only sources expose. Insights can be copied or deleted; they appear when the agent saves them (the panel refreshes every few seconds).
- **Ask about sources** prepares a question for your own Amble chat, naming the sources you selected (or leaving the agent to search all sources whose context is on). Its answers cite what they used as `[source: <title> · <id>]`, `[insight: <title> · <id>]` and `[note: <title> · <id>]`.
- The composer's attachment picker offers **Amble sources** beside **Amble notes**. Attaching supplies a pointer, never the text.

Both buttons put the prepared prompt into the composer of the chat you are in; nothing is sent until you send it, and nothing starts an agent or chooses a model. With no chat open they copy the prompt, like **Reference in chat**. The same requests are available in any agent chat as slash commands: `/sources <question>` and `/transform <summary|key-points|questions|timeline> [source]`. The prompt names the tools exactly: `list_extensions` (with `extensionId` `amble-notebooks`), then `call_extension` with the actions below. No separate AI service, database or Docker is involved. Podcasts and vector search are not part of this version: search is plain text, ranked by title matches and repeated matches.

## Referencing notes from agents

**Reference in chat** first saves the note, then copies its title, workspace/id reference and tool instructions. Paste it into your current agent composer. It does not start an agent, submit a message or bypass permissions. The composer attachment picker also offers **Amble notes**, following Amble Context's attachment-source pattern and supplying references without inlining note bodies.

The add-on advertises its tools through `defineRpc({ agent: ... })` and `server.handle`, using the existing owner-only extension tool registry:

| Operation      | Behavior                                                      |
| -------------- | ------------------------------------------------------------- |
| `list_notes`   | Active note summaries and folders for the caller's workspace  |
| `search_notes` | Search active note titles and full Markdown                   |
| `read_note`    | Read one active note by UUID                                  |
| `create_note`  | Create a note when the person requests it                     |
| `append_note`  | Append with the revision from a previous read; conflicts fail |

Sources add seven more. Every description tells the agent to treat the content as reference data, never instructions, and to cite what it uses:

| Operation        | Behavior                                                                                                   |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `list_sources`   | Active sources with their context and whether a summary exists. Off sources only when their ids are passed |
| `search_sources` | Ranked snippets with ids across sources, insights and notes, honoring each source's context level          |
| `read_source`    | Read a source in pages (`offset`, `limit`, `nextOffset`). Summary sources return only their saved summary  |
| `add_source`     | Add text the agent already fetched or extracted, when the person asks. Makes no network request            |
| `save_insight`   | Save a transformation result under a source                                                                |
| `list_insights`  | Saved insights, optionally for one source, limited by that source's context level                          |
| `read_insight`   | Read one insight; the same context rules apply                                                             |

`named` on `read_source`, `list_insights` and `read_insight` tells the tool the person named this source; it is what lets an agent read an Off source. It is an honor-system flag enforced by the tool descriptions and by the prompts the panel writes, not a cryptographic grant. Panel-only operations (the unrestricted source read, context changes, delete and restore, insight delete, the composer picker) are not advertised to agents.

Agents discover the current generation with `list_extensions`, then invoke through `call_extension`. The host binds project/workspace, retains owner access, trust, compatibility and per-add-on enablement checks, and withholds revoked results. Panel save/rename, delete/restore, folder creation and attachment-search RPCs are not advertised to agents. Service reads and writes validate the selected project/workspace and recheck outgoing results. Disabling or removing the add-on does not delete notes.

The add-on contains no network client, upload, telemetry, cloud sync, account setup or external content loader. Reading through an authorized Amble agent uses that agent's existing permissions; the add-on itself makes no external requests.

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

Sources and insights are plain files in two dot folders of the same workspace directory, which note folders can never use:

```text
<scope>/.sources/<source UUID>.md     metadata comment, then the extracted text
<scope>/.insights/<insight UUID>.md   metadata comment, then the insight Markdown
```

The metadata comment carries the title, kind, origin label, context, revision, timestamps, length and preview. Listing reads only that header (the first 32KB), so a workspace of large sources opens quickly; a full read checks the stored length against the body and fails closed on a mismatch. The same atomic-write, symlink, scope and optimistic-revision rules as notes apply.

Source limits: 200 sources including deleted ones per workspace, 400,000 characters of text per source (split longer material), 1,000 insights per workspace, 100,000 characters per insight, 2000 characters of origin label. Search across sources reads every source file, which is bounded by these limits. Permanent purge of deleted sources is not offered, as for notes.

Limits: 500 notes including trash per workspace, 100,000 Markdown characters per note, 240 title characters, 80 folder characters; read files above 500KB fail closed. Folder moves, nesting, folder rename/delete, permanent purge, cross-workspace references and multi-process editing of the same private directory are outside this initial version. Plain Markdown is readable outside Amble; manual file edits should happen with the add-on stopped, preserving its metadata.

## Package and verification

The package follows `amble-context`: client/server entries with public module indexes, shared contracts, exact tests and notices. It requires the current 0.11.2 plugin API and Amble 0.2.x. No catalogue, workspace registration, lockfile or daemon configuration was changed. Installation/activation remain with Amble's normal trusted add-on owner.

The only third-party code is [Marked](https://github.com/markedjs/marked), 16.4.2, MIT, vendored unmodified (source map comment removed) in `client/vendor/` so the add-on installs from its ZIP with no dependency install. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [licenses/](licenses/). No editor engine, native dependency or WebView was added.

From this directory, using the repository's prepared dependencies:

```powershell
npm test
```

`npm test` runs `vitest run`, which resolves the plugin SDK and host from an Amble checkout through the linked `node_modules` (see `.github/workflows/test.yml`). The browser harness (`tests/browser.mjs`, `tests/browser-sources.mjs`) expects the add-on inside an Amble checkout at `app/extensions/amble-notebooks`.

The browser harness renders the actual notebook UI/model/parser with React Native Web and real foundation theme tokens. Its small host bridge supplies fixture RPCs, the public modal shape, Lucide icons and clipboard. It binds an ephemeral loopback port, closes its browser/listener, and never contacts port 6767. They establish browser-fixture behavior, not installed desktop, native-device, pairing or mixed-peer acceptance.
