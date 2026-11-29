import { render } from "preact";
import { browser } from "wxt/browser";
import { createShadowRootUi } from "wxt/utils/content-script-ui/shadow-root";
import { defineContentScript } from "wxt/utils/define-content-script";
import { z } from "zod/v4";

import { HOST_MATCHES, isNisPage, UI_TAG } from "../core/config.ts";
import { registerFonts } from "../core/fonts.ts";
import { rememberPage } from "../core/store.ts";
import { forwardMetrics } from "../core/transport.ts";
import { App } from "../ui/App.tsx";
import "../ui/styles.css";

// Ctrl+Shift+H hides or shows our UI in every NIS tab, so a demo can show
// the NIS without it first; recording goes on.
const HIDDEN_KEY = "uiHidden";
const HiddenSchema = z.boolean().catch(false);

// Mounts the report button into the page, isolated in a shadow root,
// forwards the recorder's metrics and keeps the page's facts for a report
// opened after the page broke.
export default defineContentScript({
  matches: HOST_MATCHES,
  cssInjectionMode: "ui",
  async main(ctx) {
    if (!isNisPage()) {
      return;
    }
    registerFonts();
    forwardMetrics();
    rememberPage();
    const ui = await createShadowRootUi(ctx, {
      name: UI_TAG,
      position: "inline",
      anchor: "body",
      isolateEvents: true,
      onMount(container) {
        render(<App />, container);
        return container;
      },
      onRemove(container) {
        if (container !== undefined) {
          render(null, container);
        }
      },
    });

    // Hidden before mounting, so a hidden UI does not flash on load.
    const stored = await browser.storage.local.get(HIDDEN_KEY);
    ui.shadowHost.hidden = HiddenSchema.parse(stored[HIDDEN_KEY]);
    browser.storage.local.onChanged.addListener((changes) => {
      const change = changes[HIDDEN_KEY];
      if (change !== undefined) {
        ui.shadowHost.hidden = HiddenSchema.parse(change.newValue);
      }
    });
    // Capture on window: it works wherever focus is, ours included.
    ctx.addEventListener(
      window,
      "keydown",
      (event) => {
        const shortcut =
          event.code === "KeyH" && event.ctrlKey && event.shiftKey;
        if (!shortcut || event.metaKey || event.altKey) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        browser.storage.local
          .set({ [HIDDEN_KEY]: ui.shadowHost.hidden !== true })
          .catch(() => undefined);
      },
      { capture: true },
    );
    ui.mount();
  },
});
