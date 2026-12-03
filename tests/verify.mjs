import { spawnSync } from "node:child_process";
import { writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const directory = fileURLToPath(new URL("../", import.meta.url));
const checks = [
  [
    "format",
    "../../node_modules/oxfmt/bin/oxfmt",
    "--ignore-path",
    ".oxfmtignore",
    "--check",
    "--threads=1",
    "index.client.tsx",
    "index.server.ts",
    "client",
    "server",
    "shared",
    "tests",
    "package.json",
    "paseo-plugin.json",
    "tsconfig.json",
    "vitest.config.ts",
  ],
  ["types", "../../node_modules/typescript/bin/tsc", "-p", "tsconfig.json", "--pretty", "false"],
  [
    "unit-rpc-host-compiler",
    "../../node_modules/vitest/vitest.mjs",
    "run",
    "tests/storage.test.ts",
    "tests/tools.test.ts",
    "tests/model.test.ts",
    "tests/host-tools.test.ts",
    "tests/rpc.test.ts",
    "--maxWorkers=1",
    "--no-file-parallelism",
  ],
  ["browser", "tests/browser.mjs"],
];
const receipt = {
  startedAt: new Date().toISOString(),
  reason: "Final check after scoped formatting; fresh source-hashed UI evidence.",
  checks: [],
  fingerprints: {},
};
for (const [name, ...args] of checks) {
  const started = Date.now();
  const result = spawnSync(process.execPath, args, {
    cwd: directory,
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const row = {
    name,
    args,
    durationMs: Date.now() - started,
    exitCode: result.status,
    error: result.error?.message,
    stdout: result.stdout,
    stderr: result.stderr,
  };
  receipt.checks.push(row);
  console.log(JSON.stringify(row));
  if (result.status !== 0) process.exitCode = 1;
}
for (const file of [
  "paseo-plugin.json",
  "package.json",
  "index.client.tsx",
  "index.server.ts",
  "client/index.tsx",
  "client/model.ts",
  "client/view.tsx",
  "client/markdown.tsx",
  "client/format.ts",
  "client/web.ts",
  "client/ui.tsx",
  "server/service.ts",
  "server/store.ts",
  "shared/notes.ts",
  "shared/actions.ts",
])
  receipt.fingerprints[file] = createHash("sha256")
    .update(await readFile(path.join(directory, file)))
    .digest("hex");
receipt.result = receipt.checks.every((c) => c.exitCode === 0) ? "passed" : "failed";
await writeFile(
  path.join(directory, "screenshots/final-checks.json"),
  JSON.stringify(receipt, null, 2) + "\n",
);
