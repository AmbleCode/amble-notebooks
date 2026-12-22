// Isolated loopback browser fixture. Does not install the add-on or touch a daemon.
import { build, stop } from "esbuild";
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";

const directory = fileURLToPath(new URL("../", import.meta.url));
const app = path.resolve(directory, "../..");
const output = path.join(directory, "screenshots");
await mkdir(output, { recursive: true });
const started = Date.now();
const receipt = {
  evidence: "browser-fixture",
  note: "Actual NotebookView/model/Markdown with React Native Web, real Amble theme tokens and fixture host Modal/Icon/RPC/clipboard bridge. Not installed desktop or physical-device evidence.",
  startedAt: new Date().toISOString(),
  checks: [],
  captures: [],
  errors: [],
};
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
        '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Amble Notebooks browser fixture</title><style>html,body,#root{margin:0;height:100%;display:flex;flex:1;min-width:0}body{font-family:system-ui}*{box-sizing:border-box}button:focus-visible,[role=button]:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid Highlight;outline-offset:-2px}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>',
      );
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  const externalRequests = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(origin + "/")) externalRequests.push(request.url());
  });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  async function capture(name) {
    // RN Web responds asynchronously to viewport resize; capture the settled layout.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.waitForTimeout(150);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `${name}: horizontal page overflow`,
    );
    const png = await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: false });
    assert.equal(
      png.readUInt32BE(16),
      page.viewportSize().width,
      `${name}: PNG width must match viewport`,
    );
    receipt.captures.push(name);
  }
  async function waitText(text) {
    await page.getByText(text, { exact: true }).first().waitFor();
  }
  for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${origin}/?theme=${theme}`);
    await page.getByRole("button", { name: "A quieter way to work", exact: true }).click();
    await page.getByRole("button", { name: "Read note", exact: true }).click();
    await waitText("Make room for a good thought");
    await capture(`desktop-${theme}`);
    await page.getByRole("button", { name: "Complete Choose one thing to explore" }).click();
    await waitText("Saved on this computer");
    await page.getByRole("button", { name: "Reference in chat", exact: true }).click();
    await waitText("Reference copied. Paste it into your agent's chat.");
    assert.match(
      await page.evaluate(() => navigator.clipboard.readText()),
      /amble-notebooks:\/\/fixture-workspace/,
    );
    receipt.checks.push(`${theme}: desktop layout, checklist save and reference clipboard`);
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(`compact-editor-${theme}`);
    await page.getByRole("button", { name: "Notes", exact: true }).click();
    await capture(`compact-list-${theme}`);
    await page.getByLabel("Search notes", { exact: true }).fill("astronomy");
    await page.getByRole("button", { name: /^The longer title/ }).waitFor();
    assert.equal(
      await page.getByRole("button", { name: "A quieter way to work", exact: true }).count(),
      0,
    );
    await page.getByRole("button", { name: /^The longer title/ }).click();
    assert.equal(
      await page
        .getByLabel("Note title", { exact: true })
        .evaluate((el) => el.scrollHeight > el.clientHeight + 2),
      false,
      "long title must be fully visible",
    );
    await capture(`compact-long-title-${theme}`);
    await page.getByRole("button", { name: "Notes", exact: true }).click();
    await page.getByRole("button", { name: "Folders", exact: true }).click();
    await capture(`compact-folders-${theme}`);
    receipt.checks.push(`${theme}: compact back navigation, full-body search and long title`);
  }
  await page.goto(`${origin}/`);
  await page.getByRole("button", { name: "A quieter way to work", exact: true }).click();
  await page.getByRole("button", { name: "Unpin note" }).click();
  await page.getByRole("button", { name: "Pin note" }).waitFor();
  await waitText("Saved on this computer");
  await page.getByRole("button", { name: "Pin note" }).click();
  await page.getByRole("button", { name: "Unpin note" }).waitFor();
  await waitText("Saved on this computer");
  await page
    .getByLabel("Note Markdown", { exact: true })
    .fill("## Revised\n\n- [ ] Verify autosave");
  await waitText("Saved on this computer");
  await page.getByRole("button", { name: "Rename note" }).click();
  await page.getByLabel("New note title").fill("Renamed note");
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByRole("button", { name: "Delete note", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(await page.getByLabel("Note title", { exact: true }).inputValue(), "Renamed note");
  await page.getByRole("button", { name: "Delete note", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete note", exact: true }).click();
  await page.getByRole("button", { name: "Folders", exact: true }).click();
  await page.getByRole("button", { name: "Recently deleted", exact: true }).click();
  await page.getByRole("button", { name: "Renamed note", exact: true }).click();
  await waitText("Note restored to its folder.");
  receipt.checks.push(
    "edit autosave, confirmed rename, delete cancel/confirm, recently-deleted restore",
  );
  await page.getByRole("button", { name: "Folders", exact: true }).click();
  await page.getByRole("button", { name: "New folder", exact: true }).click();
  await page.getByLabel("Folder name", { exact: true }).fill("Reference");
  await page.getByRole("button", { name: "Create folder", exact: true }).click();
  await waitText("Reference");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(page.getByRole("button", { name: "New note", exact: true })).toBeEnabled();
  await page.getByLabel("Search notes", { exact: true }).focus();
  await page.keyboard.press("Control+Shift+N");
  await page.getByLabel("Note title", { exact: true }).fill("Keyboard note");
  await page.getByLabel("Note Markdown", { exact: true }).fill("Important thought");
  await page.getByLabel("Note Markdown", { exact: true }).press("Control+s");
  await waitText("Saved on this computer");
  await page.getByLabel("Note Markdown", { exact: true }).press("Control+Shift+F");
  assert.equal(
    await page
      .getByLabel("Search notes", { exact: true })
      .evaluate((el) => document.activeElement === el),
    true,
  );
  receipt.checks.push(
    "pin/unpin, folder creation, keyboard new note/save/search with compact focus restoration",
  );
  await page.goto(`${origin}/`);
  await page.getByRole("button", { name: "A quieter way to work", exact: true }).click();
  await page
    .getByLabel("Note Markdown", { exact: true })
    .fill(
      '![remote](https://example.invalid/pixel.png)\n\n<script>throw new Error("unsafe")</script>',
    );
  await page.getByRole("button", { name: "Read note", exact: true }).click();
  await waitText("[Image: remote]");
  assert.equal(await page.locator("img").count(), 0);
  receipt.checks.push("Markdown image/HTML content stays inert and never loads remote resources");
  await page.goto(`${origin}/?state=read-error&theme=dark`);
  await page.getByRole("button", { name: "A quieter way to work", exact: true }).click();
  await waitText("Note unavailable");
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await waitText("Note unavailable");
  await capture("compact-read-error-dark");
  for (const state of ["empty", "loading", "error", "conflict"]) {
    await page.goto(`${origin}/?state=${state}&theme=dark`);
    if (state === "conflict") {
      await page.getByRole("button", { name: "A quieter way to work", exact: true }).click();
      await page.getByLabel("Note Markdown", { exact: true }).fill("Keep this draft");
      await page.getByRole("button", { name: "Copy draft" }).waitFor();
      await page.getByRole("button", { name: "Copy draft" }).click();
      assert.match(await page.evaluate(() => navigator.clipboard.readText()), /Keep this draft/);
    } else
      await waitText(
        state === "empty"
          ? "A place for your thoughts"
          : state === "loading"
            ? "Loading notes..."
            : "Notes unavailable",
      );
    await capture(`compact-${state}-dark`);
    if (state === "conflict") {
      await page.getByRole("button", { name: "Reload saved note", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal(
        await page.getByLabel("Note Markdown", { exact: true }).inputValue(),
        "Keep this draft",
      );
      await page.getByRole("button", { name: "Reload saved note", exact: true }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Reload saved note", exact: true })
        .click();
      assert.match(
        await page.getByLabel("Note Markdown", { exact: true }).inputValue(),
        /Make room for a good thought/,
      );
      receipt.checks.push("copy conflict draft and confirmed/cancelled reload recovery");
    }
    receipt.checks.push(`${state} state`);
  }
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(externalRequests, []);
  receipt.checks.push(
    "no uncaught browser errors, external requests or horizontal overflow in captures",
  );
  receipt.result = "passed";
} catch (error) {
  receipt.result = "failed";
  receipt.errors.push(String(error.stack ?? error));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  stop();
  receipt.durationMs = Date.now() - started;
  receipt.sourceFingerprints = {};
  for (const file of [
    "client/view.tsx",
    "client/ui.tsx",
    "client/markdown.tsx",
    "client/model.ts",
    "client/web.ts",
    "client/format.ts",
    "shared/notes.ts",
    "tests/browser-fixture.tsx",
    "tests/browser-host.tsx",
  ])
    receipt.sourceFingerprints[file] = createHash("sha256")
      .update(await readFile(path.join(directory, file)))
      .digest("hex");
  receipt.sourceFingerprints["../../packages/app/src/styles/theme.ts"] = createHash("sha256")
    .update(await readFile(path.join(app, "packages/app/src/styles/theme.ts")))
    .digest("hex");
  await writeFile(
    path.join(output, `browser-receipt-${started}.json`),
    JSON.stringify(receipt, null, 2) + "\n",
  );
  console.log(
    JSON.stringify(
      {
        result: receipt.result,
        durationMs: receipt.durationMs,
        captures: receipt.captures.length,
        checks: receipt.checks,
        errors: receipt.errors,
      },
      null,
      2,
    ),
  );
}
