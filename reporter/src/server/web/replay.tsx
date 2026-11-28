import { Icon } from "./components/icon.tsx";
import { SEGMENT, Segmented } from "./components/segmented.tsx";

// The replay viewer on the report page: the recorded screen, our own
// controls and timeline, and the list of errors and failed requests. This
// is the markup of <report-replay>, a Rocket component (static/replay.js)
// that loads the events, plays them with rrweb's Replayer and fills in
// everything that depends on them (times, markers, the list). It owns its
// children, so the page's re-renders over /updates leave them alone.

const CONTROL =
  "text-fg-2 hover:text-fg hover:bg-subtle inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs transition-colors duration-150";

const SPEEDS = [1, 2, 4];

export function Replay({ eventsUrl }: { eventsUrl: string }) {
  return (
    <report-replay src={eventsUrl} class="block">
      {/* Shown until the events are in. */}
      <div
        id="replay-loading"
        class="bg-surface grid min-h-64 place-items-center rounded-lg border"
      >
        <div class="w-full max-w-sm px-6 text-center">
          <p id="replay-label" class="text-sm font-medium">
            Načítám záznam…
          </p>
          {/* Indeterminate until the size is known. */}
          <progress
            id="replay-progress"
            aria-labelledby="replay-label"
            max={100}
            class="bg-line [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-accent mt-3 block h-1.5 w-full appearance-none overflow-hidden rounded-full"
          />
          <p
            id="replay-detail"
            class="text-fg-3 mt-2 min-h-4 text-xs tabular-nums"
          />
        </div>
      </div>

      <div
        id="replay-viewer"
        hidden
        class="bg-surface is-fullscreen:h-dvh is-fullscreen:grid-rows-[minmax(0,1fr)] is-fullscreen:rounded-none is-fullscreen:border-0 grid overflow-hidden rounded-lg border lg:grid-cols-[minmax(0,1fr)_19rem]"
      >
        <div class="flex min-w-0 flex-col">
          {/* The recorded screen, scaled to fit (static/replay.js). Its
              height follows the recording's aspect ratio, up to most of
              the window; in fullscreen it takes what the controls leave. */}
          <div
            id="replay-stage"
            class="bg-subtle in-fullscreen:aspect-auto in-fullscreen:max-h-none relative aspect-(--replay-aspect) max-h-[75vh] min-h-0 overflow-hidden in-fullscreen:flex-1"
          >
            <div
              id="replay-screen"
              class="pointer-events-none absolute top-1/2 left-1/2 origin-center shadow-sm"
            />
            <button
              type="button"
              id="replay-stage-toggle"
              class="group/stage absolute inset-0 grid cursor-pointer place-items-center outline-none"
              aria-label="Přehrát nebo pozastavit"
            >
              <span class="bg-surface/95 text-accent playing:opacity-0 group-hover/stage:bg-surface grid size-14 place-items-center rounded-full border shadow-md transition-opacity group-focus-visible/stage:ring-2 group-focus-visible/stage:ring-accent">
                <Icon icon="play" class="-translate-x-px text-2xl" />
              </span>
            </button>
          </div>

          <div class="border-t px-3 pt-1 pb-2 sm:px-4">
            {/* The timeline: click or drag to seek; markers for errors,
                failed requests and clicks; the end is the moment the
                problem was reported. */}
            <div
              id="replay-timeline"
              class="group/timeline has-focus-visible:ring-accent relative h-9 cursor-pointer touch-none rounded-sm select-none has-focus-visible:ring-2"
            >
              {/* The keyboard and screen-reader side of the timeline. */}
              <input
                id="replay-seek"
                type="range"
                min={0}
                max={0}
                step={5}
                value={0}
                aria-label="Pozice v záznamu"
                class="sr-only"
              />
              <div class="bg-line absolute inset-x-0 top-5 h-1 rounded-full transition-[height,top] group-hover/timeline:top-[1.1875rem] group-hover/timeline:h-1.5">
                <div
                  id="replay-played"
                  class="bg-accent h-full w-0 rounded-full"
                />
              </div>
              <div id="replay-markers" class="absolute inset-0" />
              <div
                id="replay-thumb"
                class="bg-accent border-surface pointer-events-none absolute top-[1.375rem] left-0 size-3.5 -translate-1/2 rounded-full border-2 shadow-sm"
              />
              <div
                id="replay-tip"
                hidden
                class="bg-fg text-white pointer-events-none absolute bottom-full z-10 max-w-72 -translate-x-1/2 truncate rounded-md px-2 py-1 text-xs tabular-nums shadow-md"
              />
            </div>

            <div class="flex flex-wrap items-center gap-x-1 gap-y-1">
              <button
                type="button"
                id="replay-play"
                class={`${CONTROL} text-fg`}
                aria-label="Přehrát (mezerník)"
              >
                <Icon
                  icon="play"
                  class="playing:hidden -translate-x-px text-lg"
                />
                <Icon icon="pause" class="playing:inline hidden text-lg" />
              </button>
              <button
                type="button"
                id="replay-restart"
                class={CONTROL}
                aria-label="Přehrát od začátku"
                title="Přehrát od začátku"
              >
                <Icon icon="arrow-counter-clockwise" class="text-base" />
              </button>
              <p class="ml-1 text-sm tabular-nums">
                <span id="replay-time">0:00</span>
                <span class="text-fg-3">
                  {" / "}
                  <span id="replay-total">0:00</span>
                </span>
              </p>

              <div class="ml-auto flex items-center gap-1">
                <Segmented label="Rychlost přehrávání">
                  {SPEEDS.map((speed) => (
                    <button
                      key={speed}
                      type="button"
                      data-speed={speed}
                      aria-pressed={speed === 1 ? "true" : "false"}
                      class={`${SEGMENT} min-w-9 px-1.5 tabular-nums`}
                    >
                      {`${speed}×`}
                    </button>
                  ))}
                </Segmented>
                {/* On/off, drawn like <SwitchField>'s switch. */}
                <button
                  type="button"
                  id="replay-skip"
                  role="switch"
                  aria-checked="true"
                  class={`${CONTROL} group/skip whitespace-nowrap`}
                  title="Úseky, kdy uživatel nic nedělal, se přetočí rychle"
                >
                  <span
                    aria-hidden="true"
                    class="bg-line-strong group-aria-checked/skip:bg-accent h-4 w-7 shrink-0 rounded-full transition-colors duration-150 after:mt-0.5 after:ml-0.5 after:block after:size-3 after:rounded-full after:bg-white after:shadow-[0_1px_2px_rgb(26_34_43/0.2)] after:transition-transform after:duration-150 group-aria-checked/skip:after:translate-x-3 motion-reduce:after:transition-none"
                  />
                  Přeskočit nečinnost
                </button>
                <button
                  type="button"
                  id="replay-fullscreen"
                  class={CONTROL}
                  aria-label="Celá obrazovka (F)"
                  title="Celá obrazovka (F)"
                >
                  <Icon
                    icon="corners-out"
                    class="in-fullscreen:hidden text-base"
                  />
                  <Icon
                    icon="corners-in"
                    class="in-fullscreen:inline hidden text-base"
                  />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* What went wrong, in time order; synced with playback. */}
        <aside
          aria-labelledby="replay-events-title"
          class="in-fullscreen:max-lg:hidden relative min-h-40 border-t lg:border-t-0 lg:border-l"
        >
          <div class="flex flex-col lg:absolute lg:inset-0">
            <h3
              id="replay-events-title"
              class="flex items-center justify-between gap-2 border-b px-4 py-2.5 text-sm font-medium"
            >
              Chyby a selhané požadavky
              <span
                id="replay-events-count"
                class="text-fg-3 font-normal tabular-nums"
              />
            </h3>
            <ol
              id="replay-events"
              class="relative max-h-72 min-h-0 flex-1 overflow-y-auto py-1 lg:max-h-none"
            />
            <p
              id="replay-events-empty"
              hidden
              class="text-fg-3 px-4 py-3 text-sm"
            >
              V záznamu nejsou žádné chyby ani selhané požadavky.
            </p>
          </div>
        </aside>
      </div>
    </report-replay>
  );
}
