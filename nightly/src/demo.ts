import { setTimeout as sleep } from "node:timers/promises";

import { type BrowserContext, type Locator, type Page } from "playwright";
import { z } from "zod/v4";

import { config } from "./config.ts";

// The pitch demo as Playwright steps (plan: "The demo episode"). Scenes do
// not throw on a wrong result: each outcome is a named check with its
// detail, so an episode records everything it saw. A step that cannot go
// on (a button never appears) throws; the runner records that as the
// scene's failed check and moves on.

export interface Check {
  /** "probe." checks measure limits; they are not demo failures. */
  name: string;
  pass: boolean;
  detail: string;
}

/** One episode's state, shared by its scenes. */
export interface Episode {
  context: BrowserContext;
  /** The Chameleon tab. */
  page: Page;
  /** The demo's draws (pauses, delays): the same for a seed as before odd clicks. */
  random: () => number;
  /** The extras' draws (odd clicks, the Nastavení step, exploring). */
  extra: () => number;
  /**
   * "probe": scene 1 waits 5–40 s before opening the report window, to
   * find how long the presenter may talk; its hint checks are "probe.".
   * "explore": random clicks, then a report (./explore.ts).
   */
  kind: "demo" | "probe" | "explore";
  checks: Check[];
  /** Milliseconds by name (delayBeforeOpenMs, hint1Ms, hint2Ms, sendMs), and recordingBytes. */
  timings: Record<string, number>;
  /** The odd clicks made, in order. */
  odd: OddKind[];
  /** Reports scene 2 sent with a ticket in this run's earlier episodes. */
  earlierErrorReports: number;
  /** The same for scene 1's sent reports (`chemoSend`). */
  earlierChemoReports: number;
  /** Scene 1 ends as the pitch does: Nepomohlo, Odeslat (else Vyřešeno, close). */
  chemoSend: boolean;
  /** What scene 1 sent (`chemoSend`), for its portal detail. */
  chemoSent?: Sent;
  /** What scene 2 (or exploring) sent, for the portal and ALVAO. */
  sent?: Sent;
}

/** A sent report with its ticket. */
export interface Sent {
  ticket: string;
  /** When the ticket number showed. */
  at: Temporal.Instant;
  message: string;
  /** Whether Chameleon's header showed a patient when it was sent. */
  patient: boolean;
  /**
   * "error": scene 2, its 500 and Varování in the recording, the report
   * text only (no patient, no attachment). "chemo": scene 1, its 422.
   */
  scene: "chemo" | "error" | "explore";
}

/** A seeded generator in [0, 1) (mulberry32), so an episode can be replayed. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function record(
  episode: Episode,
  name: string,
  pass: boolean,
  detail: string,
) {
  episode.checks.push({ name, pass, detail });
  console.log(`  ${pass ? "PASS" : "FAIL"} ${name}: ${detail.slice(0, 200)}`);
}

/** A human pause between actions: mostly quick, sometimes slow. */
async function pause(episode: Episode) {
  const roll = episode.random();
  let ms = 150 + episode.random() * 750;
  if (roll > 0.95) {
    ms = 3000 + episode.random() * 3000;
  } else if (roll > 0.7) {
    ms = 1000 + episode.random() * 2000;
  }
  await sleep(ms);
}

export type OddKind =
  | "wrong-button"
  | "double-click"
  | "reopen"
  | "scroll"
  | "escape";

/** Odd clicks that harm nothing in any state; "reopen" only where a scene allows it. */
const ODD_KINDS: OddKind[] = [
  "wrong-button",
  "double-click",
  "scroll",
  "escape",
];

/** Per click: about one odd click an episode. */
const ODD_RATE = 0.03;

/**
 * A demo click; sometimes an odd click first, after which `next` must
 * still be clickable (check `odd.<kind>.recovered`).
 */
export async function click(
  episode: Episode,
  target: Locator,
  odd: OddKind[] = ODD_KINDS,
) {
  await pause(episode);
  if (episode.extra() < ODD_RATE) {
    await oddClick(episode, target, odd);
  }
  await target.click({ timeout: config.timeouts.stepMs });
}

/**
 * One odd click the state allows, then whether the demo can go on. Never
 * the red X, Reset DB or /admin: only Tisk (does nothing), the clock, the
 * wheel, Escape outside dialogs, and closing + reopening the report window.
 */
