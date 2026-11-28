import {
  action,
  actions,
  attribute,
  getPath,
  mergePatch,
  mergePaths,
  root,
  watcher,
} from "./datastar-rocket-1.0.5.js";
import { finishedBusy } from "./busy.js";
// Registers <report-replay>, the report page's replay viewer.
import "./replay.js";

attribute({
  name: "hotreload",
  requirement: {
    key: "denied",
    value: "must",
  },
  apply({ value }) {
    /** @type {EventSource | undefined} */
    let source;
    let disposed = false;

    function disconnect() {
      source?.close();
      source = undefined;
    }

    function connect() {
      if (disposed || document.hidden || source !== undefined) {
        return;
      }

      const connection = new EventSource(value);
      source = connection;
      connection.onopen = () => {
        console.log("Hot reload connection established.");
        root["hotreloading"] = false;
      };
      connection.onmessage = (event) => {
        if (event.data === "reload") {
          window.location.reload();
        }
      };
      connection.onerror = () => {
        if (source === connection) {
          root["hotreloading"] = true;
        }
      };
    }

    function onVisibilityChange() {
      if (document.hidden) {
        disconnect();
      } else {
        connect();
      }
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    // Explicitly close before navigation and reconnect after BFCache restores;
    // some browsers leave EventSource connections from old documents alive.
    window.addEventListener("pagehide", disconnect);
    window.addEventListener("pageshow", connect);
    // Datastar applies a replacement attribute before cleaning up the old one.
    queueMicrotask(connect);

    return () => {
      disposed = true;
      disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", disconnect);
      window.removeEventListener("pageshow", connect);
    };
  },
});

attribute({
  name: "push-url",
  requirement: {
    key: "denied",
    value: "must",
  },
  apply({ value, mods, el }) {
    if (mods.has("ifdifferent")) {
      if (window.location.href === value) {
        return;
      }
    }
    history.pushState({ url: value }, "", value);
    el.removeAttribute("data-push-url");
  },
});

// A form's save button (`<Button save>`): enabled only while a field of its
// form differs from what the server rendered, its default value (a secret
// field renders empty, so typing into it counts). While one does, leaving
// the page asks first. The server renders the button disabled and the
// morphs leave `disabled` to this (data-preserve-attr); a morph after a
// save changes the defaults, which the observer sees, so it greys again,
// and after a refused save the fields still differ, so it stays enabled.
// The form's buttons that act on the saved settings (`<Button testsSaved>`)
// are disabled the other way round, while there are unsaved changes.
/** @param {HTMLFormElement} form */
function unsaved(form) {
  for (const field of form.elements) {
    if (field instanceof HTMLSelectElement) {
      if ([...field.options].some((o) => o.selected !== o.defaultSelected)) {
        return true;
      }
    } else if (
      field instanceof HTMLInputElement &&
      (field.type === "checkbox" || field.type === "radio")
    ) {
      if (field.checked !== field.defaultChecked) {
        return true;
      }
    } else if (
      (field instanceof HTMLInputElement ||
        field instanceof HTMLTextAreaElement) &&
      field.value !== field.defaultValue
    ) {
      return true;
    }
  }
  return false;
}

attribute({
  name: "unsaved",
  requirement: {
    key: "denied",
    value: "denied",
  },
  apply({ el }) {
    const button = el instanceof HTMLButtonElement ? el : null;
    const form = button?.form;
    if (button === null || form == null) {
      throw new Error("data-unsaved belongs on a form's submit button");
    }
    const update = () => {
      const changed = unsaved(form);
      // Only on a change: setting it is a mutation the observer would see.
      if (button.disabled === changed) {
        button.disabled = !changed;
        for (const test of form.querySelectorAll("[data-tests-saved]")) {
          if (test instanceof HTMLButtonElement) {
            test.disabled = changed;
            test.title = changed ? "Nejdřív uložte změny" : "";
          }
        }
      }
    };
    /** @param {BeforeUnloadEvent} event */
    const guard = (event) => {
      if (unsaved(form)) {
        event.preventDefault();
      }
    };
    const observer = new MutationObserver(update);
    observer.observe(form, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    form.addEventListener("input", update);
    window.addEventListener("beforeunload", guard);
    update();
    return () => {
      observer.disconnect();
      form.removeEventListener("input", update);
      window.removeEventListener("beforeunload", guard);
    };
  },
});

action({
  name: "navigateHash",
  apply(_ctx, href) {
    const url = new URL(href, window.location.href);
    const hash = url.hash.slice(1);

    const state =
      history.state && typeof history.state === "object"
        ? { ...history.state, url: url.toString() }
        : history.state;
    history.replaceState(state, "", url.toString());

    document.getElementById(hash)?.scrollIntoView();
  },
});

// A control's action, in place of `data-indicator` + `@post`:
// `@busyPost('name', '/actions/…', options)`. The control is busy while the
// signal `busy.<name>` is there (`'<name>' in $busy`, for its aria-busy).
// A click while it is busy is ignored. Otherwise this makes the click a
// request id, sets the signal to it and posts like `@post`, sending the name
// and the id in the Datastar-Busy and Datastar-Busy-Id headers (Datastar's
// retries send the same id, so the server runs the action once). The signal
// stays on after a 2xx answer, which only says the action was taken: the
// server says the id is done over the tab's /updates stream, after the
// render with the action's result (src/server/web/busy.ts), so the spinner ends
// once the change is on the page. Only a failed action is cleared here: an
// error status (Datastar's "error" event for this element), or the network
// after Datastar's retries. There is no timeout: a spinner still turning
// with a live stream is a server bug, and should be seen.
//
// Datastar's indicator counts its own fetch events instead; that ends the
// spinner with the answer, which may come before or after the render.

// Every control reads `$busy`, so it is an object from the start; a missing
// one would be created as "" by the first read.
mergePatch({ busy: {} }, { ifMissing: true });

/** A request id: random, and made without a secure context (plain http). */
function requestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

action({
  name: "busyPost",
  /**
   * @param {import("./datastar-rocket-1.0.5.js").ActionContext} ctx
   * @param {string} name
   * @param {string} url
   * @param {Record<string, unknown>} [options] `@post`'s options
   */
  async apply(ctx, name, url, options = {}) {
    const path = `busy.${name}`;
    if (typeof getPath(path) === "string") {
      return;
    }
    const id = requestId();
    mergePaths([[path, id]]);
    let failed = false;
    /** @param {Event} event */
    function onFetch(event) {
      if (
        event instanceof CustomEvent &&
        event.detail?.el === ctx.el &&
        event.detail.type === "error"
      ) {
        failed = true;
      }
    }
    document.addEventListener("datastar-fetch", onFetch);
    try {
      const post = actions["post"];
      if (post === undefined) {
        throw new Error("Datastar's @post action is not loaded");
      }
      const headers = /** @type {Record<string, string> | undefined} */ (
        options["headers"]
      );
      await post(ctx, url, {
        ...options,
        headers: {
          ...headers,
          "Datastar-Busy": name,
          "Datastar-Busy-Id": id,
        },
        // Another post to the same URL must not cancel this one: nothing
        // would clear its signal then.
        requestCancellation: "disabled",
      });
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      document.removeEventListener("datastar-fetch", onFetch);
      // Only this click's own state: a newer click may hold the signal.
      if (failed && getPath(path) === id) {
        mergePaths([[path, null]]);
      }
    }
  },
});

// The stream's word that busy requests are done (`datastar-busy-done`, data
// `ids <id> <id>…`, src/server/web/busy.ts): each control that still holds one of
// them is no longer busy. A custom event for a watcher of our own rather
// than a signal patch: the ids are a message, not state, so nothing has to
// be removed from the signals afterwards, and the comparison with the
// control's current id happens here, at the moment the word arrives.
watcher({
  name: "datastar-busy-done",
  apply(_ctx, { ids }) {
    if (typeof ids !== "string") {
      return;
    }
    const clears = finishedBusy(getPath("busy"), ids.split(" "));
    if (clears.length > 0) {
      mergePaths(clears.map((name) => [`busy.${name}`, null]));
    }
  },
});

// Mobile Safari positions view-transition snapshots against the layout
// viewport instead of the snapshot containing block (WebKit bug 285400).
// With the software keyboard open the visual viewport is offset within the
// layout viewport, so for the duration of a transition the page renders
// shifted — it appears to scroll up and jump back when the animation ends.
// The keyboard is the only thing that shrinks the visual viewport without
// shrinking the layout viewport (pinch zoom shrinks it too, but scales it
// back up), which is what this detects.
function softwareKeyboardOpen() {
  const viewport = window.visualViewport;
  if (!viewport) return false;
  return window.innerHeight - viewport.height * viewport.scale > 150;
}

// Same-document transitions (datastar patches with useViewTransition): apply
// the DOM update without animating while the keyboard is up. Datastar calls
// document.startViewTransition dynamically, so wrapping it here covers every
// patch. The stub mirrors the ViewTransition shape for any caller that reads
// the return value; datastar ignores it.
const nativeStartViewTransition = document.startViewTransition?.bind(document);
if (nativeStartViewTransition) {
  document.startViewTransition = (updateOrOptions) => {
    if (!softwareKeyboardOpen()) {
      return nativeStartViewTransition(updateOrOptions);
    }
    /** @type {ViewTransitionUpdateCallback | null | undefined} */
    let update;
    if (typeof updateOrOptions === "function") {
      update = updateOrOptions;
    } else {
      update = updateOrOptions?.update;
    }
    const updateDone = Promise.resolve(update?.());
    return {
      updateCallbackDone: updateDone,
      ready: updateDone,
      finished: updateDone,
      types: new Set(),
      skipTransition() {},
    };
  };
}

// Cross-document transitions (should a stylesheet opt in with
// @view-transition) never go through startViewTransition: skip those at
// snapshot time instead.
window.addEventListener("pageswap", (event) => {
  if (event.viewTransition && softwareKeyboardOpen()) {
    event.viewTransition.skipTransition();
  }
});

// A stale tab: the server no longer knows this page's view session (it
// restarted since the page loaded), so it answers an action with 410 and
// changes nothing. Reload, which starts a known session. The /updates
// stream does the same for a stale tab by adding an element that reloads
// (ReloadTab in src/server/web/connection.tsx).
document.addEventListener("datastar-fetch", (event) => {
  if (!(event instanceof CustomEvent)) {
    return;
  }
  const detail = event.detail;
  if (detail?.type === "error" && detail.argsRaw?.status === "410") {
    window.location.reload();
  }
});

// Signed out (the device session expired or was revoked while this page was
// open): the server answers Datastar's requests with 401, which Datastar
// reports as a fetch error. Go to the login form, which brings the user back
// here afterwards.
document.addEventListener("datastar-fetch", (event) => {
  if (!(event instanceof CustomEvent)) {
    return;
  }
  const detail = event.detail;
  if (detail?.type === "error" && detail.argsRaw?.status === "401") {
    const next = window.location.pathname + window.location.search;
    window.location.replace(`/login?next=${encodeURIComponent(next)}`);
  }
});

// The live connection: the tab's /updates stream, opened by #app's data-init
// (OPEN_UPDATES in src/server/web/connection.tsx). Datastar reports it through the
// same events: "retrying" when an attempt failed and another is scheduled,
// each of the stream's own events as it arrives, and "finished" once it has
// stopped for good. Its state goes on the root element, which the stream's
// morphs never touch, and the connection slip shows from there (CSS only,
// including the delay that keeps a blip from flashing it). Each (re)opened
// stream starts with a render, so its first event means "live again".
document.addEventListener("datastar-fetch", (event) => {
  if (!(event instanceof CustomEvent)) {
    return;
  }
  /** @type {{ type?: unknown; el?: unknown } | null | undefined} */
  const detail = event.detail;
  if (!(detail?.el instanceof Element) || detail.el.id !== "app") {
    return;
  }
  const root = document.documentElement;
  if (detail.type === "retrying") {
    root.dataset["connection"] = "reconnecting";
  } else if (detail.type === "finished") {
    root.dataset["connection"] = "lost";
  } else if (
    typeof detail.type === "string" &&
    detail.type.startsWith("datastar-")
  ) {
    delete root.dataset["connection"];
  }
});
