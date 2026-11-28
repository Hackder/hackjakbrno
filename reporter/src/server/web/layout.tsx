import type { PropsWithChildren } from "hono/jsx";
import { getFileHash } from "../assets.ts";
import { DevMode } from "../dev-mode.tsx";
import { env } from "../env.ts";
import type { Account, Role } from "../state.ts";
import { Icon } from "./components/icon.tsx";
import { ConnectionSlip, OPEN_UPDATES } from "./connection.tsx";

/**
 * The document head every page shares. Only what the login page needs is
 * public (see `PUBLIC_ROUTES` in ./auth): the stylesheet and the icon. The
 * scripts and the icon font are for signed-in pages; rrweb's replayer
 * (280 KB) only for the page that shows a replay.
 */
function Head({ signedIn, replay }: { signedIn: boolean; replay: boolean }) {
  return (
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>Hlášení problémů</title>
      <link
        rel="icon"
        type="image/svg+xml"
        href={`/static/favicon.svg?v=${getFileHash("static/favicon.svg")}`}
      />
      <link
        rel="stylesheet"
        href={`/static/styles.css?v=${getFileHash("static/styles.css")}`}
      />
      {signedIn && (
        <>
          <link rel="stylesheet" href="/static/icons-2.1.2/style.css" />
          {replay && (
            <>
              {/* rrweb's replayer for <report-replay> (static/replay.js).
                  Deferred, so it runs before the module script below,
                  which runs in document order after it. */}
              <link rel="stylesheet" href="/static/rrweb-2.2.2/style.css" />
              <script defer src="/static/rrweb-2.2.2/rrweb.js" />
            </>
          )}
          <script
            type="module"
            src={`/static/script.js?v=${getFileHash("static/script.js")}`}
          />
        </>
      )}
    </head>
  );
}

/** The document of every live page; its body holds a <LivePage>. */
export function Layout({
  sessionId,
  replay,
  children,
}: PropsWithChildren<{ sessionId: string; replay: boolean }>) {
  return (
    <html lang="cs">
      <Head signedIn replay={replay} />
      {/* The view session id is the one signal every request carries. */}
      <body data-signals={JSON.stringify({ sessionid: sessionId })}>
        {children}
        {env.NODE_ENV === "development" && <DevMode />}
      </body>
    </html>
  );
}

/** The login page: no scripts, no signals, a plain form. */
export function SignedOutLayout({ children }: PropsWithChildren) {
  return (
    <html lang="cs">
      <Head signedIn={false} replay={false} />
      <body>{children}</body>
    </html>
  );
}

export const ROLE_LABELS = {
  viewer: "Prohlížející",
  admin: "Administrátor",
} satisfies Record<Role, string>;

/**
 * The root of every live page, #app: what the /updates stream re-renders
 * and morphs. It opens the stream, carries the portal's top bar (with who
 * is signed in; `account` null: the password gate is off) and the
 * connection slip; `class` lays out the page's own content.
 */
export function LivePage({
  account,
  class: className,
  children,
}: PropsWithChildren<{ account: Account | null; class: string }>) {
  return (
    <div id="app" data-init={OPEN_UPDATES} class="flex min-h-dvh flex-col">
      <header class="bg-card border-b">
        <div class="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <a
            href="/"
            class="focus-visible:ring-ring flex items-center gap-2.5 rounded-md font-semibold outline-none focus-visible:ring-2"
          >
            <span class="bg-primary text-primary-foreground grid size-7 place-items-center rounded-md">
              <Icon icon="first-aid-kit" class="text-base" aria-hidden="true" />
            </span>
            Hlášení problémů
            <span class="text-muted-foreground hidden font-normal sm:inline">
              NIS Chameleon
            </span>
          </a>
          <a
            href="/metrics"
            class="text-muted-foreground hover:text-foreground focus-visible:ring-ring ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm transition-colors outline-none focus-visible:ring-2"
          >
            <Icon icon="chart-bar" aria-hidden="true" />
            Provoz
          </a>
          <a
            href="/settings"
            class="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm transition-colors outline-none focus-visible:ring-2"
          >
            <Icon icon="gear" aria-hidden="true" />
            Nastavení
          </a>
          {account !== null && (
            <span
              class="text-muted-foreground inline-flex items-center gap-1.5 border-l pl-3 text-sm"
              title={`${account.username}, ${ROLE_LABELS[account.role]}`}
            >
              <Icon icon="user" aria-hidden="true" />
              <span class="text-foreground hidden font-medium sm:inline">
                {account.displayName}
              </span>
              <span class="hidden md:inline">{ROLE_LABELS[account.role]}</span>
            </span>
          )}
        </div>
      </header>
      <main class={className}>{children}</main>
      <ConnectionSlip />
    </div>
  );
}