async function oddClick(episode: Episode, next: Locator, kinds: OddKind[]) {
  // The portal's and ALVAO's tabs get only the wheel.
  const page = next.page();
  const ui = reporter(page);
  const onChameleon = page === episode.page;
  const windowOpen =
    onChameleon && (await ui.locator("section.window").isVisible());
  // A <dialog> closes on Escape, and covers the header.
  const dialogOpen =
    (await page.locator("dialog[open], .warning-dialog").count()) > 0;
  const allowed = kinds.filter((kind) => {
    if (kind === "scroll") {
      return true;
    }
    if (kind === "reopen") {
      return windowOpen;
    }
    return onChameleon && !windowOpen && !dialogOpen;
  });
  const kind = allowed[Math.floor(episode.extra() * allowed.length)];
  if (kind === undefined) {
    return;
  }
  episode.odd.push(kind);
  console.log(`  odd click: ${kind}`);
  let detail = "";
  try {
    switch (kind) {
      case "wrong-button":
        await page.locator(".header__print").click({ timeout: 5000 });
        break;
      case "double-click":
        await page.locator(".header__status").dblclick({ timeout: 5000 });
        break;
      case "scroll":
        await page.mouse.wheel(0, 400);
        await pause(episode);
        await page.mouse.wheel(0, -400);
        break;
      case "escape":
        await page.keyboard.press("Escape");
        break;
      case "reopen": {
        await ui.locator("button.titlebar__close").click({ timeout: 5000 });
        const discard = ui.getByRole("button", { name: "Zahodit" });
        if (await discard.isVisible()) {
          await discard.click();
        }
        await ui.locator("section.window").waitFor({ state: "hidden" });
        await pause(episode);
        await settledHint(episode, await openReport(episode), "hintReopenMs");
        break;
      }
    }
    await next.click({ trial: true, timeout: 10_000 });
  } catch (error) {
    detail = String(error).split("\n")[0] ?? "";
  }
  record(
    episode,
    `odd.${kind}.recovered`,
    detail === "",
    detail === "" ? "the next demo click is still possible" : detail,
  );
}

function elapsedMs(since: Temporal.Instant): number {
  return Math.round(since.until(Temporal.Now.instant()).total("milliseconds"));
}

/** dd.mm.yyyy, as Chameleon shows dates. */
function czechDate(date: Temporal.PlainDate): string {
  return [date.day, date.month]
    .map((part) => String(part).padStart(2, "0"))
    .concat(String(date.year))
    .join(".");
}

/** The extension's shadow host; Playwright locators pierce its open root. */
function reporter(page: Page): Locator {
  return page.locator("hack-reporter-ui");
}

/**
 * Opens the report window the demo's way: the pointer on the corner mark
 * brings the dock up, then its "Nahlásit problém". Returns when clicked.
 */
export async function openReport(episode: Episode): Promise<Temporal.Instant> {
  const ui = reporter(episode.page);
  // Forced: once the dock is up it covers the mark, and the pointer there
  // keeps it up.
  await ui
    .locator("button.mark")
    .hover({ force: true, timeout: config.timeouts.stepMs });
  await pause(episode);
  await ui
    .locator("button.dock-entry--primary")
    .click({ timeout: config.timeouts.stepMs });
  return Temporal.Now.instant();
}

/** Waits for the automatic hint to settle; returns its text and records its latency. */
export async function settledHint(
  episode: Episode,
  opened: Temporal.Instant,
  timing: string,
): Promise<string> {
  const hint = reporter(episode.page).locator(
    'section.window section.suggest:not([aria-busy="true"])',
  );
  await hint.waitFor({ timeout: config.timeouts.hintMs });
  episode.timings[timing] = elapsedMs(opened);
  return hint.innerText();
}

