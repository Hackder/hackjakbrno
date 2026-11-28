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
import { cn, exhaustiveCheck } from "../utils.ts";
import { Avatar, Badge } from "./components/badge.tsx";
import { Button, Select, TextArea, TextField } from "./components/form.tsx";
import { Icon, type IconKind } from "./components/icon.tsx";
import {
  List,
  ListHeading,
  ListRow,
  PageHeader,
  Panel,
  PanelFooter,
  Section,
} from "./components/panel.tsx";
import { Confirm, Dialog } from "./components/popover.tsx";
import { LivePage, ROLE_LABELS, RoleBadge } from "./layout.tsx";
import { busy } from "./post.ts";
import { ProbabilityPanel } from "./reports.tsx";
import type { FormState } from "./session.ts";

// The settings page (/settings): for admins the severity model's settings
// and the users; with the password gate on, the signed-in browsers: one's
// own first, and for an admin everyone else's by user. Like every page it
// is one function of state, rendered on load and again on every change over
// the tab's /updates stream, so a device signing in elsewhere shows up here
// at once. Everything that signs out or deletes asks first (<Confirm>).

/** What the password gate adds to the page; null: the gate is off. */
export interface GateView {
  currentDeviceId: string;
  /** Null for a non-admin, who does not see them. */
  users: User[] | null;
  /** The signed-in account's own devices. */
  mine: Device[];
  /** Everyone else's, by owner; null for a non-admin, who does not see them. */
  others: { owner: Account; devices: Device[] }[] | null;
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
  const sections = [
    model !== null && { id: "model", label: "Model závažnosti" },
    gate?.users != null && { id: "users", label: "Uživatelé" },
    gate === null
      ? { id: "access", label: "Přístup" }
      : { id: "devices", label: "Zařízení" },
  ].filter((section) => section !== false);
  return (
    <LivePage account={gate === null ? null : account} nav="settings">
      <PageHeader title="Nastavení" />
      {/* The sections' links: a row under the title, a column beside the
          sections on a wide screen; both within the page's width. */}
      <div
        class={cn(
          "grid gap-x-10 gap-y-6",
          sections.length > 1 && "lg:grid-cols-[10rem_minmax(0,1fr)]",
        )}
      >
        {sections.length > 1 && (
          <nav
            aria-label="Části nastavení"
            class="-mx-2 flex gap-1 overflow-x-auto lg:sticky lg:top-22 lg:flex-col lg:self-start"
          >
            {sections.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                class="text-fg-2 hover:bg-subtle hover:text-fg rounded-md px-2 py-1.5 text-xs whitespace-nowrap transition-colors duration-150"
              >
                {section.label}
              </a>
            ))}
          </nav>
        )}
        <div class="flex min-w-0 flex-col gap-10">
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
            <Section id="access" title="Přístup">
              <Panel class="text-fg-2 p-4 text-xs leading-relaxed sm:p-5">
                Portál nemá heslo: může ho používat každý, kdo se k němu
                dostane. Heslo zapnete nastavením{" "}
                <code class="text-fg font-mono">AUTH_PASSWORD_HASH</code> (
                <code class="text-fg font-mono">pnpm auth:hash</code>).
              </Panel>
            </Section>
          ) : (
            <Devices gate={gate} />
          )}
        </div>
      </div>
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
    <Section
      id="model"
      title="Model závažnosti"
      description="Jazykový model, který posuzuje závažnost příchozích hlášení, přes rozhraní kompatibilní s OpenAI. Otestovat pošle uloženému modelu vzorové hlášení a ukáže jeho návrh."
    >
      <Panel>
        <form data-on:submit={saving.submit("/actions/model-settings")}>
          <input type="hidden" name="sessionid" value={sessionId} />
          <div class="flex flex-col gap-5 p-4 sm:p-5">
            <div class="grid items-start gap-4 sm:grid-cols-2">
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
                hint="Název modelu tak, jak ho zná server."
                error={errors.model}
              />
            </div>
            <div class="flex flex-wrap items-start gap-x-2 gap-y-3">
              <div class="min-w-0 flex-1 basis-64">
                <TextField
                  id={`model-api-key-${model.updatedAt?.epochMilliseconds ?? 0}`}
                  label="API klíč"
                  name="apiKey"
                  type="password"
                  value=""
                  autocomplete="off"
                  placeholder={model.apiKey === "" ? "" : "Nový klíč"}
                  hint={
                    model.apiKey === ""
                      ? "Žádný klíč není uložen; místní modely ho často nepotřebují."
                      : `Uložen klíč končící …${model.apiKey.slice(-4)}. Prázdné pole ho ponechá.`
                  }
                  error={errors.apiKey}
                />
              </div>
              {model.apiKey !== "" && (
                <div class="pt-6.5">
                  <Confirm
                    id="confirm-remove-key"
                    label="Odebrat klíč"
                    variant="ghost-danger"
                    title="Odebrat uložený klíč?"
                    description="Model, který klíč vyžaduje, přestane posuzovat závažnost."
                    confirmLabel="Odebrat klíč"
                    busy={removingKey}
                    action={removingKey.post("/actions/remove-model-api-key")}
                  />
                </div>
              )}
            </div>
            <TextArea
              label="Prompt pro závažnost"
              name="severityPrompt"
              rows={12}
              value={model.severityPrompt}
              hint="Systémový prompt modelu. Musí model vést k odpovědi jedinou číslicí 1–4 (1 = Kritická, 2 = Vysoká, 3 = Střední, 4 = Nízká). Když pole vymažete a uložíte, vrátí se výchozí."
              error={errors.severityPrompt}
            />
            {modelTest !== undefined && (
              <output class="block border-t pt-4">
                <p class="mb-3 text-xs font-medium">Výsledek testu</p>
                {modelTest.ok ? (
                  <ProbabilityPanel {...modelTest.value} />
                ) : (
                  <p
                    class="text-danger flex items-center gap-1 text-xs"
                    role="alert"
                  >
                    <Icon
                      icon="warning-circle"
                      class="text-sm"
                      aria-hidden="true"
                    />
                    {modelTest.error}
                  </p>
                )}
              </output>
            )}
          </div>
          <PanelFooter>
            <FormOutcome state={modelForm} />
            <Button
              label="Otestovat"
              icon="play"
              variant="secondary"
              busy={testing}
              click={testing.post("/actions/model-settings/test")}
              class="ml-auto"
            />
            <Button submit label="Uložit" variant="primary" busy={saving} />
          </PanelFooter>
        </form>
      </Panel>
    </Section>
  );
}

