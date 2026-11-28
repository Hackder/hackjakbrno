import { preact } from "@preact/preset-vite";
import { type ContentScriptEntrypoint, defineConfig } from "wxt";

import { HOST_MATCHES, SERVER_MATCH } from "./src/extension/core/config.ts";

// Dev: WXT leaves content scripts out of the manifest and has the background
// register them (chrome.scripting) once its websocket to the dev server opens
// and the server answers. That handshake happens once per service worker,
// never retried, and a hot-reloaded registration loses persistAcrossSessions,
// so after a Chrome restart (an update), a dev server started late or
// restarted, the page gets no content scripts and no error says so. Dev
// therefore declares them in the manifest, as the production build does.
let contentScripts: ContentScriptEntrypoint[] = [];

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
    host_permissions: [SERVER_MATCH],
    // The dictation engine setting (core/store.ts) and the metrics' client
    // id (entrypoints/background.ts).
    permissions: ["storage"],
    // The UI's font, registered on the NIS page (src/extension/core/fonts.ts).
    web_accessible_resources: [
      { resources: ["fonts/*.woff2"], matches: HOST_MATCHES },
    ],
  },
  hooks: {
    "entrypoints:resolved": (_wxt, entrypoints) => {
      contentScripts = entrypoints.filter((e) => e.type === "content-script");
    },
    "build:manifestGenerated": (wxt, manifest) => {
      if (wxt.config.command !== "serve") {
        return;
      }
      // No css: reporter's styles go into its shadow root ("ui" mode).
      manifest.content_scripts = contentScripts.map(({ name, options }) => ({
        matches: options.matches ?? [],
        run_at: options.runAt,
        world: options.world,
        js: [`content-scripts/${name}.js`],
      }));
    },
    // WXT would also register the scripts and inject them twice. A changed
    // content script reloads the extension instead (then reload the NIS tab),
    // except when the background asks for its scripts on start, where a
    // reload would loop. Vite calls our listener before WXT's, synchronously.
    "server:started": (_wxt, server) => {
      let backgroundStarting = false;
      server.ws.on("wxt:background-initialized", () => {
        backgroundStarting = true;
        queueMicrotask(() => {
          backgroundStarting = false;
        });
      });
      server.reloadContentScript = () => {
        if (!backgroundStarting) {
          server.reloadExtension();
        }
      };
    },
  },
  vite: () => ({
    plugins: [preact()],
    // Chrome refuses content scripts with some raw non-ASCII characters that
    // rrweb ships ("isn't UTF-8 encoded"); escape them all.
    build: { rolldownOptions: { output: { charset: "ascii" } } },
  }),
});