/** Scene 1: the unsaved approval, its warning, the hint and the manuals. */
export async function chemoScene(episode: Episode): Promise<void> {
  const { page } = episode;
  const ui = reporter(page);
  const planDay = czechDate(Temporal.Now.plainDateISO().add({ days: 2 }));

  // Hukill Jesus's card through 02 Pacient → Výběr pacienta.
  await click(
    episode,
    page.locator(".menubar__entry > button", { hasText: "02 Pacient" }),
  );
  await click(
    episode,
    page.locator('.menubar__dropdown [role="menuitem"]', {
      hasText: "Výběr pacienta",
    }),
  );
  const search = page.locator(".picker__search input");
  await click(episode, search);
  await search.pressSequentially("Hukill", { delay: 60 });
  await pause(episode);
  await page
    .locator(".modal--picker tbody tr", { hasText: "Hukill" })
    .dblclick({ timeout: config.timeouts.stepMs });
  await page
    .locator(".header__name", { hasText: "Hukill" })
    .waitFor({ timeout: config.timeouts.stepMs });

  // Chemoterapie, plan #374631 (Abraxane, from two days after the reset).
  await click(
    episode,
    page
      .locator('nav[aria-label="Moduly karty pacienta"] button')
      .getByText("Chemoterapie", { exact: true }),
  );
  const planRow = page.locator(".chemo__plans tbody tr", {
    hasText: planDay,
  });
  async function openPlan() {
    await click(episode, planRow.filter({ hasText: "Abraxane" }));
    await click(
      episode,
      page.locator('.chemo button[data-action-id="opravit"]'),
    );
    await page
      .locator(".chemo-plan")
      .waitFor({ timeout: config.timeouts.stepMs });
  }

  // A dose edit saved: the plan goes back to návrh.
  await openPlan();
  await click(episode, page.locator(".chemo-plan__items tbody tr").first());
  await click(episode, page.locator('button[data-action-id="redukce-1x"]'));
  const percent = page.locator(".modal input");
  await click(episode, percent);
  await percent.fill("80");
  await click(
    episode,
    page.locator(".modal button").getByText("OK", { exact: true }),
  );
  await click(episode, page.locator('button[data-action-id="ok-ulozit"]'));
  await page
    .locator(".chemo__plans")
    .waitFor({ timeout: config.timeouts.stepMs });

  // Schválit without OK (uložit), then Verifikovat the plan's first day.
  await openPlan();
  await click(episode, page.locator('button[data-action-id="schvalit"]'));
  await click(
    episode,
    page.locator(".chemo-plan__days button", { hasText: planDay }),
  );
  await click(
    episode,
    page
      .locator(".chemo-plan__applied-head button")
      .getByText("Verifikovat", { exact: true }),
  );
  await click(
    episode,
    page.locator(".modal--small .dialog-buttons button[type=submit]"),
  );
  const warning = page.locator(".warning-dialog");
  const warned = await warning
    .filter({ hasText: "Plán není schválen" })
    .waitFor({ timeout: config.timeouts.stepMs })
    .then(
      () => "",
      async () =>
        `no Varování "Plán není schválen": ${(await warning.allInnerTexts()).join(" | ")}`,
    );
  record(
    episode,
    "chemo.warning",
    warned === "",
    warned === "" ? "Varování: Plán není schválen" : warned,
  );

  // The presenter talks, then opens the report window. A demo waits
  // 1–10 s; a probe tries 5–75 s to find where the recording (30–60 s
  // before the window opens) loses the warning.
  const warnedAt = Temporal.Now.instant();
  const delayMs =
    episode.kind === "probe"
      ? 5000 + episode.random() * 70_000
      : 1000 + episode.random() * 9000;
  await sleep(delayMs);
  const hintRequest = episode.context.waitForEvent("request", {
    predicate: (request) => request.url().endsWith("/api/hint"),
    timeout: config.timeouts.hintMs,
  });
  const opened = await openReport(episode);
  const delayBeforeOpenMs = Math.round(
    warnedAt.until(opened).total("milliseconds"),
  );
  episode.timings.delayBeforeOpenMs = delayBeforeOpenMs;

  // The automatic hint: names OK (uložit), sees the 422 (not a "system
  // error"), and fits without scrolling.
  const hintText = await settledHint(episode, opened, "hint1Ms");
  const hintChecks = episode.kind === "probe" ? "probe" : "chemo";
  const hintMs = episode.timings.hint1Ms ?? 0;
  record(
    episode,
    `${hintChecks}.hint-speed`,
    hintMs <= config.stage.hintMs,
    `${String(hintMs)} ms from opening the window (limit ${String(config.stage.hintMs)} ms)`,
  );
  record(
    episode,
    `${hintChecks}.hint-names-ok-ulozit`,
    hintText.includes("OK (uložit)"),
    hintText,
  );
  record(
    episode,
    `${hintChecks}.hint-not-system-error`,
    !/chyb[auy] systému/i.test(hintText),
    hintText,
  );
  // A 422 within 30 s must always survive; later it is measured only.
  const hintBody = (await hintRequest).postData() ?? "";
  const has422 = /"status":\s*422/.test(hintBody);
  const within30s = delayBeforeOpenMs <= 30_000;
  record(
    episode,
    `${within30s ? "chemo" : "probe"}.recording-has-422`,
    has422,
    `the first hint request (${String(hintBody.length)} chars) ${has422 ? "carries" : "lacks"} the 422 of Verifikovat${within30s ? "" : " (known limit: opened after 30 s)"}`,
  );
  const body = ui.locator(
    "section.window .tabpanel:not([hidden]) .pane:not([hidden]) > .body",
  );
  const overflow = await body.evaluate(
    (element) => element.scrollHeight - element.clientHeight,
  );
  record(
    episode,
    "chemo.hint-fits",
    overflow <= 1,
    `the form scrolls by ${String(overflow)} px`,
  );

  // 10–15 s on the manuals: the cited one, then a search in Návody.
  const docsStart = Temporal.Now.instant();
  const docsMs = 10_000 + episode.random() * 5000;
  const cited = ui.locator("section.suggest .refs .ref").first();
  if ((await cited.count()) === 0) {
    record(episode, "chemo.cited-manual", false, "the hint cites no manual");
  } else {
    const citedTitle = (
      await cited
        .locator(".ref__title")
        .evaluate((element) => element.firstChild?.textContent ?? "")
    ).trim();
    await click(episode, cited);
    record(
      episode,
      "chemo.cited-manual",
      ...(await readerShows(episode, citedTitle)),
    );
    await click(episode, ui.getByRole("button", { name: "Zpět k hlášení" }));
  }
  await click(episode, ui.getByRole("tab", { name: "Návody" }));
  const query = ui.getByRole("searchbox", { name: "Hledat v návodech" });
  await click(episode, query);
  await query.pressSequentially("schválení plánu", { delay: 70 });
  // The loading placeholders are also `.empty`; wait for the real result.
  const results = ui
    .locator(".hits .row__title, .empty")
    .filter({ hasNotText: /Hledám…|Načítám návody…/ });
  const found = await results
    .first()
    .waitFor({ timeout: config.timeouts.stepMs })
    .then(
      async () => results.allInnerTexts(),
      () => [],
    );
  record(
    episode,
    "chemo.docs-search",
    found.some((title) => title.includes("Chemoterapie – schválení")),
    `results: ${found.join(" | ")}`,
  );
  await sleep(Math.max(0, docsMs - elapsedMs(docsStart)));
  await click(episode, ui.getByRole("tab", { name: "Nahlásit problém" }));

  // Pomohlo to? → Nepomohlo and Odeslat, as the pitch ends; or Vyřešeno,
  // then close: a solved report closes without asking.
  if (episode.chemoSend) {
    await click(
      episode,
      ui.locator(".helped button", { hasText: "Nepomohlo" }),
    );
    const asked = await ui
      .locator(".helped__done", { hasText: "Odešlete hlášení" })
      .waitFor({ timeout: config.timeouts.stepMs })
      .then(
        () => true,
        () => false,
      );
    record(episode, "chemo.not-helped", asked, "Nepomohlo → send asked");
    episode.chemoSent = await sendReport(episode, "chemo");
    await ui
      .locator("section.window")
      .waitFor({ state: "hidden", timeout: config.timeouts.stepMs });
    await leavePlan(episode);
    return;
  }
  const solved = ui.locator(".helped button", { hasText: "Vyřešeno" });
  if ((await solved.count()) === 0) {
    record(episode, "chemo.helped", false, "no 'Pomohlo to?' under the hint");
  } else {
    await click(episode, solved);
    const thanked = await ui
      .locator(".helped__done")
      .waitFor({ timeout: config.timeouts.stepMs })
      .then(
        () => true,
        () => false,
      );
    record(episode, "chemo.helped", thanked, "Vyřešeno → thanks shown");
  }
  await click(episode, ui.locator("button.titlebar__close"));
  const discard = ui.getByRole("button", { name: "Zahodit" });
  const asked = await discard.isVisible();
  if (asked) {
    await click(episode, discard);
  }
  const closed = await ui
    .locator("section.window")
    .waitFor({ state: "hidden", timeout: config.timeouts.stepMs })
    .then(
      () => true,
      () => false,
    );
  record(
    episode,
    "chemo.closed",
    closed && !asked,
    asked ? "closing asked to discard" : `window hidden: ${String(closed)}`,
  );
  await leavePlan(episode);
}

