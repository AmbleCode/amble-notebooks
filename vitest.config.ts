import { realpathSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Add-on source imports the plugin SDK as @lyre/plugin. The host ships it as the workspace
// package @getpaseo/plugin, which is not built in a fresh checkout, so load its TypeScript source.
// node_modules is a link to the host's app/node_modules (see .github/workflows/test.yml).
const host = (name: string) => realpathSync(path.resolve("node_modules/@getpaseo", name));
const sdk = path.join(host("plugin"), "src");
const hostServer = path.join(host("server"), "src");

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@lyre\/plugin$/, replacement: path.join(sdk, "index.ts") },
      { find: /^@lyre\/plugin\/(server|client)$/, replacement: `${sdk}/$1/index.ts` },
      // The host's own plugin runtime and authoring checks, used by the integration tests.
      { find: /^@amble-host\/server\//, replacement: `${hostServer}/` },
    ],
  },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    maxWorkers: 1,
    fileParallelism: false,
    testTimeout: 60_000,
  },
});
