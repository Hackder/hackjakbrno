import assert from "node:assert/strict";
import { type Device, deviceLabel } from "../auth/devices.ts";
import { MIN_PASSWORD_LENGTH } from "../auth/password.ts";
import type { TaskTest, TaskTestValue } from "../model-test.ts";
import {
  type FieldDefinition,
  SYSTEMS,
  SYSTEM_IDS,
  type SettingValue,
  type Settings,
  type SystemId,
  UNIT_MS,
  groupsOf,
} from "../settings.ts";
import { type Account, BUILT_IN_ADMIN, type User } from "../state.ts";
import { cn, exhaustiveCheck } from "../utils.ts";
import { Avatar, Badge } from "./components/badge.tsx";
import {
  Button,
  ChoiceField,
  FormOutcome,
  Select,
  SwitchField,
  TextArea,
  TextField,
} from "./components/form.tsx";
import { Icon, type IconKind } from "./components/icon.tsx";
import {
  List,
  ListHeading,
  ListRow,
  PageHeader,
  Panel,
  PanelFooter,
  PanelGroup,
  Section,
} from "./components/panel.tsx";
import { Confirm, Dialog } from "./components/popover.tsx";
import { SecretField } from "./components/secret.tsx";
import { LivePage, ROLE_LABELS, RoleBadge } from "./layout.tsx";
import { busy } from "./post.ts";
import { ProbabilityPanel } from "./reports.tsx";
import type { FormState } from "./session.ts";

// The settings page (/settings): for admins every setting, one card and
// form per system, generated from src/server/settings.ts, and the users; with the password gate on, the signed-in browsers: one's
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
  settings,
  tests,
  gate,
}: {
  sessionId: string;
  account: Account;
  forms: Partial<Record<string, FormState>>;
  /** Null for a non-admin, who does not see them. */
  settings: Settings | null;
  /** The tested groups' last results on this tab, by `system.group`. */
  tests: Partial<Record<string, TaskTest>>;
  gate: GateView | null;
}) {
  const sections = [
    ...(settings === null
      ? []
      : SYSTEM_IDS.map((id) => {
          const system: { title: string; navTitle?: string } = SYSTEMS[id];
          return { id, label: system.navTitle ?? system.title };
        })),
    gate?.users != null && { id: "users", label: "Uživatelé" },
    gate === null
      ? { id: "access", label: "Přístup" }
      : { id: "devices", label: "Zařízení" },
  ].filter((section) => section !== false);
  return (
    <LivePage account={gate === null ? null : account} nav="settings">
      <PageHeader title="Nastavení" />
      {/* The sections' links: rows under the title, a column beside the
          sections on a wide screen; both wrap rather than scroll. */}
      <div
        class={cn(
          "grid gap-x-10 gap-y-6",
          sections.length > 1 && "lg:grid-cols-[10rem_minmax(0,1fr)]",
        )}
      >
        {sections.length > 1 && (
          <nav
            aria-label="Části nastavení"
            class="-mx-2 flex flex-wrap gap-1 lg:sticky lg:top-22 lg:flex-col lg:flex-nowrap lg:self-start"
          >
            {sections.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                class="text-fg-2 hover:bg-subtle hover:text-fg rounded-md px-2 py-1.5 text-xs whitespace-nowrap transition-colors duration-150 lg:whitespace-normal"
              >
                {section.label}
              </a>
            ))}
          </nav>
        )}
        <div class="flex min-w-0 flex-col gap-10">
          {settings !== null &&
            SYSTEM_IDS.map((id) => (
              <SystemSettings
                key={id}
                id={id}
                sessionId={sessionId}
                values={settings[id]}
                state={forms[id]}
                tests={tests}
              />
            ))}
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
 * One system's settings: its groups, each under a subheading, and one
 * Uložit for all. A secret is never rendered, only its last four
 * characters; its field starts empty, and empties again after a save. A
 * tested group has its "Otestovat" and last result under its fields.
 */
