import assert from "node:assert/strict";
import type { HttpBindings } from "@hono/node-server";
import type { Context, Hono, HonoRequest, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { z } from "zod/v4";
import {
  DEVICE_LIFETIME,
  type Device,
  type Seen,
  deviceForToken,
  revokeDevice,
  revokeOtherDevices,
  signIn,
  signedInDevice,
  touchDevice,
} from "../auth/devices.ts";
import {
  type Limiter,
  createLimiter,
  recordAttempt,
  recordSuccess,
  retryAfter,
} from "../auth/limiter.ts";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  checkPassword,
} from "../auth/password.ts";
import { isDatastarRequest, readSignals } from "../datastar.tsx";
import { env } from "../env.ts";
import {
  type Account,
  BUILT_IN_ADMIN,
  createUser,
  deleteUser,
  findAccount,
  findLogin,
  updateUser,
} from "../state.ts";
import { Button, TextField } from "./components/form.tsx";
import { Icon } from "./components/icon.tsx";
import { Panel } from "./components/panel.tsx";
import { BrandMark, SignedOutLayout } from "./layout.tsx";
import { invalidForm, savedForm, setForm, viewSessionOf } from "./session.ts";

// The opt-in password gate (src/server/auth/password.ts). When it is on, one
// middleware, `authGate`, runs before every route: it turns away cross-site
// writes, finds the request's device session from its cookie, and lets a
// request without one through only to the few PUBLIC_ROUTES. The device
// session itself lives in src/server/auth/devices.ts; this file is the HTTP side.
// A device belongs to an account (src/server/state.ts): a stored user, or
// the built-in admin of AUTH_PASSWORD_HASH; the gate also turns away
// everyone but admins from ADMIN_ROUTES. When the gate is off it lets everything
// through, everyone acts as the built-in admin, and nothing here is
// mounted.

/** What the app's routes see: the client's address, device and account. */
export interface AppEnv {
  /** Node's request, for the connection's address (src/server/main.ts). */
  Bindings: HttpBindings;
  Variables: {
    /**
     * The request's signed-in device. Null on public routes, and on every
     * route while the gate is off; `authGate` turns away the rest.
     */
    device: Device | null;
    /**
     * Whose the device is. Null on public routes; the built-in admin on
     * every route while the gate is off.
     */
    account: Account | null;
  };
}

/**
 * The only routes a request without a device session reaches while the
 * gate is on: the login form, the health check, and the assets the login
 * page loads. None shows any data. Matched on the exact method and path;
 * HEAD counts as GET.
 */
export const PUBLIC_ROUTES = new Set([
  "GET /login",
  "POST /login",
  "GET /health",
  "GET /robots.txt",
  "GET /favicon.ico",
  "GET /static/favicon.svg",
  "GET /static/styles.css",
  "GET /static/fira-sans-5.3.0/fira-sans-latin-400-normal.woff2",
  "GET /static/fira-sans-5.3.0/fira-sans-latin-500-normal.woff2",
  "GET /static/fira-sans-5.3.0/fira-sans-latin-ext-400-normal.woff2",
  "GET /static/fira-sans-5.3.0/fira-sans-latin-ext-500-normal.woff2",
  "GET /static/icons-2.1.2/style.css",
  "GET /static/icons-2.1.2/Phosphor-Bold.woff2",
]);

export function isPublic(method: string, path: string): boolean {
  return PUBLIC_ROUTES.has(`${method === "HEAD" ? "GET" : method} ${path}`);
}

/**
 * What only admins may do (the settings page hides it from anyone else);
 * the gate answers anyone else 403. Matched like PUBLIC_ROUTES.
 */
export const ADMIN_ROUTES = new Set([
  "POST /actions/settings",
  "POST /actions/settings/remove-secret",
  "POST /actions/settings/clear-option",
  "POST /actions/settings/test-model",
  "POST /actions/create-user",
  "POST /actions/update-user",
  "POST /actions/delete-user",
  "POST /actions/documents/upload",
  "POST /actions/documents/update",
  "POST /actions/documents/replace",
  "POST /actions/documents/delete",
  "POST /actions/documents/done",
]);

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * A state-changing request another site made the browser send. SameSite=Lax
 * already keeps the cookie off cross-site POSTs; this also refuses them
 * outright, the login form included. Browsers send Origin with every POST,
 * Datastar's fetches and plain forms alike, so a missing one is refused too.
 */
