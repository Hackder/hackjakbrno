import { render } from "preact";
import { createShadowRootUi } from "wxt/utils/content-script-ui/shadow-root";
import { defineContentScript } from "wxt/utils/define-content-script";

import { HOST_MATCHES, isNisPage, UI_TAG } from "../core/config.ts";
import { registerFonts } from "../core/fonts.ts";
import { rememberPage } from "../core/store.ts";
import { forwardMetrics } from "../core/transport.ts";
import { App } from "../ui/App.tsx";
import "../ui/styles.css";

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
    ui.mount();
  },
});
