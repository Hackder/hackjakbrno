import { rocket } from "./datastar-rocket-1.0.5.js";

// <report-replay src="…/events">: the replay viewer of the report page, a
// Rocket component. The server renders its markup as the element's
// children (src/server/web/replay.tsx); this gives it behaviour: it loads
// the recording with a progress bar, plays it with rrweb's Replayer (the
// global from static/rrweb-2.2.2, loaded deferred on that page only) scaled
// to fit, and drives our controls, the timeline with its markers and the
// list of errors and failed requests. `ignoredByMorph: "children"` keeps
// the page's re-renders over /updates from touching what it built.

/** A seek from a marker or the list lands this much before the moment. */
const LEAD_IN_MS = 2000;
/** ←/→ seek by this much. */
const STEP_MS = 5000;

/** "0:07", "12:30", "1:02:03". @param {number} ms */
function formatTime(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** @param {number} bytes */
function megabytes(bytes) {
  return `${(bytes / 1024 / 1024).toLocaleString("cs-CZ", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} MB`;
}

/**
 * @typedef {object} Moment
 * @property {number} at offset from the start, ms
 * @property {"error" | "request" | "click"} kind
 * @property {string} title
 * @property {string} detail
 */

/** The console plugin stores each logged value JSON-encoded. */
function consoleText(/** @type {unknown} */ values) {
  if (!Array.isArray(values)) {
    return "";
  }
  return values
    .map((value) => {
      if (typeof value !== "string") {
        return String(value);
      }
      try {
        const decoded = JSON.parse(value);
        return typeof decoded === "string" ? decoded : value;
      } catch {
        return value;
      }
    })
    .join(" ")
    .slice(0, 500);
}

/** "/api/lab?x=1" of a URL, or the URL as it is. */
function shortUrl(/** @type {string} */ url) {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

/**
 * What is worth finding in the recording: console errors (rrweb's console
 * plugin, uncaught errors included), failed requests (the extension's
 * `network` custom events, HTTP metric events the extension marked not
 * `ok`: an error status, or no answer at all) and
 * clicks (rrweb mouse interactions).
 * @param {rrweb.RecordedEvent[]} events
 * @param {number} start
 * @returns {Moment[]}
 */
function findMoments(events, start) {
  /** @type {Moment[]} */
  const moments = [];
  for (const event of events) {
    const at = event.timestamp - start;
    const data = /** @type {any} */ (event.data);
    if (event.type === 6 && data?.plugin === "rrweb/console@1") {
      if (data.payload?.level === "error") {
        moments.push({
          at,
          kind: "error",
          title: "Chyba v konzoli",
          detail: consoleText(data.payload.payload) || "Bez zprávy",
        });
      }
    } else if (event.type === 5 && data?.tag === "network") {
      const request = data.payload ?? {};
      if (request.ok === false) {
        const status = Number(request.status) || 0;
        moments.push({
          at,
          kind: "request",
          title: `${request.method ?? "GET"} ${status === 0 ? "bez odpovědi" : status}`,
          detail: shortUrl(String(request.url ?? "")),
        });
      }
    } else if (event.type === 3 && data?.source === 2 && data.type === 2) {
      moments.push({ at, kind: "click", title: "Kliknutí", detail: "" });
    }
  }
  return moments;
}

/** Marker and list colour per kind; the tokens of src/input.css. */
const DOT = {
  error: "bg-danger",
  request: "bg-warn",
  click: "bg-fg-3",
};

/** Whether a key press belongs to a text field rather than the viewer. */
function typingIn(/** @type {EventTarget | null} */ target) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest("input, textarea, select") !== null)
  );
}

