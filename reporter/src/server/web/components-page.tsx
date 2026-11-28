import type { PropsWithChildren } from "hono/jsx";
import type { Account } from "../state.ts";
import { Avatar, Badge } from "./components/badge.tsx";
import {
  Button,
  Select,
  ChoiceField,
  SwitchField,
  TextArea,
  TextField,
} from "./components/form.tsx";
import { Icon } from "./components/icon.tsx";
import {
  EmptyState,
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
import { SEGMENT, Segmented } from "./components/segmented.tsx";
import { Shares } from "./components/shares.tsx";
import { Thumbnails } from "./components/thumbnails.tsx";
import { Tree, TreeBranch, TreeLeaf } from "./components/tree.tsx";
import { LivePage, RoleBadge } from "./layout.tsx";
import { busy } from "./post.ts";

// /components, in development only: every shared component in its variants
// and states, rendered by the real components, as the reference to build
// pages from. Not linked anywhere; its buttons do nothing.

const NOTHING = "void 0";

function Row({ label, children }: PropsWithChildren<{ label: string }>) {
  return (
    <>
      <p class="text-fg-3 text-xs sm:pt-2">{label}</p>
      <div class="flex min-w-0 flex-wrap items-start gap-2">{children}</div>
    </>
  );
}

export function ComponentsPage({ account }: { account: Account | null }) {
  const demo = busy("components-demo");
  // Busy for good, to show the spinner.
  const working = { ...demo, aria: "'true'" };
  return (
    <LivePage account={account} nav="reports">
      <PageHeader
        title="Komponenty"
        description="Sdílené komponenty portálu, jen ve vývoji. Tlačítka nic nedělají."
      >
        <Button label="Akce stránky" variant="secondary" />
      </PageHeader>
      <div class="flex flex-col gap-10">
        <Section title="Ovládání" description="Tlačítka, štítky, přepínače.">
          <Panel class="grid gap-x-8 gap-y-5 p-5 sm:grid-cols-[8rem_minmax(0,1fr)]">
            <Row label="Tlačítka">
              <Button label="Uložit" variant="primary" />
              <Button label="Otestovat" variant="secondary" />
              <Button label="Smazat" variant="danger" />
              <Button label="Zrušit" variant="ghost" />
              <Button label="Odebrat klíč" variant="ghost-danger" />
              <Button label="Neaktivní" variant="primary" disabled />
            </Row>
            <Row label="S ikonou">
              <Button label="Přidat" icon="user-plus" variant="primary" />
              <Button label="Přehrát" icon="play" variant="secondary" />
              <Button
                label="Další"
                trailingIcon="caret-right"
                variant="secondary"
              />
            </Row>
            <Row label="Malá">
              <Button label="Použít" variant="primary" size="sm" />
              <Button
                label="Předchozí"
                icon="caret-left"
                variant="secondary"
                size="sm"
              />
              <Button
                label="Další"
                trailingIcon="caret-right"
                variant="secondary"
                size="sm"
              />
              <Button label="Upravit" variant="ghost" size="sm" />
              <Button label="Smazat" variant="ghost-danger" size="sm" />
            </Row>
            <Row label="Pracuje">
              <Button label="Ukládám" variant="primary" busy={working} />
              <Button
                label="Otestovat"
                icon="play"
                variant="secondary"
                busy={working}
              />
            </Row>
            <Row label="Štítky">
              <Badge variant="neutral">Prohlížející</Badge>
              <Badge variant="accent">Administrátor</Badge>
              <Badge variant="ok">Toto zařízení</Badge>
              <Badge variant="warn" icon="wifi-x">
                1
              </Badge>
              <Badge variant="danger" icon="bug">
                2
              </Badge>
              <Badge variant="neutral" icon="play">
                1:30
              </Badge>
              <RoleBadge accountRole="admin" />
            </Row>
            <Row label="Návrh">
              <Badge variant="outline" icon="sparkle">
                Vysoká · návrh
              </Badge>
              <Badge variant="outline" icon="hourglass">
                Posuzuje se
              </Badge>
              <Badge variant="neutral" icon="check">
                Střední
              </Badge>
            </Row>
            <Row label="Podíly">
              <div class="w-full max-w-sm sm:pt-2">
                <Shares
                  label="Ukázka podílů"
                  shares={[
                    { label: "Kritická", share: 0.08 },
                    { label: "Vysoká", share: 0.62, strong: true },
                    { label: "Střední", share: 0.25 },
                    { label: "Nízká", share: 0.05 },
                  ]}
                />
              </div>
            </Row>
            <Row label="Segmenty">
              <Segmented label="Ukázka">
                <a href="/components" class={SEGMENT}>
                  Dnes
                </a>
                <a href="/components" aria-current="page" class={SEGMENT}>
                  7 dní
                </a>
                <a href="/components" class={SEGMENT}>
                  30 dní
                </a>
              </Segmented>
            </Row>
            <Row label="Osoby">
              <Avatar name="MUDr. Petr Křápek" self />
              <Avatar name="Lucie Horáková" self={false} />
            </Row>
            <Row label="Potvrzení">
              <Confirm
                id="demo-confirm"
                label="Odhlásit"
                title="Odhlásit Firefox na macOS?"
                description="Na tomto zařízení se bude třeba znovu přihlásit."
                confirmLabel="Odhlásit"
                busy={demo}
                action={NOTHING}
              />
              <Confirm
                id="demo-confirm-danger"
                label="Smazat"
                variant="ghost-danger"
                title="Smazat uživatele?"
                description="Odhlásí se ze všech zařízení."
                confirmLabel="Smazat"
                busy={demo}
                action={NOTHING}
              />
            </Row>
            <Row label="Dialog">
              <Button
                label="Otevřít dialog"
                variant="secondary"
                popover={{ id: "demo-dialog" }}
              />
              <Dialog id="demo-dialog" title="Upravit uživatele">
                <div class="flex flex-col gap-4 px-5 py-4">
                  <TextField label="Jméno" name="demo-name" value="Jana" />
                </div>
                <PanelFooter>
                  <Button label="Uložit" variant="primary" class="ml-auto" />
                </PanelFooter>
              </Dialog>
            </Row>
          </Panel>
        </Section>

        <Section title="Pole">
          <Panel class="grid items-start gap-4 p-5 sm:grid-cols-2">
            <TextField
              label="Model"
              name="demo-model"
              value=""
              placeholder="např. qwen3-32b-instruct"
              hint="Nápověda pod polem."
            />
            <TextField
              label="Adresa API"
              name="demo-url"
              value="htps://llm"
              error="Zadejte adresu začínající http:// nebo https://."
            />
            <Select
              label="Role"
              name="demo-role"
              value="viewer"
              options={[
                ["viewer", "Prohlížející"],
                ["admin", "Administrátor s delším názvem role"],
              ]}
            />
            <Select
              label="Chybná volba"
              name="demo-role-2"
              value="viewer"
              options={[["viewer", "Prohlížející"]]}
              error="Svou vlastní roli změnit nemůžete."
            />
            <div class="flex flex-col gap-4 sm:col-span-2">
              <SwitchField
                label="Google (Chrome)"
                name="demo-on"
                checked
                hint="Přepínač na řádku: popis vlevo, přepínač vpravo."
              />
              <SwitchField label="Vypnuto" name="demo-off" checked={false} />
              <SwitchField
                label="Přepínač s vlastními poli"
                name="demo-switch-fields"
                checked
                hint="Jeho pole jsou pod řádkem, jen když je zapnutý."
              >
                <TextField
                  label="Adresa"
                  name="demo-switch-url"
                  value="http://127.0.0.1:8178/inference"
                />
              </SwitchField>
              <ChoiceField
                label="Volba"
                name="demo-choice"
                value="a"
                hint="Jedna z možností; pod ní jen pole zvolené."
                options={[
                  {
                    value: "a",
                    label: "Složka",
                    content: (
                      <TextField label="Složka" name="demo-choice-a" value="" />
                    ),
                  },
                  {
                    value: "b",
                    label: "S3",
                    content: (
                      <TextField
                        label="Bucket"
                        name="demo-choice-b"
                        value="reporter"
                      />
                    ),
                    idle: (
                      <p class="text-fg-2 text-xs">
                        Nezvolená možnost s uloženými údaji.
                      </p>
                    ),
                  },
                ]}
              />
            </div>
            <SecretField
              id="demo-secret-saved"
              label="Heslo (uložené)"
              name="demo-secret-saved"
              saved="rter"
              hint="Zapisovatelné tajemství."
              clear={{
                busy: busy("demo-clear"),
                action: NOTHING,
                description: "Spojení, které ho vyžaduje, přestane fungovat.",
              }}
            />
            <SecretField
              id="demo-secret-empty"
              label="API klíč (nic)"
              name="demo-secret-empty"
              saved={null}
              hint="Místní modely ho často nepotřebují."
            />
            <div class="sm:col-span-2">
              <TextArea
                label="Prompt"
                name="demo-prompt"
                hint="Systémový prompt modelu."
                rows={3}
                value="Urči závažnost…"
                edited
              />
            </div>
          </Panel>
        </Section>

        <Section
          title="Skupiny v panelu"
          description="Části jednoho systému: tenká čára a malý nadpis, jedno Uložit."
        >
          <Panel>
            <div>
              <PanelGroup title="Připojení">
                <div class="grid items-start gap-4 sm:grid-cols-2">
                  <TextField
                    label="Adresa REST API"
                    name="demo-group-url"
                    value="http://127.0.0.1:5191/AlvaoRestApi/v1"
                  />
                  <TextField
                    label="Uživatel"
                    name="demo-group-user"
                    value="reporter"
                  />
                </div>
              </PanelGroup>
              <PanelGroup title="Odesílání">
                <TextField
                  label="Opakování po výpadku (min)"
                  name="demo-group-retry"
                  type="number"
                  value="5"
                />
              </PanelGroup>
            </div>
            <PanelFooter>
              <Button label="Uložit" variant="primary" class="ml-auto" />
            </PanelFooter>
          </Panel>
        </Section>

        <Section
          title="Seznam"
          description="Řádky v panelu, nadpisy skupin, patička."
          actions={<Button label="Akce sekce" variant="secondary" size="sm" />}
        >
          <List
            footer={
              <>
                <span class="text-fg-2 text-xs">1–2 z 2</span>
                <Button
                  label="Další"
                  trailingIcon="caret-right"
                  variant="secondary"
                  size="sm"
                  class="ml-auto"
                  disabled
                />
              </>
            }
          >
            <ListHeading>Dnes</ListHeading>
            <ListRow
              href="/components"
              title="Řádek, který je odkazem"
              aside="16:46"
              meta={
                <>
                  <span>Chemoterapie</span>
                  <span>nis-a.mou.cz</span>
                </>
              }
              tags={
                <>
                  <Badge variant="neutral" icon="play">
                    0:42
                  </Badge>
                  <Badge variant="warn" icon="clock">
                    Čeká na odeslání
                  </Badge>
                </>
              }
            />
            <ListRow
              leading={
                <Icon icon="desktop" class="text-fg-3 text-xl" aria-hidden />
              }
              title="Řádek s tlačítkem"
              meta={<span>před 5 min</span>}
              trailing={<Button label="Odhlásit" variant="ghost" size="sm" />}
            />
          </List>
        </Section>

        <Section
          title="Strom"
          description="Rozbalovací skupiny s počtem a listy, které jsou odkazy."
        >
          <Tree>
            <TreeBranch label="SONIS" count={2} open toggle="">
              <TreeBranch label="Lékař" count={1} open={false} toggle="" />
              <TreeLeaf
                href="/components"
                leading={
                  <Icon
                    icon="file-pdf"
                    class="text-fg-3 text-base"
                    aria-hidden
                  />
                }
                title="Chameleon – základní ovládání"
                meta={<span>PDF, 12 str., 1,2 MB</span>}
              />
            </TreeBranch>
          </Tree>
        </Section>

        <Section
          title="Náhledy obrázků"
          description="Mřížka náhledů; klik otevře obrázek celý."
        >
          <Panel class="p-5">
            <Thumbnails
              images={[
                { src: "/static/favicon.svg", name: "tiskova-chyba.png" },
                {
                  src: "/favicon.ico",
                  name: "dialog-s-velmi-dlouhym-nazvem-souboru.png",
                },
              ]}
            />
          </Panel>
        </Section>

        <Section title="Prázdný stav">
          <EmptyState icon="tray" title="V tomto rozsahu nic nepřišlo">
            Zkuste delší časový rozsah nebo vypněte „Jen s chybami“.
          </EmptyState>
        </Section>
      </div>
    </LivePage>
  );
}
