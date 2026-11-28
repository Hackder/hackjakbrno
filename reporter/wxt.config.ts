import { preact } from "@preact/preset-vite";
import { defineConfig } from "wxt";

import { HOST_MATCHES } from "./src/extension/core/config.ts";

export default defineConfig({
  srcDir: "src/extension",
  outDir: "dist/extension",
  publicDir: "src/extension/public",
  imports: false,
  // Load the dev build as an unpacked extension into your own Chrome.
  webExt: { disabled: true },
  manifest: {
    name: "Nahlásit problém",
    version: "0.1.0",
    description: "Nahlášení chyby v NIS i se záznamem posledních minut práce.",
    // Every host: tabs.captureVisibleTab (the report's screenshot) needs
    // <all_urls>, or activeTab, which a click in the page does not grant. It
    // also covers calls to the server.
    host_permissions: ["<all_urls>"],
    // The UI's font, registered on the NIS page (src/extension/core/fonts.ts).
    web_accessible_resources: [
      { resources: ["fonts/*.woff2"], matches: HOST_MATCHES },
    ],
  },
  vite: () => ({
    plugins: [preact()],
    // Chrome refuses content scripts with some raw non-ASCII characters that
    // rrweb ships ("isn't UTF-8 encoded"); escape them all.
    build: { rolldownOptions: { output: { charset: "ascii" } } },
  }),
});