function SystemSettings({
  id,
  sessionId,
  values,
  state,
  tests,
}: {
  id: SystemId;
  sessionId: string;
  values: Record<string, SettingValue>;
  state: FormState | undefined;
  tests: Partial<Record<string, TaskTest>>;
}) {
  const { title, description } = SYSTEMS[id];
  const saving = busy("save-settings", id);
  const errors = state?.kind === "invalid" ? state.errors : {};
  return (
    <Section id={id} title={title} description={description}>
      <Panel>
        {/* The server validates: hidden fields (an option not chosen, a
            switch that is off) would block the browser's own check. */}
        <form
          novalidate
          data-on:submit={saving.submit(`/actions/settings?system=${id}`)}
        >
          <input type="hidden" name="sessionid" value={sessionId} />
          <div>
            {groupsOf(id).map(([key, group]) => (
              <PanelGroup key={key} title={group.title}>
                <GroupFields
                  system={id}
                  group={key}
                  fields={Object.entries(group.fields)}
                  values={values}
                  errors={errors}
                  savedAt={savedKey(state)}
                />
                {group.test === true && (
                  <GroupTest
                    system={id}
                    group={key}
                    result={tests[`${id}.${key}`]}
                  />
                )}
              </PanelGroup>
            ))}
          </div>
          <PanelFooter>
            <FormOutcome state={state} />
            <Button
              save
              label="Uložit"
              variant="primary"
              busy={saving}
              class="ml-auto"
            />
          </PanelFooter>
        </form>
      </Panel>
    </Section>
  );
}

/**
 * A tested group's "Otestovat" (with the saved settings: disabled while
 * the form has unsaved changes) and its last result on this tab: the
 * priority's suggestion or the text, with the model and its latency.
 */
function GroupTest({
  system,
  group,
  result,
}: {
  system: SystemId;
  group: string;
  result: TaskTest | undefined;
}) {
  const testing = busy("test-settings", system, group);
  return (
    <div class="mt-4 flex flex-wrap items-start gap-x-4 gap-y-3 border-t border-dashed pt-4">
      <Button
        label="Otestovat"
        icon="play"
        variant="secondary"
        size="sm"
        busy={testing}
        testsSaved
        click={testing.post("/actions/settings/test", [
          ["system", system],
          ["group", group],
        ])}
      />
      {result !== undefined && (
        <output class="flex min-w-0 flex-1 basis-60 flex-col gap-1">
          {result.ok ? (
            <TestValue value={result.value} />
          ) : (
            <p class="text-danger flex items-center gap-1 text-xs" role="alert">
              <Icon icon="warning-circle" class="text-sm" aria-hidden="true" />
              {result.error}
            </p>
          )}
        </output>
      )}
    </div>
  );
}