/** Leaves scene 1's edit window without saving, for the next scene. */
async function leavePlan(episode: Episode): Promise<void> {
  const { page } = episode;
  await click(episode, page.locator(".warning-dialog__ok"));
  await click(
    episode,
    page.locator(".modal--small .dialog-buttons button[type=button]"),
  );
  await click(
    episode,
    page.locator('button[data-action-id="zavrit-bez-zmen"]'),
  );
  await page
    .locator(".chemo__plans")
    .waitFor({ timeout: config.timeouts.stepMs });
}

/** Whether the reader opened the manual named `title` at real content. */
async function readerShows(
  episode: Episode,
  title: string,
): Promise<[boolean, string]> {
  const ui = reporter(episode.page);
  const head = ui.locator(".reader-head__title b");
  await head.waitFor({ timeout: config.timeouts.stepMs });
  const shown = await head.innerText();
  if (shown !== title) {
    return [false, `cited "${title}", reader shows "${shown}"`];
  }
  const pdf = ui.locator("iframe.reader-pdf");
  if ((await pdf.count()) > 0) {
    const src = (await pdf.getAttribute("src")) ?? "";
    const response = await episode.context.request.get(src.split("#")[0] ?? "");
    const type = response.headers()["content-type"] ?? "";
    return [
      response.ok() && type.includes("pdf") && /#page=\d+/.test(src),
      `${title}: PDF ${src} answered ${String(response.status())} ${type}`,
    ];
  }
  const markdown = ui.locator(".reader-md");
  const text = await markdown.waitFor({ timeout: config.timeouts.stepMs }).then(
    async () => markdown.innerText(),
    async () => ui.locator(".reader-head ~ .body").innerText(),
  );
  const section = await ui.locator(".reader-md .cited").count();
  return [
    text.length > 200 && section > 0,
    `${title}: ${String(text.length)} chars, ${String(section)} cited elements`,
  ];
}

