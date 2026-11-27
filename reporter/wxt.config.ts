import { preact } from "@preact/preset-vite";
import { defineConfig } from "wxt";

import { SERVER_MATCH } from "./src/extension/core/config.ts";

export default defineConfig({
  srcDir: "src/extension",
  outDir: "dist/extension",
  imports: false,
  // Load the dev build as an unpacked extension into your own Chrome.
  webExt: { disabled: true },
  manifest: {
    name: "Nahlásit problém",
    version: "0.1.0",
    description: "Nahlášení chyby v NIS i se záznamem posledních minut práce.",
    host_permissions: [SERVER_MATCH],
  },
  vite: () => ({
    plugins: [preact()],
    // Chrome refuses content scripts with some raw non-ASCII characters that
    // rrweb ships ("isn't UTF-8 encoded"); escape them all.
    build: { rolldownOptions: { output: { charset: "ascii" } } },
  }),
});
