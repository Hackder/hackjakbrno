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
    keepOnTop(ui.shadowHost);
  },
});

// Shows the host in the browser's top layer, above any z-index the page uses.
// The UA's popover box styles are reset so the host stays a 0x0 anchor for
// the fixed-position UI inside. A modal dialog the page opens later lands
// above us in the top layer, so then we show ourselves again.
function keepOnTop(host: HTMLElement): void {
  host.popover = "manual";
  host.style.cssText =
    "all: initial; position: fixed; inset: 0 auto auto 0; width: 0; height: 0; overflow: visible; border: 0; padding: 0; background: none;";
  host.showPopover();
  new MutationObserver((records) => {
    if (
      records.some(
        (r) => r.target instanceof Element && r.target.matches("dialog:modal"),
      )
    ) {
      host.hidePopover();
      host.showPopover();
    }
  }).observe(document, {
    subtree: true,
    attributes: true,
    attributeFilter: ["open"],
  });
}
