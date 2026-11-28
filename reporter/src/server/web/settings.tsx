import type { Result } from "../../shared/std.ts";
import { type Device, deviceLabel } from "../auth/devices.ts";
import { MIN_PASSWORD_LENGTH } from "../auth/password.ts";
import {
  type Account,
  BUILT_IN_ADMIN,
  type ModelSettings,
  type User,
} from "../state.ts";
import type { Classification } from "../triage/classify.ts";
import { Button, Select, TextArea, TextField } from "./components/form.tsx";
import { Icon, type IconKind } from "./components/icon.tsx";
import { LivePage, ROLE_LABELS } from "./layout.tsx";
import { exhaustiveCheck } from "../utils.ts";
import { busy } from "./post.ts";
import { ProbabilityPanel } from "./reports.tsx";
import type { FormState } from "./session.ts";

// The settings page (/settings): for admins the severity model's settings
// and the users; with the password gate on, the signed-in browsers (an
// admin's list has everyone's, anyone else's only their own). Like every
// page it is one function of state, rendered on load and again on every
// change over the tab's /updates stream, so a device signing in elsewhere
// shows up here at once.

/** What the password gate adds to the page; null: the gate is off. */
export interface GateView {
  currentDeviceId: string;
  /** Null for a non-admin, who does not see them. */
  users: User[] | null;
  /** The devices the account may see, with whose each is. */
  devices: { device: Device; owner: string }[];
}

const ROLE_OPTIONS = Object.entries(ROLE_LABELS);

export function SettingsView({
  sessionId,
  account,
  forms,
  model,
  modelTest,
  gate,
}: {
  sessionId: string;
  account: Account;
  forms: Partial<Record<string, FormState>>;
  /** Null for a non-admin, who does not see it. */
  model: ModelSettings | null;
  modelTest: Result<Classification, string> | undefined;
  gate: GateView | null;
}) {
  return (
    <LivePage
      account={gate === null ? null : account}
      class="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-8 sm:px-6 sm:py-10"
    >
      <header class="space-y-3">
        <a
          href="/"
          class="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm transition-colors"
        >
          <Icon icon="arrow-left" aria-hidden="true" />
          Všechna hlášení
        </a>
        <h1 class="text-2xl font-semibold tracking-tight">Nastavení</h1>
      </header>
      {model !== null && (
        <ModelSettingsForm
          sessionId={sessionId}
          model={model}
          modelForm={forms.model}
          modelTest={modelTest}
        />
      )}
      {gate?.users != null && (
        <Users
          sessionId={sessionId}
          account={account}
          users={gate.users}
          forms={forms}
        />
      )}
      {gate === null ? (
        <section aria-labelledby="access-title" class="space-y-2">
          <h2 id="access-title" class="text-lg font-semibold">
            Přístup
          </h2>
          <p class="text-muted-foreground">
            Portál nemá heslo: může ho používat každý, kdo se k němu dostane.
            Heslo zapnete nastavením{" "}
            <code class="text-foreground font-mono text-sm">
              AUTH_PASSWORD_HASH
            </code>{" "}
            (<code class="font-mono text-sm">pnpm auth:hash</code>).
          </p>
        </section>
      ) : (
        <Devices gate={gate} showOwners={account.role === "admin"} />
      )}
    </LivePage>
  );
}

/**
 * The severity model's settings. The stored API key is never rendered, only
 * its last four characters; its field starts empty, and stays so after a
 * save (a new `id` per save replaces it).
 */