const FAULT_LABEL = "nightly: Čekárna změna stavu 500";

/** Scene 2: a 500 on Čekárna, a clean "no suggestion", a sent report. */
export async function errorScene(episode: Episode): Promise<void> {
  const { page } = episode;
  const ui = reporter(page);

  // The admin page's preset "Čekárna: změna stavu vrací 500".
  const created = await fetch(`${config.chameleonApi}/admin-api/faults`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      kind: "http_error",
      label: FAULT_LABEL,
      enabled: true,
      mode: "always",
      probability: 1,
      method: "PUT",
      routePattern: "/api/waiting-room/*/state",
      screenId: null,
      actionId: null,
      status: 500,
      message: null,
      delayMs: null,
      variant: null,
    }),
  });
  if (!created.ok) {
    throw new Error(`fault not created: ${String(created.status)}`);
  }

  // Čekárna from the MENU, a patient's state → Varování.
  await click(
    episode,
    page.locator(".window-list__item", { hasText: "Čekárna" }),
  );
  // The seed fills every day, weekends too.
  const firstRow = page.locator(".cekarna__list tbody tr").first();
  const filled = await firstRow
    .waitFor({ timeout: config.timeouts.stepMs })
    .then(
      () => true,
      () => false,
    );
  record(
    episode,
    "error.cekarna-today",
    filled,
    filled ? "today's Čekárna has patients" : "today's Čekárna is empty",
  );
  await click(episode, firstRow);
  await click(episode, page.locator('[data-action-id="stav-osetreni"]'));
  const warning = page.locator(".warning-dialog");
  const warned = await warning
    .waitFor({ timeout: config.timeouts.stepMs })
    .then(
      async () => warning.innerText(),
      () => "",
    );
  record(episode, "error.visible", warned !== "", `Varování: ${warned}`);

  // The hint must not invent a fix for a server error.
  const opened = await openReport(episode);
  const hintText = await settledHint(episode, opened, "hint2Ms");
  const steps = await ui.locator("section.suggest .answer__steps li").count();
  const clean =
    hintText.includes("Zatím pro vás nemám návrh řešení") ||
    hintText.includes("Vypadá to na chybu systému");
  record(
    episode,
    "error.no-false-fix",
    clean && steps === 0,
    `${String(steps)} steps: ${hintText}`,
  );
  episode.sent = await sendReport(episode, "error");

  // Dismiss the warning, end the fault.
  await click(episode, page.locator(".warning-dialog__ok"));
  await deleteFaults();
}

const CEKARNA_MESSAGES = [
  "Nejde změnit stav pacienta",
  "Čekárna hlásí chybu serveru",
  "Stav ošetření nejde uložit",
];
/** What the user types per scene. */
const MESSAGES = {
  chemo: [
    "Nejde verifikovat plán",
    "Verifikace chemoterapie hlásí chybu",
    "Plán nejde verifikovat",
  ],
  error: CEKARNA_MESSAGES,
  explore: CEKARNA_MESSAGES,
} satisfies Record<Sent["scene"], string[]>;

/**
 * In the open report window: a short message, Odeslat, the ALVAO number
 * (check `<scene>.alvao-number`), then Zavřít. Returns what was sent when
 * a ticket number showed.
 */
export async function sendReport(
  episode: Episode,
  scene: Sent["scene"],
): Promise<Sent | undefined> {
  const { page } = episode;
  const ui = reporter(page);
  const messages = MESSAGES[scene];
  const message =
    messages[Math.floor(episode.random() * messages.length)] ?? "Chyba";
  const text = ui.locator("textarea");
  await click(episode, text, [...ODD_KINDS, "reopen"]);
  await text.pressSequentially(message, { delay: 50 });
  await click(episode, ui.locator("button.btn--green", { hasText: "Odeslat" }));
  const sentAt = Temporal.Now.instant();
  const number = ui.locator(".result__number", { hasNotText: "Zakládám" });
  await number.waitFor({ timeout: config.timeouts.sendMs });
  const shownAt = Temporal.Now.instant();
  const sendMs = elapsedMs(sentAt);
  episode.timings.sendMs = sendMs;
  record(
    episode,
    `${scene}.send-speed`,
    sendMs <= config.stage.ticketMs,
    `${String(sendMs)} ms from Odeslat to the ALVAO number (limit ${String(config.stage.ticketMs)} ms)`,
  );
  const numberText = await number.innerText();
  const ticket = /T\d+SD/.exec(numberText)?.[0];
  record(episode, `${scene}.alvao-number`, ticket !== undefined, numberText);
  const patient = (await page.locator(".header__name").innerText()).trim();
  await click(
    episode,
    ui.locator(".actions button.btn--green", { hasText: "Zavřít" }),
  );
  return ticket === undefined
    ? undefined
    : {
        ticket,
        at: shownAt,
        message,
        patient: patient !== "Bez pacienta",
        scene,
      };
}

