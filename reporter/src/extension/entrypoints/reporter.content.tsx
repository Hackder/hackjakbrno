import { render } from "preact";
import { createShadowRootUi } from "wxt/utils/content-script-ui/shadow-root";
import { defineContentScript } from "wxt/utils/define-content-script";

import { HOST_MATCHES, isNisPage, UI_TAG } from "../core/config.ts";
import { registerFonts } from "../core/fonts.ts";
import { forwardMetrics } from "../core/transport.ts";
import { App } from "../ui/App.tsx";
import "../ui/styles.css";

// Mounts the report button into the page, isolated in a shadow root, and
// forwards the recorder's metrics.
export default defineContentScript({
  matches: HOST_MATCHES,
  cssInjectionMode: "ui",
  async main(ctx) {
    if (!isNisPage()) {
      return;
    }
    registerFonts();
    forwardMetrics();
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
