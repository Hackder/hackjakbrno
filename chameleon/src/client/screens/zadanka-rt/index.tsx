import { useMutation } from "@tanstack/react-query";
import { type ComponentProps, useState } from "react";

import { now, today } from "../../../shared/clock.ts";
import {
  OWN_ICP,
  requesters,
  requestSections,
  type RtData,
} from "../../../shared/api/radiotherapy.ts";
import { api, call, queryClient } from "../../api.ts";
import { ActionButton } from "../../kit/ActionPanel.tsx";
import { Modal } from "../../kit/Modal.tsx";
import { Icon } from "../../shell/icons.tsx";
import { useSession, useShell, useWindow } from "../../shell/state.tsx";
import { RtFields } from "../radioterapie/rt.tsx";
import "./zadanka-rt.css";

const alertIcon = "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 7v6M12 16v.5";
const saveIcon = "M5 3h12l3 3v15H4V3zM8 3v6h8V3M8 21v-7h8v7";
const devicesIcon = "M4 20h10M6 20l3-9 5 3M9 11l2-6 4 2M15 7l4 2-2 4";
const clipIcon = "M8 12l6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l7-7";
const pagesIcon = "M4 6h12M4 10h12M4 14h12M4 18h8M20 6v12M18 16l2 2 2-2";

/** Panel buttons without a function in the mock (disabled ones are greyed out in Chameleon too). */
const inertButtons: readonly ComponentProps<typeof ActionButton>[] = [
  {
    id: "ulozit",
    label: "Uložit",
    icon: saveIcon,
    tone: "lavender",
    disabled: true,
  },
  { id: "pristroje", label: "Přístroje", icon: devicesIcon, tone: "olive" },
  { id: "studie", label: "Studie", tone: "lavender", disabled: true },
  { id: "dodatky", label: "Dodatky", tone: "lavender", disabled: true },
  { id: "prilohy", label: "Přílohy", icon: clipIcon, tone: "olive" },
  { id: "uctovani", label: "Účtování", icon: "bill", tone: "yellow" },
  { id: "predat", label: "Předat", tone: "lavender", disabled: true },
  {
    id: "ok-objednat",
    label: "OK+Objednat",
    icon: "checks",
    tone: "green",
    disabled: true,
  },
  {
    id: "ok-odeslat",
    label: "OK+Odeslat",
    icon: "checks",
    tone: "green",
    disabled: true,
  },
];

/** Nová žádanka RT (04 Ambulance → Nová žádanka → Radioterapie (002)): OK saves and sends it to the RT ambulance. */
export function Screen() {
  const shell = useShell();
  const { window } = useWindow();
  const session = useSession();
  const [data, setData] = useState<RtData>(() => ({
    icp: OWN_ICP,
    odbornost: "radiační onkologie",
    datum: today().toString(),
    cas: now().toPlainTime().toString().slice(0, 5),
    oddeleni: session?.department?.code ?? "",
    kontrola: "NE",
    dg: "C509",
  }));
  const [picking, setPicking] = useState(false);
  const [sections] = useState(() => new Map<string, HTMLElement>());
  const patientId = window.patientId ?? 0;

  const save = useMutation({
    mutationFn: async () =>
      call(
        api.patients[":id"]["rt-requests"].$post({
          param: { id: String(patientId) },
          json: { data },
        }),
      ),
    onSuccess: leave,
    onSettled: async () => queryClient.invalidateQueries({ queryKey: ["rt"] }),
  });
  function leave() {
    shell.openScreen("kompletni-dokumentace", patientId);
  }
  function jump(title: string) {
    sections.get(title)?.scrollIntoView({ block: "start" });
  }

  return (
    <div className="zadanka-rt">
      <form
        className="zadanka-rt__form"
        aria-label="Žádanka radioterapie"
        onSubmit={(event) => event.preventDefault()}
      >
        <RtFields
          sections={requestSections}
          data={data}
          onChange={(key, value) => setData({ ...data, [key]: value })}
          pickers={{ icp: () => setPicking(true), kdo: () => setPicking(true) }}
          sectionRefs={sections}
        />
      </form>
      <div className="zadanka-rt__status">
        {data.cas} Zaměstnanec odběratele, F3-vlastní tab., F4-cizí tab.,
        F3,F4-volba tabulkou
      </div>
      <aside className="zadanka-rt__panel" aria-label="Žádanka">
        <button
          type="button"
          className="zadanka-rt__jump zadanka-rt__jump--big"
          onClick={() => jump("Žádost")}
        >
          <Icon name={alertIcon} size={30} /> Žádost
        </button>
        <button
          type="button"
          className="zadanka-rt__jump"
          onClick={() => jump("Klasifikace ICD-O-3")}
        >
          <Icon name={alertIcon} size={22} /> Klasifikace
        </button>
        <div className="zadanka-rt__buttons">
          {inertButtons.map((button) => (
            <ActionButton key={button.id} {...button} />
          ))}
          <div className="zadanka-rt__ok">
            <ActionButton
              id="ok"
              label="OK"
              icon="check"
              tone="green"
              disabled={save.isPending}
              onClick={() => save.mutate()}
            />
          </div>
          <ActionButton
            id="zrusit"
            label="Zrušit"
            icon="closeCircle"
            tone="red"
            onClick={leave}
          />
          <div className="action-gap" />
          <ActionButton
            id="strankovani"
            label="Stránkování"
            icon={pagesIcon}
            tone="lavender"
          />
        </div>
      </aside>

      {picking ? (
        <Modal
          title="Výběr žadatele"
          onClose={() => setPicking(false)}
          className="modal--small"
        >
          <ul className="zadanka-rt__requesters">
            {requesters.map((requester) => (
              <li key={requester.icp}>
                <button
                  type="button"
                  onClick={() => {
                    setData({ ...data, ...requester });
                    setPicking(false);
                  }}
                >
                  {requester.icp} — {requester.kdo} ({requester.odbornost})
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      ) : null}
    </div>
  );
}
