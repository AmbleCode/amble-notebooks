// Isolated loopback browser check for the Sources section. Does not install the add-on or touch a
// daemon. Uses the same fixture as browser.mjs; the chat composer is a stub that records what is inserted.
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const directory = fileURLToPath(new URL("../", import.meta.url));
const app = path.resolve(directory, "../..");
const output = path.join(directory, "screenshots");
await mkdir(output, { recursive: true });
const checks = [];
let server;
let browser;
try {
  const built = await build({
    entryPoints: [path.join(directory, "tests/browser-fixture.tsx")],
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    minify: true,
    alias: {
      "react-native": "react-native-web",
      "@amble/plugin/client/react-native": path.join(directory, "tests/browser-host.tsx"),
      "@": path.join(app, "packages/app/src"),
    },
    define: { "process.env.NODE_ENV": '"production"', __DEV__: "false" },
  });
  const js = built.outputFiles[0].contents;
  server = createServer((req, res) => {
    if (req.url === "/app.js") {
      res.setHeader("Content-Type", "application/javascript");
      res.end(js);
    } else {
      res.setHeader("Content-Type", "text/html");
      res.end(
        '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Amble Notebooks sources fixture</title><style>html,body,#root{margin:0;height:100%;display:flex;flex:1;min-width:0}body{font-family:system-ui}*{box-sizing:border-box}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>',
      );
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  const external = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(origin + "/")) external.push(request.url());
  });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  async function capture(name) {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.waitForTimeout(150);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `${name}: horizontal page overflow`,
    );
    await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: false });
  }
  const button = (name, exact = true) => page.getByRole("button", { name, exact });
  const text = (value) => page.getByText(value, { exact: true }).first();
  const contains = (value) => page.getByText(value, { exact: false }).first();
  const calls = () => page.evaluate(() => window.__calls);

  for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${origin}/?theme=${theme}`);
    await button("Sources (2)").click();
    await text("Coastal erosion study").waitFor();
    await capture(`sources-list-${theme}`);
    await button("Coastal erosion study").click();
    await contains("Erosion along the northern coast accelerated after 2015.").waitFor();
    await text("What agents can see").waitFor();
    await text("Agents can read the whole text.").waitFor();
    await capture(`sources-detail-${theme}`);
    checks.push(`${theme}: list, source viewer and context help`);
  }

  await page.goto(`${origin}/`);
  await button("Sources (2)").click();
  await button("Coastal erosion study").click();
  // Insights: collapsed row, then the Markdown body, then delete.
  await button("Summary").nth(1).click();
  await contains("accelerated").waitFor();
  await button("Delete insight").click();
  await text("None yet. A transformation saves its result here as an insight.").waitFor();
  checks.push("open and delete an insight");

  // Context levels change the help text and the list label.
  await button("Off").click();
  await text("Agents cannot see this source unless you name it.").waitFor();
  await button("Summary only").click();
  await text("Agents see only its saved summary.").waitFor();
  await button("Full text").click();
  await text("Agents can read the whole text.").waitFor();
  checks.push("context off, summary only and full text");

  // Transformations and custom prompts go into the person's own chat composer.
  await button("Key points").click();
  await page
    .getByText('"Key points" request added to your chat.', { exact: false })
    .first()
    .waitFor();
  await button("Custom prompt").click();
  await page.getByLabel("What the agent should do", { exact: true }).fill("List the surveys used");
  await button("Add to chat").click();
  await contains('"Custom" request added to your chat.').waitFor();
  let seen = await calls();
  assert.equal(seen.length, 4);
  assert.deepEqual(
    seen.map((c) => [c.kind, c.transformation]),
    [
      ["transform", "key-points"],
      ["insert", undefined],
      ["transform", "custom"],
      ["insert", undefined],
    ],
  );
  assert.equal(seen[2].instruction, "List the surveys used");
  assert.match(seen[1].text, /call_extension with extensionId "amble-notebooks"/);
  assert.match(seen[1].text, /save_insight/);
  assert.doesNotMatch(seen.map((c) => c.text ?? "").join("\n"), /provider|Paseo|Lyre/i);
  checks.push("built-in and custom transformations go into the chat composer");

  // Ask about selected sources.
  await button("Select Coastal erosion study").click();
  await button("Ask about sources").click();
  await page.getByLabel("Question", { exact: true }).fill("What changed after 2015?");
  await button("Add to chat").click();
  await contains("Question added to your chat.").waitFor();
  seen = await calls();
  assert.match(seen[5].text, /Question: What changed after 2015\?/);
  assert.deepEqual(seen[4], {
    kind: "ask",
    ids: ["5b3c1a3e-9a4d-4b43-8f5e-0a9a7d3f6c01"],
    question: "What changed after 2015?",
  });
  checks.push("ask about selected sources");

  // Add pasted text; a web address as origin makes it a web source.
  await button("Add source").click();
  await page.getByLabel("Source title", { exact: true }).fill("Field notes");
  await page
    .getByLabel("Where the text came from", { exact: true })
    .fill("https://example.com/field");
  await page.getByLabel("Source text", { exact: true }).fill("Notes from the field visit.");
  await button("Add source").last().click();
  await text("Source added. Run a transformation or ask about it in your chat.").waitFor();
  await contains("Notes from the field visit.").waitFor();
  await button("Sources (3)").waitFor();
  checks.push("add a pasted source");

  // Reference copies a pointer, never the text.
  await button("Reference in chat").click();
  await text("Reference copied. Paste it into your agent's chat.").waitFor();
  const reference = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(reference, /amble-notebooks:\/\/fixture-workspace\/sources\//);
  assert.match(reference, /read_source/);
  assert.doesNotMatch(reference, /Notes from the field visit/);
  checks.push("reference in chat copies a pointer without the text");

  // Delete and restore.
  await button("Delete source").click();
  await button("Delete source").last().click();
  await button("Sources (2)").waitFor();
  await button("Show deleted sources").click();
  await button("Field notes").click();
  await text("Source restored.").waitFor();
  checks.push("delete and restore a source");

  // Compact layout: one pane at a time with back navigation and no overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/`);
  await button("Folders")
    .click()
    .catch(() => {});
  await button("Sources (2)").click();
  await capture("sources-compact-list");
  await button("Coastal erosion study").click();
  await text("What agents can see").waitFor();
  await capture("sources-compact-detail");
  await button("Sources", true).click();
  await text("Interview notes").waitFor();
  checks.push("compact navigation without overflow");

  // With no chat composer to reach, the prompt is copied instead.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${origin}/?composer=none`);
  await button("Sources (2)").click();
  await button("Coastal erosion study").click();
  await button("Key points").click();
  await contains('"Key points" request copied. Paste it into your agent\'s chat.').waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /call_extension with extensionId "amble-notebooks"/);
  assert.deepEqual(
    (await calls()).map((c) => c.kind),
    ["transform"],
  );
  checks.push("prompts are copied when no chat composer is reachable");

  // Empty state.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${origin}/?state=empty`);
  await button("Sources").click();
  await text("Add your first source").waitFor();
  await capture("sources-empty");
  checks.push("empty state");

  assert.deepEqual(external, [], "no external requests");
  assert.deepEqual(pageErrors, [], "no uncaught browser errors");
  console.log(JSON.stringify({ result: "passed", checks }, null, 2));
} finally {
  await browser?.close();
  server?.close();
}