function ModelSettingsForm({
  sessionId,
  model,
  modelForm,
  modelTest,
}: {
  sessionId: string;
  model: ModelSettings;
  modelForm: FormState | undefined;
  modelTest: Result<Classification, string> | undefined;
}) {
  const saving = busy("save-model");
  const testing = busy("test-model");
  const removingKey = busy("remove-model-key");
  const errors = modelForm?.kind === "invalid" ? modelForm.errors : {};
  return (
    <section id="model" aria-labelledby="model-title">
      <h2 id="model-title" class="text-lg font-semibold">
        Model závažnosti
      </h2>
      <p class="text-muted-foreground mt-1 text-sm">
        Model, který posuzuje závažnost příchozích hlášení, přes rozhraní
        kompatibilní s OpenAI.
      </p>
      <form
        class="mt-4 max-w-3xl space-y-5"
        data-on:submit={saving.submit("/actions/model-settings")}
      >
        <input type="hidden" name="sessionid" value={sessionId} />
        <TextField
          label="Adresa API"
          name="baseUrl"
          type="url"
          required
          value={model.baseUrl}
          hint="Např. https://api.openai.com/v1 nebo adresa modelu v nemocnici."
          error={errors.baseUrl}
        />
        <TextField
          label="Model"
          name="model"
          required
          value={model.model}
          error={errors.model}
        />
        <div>
          <TextField
            id={`model-api-key-${model.updatedAt?.epochMilliseconds ?? 0}`}
            label="API klíč"
            name="apiKey"
            type="password"
            value=""
            autocomplete="off"
            hint={
              model.apiKey === ""
                ? "Žádný klíč není uložen; místní modely ho často nepotřebují."
                : `Uložen klíč končící …${model.apiKey.slice(-4)}. Prázdné pole ho ponechá.`
            }
            error={errors.apiKey}
          />
          {model.apiKey !== "" && (
            <div class="mt-2">
              <Button
                label="Odebrat klíč"
                variant="outline"
                busy={removingKey}
                click={removingKey.post("/actions/remove-model-api-key")}
              />
            </div>
          )}
        </div>
        <TextArea
          label="Prompt pro závažnost"
          name="severityPrompt"
          rows={14}
          value={model.severityPrompt}
          hint="Systémový prompt modelu. Musí model vést k odpovědi jedinou číslicí 1–4 (1 = Kritická, 2 = Vysoká, 3 = Střední, 4 = Nízká). Smažte ho a uložte, a vrátí se výchozí."
          error={errors.severityPrompt}
        />
        <div class="flex flex-wrap items-center gap-3">
          <Button submit label="Uložit" variant="primary" busy={saving} />
          <FormOutcome state={modelForm} />
        </div>
        <div>
          <Button
            label="Otestovat"
            variant="outline"
            busy={testing}
            click={testing.post("/actions/model-settings/test")}
          />
          <p class="text-muted-foreground mt-1.5 text-sm">
            Pošle uloženému modelu vzorové hlášení a ukáže jeho návrh.
          </p>
          {modelTest?.ok === true && (
            <output class="block">
              <p class="mt-3 text-sm">{`Navržená priorita: ${modelTest.value.priority}`}</p>
              <ProbabilityPanel result={modelTest.value} />
            </output>
          )}
          {modelTest?.ok === false && (
            <p class="text-destructive mt-3 text-sm" role="alert">
              {modelTest.error}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}

/** "Uloženo." or "Neuloženo", next to a form's submit button. */
function FormOutcome({ state }: { state: FormState | undefined }) {
  switch (state?.kind) {
    case undefined:
      return null;
    case "saved":
      return <output class="text-muted-foreground text-sm">Uloženo.</output>;
    case "invalid":
      return (
        <p class="text-destructive text-sm" role="alert">
          Neuloženo: opravte označená pole.
        </p>
      );
    default:
      return exhaustiveCheck(state);
  }
}

/** The key of a form's state that a save changes, so its fields empty. */
function savedKey(state: FormState | undefined): number {
  return state?.kind === "saved" ? state.at : 0;
}

/**
 * The users: each one's form (name, role, new password) and delete, and
 * the form adding one. The built-in admin is not among them.
 */
function Users({
  sessionId,
  account,
  users,
  forms,
}: {
  sessionId: string;
  account: Account;
  users: User[];
  forms: Partial<Record<string, FormState>>;
}) {
  const newForm = forms["new-user"];
  const newErrors = newForm?.kind === "invalid" ? newForm.errors : {};
  const adding = busy("add-user");
  const now = Temporal.Now.instant();
  return (
    <section id="users" aria-labelledby="users-title">
      <h2 id="users-title" class="text-lg font-semibold">
        Uživatelé
      </h2>
      <p class="text-muted-foreground mt-1 text-sm">
        {`${ROLE_LABELS.viewer} vidí hlášení, záznamy a provoz; ${ROLE_LABELS.admin.toLowerCase()} navíc mění nastavení a spravuje uživatele. Vestavěný účet „${BUILT_IN_ADMIN.username}“ má heslo z AUTH_PASSWORD_HASH. Nové heslo nebo role uživatele odhlásí.`}
      </p>
      <ul class="mt-4 divide-y border-y">
        {users.map((user) => {
          const key = `user-${user.userId}`;
          const state = forms[key];
          const errors = state?.kind === "invalid" ? state.errors : {};
          const saving = busy("save-user", String(user.userId));
          const deleting = busy("delete-user", String(user.userId));
          const self = user.userId === account.userId;
          return (
            <li key={key} id={key} data-testid="user" class="py-4">
              <p class="flex flex-wrap items-baseline gap-x-3">
                <span class="font-semibold">{user.displayName}</span>
                <span class="text-muted-foreground font-mono text-sm">
                  {user.username}
                </span>
                <span class="text-muted-foreground text-sm">
                  {`${ROLE_LABELS[user.role]}, vytvořen ${ago(user.createdAt, now)}`}
                </span>
              </p>
              <form
                class="mt-3 grid items-start gap-3 sm:grid-cols-3"
                data-on:submit={saving.submit(
                  `/actions/update-user?user=${user.userId}`,
                )}
              >
                <input type="hidden" name="sessionid" value={sessionId} />
                <TextField
                  label="Jméno"
                  name="displayName"
                  required
                  value={user.displayName}
                  error={errors.displayName}
                />
                <Select
                  label="Role"
                  name="role"
                  value={user.role}
                  options={ROLE_OPTIONS}
                  error={errors.role}
                />
                <TextField
                  id={`${key}-password-${savedKey(state)}`}
                  label="Nové heslo"
                  name="password"
                  type="password"
                  value=""
                  autocomplete="new-password"
                  hint="Prázdné ponechá současné."
                  error={errors.password}
                />
                <div class="flex flex-wrap items-center gap-3 sm:col-span-3">
                  <Button
                    submit
                    label="Uložit"
                    variant="outline"
                    busy={saving}
                  />
                  {!self && (
                    <Button
                      label="Smazat"
                      variant="outline"
                      busy={deleting}
                      click={`confirm(${JSON.stringify(`Smazat uživatele ${user.username}?`)}) && ${deleting.post(
                        "/actions/delete-user",
                        [["user", String(user.userId)]],
                      )}`}
                    />
                  )}
                  <FormOutcome state={state} />
                </div>
              </form>
            </li>
          );
        })}
      </ul>
      <form
        id={`new-user-${savedKey(newForm)}`}
        class="mt-6 grid max-w-3xl items-start gap-3 sm:grid-cols-2"
        data-on:submit={adding.submit("/actions/create-user")}
      >
        <h3 class="font-semibold sm:col-span-2">Nový uživatel</h3>
        <input type="hidden" name="sessionid" value={sessionId} />
        <TextField
          label="Uživatelské jméno"
          name="username"
          required
          value=""
          autocomplete="off"
          error={newErrors.username}
        />
        <TextField
          label="Jméno"
          name="displayName"
          required
          value=""
          autocomplete="off"
          error={newErrors.displayName}
        />
        <Select
          label="Role"
          name="role"
          value="viewer"
          options={ROLE_OPTIONS}
          error={newErrors.role}
        />
        <TextField
          label="Heslo"
          name="password"
          type="password"
          required
          value=""
          autocomplete="new-password"
          hint={`Alespoň ${MIN_PASSWORD_LENGTH} znaků.`}
          error={newErrors.password}
        />
        <div class="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button
            submit
            label="Přidat uživatele"
            variant="primary"
            busy={adding}
          />
          <FormOutcome state={newForm} />
        </div>
      </form>
    </section>
  );
}

/** A phone or a computer, by the user agent; only for the row's icon. */
function deviceIcon(userAgent: string): IconKind {
  return /\biPhone\b|\bAndroid\b.*\bMobile\b/.test(userAgent)
    ? "device-mobile"
    : "laptop";
}

/** "právě teď", "před 5 min", "před 3 h", "před 12 dny". */
function ago(instant: Temporal.Instant, now: Temporal.Instant): string {
  const minutes = Math.floor(
    instant.until(now, { largestUnit: "minutes" }).total("minutes"),
  );
  if (minutes < 1) {
    return "právě teď";
  }
  if (minutes < 60) {
    return `před ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `před ${hours} h`;
  }
  const days = Math.floor(hours / 24);
  return days === 1 ? "včera" : `před ${days} dny`;
}

function Devices({
  gate,
  showOwners,
}: {
  gate: GateView;
  showOwners: boolean;
}) {
  const { devices, currentDeviceId } = gate;
  const now = Temporal.Now.instant();
  const current = devices.find(({ device }) => device.id === currentDeviceId);
  const others = devices.filter(
    ({ device }) =>
      device.id !== currentDeviceId && device.userId === current?.device.userId,
  ).length;
  const revokingOthers = busy("revoke-others");
  return (
    <section id="devices" aria-labelledby="devices-title">
      <h2 id="devices-title" class="text-lg font-semibold">
        Přihlášená zařízení
      </h2>
      <p class="text-muted-foreground mt-1 text-sm">
        {showOwners
          ? "Prohlížeče přihlášené do portálu, všech uživatelů."
          : "Vaše prohlížeče přihlášené do portálu."}
      </p>
      <ul class="mt-4 divide-y border-y">
        {devices.map(({ device, owner }) => {
          const isCurrent = device.id === currentDeviceId;
          const pending = busy("device", device.id);
          return (
            <li
              key={device.id}
              id={`device-${device.id}`}
              data-testid="device"
              class="flex flex-wrap items-center gap-x-3 gap-y-2 py-4"
            >
              <Icon
                icon={deviceIcon(device.userAgent)}
                class="text-muted-foreground text-xl"
                aria-hidden="true"
              />
              <div class="min-w-0 flex-1 basis-56">
                <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span class="font-semibold" title={device.userAgent}>
                    {deviceLabel(device.userAgent)}
                  </span>
                  {showOwners && (
                    <span class="text-muted-foreground">{owner}</span>
                  )}
                  {isCurrent && (
                    <span class="bg-secondary text-secondary-foreground rounded-full px-2 py-0.5 text-xs font-medium">
                      Toto zařízení
                    </span>
                  )}
                </p>
                <p class="text-muted-foreground mt-1 flex flex-wrap gap-x-3 text-sm">
                  <span>{`Přihlášeno ${ago(device.createdAt, now)}`}</span>
                  <span>
                    {`Naposledy ${isCurrent ? "teď" : ago(device.lastSeenAt, now)}`}
                  </span>
                  <span class="font-mono text-xs leading-5">
                    {device.lastIp}
                  </span>
                </p>
              </div>
              <Button
                label="Odhlásit"
                variant="outline"
                busy={pending}
                click={
                  isCurrent
                    ? pending.post("/actions/sign-out")
                    : pending.post("/actions/revoke-device", [
                        ["device", device.id],
                      ])
                }
              />
            </li>
          );
        })}
      </ul>
      {others > 0 && (
        <div class="flex justify-end pt-4">
          <Button
            label="Odhlásit svá ostatní"
            variant="outline"
            busy={revokingOthers}
            click={revokingOthers.post("/actions/revoke-other-devices")}
          />
        </div>
      )}
    </section>
  );
}

/**
 * What a tab shows once its device is signed out or revoked: the private
 * page is replaced at once, and the browser goes to the login form.
 */
export function SignedOutView() {
  return (
    <main
      id="app"
      data-init="window.location.replace('/login?next=' + encodeURIComponent(location.pathname + location.search))"
      class="flex min-h-dvh items-start justify-center px-4 pt-24 sm:pt-40"
    >
      <p class="text-muted-foreground text-sm">
        Odhlášeno.{" "}
        <a href="/login" class="text-foreground underline">
          Přihlásit znovu
        </a>
      </p>
    </main>
  );
}
