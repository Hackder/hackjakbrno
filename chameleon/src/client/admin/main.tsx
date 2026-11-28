import "./admin.css";

import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import {
  defaultFaultInput,
  type Fault,
  type FaultInput,
  FaultKindSchema,
  faultKindLabels,
  FaultModeSchema,
  HttpMethodSchema,
  isServerFault,
  type TriggerKind,
  WrongDataVariantSchema,
} from "../../shared/faults.ts";
import { adminApi, call } from "../api.ts";
import { connectFaultStream, useFaults } from "../faults.tsx";
import { screenCatalogue } from "../shell/catalogue.ts";

/** Ready-made demo scenarios (one click adds them enabled). */
const presets: readonly FaultInput[] = [
  {
    ...defaultFaultInput("http_error"),
    label: "Čekárna: změna stavu vrací 500",
    method: "PUT",
    routePattern: "/api/waiting-room/*/state",
  },
  {
    ...defaultFaultInput("latency"),
    label: "Pomalé načítání čekárny (4 s)",
    method: "GET",
    routePattern: "/api/waiting-room",
  },
  {
    ...defaultFaultInput("hang"),
    label: "Čekárna se nenačte (visí 2 min)",
    method: "GET",
    routePattern: "/api/waiting-room",
  },
  {
    ...defaultFaultInput("silent_save_loss"),
    label: "Tichá ztráta uložení v čekárně",
    routePattern: "/api/waiting-room/*",
  },
  {
    ...defaultFaultInput("validation_error"),
    label: "Validační chyba při opravě zápisu",
    method: "PATCH",
    routePattern: "/api/waiting-room/*",
  },
  {
    ...defaultFaultInput("wrong_data"),
    label: "Čekárna: zamíchané hodnoty",
    method: "GET",
    routePattern: "/api/waiting-room",
    variant: "garble",
  },
  {
    ...defaultFaultInput("wrong_data"),
    label: "Karta: data jiného pacienta",
    method: "GET",
    routePattern: "/api/patients/*",
  },
  {
    ...defaultFaultInput("js_exception"),
    label: "Čekárna: výjimka při „přišel“",
    screenId: "cekarna",
    actionId: "stav-prisel",
  },
  {
    ...defaultFaultInput("unhandled_rejection"),
    label: "Čekárna: rejection při F3-Opravit",
    screenId: "cekarna",
    actionId: "opravit",
  },
  {
    ...defaultFaultInput("render_crash"),
    label: "Pád Kompletní dokumentace (bílá obrazovka)",
    mode: "once",
    screenId: "kompletni-dokumentace",
  },
  {
    ...defaultFaultInput("render_crash_message"),
    label: "Pád Laboratorních výsledků s hláškou",
    screenId: "laboratorni-vysledky",
  },
  {
    ...defaultFaultInput("http_error"),
    label: "Chemo plán: Chyba skriptu při uložení / verifikaci",
    routePattern: "/api/patients/*/chemo-plans/*",
    message: "Chyba skriptu: Illegal record #1000",
  },
  {
    ...defaultFaultInput("validation_error"),
    label: "Chemo plán: validační chyba při uložení",
    routePattern: "/api/patients/*/chemo-plans*",
    message: "Celková dávka ABRAXANE překračuje maximální jednotlivou dávku.",
  },
  {
    ...defaultFaultInput("silent_save_loss"),
    label: "Chemo plán: tichá ztráta uložení",
    routePattern: "/api/patients/*/chemo-plans*",
  },
  {
    ...defaultFaultInput("wrong_data"),
    label: "Chemo: zkreslená výška/hmotnost → špatný BSA a dávky",
    method: "GET",
    routePattern: "/api/patients/*/measurements",
    variant: "garble",
  },
  {
    ...defaultFaultInput("wrong_data"),
    label: "Chemo: zkreslené dávky v režimu",
    method: "GET",
    routePattern: "/api/chemo/regimens/*/items",
    variant: "garble",
  },
  {
    ...defaultFaultInput("order_cutoff"),
    label: "Chemo: Verifikovat hlásí „bylo možné objednat pouze do 14:30“",
  },
  {
    ...defaultFaultInput("ui_freeze"),
    label: "Zamrznutí UI při Aktualizovat (8 s)",
    screenId: "cekarna",
    actionId: "aktualizovat",
  },
];

type Users = Awaited<ReturnType<typeof loadUsers>>;