rocket("report-replay", {
  mode: "light",
  ignoredByMorph: "children",
  props: ({ string }) => ({ src: string }),
  setup({ host, props, cleanup }) {
    /** @template {Element} T @param {string} id @returns {T} */
    function part(id) {
      const element = host.querySelector(`#${id}`);
      if (element === null) {
        throw new Error(`report-replay: #${id} is missing from its markup`);
      }
      return /** @type {T} */ (element);
    }
    const loading = /** @type {HTMLElement} */ (part("replay-loading"));
    const label = part("replay-label");
    const progress = /** @type {HTMLProgressElement} */ (
      part("replay-progress")
    );
    const detail = part("replay-detail");
    const viewer = /** @type {HTMLElement} */ (part("replay-viewer"));
    const stage = /** @type {HTMLElement} */ (part("replay-stage"));
    const screen = /** @type {HTMLElement} */ (part("replay-screen"));
    const timeline = /** @type {HTMLElement} */ (part("replay-timeline"));
    const seekInput = /** @type {HTMLInputElement} */ (part("replay-seek"));
    const played = /** @type {HTMLElement} */ (part("replay-played"));
    const thumb = /** @type {HTMLElement} */ (part("replay-thumb"));
    const markers = part("replay-markers");
    const tip = /** @type {HTMLElement} */ (part("replay-tip"));
    const timeText = part("replay-time");
    const totalText = part("replay-total");
    const list = part("replay-events");
    const listEmpty = /** @type {HTMLElement} */ (part("replay-events-empty"));
    const listCount = part("replay-events-count");
    const playButton = part("replay-play");
    const skipButton = part("replay-skip");

    const controller = new AbortController();
    const { signal } = controller;
    /** @type {rrweb.Replayer | undefined} */
    let replayer;
    let total = 0;
    let playing = false;
    let frame = 0;
    let size = { width: 1, height: 1 };
    /** @type {Moment[]} */
    let listed = [];
    let current = -1;

    // -- Loading -----------------------------------------------------------

    function showError(/** @type {string} */ text) {
      label.textContent = text;
      label.classList.add("text-danger");
      progress.remove();
      detail.textContent = "Zkuste stránku načíst znovu.";
    }

    /** Reads the events as a stream, against the decoded size the server
     * sends (the body itself is gzipped; the browser counts decoded bytes). */
    async function load() {
      const response = await fetch(props.src, { signal });
      // Its object is missing from the store: loading again will not help.
      if (response.status === 404) {
        label.textContent = "Záznam není k dispozici.";
        progress.remove();
        detail.textContent = "V úložišti chybí jeho soubor.";
        return;
      }
      if (!response.ok || response.body === null) {
        showError("Záznam se nepodařilo načíst.");
        return;
      }
      const expected = Number(response.headers.get("X-Uncompressed-Length"));
      const reader = response.body.getReader();
      /** @type {Uint8Array[]} */
      const chunks = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        chunks.push(value);
        received += value.length;
        if (expected > 0) {
          progress.value = Math.min(100, (received / expected) * 100);
          detail.textContent = `${megabytes(received)} z ${megabytes(expected)}`;
        } else {
          detail.textContent = megabytes(received);
        }
      }
      // One buffer, one decode: the recording may be many megabytes.
      const bytes = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      /** @type {rrweb.RecordedEvent[]} */
      const events = JSON.parse(new TextDecoder().decode(bytes));
      // rrweb needs a full snapshot and something after it to replay.
      if (events.length < 2) {
        label.textContent = "Hlášení neobsahuje žádný záznam.";
        progress.remove();
        detail.replaceChildren();
        return;
      }
      // rrweb opens its iframe's document and never closes it: an iframe
      // made before the page's load event holds that event, and the tab's
      // loading spinner, until a later full snapshot. So it waits for load.
      if (document.readyState !== "complete") {
        await new Promise((resolve) => {
          window.addEventListener("load", resolve, { once: true, signal });
        });
      }
      start(events);
    }

    // -- The screen: rrweb's iframe at the recorded size, scaled to fit -----

    function resize(/** @type {{ width: number; height: number }} */ next) {
      size = next;
      stage.style.setProperty(
        "--replay-aspect",
        `${size.width} / ${size.height}`,
      );
      screen.style.width = `${size.width}px`;
      screen.style.height = `${size.height}px`;
      fit();
    }

    function fit() {
      const box = stage.getBoundingClientRect();
      const scale = Math.min(box.width / size.width, box.height / size.height);
      screen.style.transform = `translate(-50%, -50%) scale(${scale})`;
    }

    // -- Time --------------------------------------------------------------

    /** Shows `t` on the timeline, the clock and the list. */
    function show(/** @type {number} */ t) {
      const percent = total > 0 ? Math.min(100, (t / total) * 100) : 0;
      played.style.width = `${percent}%`;
      thumb.style.left = `${percent}%`;
      timeText.textContent = formatTime(t);
      seekInput.value = String(Math.round(t / 1000));
      seekInput.setAttribute(
        "aria-valuetext",
        `${formatTime(t)} z ${formatTime(total)}`,
      );
      let next = -1;
      listed.forEach((moment, index) => {
        if (moment.at <= t + 50) {
          next = index;
        }
      });
      if (next !== current) {
        list
          .querySelector(`[data-index="${current}"]`)
          ?.removeAttribute("aria-current");
        const row = list.querySelector(`[data-index="${next}"]`);
        row?.setAttribute("aria-current", "true");
        // Follow playback inside the list only, never scrolling the page.
        if (playing && row instanceof HTMLElement) {
          const above = row.offsetTop < list.scrollTop;
          const below =
            row.offsetTop + row.offsetHeight >
            list.scrollTop + list.clientHeight;
          if (above || below) {
            list.scrollTo({ top: row.offsetTop - list.clientHeight / 3 });
          }
        }
        current = next;
      }
    }

    function tick() {
      if (replayer === undefined || !playing) {
        return;
      }
      show(replayer.getCurrentTime());
      frame = requestAnimationFrame(tick);
    }

    function setPlaying(/** @type {boolean} */ value) {
      playing = value;
      viewer.toggleAttribute("data-playing", value);
      playButton.setAttribute(
        "aria-label",
        value ? "Pozastavit (mezerník)" : "Přehrát (mezerník)",
      );
      cancelAnimationFrame(frame);
      if (value) {
        frame = requestAnimationFrame(tick);
      }
    }

    function play(/** @type {number} */ from) {
      if (replayer === undefined) {
        return;
      }
      // From the end, a play starts over.
      const t = from >= total - 50 ? 0 : from;
      replayer.play(t);
      setPlaying(true);
      show(t);
    }

    function pause() {
      if (replayer === undefined) {
        return;
      }
      replayer.pause();
      setPlaying(false);
      show(replayer.getCurrentTime());
    }

    function toggle() {
      if (playing) {
        pause();
      } else {
        play(replayer?.getCurrentTime() ?? 0);
      }
    }

    /** Moves to `t`, keeping playback running if it was. */
    function seek(/** @type {number} */ t) {
      if (replayer === undefined) {
        return;
      }
      const target = Math.min(Math.max(0, t), total);
      if (playing && target < total) {
        replayer.play(target);
      } else {
        replayer.pause(target);
        setPlaying(false);
      }
      show(target);
    }

    // -- Timeline: click or drag to seek, hover for the time ---------------

    function timeAt(/** @type {number} */ clientX) {
      const box = timeline.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
      return ratio * total;
    }

    function showTip(/** @type {number} */ t, /** @type {string} */ text = "") {
      const time = document.createElement("span");
      time.textContent = formatTime(t);
      tip.replaceChildren(time);
      if (text !== "") {
        const what = document.createElement("span");
        what.className = "ml-2 opacity-80";
        what.textContent = text;
        tip.append(what);
      }
      tip.style.left = `${total > 0 ? (t / total) * 100 : 0}%`;
      tip.hidden = false;
    }

    let dragging = false;
    let resumeAfterDrag = false;
    let pendingSeek = -1;

    /** While dragging, the replay follows once per frame: an rrweb seek
     * rebuilds the page from the last snapshot, so it is not free. */
    function scrubTo(/** @type {number} */ t) {
      show(t);
      showTip(t);
      if (pendingSeek < 0) {
        requestAnimationFrame(() => {
          replayer?.pause(pendingSeek);
          pendingSeek = -1;
        });
      }
      pendingSeek = t;
    }

    timeline.addEventListener(
      "pointerdown",
      (event) => {
        if (
          event.button !== 0 ||
          (event.target instanceof Element &&
            event.target.closest("[data-index]") !== null)
        ) {
          return;
        }
        event.preventDefault();
        timeline.setPointerCapture(event.pointerId);
        dragging = true;
        resumeAfterDrag = playing;
        if (playing) {
          replayer?.pause();
          setPlaying(false);
        }
        scrubTo(timeAt(event.clientX));
      },
      { signal },
    );
    timeline.addEventListener(
      "pointermove",
      (event) => {
        if (dragging) {
          scrubTo(timeAt(event.clientX));
        } else if (
          !(event.target instanceof Element) ||
          event.target.closest("[data-index]") === null
        ) {
          showTip(timeAt(event.clientX));
        }
      },
      { signal },
    );
    function endDrag(/** @type {PointerEvent} */ event) {
      if (!dragging) {
        return;
      }
      dragging = false;
      const t = timeAt(event.clientX);
      if (resumeAfterDrag && t < total) {
        play(t);
      } else {
        seek(t);
      }
      if (event.pointerType !== "mouse") {
        tip.hidden = true;
      }
    }
    timeline.addEventListener("pointerup", endDrag, { signal });
    timeline.addEventListener("pointercancel", endDrag, { signal });
    timeline.addEventListener(
      "pointerleave",
      () => {
        if (!dragging) {
          tip.hidden = true;
        }
      },
      { signal },
    );

    // The range input under the timeline: arrows and screen readers.
    seekInput.addEventListener(
      "input",
      () => seek(Number(seekInput.value) * 1000),
      { signal },
    );

    // -- Markers and the list ----------------------------------------------

    /** @param {Moment[]} moments */
    function placeMoments(moments) {
      listed = moments.filter((moment) => moment.kind !== "click");
      const marks = moments.map((moment) => {
        const left = `${total > 0 ? (moment.at / total) * 100 : 0}%`;
        if (moment.kind === "click") {
          // Clicks are context, not findings: a faint tick on the track.
          const tick = document.createElement("span");
          tick.className =
            "bg-fg-3/40 pointer-events-none absolute top-[1.125rem] h-2 w-px";
          tick.style.left = left;
          return tick;
        }
        const index = listed.indexOf(moment);
        const marker = document.createElement("button");
        marker.type = "button";
        marker.dataset["index"] = String(index);
        marker.className =
          "group/marker focus-visible:ring-accent absolute top-0 grid h-4 w-3 -translate-x-1/2 cursor-pointer place-items-center rounded-sm outline-none focus-visible:ring-2";
        marker.style.left = left;
        marker.setAttribute(
          "aria-label",
          `${formatTime(moment.at)} ${moment.title}: ${moment.detail}`,
        );
        const dot = document.createElement("span");
        dot.className = `${DOT[moment.kind]} ring-surface size-2 rounded-full ring-2 transition-transform group-hover/marker:scale-150`;
        marker.append(dot);
        marker.addEventListener("pointerenter", () =>
          showTip(moment.at, `${moment.title}: ${moment.detail}`),
        );
        return marker;
      });
      // The end of the recording is the moment the user reported it.
      const end = document.createElement("span");
      end.className =
        "bg-accent absolute top-0.5 right-0 h-5 w-0.5 rounded-full";
      end.addEventListener("pointerenter", () => showTip(total, "Nahlášeno"));
      markers.replaceChildren(...marks, end);

      list.replaceChildren(
        ...listed.map((moment, index) => {
          const item = document.createElement("li");
          const row = document.createElement("button");
          row.type = "button";
          row.dataset["index"] = String(index);
          row.className =
            "hover:bg-subtle aria-[current=true]:bg-subtle focus-visible:ring-accent relative grid w-full grid-cols-[auto_1fr] gap-x-2.5 px-4 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset aria-[current=true]:before:bg-accent aria-[current=true]:before:absolute aria-[current=true]:before:inset-y-1 aria-[current=true]:before:left-0 aria-[current=true]:before:w-0.5 aria-[current=true]:before:rounded-full";
          const dot = document.createElement("span");
          dot.className = `${DOT[moment.kind]} mt-1.5 size-2 rounded-full`;
          const text = document.createElement("span");
          text.className = "min-w-0";
          const head = document.createElement("span");
          head.className = "flex items-baseline gap-2 text-sm font-medium";
          const time = document.createElement("span");
          time.className = "text-fg-3 font-normal tabular-nums";
          time.textContent = formatTime(moment.at);
          head.append(time, moment.title);
          const body = document.createElement("span");
          body.className = "text-fg-3 line-clamp-2 text-xs break-all";
          body.textContent = moment.detail;
          body.title = moment.detail;
          text.append(head, body);
          row.append(dot, text);
          item.append(row);
          return item;
        }),
      );
      listEmpty.hidden = listed.length > 0;
      listCount.textContent = listed.length > 0 ? String(listed.length) : "";
    }

    // A marker or a list row: jump to just before that moment.
    for (const container of [markers, list]) {
      container.addEventListener(
        "click",
        (event) => {
          const target =
            event.target instanceof Element
              ? event.target.closest("[data-index]")
              : null;
          const moment = listed[Number(target?.getAttribute("data-index"))];
          if (moment !== undefined) {
            seek(moment.at - LEAD_IN_MS);
          }
        },
        { signal },
      );
    }

    // -- Controls ----------------------------------------------------------

    host.addEventListener(
      "click",
      (event) => {
        const target =
          event.target instanceof Element
            ? event.target.closest("button")
            : null;
        if (target === null || replayer === undefined) {
          return;
        }
        if (
          target.id === "replay-play" ||
          target.id === "replay-stage-toggle"
        ) {
          toggle();
        } else if (target.id === "replay-restart") {
          play(0);
        } else if (target.id === "replay-fullscreen") {
          toggleFullscreen();
        } else if (target === skipButton) {
          const skip = skipButton.getAttribute("aria-pressed") !== "true";
          skipButton.setAttribute("aria-pressed", String(skip));
          replayer.setConfig({ skipInactive: skip });
        } else if (target.dataset["speed"] !== undefined) {
          for (const button of host.querySelectorAll("[data-speed]")) {
            button.setAttribute("aria-pressed", String(button === target));
          }
          replayer.setConfig({ speed: Number(target.dataset["speed"]) });
        }
      },
      { signal },
    );

    function toggleFullscreen() {
      if (document.fullscreenElement === viewer) {
        void document.exitFullscreen();
      } else {
        void viewer.requestFullscreen();
      }
    }

    // Space plays and pauses, ←/→ seek, F toggles fullscreen; not while
    // typing, and space on a focused button is that button's own click.
    document.addEventListener(
      "keydown",
      (event) => {
        if (
          replayer === undefined ||
          event.defaultPrevented ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          typingIn(event.target)
        ) {
          return;
        }
        const onButton =
          event.target instanceof HTMLElement &&
          event.target.closest("button, a") !== null;
        if (event.key === " " && !onButton) {
          event.preventDefault();
          toggle();
        } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          const step = event.key === "ArrowLeft" ? -STEP_MS : STEP_MS;
          seek(replayer.getCurrentTime() + step);
        } else if (event.key === "f" || event.key === "F") {
          event.preventDefault();
          toggleFullscreen();
        }
      },
      { signal },
    );

    // -- Start -------------------------------------------------------------

    /** @param {rrweb.RecordedEvent[]} events */
    function start(events) {
      loading.hidden = true;
      viewer.hidden = false;
      const meta = events.find((event) => event.type === 4);
      const metaData = /** @type {any} */ (meta?.data);
      resize({
        width: Number(metaData?.width) || 1280,
        height: Number(metaData?.height) || 720,
      });
      replayer = new rrweb.Replayer(events, {
        root: screen,
        skipInactive: true,
        showWarning: false,
        mouseTail: {
          duration: 600,
          lineWidth: 3,
          strokeStyle: "rgba(32, 110, 130, 0.45)",
        },
      });
      replayer.on("resize", (dimension) => {
        const next = /** @type {{ width: number; height: number }} */ (
          dimension
        );
        resize(next);
      });
      replayer.on("finish", () => {
        setPlaying(false);
        show(total);
      });
      const { totalTime, startTime } = replayer.getMetaData();
      total = totalTime;
      totalText.textContent = formatTime(total);
      seekInput.max = String(Math.ceil(total / 1000));
      placeMoments(findMoments(events, startTime));
      // The first frame, paused.
      replayer.pause(0);
      show(0);
    }

    const observer = new ResizeObserver(fit);
    observer.observe(stage);

    load().catch((error) => {
      if (!signal.aborted) {
        console.error("Replay failed", error);
        showError("Záznam se nepodařilo přehrát.");
      }
    });

    cleanup(() => {
      controller.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
      replayer?.destroy();
    });
  },
});
