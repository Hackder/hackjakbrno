import type { PropsWithChildren } from "hono/jsx";
import { getFileHash } from "../assets.ts";
import { DevMode } from "../dev-mode.tsx";
import { env } from "../env.ts";
import type { Account, Role } from "../state.ts";
import { Avatar, Badge } from "./components/badge.tsx";
import { Icon, type IconKind } from "./components/icon.tsx";
import { Menu, MenuItem } from "./components/popover.tsx";
import { ConnectionSlip, OPEN_UPDATES } from "./connection.tsx";
import { post } from "./post.ts";

/**
 * The document head every page shares. Only what the login page needs is
 * public (see `PUBLIC_ROUTES` in ./auth): the stylesheet with its fonts,
 * the icon font and the favicon. The scripts are for signed-in pages;
 * rrweb's replayer (280 KB) only for the page that shows a replay.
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
      <link rel="stylesheet" href="/static/icons-2.1.2/style.css" />
      {signedIn && (
        <>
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

/** A role's badge, the same wherever an account is shown. */
export function RoleBadge({ accountRole }: { accountRole: Role }) {
  return (
    <Badge variant={accountRole === "admin" ? "accent" : "neutral"}>
      {ROLE_LABELS[accountRole]}
    </Badge>
  );
}

/** The portal's mark: a speech bubble on the accent. */
export function BrandMark() {
  return (
    <span class="bg-accent grid size-8 shrink-0 place-items-center rounded-md text-white shadow-[inset_0_-2px_0_rgb(0_0_0/0.18)]">
      <Icon icon="chat-circle-text" class="text-lg" aria-hidden="true" />
    </span>
  );
}

/** The portal's sections, in the top bar and the phone's bottom bar. */
const NAV = [
  { key: "reports", href: "/", icon: "tray", label: "Hlášení" },
  { key: "metrics", href: "/metrics", icon: "pulse", label: "Provoz" },
  { key: "docs", href: "/docs", icon: "book-open-text", label: "Návody" },
  { key: "settings", href: "/settings", icon: "gear-six", label: "Nastavení" },
] as const satisfies {
  key: string;
  href: string;
  icon: IconKind;
  label: string;
}[];

export type NavKey = (typeof NAV)[number]["key"];

/** Who is signed in, and their menu: settings and signing out. */
function AccountMenu({ account }: { account: Account }) {
  return (
    <div class="ml-auto">
      <button
        type="button"
        popovertarget="account-menu"
        aria-haspopup="menu"
        aria-label={`Účet: ${account.displayName}`}
        class="hover:bg-subtle flex cursor-pointer items-center gap-2.5 rounded-md py-1 pr-1.5 pl-1 text-left transition-colors duration-150"
      >
        <Avatar name={account.displayName} self />
        <span class="hidden leading-tight md:block">
          <span class="block text-sm font-medium">{account.displayName}</span>
          <span class="text-fg-3 text-2xs block">
            {ROLE_LABELS[account.role]}
          </span>
        </span>
        <Icon icon="caret-down" class="text-fg-3 text-xs" aria-hidden="true" />
      </button>
      <Menu id="account-menu">
        <div class="mb-1 border-b px-2 pt-1.5 pb-2.5">
          <p class="text-sm font-medium">{account.displayName}</p>
          <p class="text-fg-3 text-2xs mt-1 flex items-center gap-2">
            {account.username}
            <RoleBadge accountRole={account.role} />
          </p>
        </div>
        <MenuItem icon="gear-six" label="Nastavení" href="/settings" />
        <MenuItem
          icon="sign-out"
          label="Odhlásit se"
          click={post("/actions/sign-out")}
        />
      </Menu>
    </div>
  );
}

/**
 * The root of every live page, #app: what the /updates stream re-renders
 * and morphs. It opens the stream, carries the portal's top bar (`nav` is
 * the current section; `account` who is signed in, null: the password gate
 * is off), the phone's bottom bar and the connection slip. Every page has
 * the same core width.
 */
export function LivePage({
  account,
  nav,
  children,
}: PropsWithChildren<{ account: Account | null; nav: NavKey }>) {
  return (
    <div id="app" data-init={OPEN_UPDATES} class="flex min-h-dvh flex-col">
      <header class="bg-surface sticky top-0 z-30 border-b">
        <div class="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-4 sm:px-6">
          <a href="/" class="mr-3 flex items-center gap-2.5 rounded-md lg:mr-6">
            <BrandMark />
            <span class="leading-tight">
              <span class="block text-[15px] font-medium">
                Hlášení problémů
              </span>
              <span class="text-fg-3 text-2xs hidden md:block">
                NIS Chameleon, MOÚ
              </span>
            </span>
          </a>
          <nav class="hidden h-full items-center sm:flex" aria-label="Hlavní">
            {NAV.map((item) => (
              <a
                key={item.key}
                href={item.href}
                aria-current={item.key === nav ? "page" : undefined}
                class="group text-fg-2 hover:text-fg aria-[current=page]:text-fg relative flex h-full items-center gap-2 px-3 transition-colors duration-150 after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:rounded-full aria-[current=page]:font-medium aria-[current=page]:after:bg-accent focus-visible:-outline-offset-4"
              >
                <Icon
                  icon={item.icon}
                  class="text-fg-3 group-aria-[current=page]:text-accent text-base"
                  aria-hidden="true"
                />
                {item.label}
              </a>
            ))}
          </nav>
          {account !== null && <AccountMenu account={account} />}
        </div>
      </header>
      <main class="mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-24 sm:px-6 sm:py-8">
        {children}
      </main>
      <nav
        class="bg-surface/95 fixed inset-x-0 bottom-0 z-30 flex h-14 border-t pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden"
        aria-label="Hlavní"
      >
        {NAV.map((item) => (
          <a
            key={item.key}
            href={item.href}
            aria-current={item.key === nav ? "page" : undefined}
            class="text-fg-3 aria-[current=page]:text-accent flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] aria-[current=page]:font-medium focus-visible:-outline-offset-4"
          >
            <Icon icon={item.icon} class="text-xl" aria-hidden="true" />
            {item.label}
          </a>
        ))}
      </nav>
      <ConnectionSlip />
    </div>
  );
}