async function loadUsers() {
  return call(adminApi.users.$get());
}

function Admin() {
  const faults = useFaults();
  const [users, setUsers] = useState<Users | undefined>();
  useEffect(() => {
    void loadUsers().then(setUsers);
  }, []);
  const [draft, setDraft] = useState<FaultInput>(
    defaultFaultInput("http_error"),
  );
  const [status, setStatus] = useState("");

  async function run(label: string, request: Promise<unknown>) {
    try {
      await request;
      setStatus(`${label}: OK`);
    } catch (cause) {
      setStatus(`${label}: ${String(cause)}`);
    }
  }
  function trigger(kind: TriggerKind) {
    void run(
      `Trigger ${kind}`,
      call(
        adminApi.trigger.$post({
          json: { kind, message: null, delayMs: 5000 },
        }),
      ),
    );
  }
  function update(fault: Fault, patch: Partial<FaultInput>) {
    void run(
      "Uloženo",
      call(
        adminApi.faults[":id"].$patch({
          param: { id: String(fault.id) },
          json: patch,
        }),
      ),
    );
  }
  function nullable(value: string): string | null {
    return value === "" ? null : value;
  }
  function numberOrNull(value: string): number | null {
    return value === "" ? null : Number(value);
  }

  return (
    <main>
      <h1>Chameleon – fault injection</h1>
      <p className="status" aria-live="polite">
        {status}
      </p>

      <section>
        <h2>Přihlášený uživatel (hlavička aplikace)</h2>
        <select
          aria-label="Přihlášený uživatel"
          value={users?.loggedUserId ?? ""}
          onChange={(event) => {
            const id = Number(event.target.value);
            void run(
              "Uživatel",
              call(adminApi["logged-user"].$put({ json: { id } })).then(
                async () => setUsers(await loadUsers()),
              ),
            );
          }}
        >
          {users?.users.map((user) => (
            <option key={user.id} value={user.id}>
              {`${user.login} (${user.role}, ${user.departmentCode})${user.doctor === null ? "" : ` – ${user.doctor.title ?? ""} ${user.doctor.firstName} ${user.doctor.surname}`}`}
            </option>
          ))}
        </select>
      </section>

      <section>
        <h2>Trigger now (všechny otevřené záložky aplikace)</h2>
        <button type="button" onClick={() => trigger("uncaught_error")}>
          Uncaught error
        </button>
        <button type="button" onClick={() => trigger("unhandled_rejection")}>
          Unhandled rejection
        </button>
        <button type="button" onClick={() => trigger("console_error")}>
          console.error
        </button>
        <button type="button" onClick={() => trigger("ui_freeze")}>
          Zamrznout UI 5 s
        </button>
        <button
          type="button"
          className="danger"
          onClick={() =>
            void run("Reset DB", call(adminApi["reset-db"].$post()))
          }
        >
          Reset DB (data, ne chyby)
        </button>
      </section>

      <section>
        <h2>Chyby ({faults.length})</h2>
        <table>
          <thead>
            <tr>
              <th>Zapnuto</th>
              <th>Druh</th>
              <th>Popis</th>
              <th>Cíl</th>
              <th>Režim</th>
              <th>Parametry</th>
              <th>Zásahy</th>
              <th>Akce</th>
            </tr>
          </thead>
          <tbody>
            {faults.map((fault) => (
              <tr key={fault.id} className={fault.enabled ? "on" : ""}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Zapnout ${fault.label}`}
                    checked={fault.enabled}
                    onChange={(event) =>
                      update(fault, { enabled: event.target.checked })
                    }
                  />
                </td>
                <td>{fault.kind}</td>
                <td>{fault.label}</td>
                <td>
                  {isServerFault(fault.kind)
                    ? `${fault.method ?? "*"} ${fault.routePattern ?? "*"}${fault.screenId === null ? "" : ` [${fault.screenId}]`}`
                    : `${fault.screenId ?? "*"} / ${fault.actionId ?? "*"}`}
                </td>
                <td>
                  {fault.mode === "probability"
                    ? `${String(fault.probability * 100)} %`
                    : fault.mode}
                </td>
                <td>
                  {[
                    fault.status,
                    fault.delayMs === null
                      ? null
                      : `${String(fault.delayMs)} ms`,
                    fault.variant,
                    fault.message,
                  ]
                    .filter((part) => part !== null)
                    .join(" · ")}
                </td>
                <td>{fault.hits}</td>
                <td>
                  <button
                    type="button"
                    onClick={() =>
                      void run(
                        "Smazáno",
                        call(
                          adminApi.faults[":id"].$delete({
                            param: { id: String(fault.id) },
                          }),
                        ),
                      )
                    }
                  >
                    Smazat
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Předpřipravené scénáře</h2>
        {presets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() =>
              void run(
                preset.label,
                call(adminApi.faults.$post({ json: preset })),
              )
            }
          >
            + {preset.label}
          </button>
        ))}
      </section>

      <section>
        <h2>Nová chyba</h2>
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            void run("Přidáno", call(adminApi.faults.$post({ json: draft })));
          }}
        >
          <label>
            Druh
            <select
              value={draft.kind}
              onChange={(event) =>
                setDraft(
                  defaultFaultInput(FaultKindSchema.parse(event.target.value)),
                )
              }
            >
              {FaultKindSchema.options.map((kind) => (
                <option key={kind} value={kind}>
                  {faultKindLabels[kind]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Popis
            <input
              value={draft.label}
              onChange={(event) =>
                setDraft({ ...draft, label: event.target.value })
              }
            />
          </label>
          <label>
            Režim
            <select
              value={draft.mode}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  mode: FaultModeSchema.parse(event.target.value),
                })
              }
            >
              {FaultModeSchema.options.map((mode) => (
                <option key={mode}>{mode}</option>
              ))}
            </select>
          </label>
          <label>
            Pravděpodobnost (0–1)
            <input
              type="number"
              step="0.05"
              min="0"
              max="1"
              value={draft.probability}
              onChange={(event) =>
                setDraft({ ...draft, probability: Number(event.target.value) })
              }
            />
          </label>
          {isServerFault(draft.kind) ? (
            <>
              <label>
                Metoda
                <select
                  value={draft.method ?? ""}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      method:
                        event.target.value === ""
                          ? null
                          : HttpMethodSchema.parse(event.target.value),
                    })
                  }
                >
                  <option value="">libovolná</option>
                  {HttpMethodSchema.options.map((method) => (
                    <option key={method}>{method}</option>
                  ))}
                </select>
              </label>
              <label>
                Cesta (glob, * = cokoliv)
                <input
                  value={draft.routePattern ?? ""}
                  placeholder="/api/waiting-room/*"
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      routePattern: nullable(event.target.value),
                    })
                  }
                />
              </label>
            </>
          ) : null}
          <label>
            Obrazovka
            <select
              value={draft.screenId ?? ""}
              onChange={(event) =>
                setDraft({ ...draft, screenId: nullable(event.target.value) })
              }
            >
              <option value="">libovolná</option>
              {Object.entries(screenCatalogue).map(([id, screen]) => (
                <option key={id} value={id}>
                  {screen.title} ({id})
                </option>
              ))}
            </select>
          </label>
          {isServerFault(draft.kind) ? null : (
            <label>
              Akce (id tlačítka, prázdné = libovolná)
              <input
                value={draft.actionId ?? ""}
                placeholder="stav-prisel"
                onChange={(event) =>
                  setDraft({ ...draft, actionId: nullable(event.target.value) })
                }
              />
            </label>
          )}
          <label>
            HTTP status
            <input
              type="number"
              value={draft.status ?? ""}
              onChange={(event) =>
                setDraft({ ...draft, status: numberOrNull(event.target.value) })
              }
            />
          </label>
          <label>
            Zpráva
            <input
              value={draft.message ?? ""}
              onChange={(event) =>
                setDraft({ ...draft, message: nullable(event.target.value) })
              }
            />
          </label>
          <label>
            Prodleva / délka (ms)
            <input
              type="number"
              value={draft.delayMs ?? ""}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  delayMs: numberOrNull(event.target.value),
                })
              }
            />
          </label>
          {draft.kind === "wrong_data" ? (
            <label>
              Varianta
              <select
                value={draft.variant ?? "other_patient"}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    variant: WrongDataVariantSchema.parse(event.target.value),
                  })
                }
              >
                {WrongDataVariantSchema.options.map((variant) => (
                  <option key={variant}>{variant}</option>
                ))}
              </select>
            </label>
          ) : null}
          <button type="submit">Přidat</button>
        </form>
      </section>
    </main>
  );
}

connectFaultStream("admin");
const root = document.querySelector("#root");
if (root !== null) {
  createRoot(root).render(<Admin />);
}