const FaultsSchema = z.object({
  faults: z.array(z.object({ id: z.number() })),
});

/** Removes every Chameleon fault (the run's own; the data is run-only). */
export async function deleteFaults(): Promise<void> {
  const response = await fetch(`${config.chameleonApi}/admin-api/faults`);
  const { faults } = FaultsSchema.parse(await response.json());
  for (const { id } of faults) {
    await fetch(`${config.chameleonApi}/admin-api/faults/${String(id)}`, {
      method: "DELETE",
    });
  }
}

const TicketSchema = z.object({
  id: z.number(),
  name: z.string(),
  descriptionHtml: z.string(),
});
const LogSchema = z.object({
  value: z.array(
    z.object({ attachments: z.array(z.object({ name: z.string() })) }),
  ),
});

async function alvao<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(`${config.alvaoUrl}/AlvaoRestApi/v1${path}`, {
    headers: { Authorization: config.alvaoAuth },
  });
  if (!response.ok) {
    throw new Error(`ALVAO ${path}: ${String(response.status)}`);
  }
  return schema.parse(await response.json());
}

/**
 * Opens the portal's list, finds the report with `ticket` (check
 * `<prefix>.in-list`), then its detail; returns its id when listed.
 */
async function openPortalReport(
  episode: Episode,
  page: Page,
  { ticket, prefix }: { ticket: string; prefix: string },
): Promise<string | undefined> {
  await page.goto(config.portalUrl);
  const row = page.locator('[id^="report-"]', { hasText: ticket });
  const listed = await row
    .first()
    .waitFor({ timeout: config.timeouts.stepMs })
    .then(
      () => true,
      () => false,
    );
  record(episode, `${prefix}.in-list`, listed, ticket);
  if (!listed) {
    return undefined;
  }
  const reportId = ((await row.first().getAttribute("id")) ?? "").replace(
    "report-",
    "",
  );
  await pause(episode);
  await page.goto(`${config.portalUrl}/reports/${reportId}`);
  return reportId;
}

/** Plays the detail's replay (check `<prefix>.replay-plays`); returns its moments' text. */
async function playReplay(
  episode: Episode,
  page: Page,
  { reportId, prefix }: { reportId: string; prefix: string },
): Promise<string> {
  await click(episode, page.locator("#replay-play"));
  const played = await page
    .locator("#replay-time")
    .filter({ hasNotText: /^0:00$/ })
    .waitFor({ timeout: 15_000 })
    .then(
      () => true,
      () => false,
    );
  record(episode, `${prefix}.replay-plays`, played, `report ${reportId}`);
  return page.locator("#replay-events").innerText();
}

/**
 * Deduplication: the detail lists an earlier report of the same error as
 * "stejná chyba" (Podobná hlášení), check `<prefix>.same-error`. Indexing is
 * asynchronous: reload until it shows.
 */
async function checkSameError(
  episode: Episode,
  page: Page,
  sent: Sent,
  earlier: number,
  prefix: string,
): Promise<void> {
  if (earlier === 0) {
    console.log(`  SKIP ${prefix}.same-error: no earlier ${sent.scene} report`);
    return;
  }
  const same = page.getByText("stejná chyba", { exact: true });
  const deadline = Temporal.Now.instant().add({
    milliseconds: config.timeouts.sameErrorMs,
  });
  let count = 0;
  for (;;) {
    count = await same.count();
    if (
      count > 0 ||
      Temporal.Instant.compare(Temporal.Now.instant(), deadline) > 0
    ) {
      break;
    }
    await sleep(5000);
    await page.reload();
  }
  const afterMs = elapsedMs(sent.at);
  const badges = await page
    .getByText(/^(stejná chyba|podobná chyba|podobný popis)/)
    .allInnerTexts();
  record(
    episode,
    `${prefix}.same-error`,
    count > 0,
    `${String(count)} of ${String(earlier)} earlier ${sent.scene} reports as "stejná chyba", ${String(afterMs)} ms after the ticket number; listed: ${badges.length === 0 ? "none" : badges.join(" | ")}`,
  );
}

/**
 * Scene 1's sent report on the portal (`chemoSend`): its detail plays the
 * replay, lists the failed 422, has the NIS context and, once an earlier
 * one exists, at least one "stejná chyba".
 */
