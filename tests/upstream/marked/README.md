# Marked specification examples

`commonmark.0.31.2.json` and `gfm.0.29.json` are copied unchanged from the `test/specs/` directory of
[markedjs/marked](https://github.com/markedjs/marked) at tag v16.4.2, the version vendored in
`client/vendor/marked.esm.js`.

- Copyright (c) 2018+, MarkedJS; Copyright (c) 2011-2018, Christopher Jeffrey.
- Licence: MIT. The retained notice is `licenses/marked-16.4.2.txt`.
- The examples themselves come from the CommonMark specification (CC-BY-SA 4.0 text, John MacFarlane and
  contributors) and the GitHub Flavored Markdown specification as published with marked's tests.

`tests/marked-spec.test.ts` runs them the way upstream does: an example flagged `shouldFail` must still
differ from the expected HTML, and every other example must match it.
