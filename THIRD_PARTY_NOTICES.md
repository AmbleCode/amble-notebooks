# Amble Notebooks third-party notices

Amble Notebooks is licensed under Apache-2.0. Its note model, storage, editor toolbar and layouts are original Amble code.

## Reused building blocks

The editor reuses the host's React Native TextInput (MIT), public Amble plugin UI bridge and Lucide icon rendering. Markdown parsing uses the existing locked Marked 16.4.2 (MIT); no new package installation or lockfile change was needed. The production bundle renders parsed tokens as native Text/View nodes. No HTML or remote image is executed.

| Dependency | Resolved version | Licence | Retained notice            |
| ---------- | ---------------- | ------- | -------------------------- |
| marked     | 16.4.2           | MIT     | licenses/marked-16.4.2.txt |

Marked has no runtime dependencies. It is already present in the application lockfile. Only its token lexer is used; rendered HTML is never inserted.

Host peer dependencies: @amble/plugin 0.11.2 (Apache-2.0; LICENSE-APACHE-2.0), React 19 and React Native (MIT), Zod 4 (MIT). They remain supplied by the existing host, not bundled copies. Development verification uses the repository's existing TypeScript (Apache-2.0), Vitest/Vite/esbuild (MIT), Playwright (Apache-2.0), React DOM/React Native Web/lucide-react (MIT). The fixture also imports Amble's actual theme module; none of the fixture ships.

## Research and selection, November 5, 2026

- [CodeMirror 6](https://codemirror.net/) - MIT, mobile-browser support; evaluated but not included because it requires DOM and a second native editor surface.
- [Lexical](https://github.com/meta/lexical) - MIT; evaluated but not included for the same native-runtime constraint.
- [Memos](https://github.com/usememos/memos) - MIT; reviewed for quiet Markdown note organization. No source, assets or styling copied.
- [Marked](https://github.com/markedjs/marked/blob/master/LICENSE.md) - MIT; vendored in client/vendor/ for parsing, with no runtime dependencies.
- markdown-it was evaluated but not included: its CLI dependency closure contains a Python-2.0-licensed argparse release, outside this task's explicit licence allowlist.

No GPL, AGPL or SSPL source was copied or linked. Joplin and Notesnook were not used as implementation sources. iOS Notes is a behavioral layout reference, not copied code or assets.