/** "Uloženo" or "Neuloženo", in a form's footer. */
function FormOutcome({ state }: { state: FormState | undefined }) {
  switch (state?.kind) {
    case undefined:
      return null;
    case "saved":
      return (
        <output class="text-ok flex items-center gap-1 text-xs">
          <Icon icon="check-circle" class="text-sm" aria-hidden="true" />
          Uloženo
        </output>
      );
    case "invalid":
      return (
        <p class="text-danger flex items-center gap-1 text-xs" role="alert">
          <Icon icon="warning-circle" class="text-sm" aria-hidden="true" />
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
 * The users, each with its edit dialog (name, role, new password) and
 * delete, and the form adding one. The built-in admin is not among them.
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
    <Section
      id="users"
      title="Uživatelé"
      description={`Kdo se smí přihlásit do portálu. ${ROLE_LABELS.viewer} vidí hlášení, záznamy a provoz, ${ROLE_LABELS.admin.toLowerCase()} navíc nastavení. Vestavěný účet „${BUILT_IN_ADMIN.username}“ má heslo z AUTH_PASSWORD_HASH. Nové heslo nebo role uživatele odhlásí.`}
    >
      <div class="flex flex-col gap-4">
        {users.length > 0 && (
          <List>
            {users.map((user) => {
              const key = `user-${user.userId}`;
              const state = forms[key];
              const errors = state?.kind === "invalid" ? state.errors : {};
              const saving = busy("save-user", String(user.userId));
              const deleting = busy("delete-user", String(user.userId));
              const self = user.userId === account.userId;
              return (
                <ListRow
                  key={key}
                  id={key}
                  leading={<Avatar name={user.displayName} self={self} />}
                  title={
                    <span class="font-medium">
                      {user.displayName}
                      {self && (
                        <span class="text-fg-3 text-xs font-normal"> (vy)</span>
                      )}
                    </span>
                  }
                  meta={
                    <>
                      <span class="font-mono">{user.username}</span>
                      <span>{`vytvořen ${ago(user.createdAt, now)}`}</span>
                    </>
                  }
                  trailing={
                    <span class="flex items-center gap-1">
                      <span class="mr-2">
                        <RoleBadge accountRole={user.role} />
                      </span>
                      <Button
                        label="Upravit"
                        variant="ghost"
                        size="sm"
                        popover={{ id: `${key}-edit` }}
                      />
                      <Dialog
                        id={`${key}-edit`}
                        title={`Upravit uživatele ${user.username}`}
                      >
                        <form
                          data-on:submit={saving.submit(
                            `/actions/update-user?user=${user.userId}`,
                          )}
                        >
                          <input
                            type="hidden"
                            name="sessionid"
                            value={sessionId}
                          />
                          <div class="flex flex-col gap-4 px-5 py-4">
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
                          </div>
                          <PanelFooter>
                            <FormOutcome state={state} />
                            <Button
                              submit
                              label="Uložit"
                              variant="primary"
                              busy={saving}
                              class="ml-auto"
                            />
                          </PanelFooter>
                        </form>
                      </Dialog>
                      {!self && (
                        <Confirm
                          id={`${key}-delete`}
                          label="Smazat"
                          variant="ghost-danger"
                          title={`Smazat uživatele ${user.displayName}?`}
                          description="Odhlásí se ze všech zařízení. Hlášení zůstanou."
                          confirmLabel="Smazat"
                          busy={deleting}
                          action={deleting.post("/actions/delete-user", [
                            ["user", String(user.userId)],
                          ])}
                        />
                      )}
                    </span>
                  }
                />
              );
            })}
          </List>
        )}
        <Panel>
          <form
            id={`new-user-${savedKey(newForm)}`}
            data-on:submit={adding.submit("/actions/create-user")}
          >
            <input type="hidden" name="sessionid" value={sessionId} />
            <div class="grid items-start gap-4 p-4 sm:grid-cols-2 sm:p-5">
              <h3 class="text-sm font-medium sm:col-span-2">Nový uživatel</h3>
              <TextField
                label="Jméno"
                name="displayName"
                required
                value=""
                autocomplete="off"
                error={newErrors.displayName}
              />
              <TextField
                label="Uživatelské jméno"
                name="username"
                required
                value=""
                autocomplete="off"
                error={newErrors.username}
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
              <Select
                label="Role"
                name="role"
                value="viewer"
                options={ROLE_OPTIONS}
                error={newErrors.role}
              />
            </div>
            <PanelFooter>
              <FormOutcome state={newForm} />
              <Button
                submit
                label="Přidat uživatele"
                icon="user-plus"
                variant="primary"
                busy={adding}
                class="ml-auto"
              />
            </PanelFooter>
          </form>
        </Panel>
      </div>
    </Section>
  );
}

/** A phone or a computer, by the user agent; only for the row's icon. */
function deviceIcon(userAgent: string): IconKind {
  return /\biPhone\b|\bAndroid\b.*\bMobile\b/.test(userAgent)
    ? "device-mobile"
    : "desktop";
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

/** One signed-in browser and its sign-out, which asks first. */
function DeviceRow({
  device,
  current,
  owner,
}: {
  device: Device;
  current: boolean;
  /** Whose it is, for the confirmation; null: the signed-in account's. */
  owner: string | null;
}) {
  const now = Temporal.Now.instant();
  const pending = busy("device", device.id);
  const label = deviceLabel(device.userAgent);
  return (
    <ListRow
      id={`device-${device.id}`}
      leading={
        <Icon
          icon={deviceIcon(device.userAgent)}
          class="text-fg-3 text-xl"
          aria-hidden="true"
        />
      }
      title={
        <span class="flex flex-wrap items-center gap-2">
          <span class="font-medium" title={device.userAgent}>
            {label}
          </span>
          {current && <Badge variant="ok">Toto zařízení</Badge>}
        </span>
      }
      meta={
        <>
          <span>{`Přihlášeno ${ago(device.createdAt, now)}`}</span>
          <span>{`Naposledy ${current ? "teď" : ago(device.lastSeenAt, now)}`}</span>
          <span class="font-mono">{device.lastIp}</span>
        </>
      }
      trailing={
        current ? (
          <Confirm
            id={`confirm-device-${device.id}`}
            label="Odhlásit se"
            title="Odhlásit toto zařízení?"
            description="Pro další práci v portálu se budete muset znovu přihlásit."
            confirmLabel="Odhlásit se"
            busy={pending}
            action={pending.post("/actions/sign-out")}
          />
        ) : (
          <Confirm
            id={`confirm-device-${device.id}`}
            label="Odhlásit"
            title={`Odhlásit ${label}?`}
            description={`${owner ?? "Vy"} se na tomto zařízení bude${owner === null ? "te" : ""} muset znovu přihlásit.`}
            confirmLabel="Odhlásit"
            busy={pending}
            action={pending.post("/actions/revoke-device", [
              ["device", device.id],
            ])}
          />
        )
      }
    />
  );
}

/** Your own devices; for an admin, everyone else's below, by user. */
function Devices({ gate }: { gate: GateView }) {
  const { mine, others, currentDeviceId } = gate;
  const otherCount = mine.length - 1;
  const revokingOthers = busy("revoke-others");
  return (
    <div id="devices" class="flex scroll-mt-20 flex-col gap-8">
      <Section
        title="Moje zařízení"
        description="Prohlížeče, ve kterých jste přihlášeni do portálu."
        actions={
          otherCount > 0 ? (
            <Confirm
              id="confirm-revoke-others"
              label="Odhlásit všechna ostatní"
              variant="secondary"
              title="Odhlásit všechna ostatní zařízení?"
              description={`Odhlásí ${otherCount === 1 ? "1 další prohlížeč" : `${otherCount} další prohlížeče`}. Toto zařízení zůstane přihlášené.`}
              confirmLabel="Odhlásit ostatní"
              busy={revokingOthers}
              action={revokingOthers.post("/actions/revoke-other-devices")}
            />
          ) : undefined
        }
      >
        <List>
          {mine.map((device) => (
            <DeviceRow
              key={device.id}
              device={device}
              current={device.id === currentDeviceId}
              owner={null}
            />
          ))}
        </List>
      </Section>
      {others !== null && (
        <Section
          title="Zařízení ostatních uživatelů"
          description="Kde jsou přihlášeni ostatní; odhlášený se musí přihlásit znovu."
        >
          {others.length === 0 ? (
            <Panel class="text-fg-2 px-4 py-3 text-xs sm:px-5">
              Nikdo jiný není přihlášen.
            </Panel>
          ) : (
            <List>
              {others.flatMap(({ owner, devices }) => [
                <ListHeading key={`owner-${owner.userId ?? "admin"}`}>
                  {owner.displayName}
                  <RoleBadge accountRole={owner.role} />
                </ListHeading>,
                ...devices.map((device) => (
                  <DeviceRow
                    key={device.id}
                    device={device}
                    current={false}
                    owner={owner.displayName}
                  />
                )),
              ])}
            </List>
          )}
        </Section>
      )}
    </div>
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
      <p class="text-fg-2 text-sm">
        Odhlášeno.{" "}
        <a href="/login" class="text-accent hover:underline">
          Přihlásit znovu
        </a>
      </p>
    </main>
  );
}
