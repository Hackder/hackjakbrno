import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { displayDate, today } from "../../../shared/clock.ts";
import {
  billingCodes,
  billingPackages,
  recordForms,
  type RtSeries,
} from "../../../shared/api/radiotherapy.ts";
import { api, call, queryClient } from "../../api.ts";
import { ActionButton } from "../../kit/ActionPanel.tsx";
import { Tabs } from "../../kit/controls.tsx";
import { DataGrid } from "../../kit/DataGrid.tsx";
import { Modal } from "../../kit/Modal.tsx";
import { useFaultedAction } from "../../faults.tsx";

type Change =
  | { kind: "add"; codes: readonly string[]; date: string; quantity: number }
  | { kind: "quantity"; itemId: number; quantity: number }
  | { kind: "delete"; itemId: number }
  | { kind: "bill" };

/**
 * Položky účtování of one record (Účtovat): add výkony by code (Zpracuj)
 * or from Seznamy, Zobraz účet, Vyúčtovat sends the account, Zavřít.
 */
export function BillingDialog({
  recordId,
  series,
  onClose,
}: {
  recordId: number;
  series: RtSeries;
  onClose: () => void;
}) {
  const [date, setDate] = useState(() => today().toString());
  const [code, setCode] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [result, setResult] = useState("zde se zobrazí výsledek zpracování...");
  const [showAccount, setShowAccount] = useState(false);
  const codeInput = useRef<HTMLInputElement>(null);
  const param = { id: String(recordId) };

  // Data: the record's account; one mutation for every change of it.
  const billing = useQuery({
    queryKey: ["rt", "billing", recordId],
    queryFn: async () => call(api.rt.records[":id"].billing.$get({ param })),
  });
  const change = useMutation({
    mutationFn: async (input: Change) => {
      switch (input.kind) {
        case "add": {
          return call(
            api.rt.records[":id"].billing.$post({
              param,
              json: {
                codes: [...input.codes],
                date: input.date,
                quantity: input.quantity,
              },
            }),
          );
        }
        case "quantity": {
          return call(
            api.rt["billing-items"][":id"].$put({
              param: { id: String(input.itemId) },
              json: { quantity: input.quantity },
            }),
          );
        }
        case "delete": {
          return call(
            api.rt["billing-items"][":id"].$delete({
              param: { id: String(input.itemId) },
            }),
          );
        }
        case "bill": {
          return call(api.rt.records[":id"].bill.$post({ param }));
        }
      }
    },
    onSettled: async () => queryClient.invalidateQueries({ queryKey: ["rt"] }),
  });

  const record = billing.data?.record ?? null;
  const items = billing.data?.items ?? [];
  const selected = items.find((item) => item.id === selectedId) ?? null;
  const billed = record?.billed === true;
  const title = record === null ? "" : recordForms[record.kind].title;
  const points = items.reduce(
    (sum, item) =>
      sum + (billingCodes.get(item.code)?.points ?? 0) * item.quantity,
    0,
  );

  function add(codes: readonly string[], label: string) {
    change.mutate(
      { kind: "add", codes, date, quantity: Number(quantity) },
      { onSuccess: () => setResult(`Zpracováno: ${label}`) },
    );
  }
  // The +1 / -1 / × and Seznamy buttons are plain buttons, so they go through fault injection here.
  const step = useFaultedAction("mnozstvi", (delta: number) => {
    if (selected !== null && selected.quantity + delta > 0) {
      change.mutate({
        kind: "quantity",
        itemId: selected.id,
        quantity: selected.quantity + delta,
      });
    }
  });
  const removeItem = useFaultedAction("smazat-polozku", () => {
    if (selected !== null) {
      change.mutate({ kind: "delete", itemId: selected.id });
    }
  });
  const addPackage = useFaultedAction(
    "seznam",
    (codes: readonly string[], name: string) => add(codes, name),
  );

  return (
    <Modal
      title={`Položky účtování | RT - ${title} | ${displayDate(record?.createdAt ?? null)}`}
      onClose={onClose}
      className="rt-billing"
    >
      <div className="rt-billing__body">
        <Tabs
          label="Účtování"
          value="uctovani"
          onChange={() => undefined}
          tabs={[
            { id: "uctovani", label: "Účtování" },
            { id: "zurnal", label: "Žurnál" },
          ]}
        />
        <div className="rt-billing__entry">
          <Tabs
            label="Druh položky"
            value="vykony"
            onChange={() => undefined}
            tabs={[
              { id: "vykony", label: "Výkony" },
              { id: "leky", label: "Léky" },
              { id: "szm", label: "SZM" },
              { id: "ivlp", label: "IVLP" },
            ]}
          />
          <label>
            Datum
            <input
              type="date"
              value={date}
              disabled={billed}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label>
            Kód
            <input
              ref={codeInput}
              value={code}
              disabled={billed}
              onChange={(event) => setCode(event.target.value.trim())}
            />
          </label>
          <label>
            #
            <input
              type="number"
              min={1}
              value={quantity}
              disabled={billed}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </label>
          <ActionButton
            id="zpracuj"
            label="Zpracuj"
            tone="state"
            disabled={billed || code === "" || change.isPending}
            onClick={() => add([code], `výkon ${code}`)}
          />
          <ActionButton
            id="reset"
            label="Reset"
            tone="red"
            disabled={billed}
            onClick={() => {
              setCode("");
              setQuantity("1");
            }}
          />
          <div className="rt-billing__account">
            Na účet
            <input value="Základní" readOnly />
          </div>
        </div>
        <div className="rt-billing__result" aria-live="polite">
          {billed ? "Účet byl vyúčtován a odeslán pojišťovně." : result}
        </div>
        <div className="rt-billing__items">
          <DataGrid
            label="Položky účtu"
            rows={items}
            selectedId={selectedId}
            onSelect={(item) => setSelectedId(item.id)}
            columns={[
              {
                id: "ucet",
                header: "Účet",
                width: 70,
                render: () => "Základní",
              },
              {
                id: "datum",
                header: "Datum",
                width: 100,
                render: (item) => displayDate(item.date),
                text: (item) => item.date,
              },
              {
                id: "kod",
                header: "Kód",
                width: 80,
                render: (item) => item.code,
                text: (item) => item.code,
              },
              {
                id: "mnozstvi",
                header: "Množství",
                width: 70,
                render: (item) => item.quantity,
              },
              { id: "zuhr", header: "Z.Úhr", width: 50, render: () => "" },
              { id: "dph", header: "% DPH", width: 55, render: () => "" },
              { id: "doklad", header: "Doklad", width: 60, render: () => "" },
              {
                id: "popis",
                header: "Popis",
                width: 300,
                render: (item) =>
                  `výkon ${billingCodes.get(item.code)?.name ?? ""}`,
              },
            ]}
          />
          <div className="rt-billing__steps">
            <button
              type="button"
              className="rt-billing__plus"
              disabled={billed || selected === null}
              onClick={() => step(1)}
            >
              +1
            </button>
            <button
              type="button"
              className="rt-billing__minus"
              disabled={billed || selected === null}
              onClick={() => step(-1)}
            >
              -1
            </button>
            <button
              type="button"
              className="rt-billing__minus rt-billing__delete"
              aria-label="Smazat položku"
              disabled={billed || selected === null}
              onClick={removeItem}
            >
              ×
            </button>
          </div>
          <div className="rt-billing__lists">
            <div className="rt-billing__lists-title">Seznamy</div>
            <div className="rt-billing__lists-head">Popis</div>
            {billingPackages.map(({ name, codes }) => (
              <button
                type="button"
                key={name}
                disabled={billed}
                onClick={() => addPackage(codes, name)}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="rt-billing__panel">
        <ActionButton id="smlouva" label="Smlouva" tone="lavender" disabled />
        <ActionButton
          id="novy-vykon"
          label="Nový výkon"
          tone="green"
          disabled={billed}
          onClick={() => codeInput.current?.focus()}
        />
        {[
          { id: "novy-lek", label: "Nový lék" },
          { id: "novy-szm", label: "Nový SZM" },
          { id: "novy-ivlp", label: "Nový IVLP" },
          { id: "zulp-hromadne", label: "ZULP hromadně" },
        ].map(({ id, label }) => (
          <ActionButton key={id} id={id} label={label} tone="green" disabled />
        ))}
        <ActionButton
          id="vyuctovat"
          label="Vyúčtovat"
          tone="lavender"
          disabled={billed || change.isPending}
          onClick={() => change.mutate({ kind: "bill" })}
        />
        <ActionButton
          id="zobraz-ucet"
          label="Zobraz účet"
          tone="lavender"
          onClick={() => setShowAccount(true)}
        />
        <ActionButton
          id="zobraz-d-ucet"
          label="Zobraz D. účet"
          tone="lavender"
          disabled
        />
        <ActionButton
          id="zobraz-fakturu"
          label="Zobraz fakturu"
          tone="lavender"
          disabled
        />
        <ActionButton
          id="zavrit"
          label="Zavřít"
          icon="close"
          tone="red"
          onClick={onClose}
        />
      </div>

      {showAccount ? (
        <Modal
          title={`Účet | ${series.patient.surname} ${series.patient.firstName} | série ${String(series.number)}`}
          onClose={() => setShowAccount(false)}
          className="modal--small"
        >
          <div className="rt-billing__statement">
            <p>
              Účet: <b>Základní</b>, stav:{" "}
              <b>{billed ? "vyúčtován (odeslán pojišťovně)" : "otevřený"}</b>
            </p>
            <table>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.code}</td>
                    <td>{billingCodes.get(item.code)?.name}</td>
                    <td>{item.quantity}×</td>
                    <td>
                      {(billingCodes.get(item.code)?.points ?? 0) *
                        item.quantity}{" "}
                      b.
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              Celkem: <b>{points} bodů</b>
            </p>
          </div>
        </Modal>
      ) : null}
    </Modal>
  );
}