export async function chemoPortalScene(episode: Episode): Promise<void> {
  const sent = episode.chemoSent;
  if (sent === undefined) {
    return;
  }
  const page = await episode.context.newPage();
  try {
    const reportId = await openPortalReport(episode, page, {
      ticket: sent.ticket,
      prefix: "chemo.portal",
    });
    if (reportId === undefined) {
      return;
    }
    const moments = await playReplay(episode, page, {
      reportId,
      prefix: "chemo.portal",
    });
    record(
      episode,
      "chemo.portal-failed-request",
      /\b(GET|PUT|POST|PATCH|DELETE) 422\b/.test(moments),
      moments.replaceAll("\n", " "),
    );
    const context = (
      await page
        .locator("h2", { hasText: "Kontext" })
        .locator("xpath=following-sibling::dl")
        .innerText()
    ).replaceAll("\n", " ");
    const facts = {
      "NIS user": /uživatel NIS \S/,
      role: /role \S/,
      department: /oddělení \S/,
      patient: /Pacient .*Hukill/i,
      "NIS version": /Verze NIS \S/,
    };
    const missing = Object.entries(facts)
      .filter(([, pattern]) => !pattern.test(context))
      .map(([name]) => name);
    record(
      episode,
      "chemo.portal-context",
      missing.length === 0,
      missing.length === 0
        ? context
        : `missing ${missing.join(", ")}: ${context}`,
    );
    await checkSameError(
      episode,
      page,
      sent,
      episode.earlierChemoReports,
      "chemo.portal",
    );
  } finally {
    await page.close();
  }
}

/** Scene 3: the report in the portal, then its ticket in ALVAO (page and API). */
export async function portalScene(episode: Episode): Promise<void> {
  const { sent } = episode;
  if (sent === undefined) {
    record(
      episode,
      "portal.report",
      false,
      "scene 2 sent no report with a ticket",
    );
    return;
  }
  const page = await episode.context.newPage();
  try {
    // The list, then the report's detail.
    const reportId = await openPortalReport(episode, page, {
      ticket: sent.ticket,
      prefix: "portal",
    });
    if (reportId === undefined) {
      return;
    }
    // The replay plays; the failed request and an error are in its moments.
    const moments = await playReplay(episode, page, {
      reportId,
      prefix: "portal",
    });
    const events = await page.request.get(
      `${config.portalUrl}/reports/${reportId}/events`,
    );
    const eventsText = await events.text();
    const headers = events.headers();
    episode.timings.recordingBytes = Number(
      headers["x-uncompressed-length"] ??
        headers["content-length"] ??
        new TextEncoder().encode(eventsText).length,
    );
    if (sent.scene === "error") {
      record(
        episode,
        "portal.failed-request",
        /\b(GET|PUT|POST|PATCH|DELETE) 500\b/.test(moments),
        moments.replaceAll("\n", " "),
      );
      // The error the user saw (Chameleon's Varování, no console error) is
      // in the recording.
      const recorded = eventsText.includes("warning-dialog__body");
      record(
        episode,
        "portal.error",
        recorded,
        `Varování ${recorded ? "in" : "missing from"} the recording`,
      );
    }

    // Title and priority come from the model, a little later.
    const deadline = Temporal.Now.instant().add({
      milliseconds: config.timeouts.triageMs,
    });
    let title = "";
    let priority = "";
    for (;;) {
      title = (await page.locator("h1").first().innerText()).trim();
      // The highlighted (most likely) row of the model's probabilities.
      priority =
        (
          await page
            .locator('dl[aria-label="Pravděpodobnosti modelu"] dt.font-medium')
            .allInnerTexts()
        )[0] ?? "";
      // The title comes with the priority (the ticket waits for both); a
      // short message can be its own title.
      const done = priority !== "";
      if (
        done ||
        Temporal.Instant.compare(Temporal.Now.instant(), deadline) > 0
      ) {
        break;
      }
      await sleep(5000);
      await page.reload();
    }
    record(
      episode,
      "portal.title",
      title !== "",
      title === sent.message ? `${title} (the message itself)` : title,
    );
    record(
      episode,
      "portal.priority",
      priority !== "",
      `the model's suggestion: ${priority}`,
    );

    // Deduplication: scene 2's report lists an earlier one.
    if (sent.scene === "error") {
      await checkSameError(
        episode,
        page,
        sent,
        episode.earlierErrorReports,
        "portal",
      );
    }

    // The ticket over the REST API: the context in its description.
    const ticketId = Number(sent.ticket.slice(1, -2));
    const ticket = await alvao(`/tickets/${String(ticketId)}`, TicketSchema);
    // A patient only when one was open (Čekárna itself has none).
    const facts = [
      "Verze NIS",
      "role ",
      ...(sent.patient ? ["Pacient"] : []),
    ].filter((fact) => !ticket.descriptionHtml.includes(fact));
    record(
      episode,
      "alvao.api-context",
      facts.length === 0,
      facts.length === 0 ? ticket.name : `missing: ${facts.join(", ")}`,
    );
    const log = await alvao(`/tickets/${String(ticketId)}/log`, LogSchema);
    const attachments = log.value.flatMap((act) =>
      act.attachments.map(({ name }) => name),
    );
    if (sent.scene === "error") {
      const patient = ticket.descriptionHtml.includes("Pacient");
      record(
        episode,
        "alvao.text-only",
        attachments.length === 0 && !patient,
        `${String(attachments.length)} attachments (${attachments.join(", ")}), patient ${patient ? "in" : "not in"} the description`,
      );
    }

    // ALVAO's own page: the list, then the ticket.
    await pause(episode);
    await page.goto(config.alvaoUrl);
    await click(
      episode,
      page.getByRole("link", { name: sent.ticket, exact: true }),
    );
    await page.locator("h1").waitFor({ timeout: config.timeouts.stepMs });
    const shown = await page.locator("body").innerText();
    const expected = {
      number: sent.ticket,
      message: sent.message,
      title,
      user: "uživatel NIS",
      version: "Verze NIS",
      role: "role ",
      ...Object.fromEntries(
        attachments.map((name, index) => [
          `attachment ${String(index + 1)}`,
          name,
        ]),
      ),
    };
    const missing = Object.entries(expected).filter(
      ([, value]) => !shown.includes(value),
    );
    record(
      episode,
      "alvao.page",
      missing.length === 0,
      missing.length === 0
        ? `${sent.ticket} with ${String(attachments.length)} attachments`
        : `missing ${missing.map(([key, value]) => `${key} "${value}"`).join(", ")}`,
    );

    // The ticket's link to the replay opens the report in a new tab.
    const popup = episode.context.waitForEvent("page", {
      timeout: config.timeouts.stepMs,
    });
    await click(
      episode,
      page.getByRole("link", { name: /Záznam obrazovky před nahlášením/ }),
    );
    const replayTab = await popup;
    await replayTab.waitForLoadState();
    const replayUrl = replayTab.url();
    record(
      episode,
      "alvao.replay-link",
      replayUrl === `${config.portalUrl}/reports/${reportId}`,
      replayUrl,
    );
    await replayTab.close();
  } finally {
    await page.close();
  }
}