export function isCrossSiteWrite(req: HonoRequest): boolean {
  if (SAFE_METHODS.has(req.method)) {
    return false;
  }
  const site = req.header("sec-fetch-site");
  if (site !== undefined && site !== "same-origin") {
    return true;
  }
  const origin = URL.parse(req.header("origin") ?? "");
  return origin === null || origin.host !== req.header("host");
}

/** The client's address, through TRUST_PROXY_HOPS reverse proxies. */
export function clientIp(context: Context<AppEnv>): string {
  const hops = env.TRUST_PROXY_HOPS;
  if (hops > 0) {
    const forwarded = (context.req.header("x-forwarded-for") ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "");
    // Each proxy appends the address it saw; the entries further left
    // were written by the client and prove nothing.
    const seen = forwarded[forwarded.length - hops];
    if (seen !== undefined) {
      return seen;
    }
  }
  return context.env.incoming.socket.remoteAddress ?? "unknown";
}

function seenFrom(context: Context<AppEnv>): Seen {
  return {
    ip: clientIp(context),
    userAgent: (context.req.header("user-agent") ?? "").slice(0, 512),
  };
}

// ---------------------------------------------------------------------------
// The device cookie
// ---------------------------------------------------------------------------

/**
 * Secure (and so `__Host-` prefixed) everywhere but local development and
 * E2E, which run over plain http on localhost.
 */
const SECURE_COOKIE = env.NODE_ENV === "production";
/**
 * Cookies ignore the port: without it in the name, every instance on the
 * same host (a second server on another port, a test run) would overwrite
 * or clear this one's sign-in.
 */
const DEVICE_COOKIE = `device-${env.PORT}`;

function readDeviceCookie(context: Context): string | undefined {
  return SECURE_COOKIE
    ? getCookie(context, DEVICE_COOKIE, "host")
    : getCookie(context, DEVICE_COOKIE);
}

/** Set (or renewed) for DEVICE_LIFETIME from now, like the device itself. */
function writeDeviceCookie(context: Context, token: string): void {
  setCookie(context, DEVICE_COOKIE, token, {
    path: "/",
    httpOnly: true,
    secure: SECURE_COOKIE,
    sameSite: "Lax",
    maxAge: DEVICE_LIFETIME.total("seconds"),
    prefix: SECURE_COOKIE ? "host" : undefined,
  });
}

function clearDeviceCookie(context: Context): void {
  deleteCookie(context, DEVICE_COOKIE, {
    path: "/",
    secure: SECURE_COOKIE,
    prefix: SECURE_COOKIE ? "host" : undefined,
  });
}

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------

/**
 * Where an unauthenticated request goes: a page load is sent to the login
 * form, which brings it back afterwards; anything else (the /updates
 * stream, actions, assets, scripts) gets a bare 401. static/script.js turns
 * a 401 on a Datastar request into a visit to the login page.
 */
function turnAway(context: Context<AppEnv>): Response {
  const req = context.req;
  const isPageLoad =
    req.method === "GET" &&
    !isDatastarRequest(req.raw) &&
    (req.header("accept") ?? "").includes("text/html");
  if (isPageLoad) {
    const url = new URL(req.url);
    const next = encodeURIComponent(`${url.pathname}${url.search}`);
    return context.redirect(`/login?next=${next}`, 302);
  }
  return context.text("Unauthorized", 401);
}

/**
 * Runs before every route (deny by default) while the gate is `on`:
 * refuses cross-site writes, then requires a signed-in device on every
 * route but PUBLIC_ROUTES, and an admin's on ADMIN_ROUTES. Off, it lets
 * everything through: everyone is the built-in admin.
 */
