import { type Response } from "playwright";

import { config } from "./config.ts";
import {
  type Episode,
  openReport,
  record,
  sendReport,
  settledHint,
} from "./demo.ts";

// The exploring episodes (≤ 5 %): about a minute of random clicks in
// Chameleon, then a report through the dock. No fault is active, so a page
// error or a 5xx from Chameleon is a failed check.

const EXPLORE_MS = 60_000;

export async function exploreScene(episode: Episode): Promise<void> {
  const { page } = episode;
  const problems: string[] = [];
  function onError(error: Error) {
    problems.push(`pageerror: ${error.message}`);
  }
  function onResponse(response: Response) {
    const url = response.url();
    const chameleon =
      url.startsWith(config.chameleonUrl) ||
      url.startsWith(config.chameleonApi);
    if (chameleon && response.status() >= 500) {
      problems.push(
        `${response.request().method()} ${String(response.status())} ${new URL(url).pathname}`,
      );
    }
  }
  page.on("pageerror", onError);
  page.on("response", onResponse);
  // Whatever a click opens beside Chameleon goes away.
  page.on("dialog", (dialog) => void dialog.dismiss());
  page.on("download", (download) => void download.cancel());
  page.on("popup", (popup) => void popup.close());

  const end = Temporal.Now.instant().add({ milliseconds: EXPLORE_MS });
  let clicks = 0;
  while (Temporal.Instant.compare(Temporal.Now.instant(), end) < 0) {
    const at = new URL(page.url());
    if (at.origin !== config.chameleonUrl || at.pathname.startsWith("/admin")) {
      await page.goto(config.chameleonUrl);
    }
    // One visible, enabled element of Chameleon's own (the light DOM: not
    // the extension's shadow root), outside the deny-list, marked to click.
    const picked = await page.evaluate((roll) => {
      for (const old of document.querySelectorAll("[data-nightly-pick]")) {
        old.removeAttribute("data-nightly-pick");
      }
      const deny = /reset|admin|odhlásit|odhlasit|logout/i;
      const candidates = [
        ...document.querySelectorAll<HTMLElement>(
          "button, a[href], [role=menuitem], [role=tab], tbody tr, input[type=checkbox], input[type=radio]",
        ),
      ].filter((element) => {
        const box = element.getBoundingClientRect();
        if (
          box.width === 0 ||
          box.height === 0 ||
          element.matches(":disabled") ||
          deny.test(element.textContent) ||
          deny.test(element.getAttribute("aria-label") ?? "")
        ) {
          return false;
        }
        if (element instanceof HTMLAnchorElement) {
          const target = new URL(element.href, location.href);
          return (
            !element.hasAttribute("download") &&
            target.origin === location.origin &&
            !target.pathname.startsWith("/admin")
          );
        }
        return true;
      });
      const element = candidates[Math.floor(roll * candidates.length)];
      element?.setAttribute("data-nightly-pick", "");
      return element === undefined
        ? null
        : `${element.tagName.toLowerCase()} "${element.textContent.trim().slice(0, 40)}"`;
    }, episode.extra());
    if (picked !== null) {
      clicks++;
      await page
        .locator("[data-nightly-pick]")
        .click({ timeout: 3000 })
        .catch(() => undefined);
    }
    await page.waitForTimeout(200 + episode.extra() * 1300);
  }
  episode.timings.exploreClicks = clicks;

  // Dialogs left open would cover the dock.
  for (let index = 0; index < 3; index++) {
    await page.keyboard.press("Escape");
  }
  const opened = await openReport(episode);
  await settledHint(episode, opened, "hint3Ms");
  episode.sent = await sendReport(episode, "explore");
  page.off("pageerror", onError);
  page.off("response", onResponse);
  record(
    episode,
    "explore.no-errors",
    problems.length === 0,
    problems.length === 0
      ? `${String(clicks)} random clicks, no page error or 5xx`
      : problems.join(" | "),
  );
}