/** A test's answer, then which model gave it and how fast. */
function TestValue({ value }: { value: TaskTestValue }) {
  const { model, latencyMs } =
    value.kind === "priority" ? value.classification : value;
  return (
    <>
      {value.kind === "priority" ? (
        <ProbabilityPanel {...value.classification} />
      ) : (
        <>
          <p class="text-sm">{value.text}</p>
          {value.steps.length > 0 && (
            <ol class="text-fg-2 list-decimal pl-5 text-xs">
              {value.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          )}
        </>
      )}
      <p class="text-fg-3 text-2xs flex flex-wrap gap-x-3 tabular-nums">
        <span>{model}</span>
        <span>{`${latencyMs} ms`}</span>
      </p>
    </>
  );
}

/**
 * A group's fields, two to a row (long text and toggles across). A group
 * led by a toggle has its other fields under the toggle's row, shown while
 * it is on; one led by a choice, each option's fields under the choice,
 * shown while it is chosen, and for an option not in use that has
 * something stored, a note that clears it; its fields of no option below,
 * always shown. Hidden fields are still sent
 * and saved, so nothing is lost by switching.
 */
function GroupFields({
  system,
  group,
  fields,
  values,
  errors,
  savedAt,
}: {
  system: SystemId;
  group: string;
  fields: [string, FieldDefinition][];
  values: Record<string, SettingValue>;
  errors: Partial<Record<string, string>>;
  savedAt: number;
}) {
  function grid(entries: [string, FieldDefinition][]) {
    return (
      <div class="grid items-start gap-4 sm:grid-cols-2">
        {entries.map(([name, field]) => (
          <div
            key={name}
            class={cn(
              (field.kind === "prose" || field.kind === "toggle") &&
                "sm:col-span-2",
            )}
          >
            <SettingField
              system={system}
              name={name}
              field={field}
              value={values[name] ?? field.default}
              error={errors[name]}
              savedAt={savedAt}
            />
          </div>
        ))}
      </div>
    );
  }
  const [lead, ...rest] = fields;
  if (lead?.[1].kind === "toggle" && rest.length > 0) {
    const [name, field] = lead;
    return (
      <SwitchField
        label={field.label}
        name={name}
        checked={(values[name] ?? field.default) === true}
        hint={field.hint}
      >
        {grid(rest)}
      </SwitchField>
    );
  }
  if (lead?.[1].kind === "choice") {
    const [name, field] = lead;
    const chosen = String(values[name] ?? field.default);
    const shared = rest.filter(([, each]) => each.option === undefined);
    const choice = (
      <ChoiceField
        label={field.label}
        hint={field.hint}
        name={name}
        value={chosen}
        options={Object.entries(field.options).map(([option, label]) => {
          const own = rest.filter(([, each]) => each.option === option);
          const stored = own.some(
            ([each, definition]) =>
              (values[each] ?? definition.default) !== definition.default,
          );
          const clearing = busy("clear-option", system, group, option);
          // An option set in another section has a link there instead.
          const elsewhere = field.elsewhere?.[option];
          let content = own.length > 0 ? grid(own) : undefined;
          if (elsewhere !== undefined) {
            // SAFETY: settings.ts asserts that elsewhere names a system.
            const section = elsewhere as SystemId;
            content = (
              <p class="text-fg-2 text-sm">
                Připojení se nastavuje v sekci{" "}
                <a href={`#${section}`} class="text-accent hover:underline">
                  {SYSTEMS[section].title}
                </a>
                .
              </p>
            );
          }
          return {
            value: option,
            label,
            content,
            idle:
              stored && option !== chosen ? (
                <div class="bg-page text-fg-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md py-1 pr-1 pl-3 text-xs">
                  {`Údaje pro „${label}“ zůstávají uložené, nepoužívají se.`}
                  <Confirm
                    id={`clear-option-${system}-${group}-${option}`}
                    label="Smazat uložené údaje"
                    title={`Smazat uložené údaje pro „${label}“?`}
                    description="Pole této možnosti se vrátí na výchozí hodnoty. Zvolená možnost se nezmění."
                    confirmLabel="Smazat"
                    busy={clearing}
                    action={clearing.post("/actions/settings/clear-option", [
                      ["system", system],
                      ["group", group],
                      ["option", option],
                    ])}
                  />
                </div>
              ) : undefined,
          };
        })}
      />
    );
    return shared.length === 0 ? (
      choice
    ) : (
      <div class="flex flex-col gap-4">
        {choice}
        {grid(shared)}
      </div>
    );
  }
  return grid(fields);
}

/** One setting's control, by its kind; a duration in its unit. */
function SettingField({
  system,
  name,
  field,
  value,
  error,
  savedAt,
}: {
  system: SystemId;
  name: string;
  field: FieldDefinition;
  value: SettingValue;
  error: string | undefined;
  /** Keys the secret's field, so a save empties it. */
  savedAt: number;
}) {
  const { label, hint } = field;
  switch (field.kind) {
    case "toggle":
      return (
        <SwitchField
          label={label}
          name={name}
          checked={value === true}
          hint={hint}
        />
      );
    case "text":
    case "url":
      return (
        <TextField
          label={label}
          name={name}
          type={field.kind}
          required={field.optional !== true}
          value={String(value)}
          hint={hint}
          error={error}
        />
      );
    case "prose":
      return (
        <TextArea
          label={label}
          name={name}
          rows={12}
          value={String(value)}
          edited={value !== field.default}
          hint={hint}
          error={error}
        />
      );
    case "number":
      return (
        <TextField
          label={label}
          name={name}
          type="number"
          required
          value={String(value)}
          hint={hint}
          error={error}
        />
      );
    case "duration":
      return (
        <TextField
          label={`${label} (${field.unit})`}
          name={name}
          type="number"
          required
          value={String(Number(value) / UNIT_MS[field.unit])}
          hint={`${hint} ${String(field.min)}–${String(field.max)} ${field.unit}.`}
          error={error}
        />
      );
    case "choice":
      return assert.fail("a choice leads its group (settings.ts)");
    case "secret": {
      const stored = String(value);
      const removing = busy("remove-secret", system, name);
      return (
        <SecretField
          id={`${system}-${name}-${String(savedAt)}`}
          label={label}
          name={name}
          hint={hint}
          error={error}
          saved={stored === "" ? null : stored.slice(-4)}
          clear={{
            busy: removing,
            action: removing.post("/actions/settings/remove-secret", [
              ["system", system],
              ["field", name],
            ]),
            description: "Spojení, které ho vyžaduje, přestane fungovat.",
          }}
        />
      );
    }
    default:
      return exhaustiveCheck(field);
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
                            <SecretField
                              id={`${key}-password-${savedKey(state)}`}
                              label="Heslo"
                              name="password"
                              saved=""
                              autocomplete="new-password"
                              error={errors.password}
                            />
                          </div>
                          <PanelFooter>
                            <FormOutcome state={state} />
                            <Button
                              save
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