export function authGate(on: boolean): MiddlewareHandler<AppEnv> {
  return async (context, next) => {
    context.set("device", null);
    context.set("account", on ? null : BUILT_IN_ADMIN);
    if (!on) {
      await next();
      return undefined;
    }
    if (isCrossSiteWrite(context.req)) {
      console.warn(
        "Refused a cross-site request",
        context.req.method,
        context.req.path,
      );
      return context.text("Forbidden", 403);
    }
    const now = Temporal.Now.instant();
    const token = readDeviceCookie(context);
    const found = token === undefined ? null : deviceForToken(token, now);
    // A deleted user's devices are revoked with it; this only covers the
    // moment in between.
    const account = found === null ? null : await findAccount(found.userId);
    const device = account === null ? null : found;
    const isPrivate = !isPublic(context.req.method, context.req.path);
    context.set("device", device);
    context.set("account", account);
    if (token !== undefined && device !== null) {
      // Renewed before the handler runs: a streamed response has sent its
      // headers by the time it returns.
      if (touchDevice(device, seenFrom(context), now)) {
        writeDeviceCookie(context, token);
      }
    } else if (isPrivate) {
      return turnAway(context);
    }
    const isAdminRoute = ADMIN_ROUTES.has(
      `${context.req.method} ${context.req.path}`,
    );
    if (isAdminRoute && account?.role !== "admin") {
      return context.text("Jen pro administrátory.", 403);
    }
    await next();
    // What the gate guards is for this device alone: no shared cache may
    // keep it, nor the browser, which would show it again after signing
    // out. Static files keep their own caching (src/server/assets.ts); they are
    // the same for everyone and hold no data.
    if (isPrivate && !context.req.path.startsWith("/static/")) {
      context.header("Cache-Control", "private, no-store");
    }
    return undefined;
  };
}

/** The signed-in device of a request to a route mounted only with the gate. */
function currentDevice(context: Context<AppEnv>): Device {
  const device = context.get("device");
  assert(
    device !== null,
    "these routes exist only with the gate on, and it turns away requests without a device",
  );
  return device;
}

/** The account of a request to a private route. */
function currentAccount(context: Context<AppEnv>): Account {
  const account = context.get("account");
  assert(
    account !== null,
    "the gate turns away requests without a device before any private route, and is the built-in admin while off",
  );
  return account;
}

/** Admins see and sign out every device, everyone else only their own. */
export function canManageDevice(account: Account, device: Device): boolean {
  return account.role === "admin" || account.userId === device.userId;
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

/**
 * Failed passwords wait longer and longer, per client address and for all
 * clients together. The shared limit stops guessing from many addresses; it
 * can also make the owner wait (at most `maxDelay`) while someone guesses,
 * which devices that are already signed in never notice.
 */
const perIp: Limiter = createLimiter({
  freeAttempts: 5,
  baseDelay: Temporal.Duration.from({ seconds: 1 }),
  maxDelay: Temporal.Duration.from({ minutes: 15 }),
  forgetAfter: Temporal.Duration.from({ hours: 24 }),
});
const everyone: Limiter = createLimiter({
  freeAttempts: 20,
  baseDelay: Temporal.Duration.from({ seconds: 1 }),
  maxDelay: Temporal.Duration.from({ minutes: 5 }),
  forgetAfter: Temporal.Duration.from({ hours: 24 }),
});
const EVERYONE = "*";

function longerWait(
  a: Temporal.Duration | null,
  b: Temporal.Duration | null,
): Temporal.Duration | null {
  if (a === null || b === null) {
    return a ?? b;
  }
  return Temporal.Duration.compare(a, b) >= 0 ? a : b;
}

function waitText(wait: Temporal.Duration): string {
  const seconds = Math.ceil(wait.total("seconds"));
  if (seconds < 60) {
    return `${seconds} s`;
  }
  return `${Math.ceil(seconds / 60)} min`;
}

/** Any origin of ours would do; only "is it still this one" is asked. */
const SAME_SITE = "http://app.invalid";

/**
 * Where to go after logging in: a path on this site, never another site
 * (`//evil.example`, `/\evil.example`, tabs and the like are resolved the way
 * a browser would and refused when they leave the site, or when the result
 * starts with two slashes).
 */
export function safeNext(raw: string | undefined): string {
  const url = URL.parse(raw ?? "/", SAME_SITE);
  if (url === null || url.origin !== SAME_SITE || url.pathname === "/login") {
    return "/";
  }
  // `/.//evil.example` stays on this site but resolves to the path
  // `//evil.example`, which a browser reads as another host.
  if (url.pathname.startsWith("//") || url.pathname.startsWith("/\\")) {
    return "/";
  }
  return `${url.pathname}${url.search}`;
}

/**
 * The login form is public and parsed before the rate limiter, so its body
 * is capped well below the server's request size: room for the
 * longest password percent-encoded (up to 9 bytes a character) and `next`.
 */
const LOGIN_BODY_LIMIT = MAX_PASSWORD_LENGTH * 9 + 4096;

const loginForm = z.object({
  username: z.string().trim().toLowerCase().catch(""),
  password: z.string().catch(""),
  next: z.string().catch("/"),
});

const PASSWORD_ERROR = `Heslo musí mít ${MIN_PASSWORD_LENGTH} až ${MAX_PASSWORD_LENGTH} znaků.`;

function validPassword(password: string): boolean {
  return (
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH
  );
}

/** The edit form of a user; an empty password keeps the current one. */
const UserFormSchema = z.object({
  displayName: z.string().trim().min(1, "Zadejte jméno.").max(200),
  role: z.enum(["viewer", "admin"]),
  password: z
    .string()
    .refine((password) => password === "" || validPassword(password), {
      error: PASSWORD_ERROR,
    }),
});

const NewUserFormSchema = UserFormSchema.extend({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{1,64}$/, {
      error:
        "Jen písmena bez diakritiky, číslice, tečka, pomlčka a podtržítko.",
    }),
  password: z.string().refine(validPassword, { error: PASSWORD_ERROR }),
});