/**
 * Step 4 (some episodes): Nastavení, every section from its side
 * navigation, each shown with its heading and no error. Nothing is saved.
 */
export async function settingsScene(episode: Episode): Promise<void> {
  const page = await episode.context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    const response = await page.goto(`${config.portalUrl}/settings`);
    record(
      episode,
      "settings.page",
      response?.status() === 200,
      `GET /settings: ${String(response?.status())}`,
    );
    const links = page.locator('nav[aria-label="Části nastavení"] a');
    for (const link of await links.all()) {
      const label = (await link.innerText()).trim();
      const id = ((await link.getAttribute("href")) ?? "").slice(1);
      await click(episode, link, ["scroll"]);
      const section = page.locator(`[id="${id}"]`);
      const shown = await section
        .waitFor({ timeout: config.timeouts.stepMs })
        .then(
          async () => section.innerText(),
          () => "",
        );
      const error =
        /Internal Server Error|TypeError|undefined|NaN|\[object Object\]/.exec(
          shown,
        )?.[0];
      record(
        episode,
        `settings.${id}`,
        shown.length > 0 && error === undefined,
        shown === ""
          ? `${label}: the section did not show`
          : `${label}: ${error === undefined ? `${String(shown.length)} chars` : `shows "${error}"`}`,
      );
    }
    record(
      episode,
      "settings.no-page-error",
      errors.length === 0,
      errors.length === 0 ? "no page errors" : errors.join(" | "),
    );
  } finally {
    await page.close();
  }
}

/**
 * The report window opened within about a second of a page load: the
 * form, and no "Rozšíření neodpovídá" once its hint settles.
 */
export async function firstOpenScene(episode: Episode): Promise<void> {
  const { page } = episode;
  const ui = reporter(page);
  await page.reload();
  const loaded = Temporal.Now.instant();
  await ui
    .locator("button.mark")
    .hover({ force: true, timeout: config.timeouts.stepMs });
  await ui
    .locator("button.dock-entry--primary")
    .click({ timeout: config.timeouts.stepMs });
  const opened = Temporal.Now.instant();
  const openedMs = Math.round(loaded.until(opened).total("milliseconds"));
  const form = await ui
    .locator("section.window textarea")
    .waitFor({ timeout: config.timeouts.stepMs })
    .then(
      () => true,
      () => false,
    );
  await settledHint(episode, opened, "hintFirstOpenMs").catch(() => "");
  const broken = (await ui.getByText("Rozšíření neodpovídá").count()) > 0;
  record(
    episode,
    "first-open.form",
    form && !broken,
    `opened ${String(openedMs)} ms after the load; form ${form ? "shown" : "missing"}${broken ? ', "Rozšíření neodpovídá" shown' : ""}`,
  );
  await ui.locator("button.titlebar__close").click({
    timeout: config.timeouts.stepMs,
  });
  const discard = ui.getByRole("button", { name: "Zahodit" });
  if (await discard.isVisible()) {
    await discard.click();
  }
  await ui
    .locator("section.window")
    .waitFor({ state: "hidden", timeout: config.timeouts.stepMs });
}