/** The user an action names in its `user` query parameter. */
function userIdOf(context: Context<AppEnv>): number {
  const id = z.coerce
    .number()
    .int()
    .positive()
    .safeParse(context.req.query("user"));
  if (!id.success) {
    throw new HTTPException(404, { message: "Uživatel neexistuje." });
  }
  return id.data;
}

/**
 * Mounts /login, checking the built-in admin's password against
 * `passwordHash` and the users' against theirs, the device actions of the
 * settings page, and its user management.
 */
export function mountAuth(app: Hono<AppEnv>, passwordHash: string): void {
  app.get("/login", (context) => {
    const next = safeNext(context.req.query("next"));
    if (context.get("device") !== null) {
      return context.redirect(next, 302);
    }
    return context.html(<LoginPage next={next} username="" error={null} />);
  });

  app.post(
    "/login",
    bodyLimit({
      maxSize: LOGIN_BODY_LIMIT,
      onError: (context) => context.text("Payload Too Large", 413),
    }),
  );
  app.post("/login", async (context) => {
    const form = loginForm.parse(await context.req.parseBody());
    const next = safeNext(form.next);
    const ip = clientIp(context);
    const now = Temporal.Now.instant();
    const page = { next, username: form.username };

    const wait = longerWait(
      retryAfter(perIp, ip, now),
      retryAfter(everyone, EVERYONE, now),
    );
    if (wait !== null) {
      context.header("Retry-After", String(Math.ceil(wait.total("seconds"))));
      return context.html(
        <LoginPage
          {...page}
          error={`Příliš mnoho chybných hesel. Zkuste to znovu za ${waitText(wait)}.`}
        />,
        429,
      );
    }

    recordAttempt(perIp, ip, now);
    recordAttempt(everyone, EVERYONE, now);
    const login =
      form.username === BUILT_IN_ADMIN.username
        ? { userId: null, passwordHash }
        : await findLogin(form.username);
    // An unknown name is checked against a hash too, so the time taken does
    // not tell which names exist.
    const correct = await checkPassword(
      login?.passwordHash ?? passwordHash,
      form.password,
    );
    if (login === null || !correct) {
      console.warn("Wrong login from", ip);
      return context.html(
        <LoginPage {...page} error="Chybné jméno nebo heslo." />,
        401,
      );
    }
    recordSuccess(perIp, ip);
    recordSuccess(everyone, EVERYONE);

    const replacing = context.get("device");
    const { token } = signIn(seenFrom(context), now, replacing, login.userId);
    writeDeviceCookie(context, token);
    return context.redirect(next, 303);
  });

  // Signing out and revoking answer 204 like every action; the device's
  // open streams see it gone and send their pages to the login form. Each
  // is safe to repeat (Datastar retries a POST after a network error): a
  // revoked id is ignored, and a repeated sign-out finds its device gone
  // and gets the gate's 401.
  app.post("/actions/sign-out", (context) => {
    revokeDevice(currentDevice(context).id);
    clearDeviceCookie(context);
    return context.body(null, 204);
  });

  app.post("/actions/revoke-device", (context) => {
    const id = z.uuid().safeParse(context.req.query("device"));
    const device = id.success
      ? signedInDevice(id.data, Temporal.Now.instant())
      : null;
    if (device === null) {
      return context.body(null, 204);
    }
    if (!canManageDevice(currentAccount(context), device)) {
      throw new HTTPException(403, { message: "Cizí zařízení." });
    }
    revokeDevice(device.id);
    return context.body(null, 204);
  });

  app.post("/actions/revoke-other-devices", (context) => {
    revokeOtherDevices(currentDevice(context));
    return context.body(null, 204);
  });

  // Users: admins only. The outcome shows on the form of the tab that sent
  // it; a new user's form is emptied by a save, as is an edit's password.
  app.post("/actions/create-user", async (context) => {
    const session = await viewSessionOf(context.req);
    const form = NewUserFormSchema.safeParse(await readSignals(context.req));
    let state = savedForm();
    if (!form.success) {
      state = invalidForm(form.error);
    } else if (!(await createUser(form.data))) {
      state = {
        kind: "invalid",
        errors: { username: "Toto uživatelské jméno už existuje." },
      };
    }
    setForm(session, "new-user", state);
    return context.body(null, 204);
  });

  app.post("/actions/update-user", async (context) => {
    const session = await viewSessionOf(context.req);
    const userId = userIdOf(context);
    const form = UserFormSchema.safeParse(await readSignals(context.req));
    let state = savedForm();
    if (!form.success) {
      state = invalidForm(form.error);
    } else if (
      currentAccount(context).userId === userId &&
      form.data.role !== "admin"
    ) {
      state = {
        kind: "invalid",
        errors: { role: "Svou vlastní roli změnit nemůžete." },
      };
    } else {
      await updateUser(userId, form.data);
    }
    setForm(session, `user-${userId}`, state);
    return context.body(null, 204);
  });

  app.post("/actions/delete-user", async (context) => {
    const userId = userIdOf(context);
    if (currentAccount(context).userId === userId) {
      throw new HTTPException(403, { message: "Sami sebe smazat nemůžete." });
    }
    await deleteUser(userId);
    return context.body(null, 204);
  });
}

// ---------------------------------------------------------------------------
// The login page
// ---------------------------------------------------------------------------

/**
 * A plain form post, no script: it works before anything else is allowed to
 * load, and password managers recognise it.
 */
function LoginPage({
  next,
  username,
  error,
}: {
  next: string;
  username: string;
  error: string | null;
}) {
  return (
    <SignedOutLayout>
      <main class="flex min-h-dvh flex-col items-center px-4 pt-16 pb-10 sm:pt-28">
        <div class="w-full max-w-sm">
          <div class="mb-6 flex items-center gap-3">
            <BrandMark />
            <div>
              <p class="text-base leading-tight font-medium">
                Hlášení problémů
              </p>
              <p class="text-fg-3 text-xs">
                Oddělení NIS, Masarykův onkologický ústav
              </p>
            </div>
          </div>
          <Panel>
            <form method="post" action="/login" class="flex flex-col gap-4 p-6">
              <h1 class="text-xl font-medium">Přihlášení</h1>
              {error !== null && (
                <p
                  class="bg-danger-soft text-danger flex items-center gap-2 rounded-md px-3 py-2 text-xs"
                  role="alert"
                >
                  <Icon
                    icon="warning-circle"
                    class="text-sm"
                    aria-hidden="true"
                  />
                  {error}
                </p>
              )}
              <input type="hidden" name="next" value={next} />
              <TextField
                label="Uživatelské jméno"
                name="username"
                value={username}
                autocomplete="username"
                autofocus={username === ""}
                required
              />
              <TextField
                label="Heslo"
                name="password"
                type="password"
                value=""
                autocomplete="current-password"
                autofocus={username !== ""}
                required
              />
              <Button
                submit
                label="Přihlásit"
                variant="primary"
                class="mt-1 h-9 w-full"
              />
            </form>
          </Panel>
          <p class="text-fg-3 mt-4 text-center text-xs">
            Účet vám založí administrátor oddělení NIS.
          </p>
        </div>
      </main>
    </SignedOutLayout>
  );
}
