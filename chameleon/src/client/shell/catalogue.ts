import { type IconName } from "./icons.tsx";

/**
 * Every screen of the app: title (shown in the title bar, window list and the
 * big grey header), scope and nav icon. `patient` screens open inside a
 * patient card ("Karta …") and appear in its right-hand module navigation;
 * `global` screens open as their own window. Components live in
 * screens/registry.ts, one folder per screen.
 */
export const screenCatalogue = {
  cekarna: { title: "Čekárna", scope: "global", icon: "monitor" },
  objednavani: { title: "Objednávání", scope: "global", icon: "monitor" },
  kartoteka: { title: "Kartotéka", scope: "global", icon: "monitor" },
  hospitalizace: {
    title: "Přehled hospitalizací",
    scope: "global",
    icon: "monitor",
  },
  radioterapie: {
    title: "Radioterapie a požadavky",
    scope: "global",
    icon: "monitor",
  },
  "karta-radioterapie": {
    title: "Karta radioterapie",
    scope: "global",
    icon: "monitor",
  },
  konfigurace: { title: "Konfigurace", scope: "global", icon: "monitor" },
  seznamy: { title: "Seznamy a číselníky", scope: "global", icon: "monitor" },
  prehledy: { title: "Přehledy", scope: "global", icon: "monitor" },
  "kompletni-dokumentace": {
    title: "Kompletní dokumentace",
    scope: "patient",
    icon: "list",
  },
  "zadanka-rt": {
    title: "Nová žádanka RT žádanka",
    scope: "patient",
    icon: "split",
  },
  "nova-udalost-ambulance": {
    title: "Nová událost Ambulance",
    scope: "patient",
    icon: "split",
  },
  "laboratorni-vysledky": {
    title: "Laboratorní výsledky",
    scope: "patient",
    icon: "list",
  },
  anamneza: { title: "Anamnéza - přehled", scope: "patient", icon: "monitor" },
  chemoterapie: { title: "Chemoterapie", scope: "patient", icon: "drop" },
  "chemo-plan": {
    title: "Nová instrukce Chemo/nechemo - plán",
    scope: "patient",
    icon: "drop",
  },
  identifikace: { title: "Identifikace", scope: "patient", icon: "monitor" },
  "list-o-prohlidce-zemreleho": {
    title: "List o prohlídce zemřelého",
    scope: "patient",
    icon: "monitor",
  },
  "medikacni-karta": {
    title: "Medikační karta B",
    scope: "patient",
    icon: "monitor",
  },
  novoropis: { title: "Novoropis", scope: "patient", icon: "monitor" },
  objednavky: { title: "Objednávky", scope: "patient", icon: "monitor" },
  odbery: { title: "Odběry", scope: "patient", icon: "monitor" },
  operace: { title: "Operace", scope: "patient", icon: "monitor" },
  "osetrovatelska-dokumentace": {
    title: "Ošetřovatelská dokumentace",
    scope: "patient",
    icon: "monitor",
  },
  podani: { title: "Podání", scope: "patient", icon: "monitor" },
} as const satisfies Record<
  string,
  { title: string; scope: "global" | "patient"; icon: IconName }
>;

export type ScreenId = keyof typeof screenCatalogue;

/** Patient-card navigation always offers these (plus whatever the card opened). */
export const patientNavScreens: readonly ScreenId[] = [
  "kompletni-dokumentace",
  "anamneza",
  "cekarna",
  "chemoterapie",
  "identifikace",
  "laboratorni-vysledky",
  "list-o-prohlidce-zemreleho",
  "medikacni-karta",
  "novoropis",
  "objednavani",
  "objednavky",
  "odbery",
  "operace",
  "osetrovatelska-dokumentace",
  "podani",
];

export type MenuItem =
  | { label: string; screen: ScreenId }
  | { label: string; command: "pick-patient" | "close-window" }
  | { label: string; items: readonly MenuItem[] }
  /** Not built in the mock: shown, but disabled. */
  | { label: string };

/** "Nová žádanka" submenus that the mock does not build. */
function inert(...labels: string[]): MenuItem[] {
  return labels.map((label) => ({ label }));
}

/** The green top menu bar; each entry opens a dropdown, items with `items` open a submenu. */
export const topMenu: readonly { label: string; items: readonly MenuItem[] }[] =
  [
    {
      label: "Funkce modulu",
      items: [{ label: "Zavřít okno", command: "close-window" }],
    },
    {
      label: "01 Moduly",
      items: [
        { label: "Čekárna", screen: "cekarna" },
        { label: "Objednávání", screen: "objednavani" },
        { label: "Kartotéka", screen: "kartoteka" },
        { label: "Přehled hospitalizací", screen: "hospitalizace" },
        { label: "Radioterapie a požadavky", screen: "radioterapie" },
      ],
    },
    {
      label: "02 Pacient",
      items: [
        { label: "Výběr pacienta…", command: "pick-patient" },
        { label: "Identifikace", screen: "identifikace" },
        { label: "Kompletní dokumentace", screen: "kompletni-dokumentace" },
        { label: "Anamnéza - přehled", screen: "anamneza" },
        { label: "Laboratorní výsledky", screen: "laboratorni-vysledky" },
      ],
    },
    {
      label: "03 Funkce",
      items: [
        { label: "Chemoterapie", screen: "chemoterapie" },
        { label: "Medikační karta B", screen: "medikacni-karta" },
        { label: "Odběry", screen: "odbery" },
        { label: "Objednávky", screen: "objednavky" },
        { label: "Podání", screen: "podani" },
        { label: "Přehledy účtovaných událostí", screen: "prehledy" },
      ],
    },
    {
      label: "04 Ambulance",
      items: [
        {
          label: "Nová žádanka",
          items: [
            { label: "Laboratoř", items: inert("Biochemie", "Hematologie") },
            {
              label: "Nukleární medicína",
              items: inert("Scintigrafie", "PET/CT"),
            },
            { label: "Transfuze", items: inert("Krevní přípravky") },
            ...inert("Bio banka (024)", "Bioptická (1004)", "Genetická (1002)"),
            { label: "Radioterapie (002)", screen: "zadanka-rt" },
            { label: "Patologie", items: inert("Histologie", "Cytologie") },
            { label: "Radiologie", items: inert("CT", "MR", "RTG", "UZ") },
            {
              label: "Žádanka-Indikační komise",
              items: inert("Indikační komise"),
            },
          ],
        },
        { label: "Čekárna", screen: "cekarna" },
        { label: "Kartotéka", screen: "kartoteka" },
        {
          label: "Nová instrukce",
          items: [{ label: "Chemo/nechemo - plán", screen: "chemo-plan" }],
        },
        {
          label: "Nová událost",
          items: [
            { label: "Ambulance", screen: "nova-udalost-ambulance" },
            { label: "Ambulantní zpráva RT", screen: "nova-udalost-ambulance" },
            { label: "Kompletní dokumentace", screen: "kompletni-dokumentace" },
          ],
        },
        { label: "Poukazy", items: inert("Poukaz na vyšetření", "Poukaz K") },
      ],
    },
    {
      label: "05 Hospitalizace",
      items: [
        { label: "Přehled hospitalizací", screen: "hospitalizace" },
        {
          label: "Ošetřovatelská dokumentace",
          screen: "osetrovatelska-dokumentace",
        },
        { label: "Operace", screen: "operace" },
      ],
    },
    {
      label: "06 Radioterapie",
      items: [
        { label: "Radioterapie a požadavky", screen: "radioterapie" },
        { label: "Karta radioterapie", screen: "karta-radioterapie" },
      ],
    },
    {
      label: "08 Konfigurace",
      items: [{ label: "Konfigurace", screen: "konfigurace" }],
    },
    {
      label: "10 Seznamy",
      items: [{ label: "Seznamy a číselníky", screen: "seznamy" }],
    },
    {
      label: "11 Program",
      items: [
        { label: "Konfigurace", screen: "konfigurace" },
        { label: "Zavřít okno", command: "close-window" },
      ],
    },
    {
      label: "12 Objednávání",
      items: [{ label: "Objednávání", screen: "objednavani" }],
    },
    { label: "Přehledy", items: [{ label: "Přehledy", screen: "prehledy" }] },
    {
      label: "xxxx",
      items: [
        {
          label: "List o prohlídce zemřelého",
          screen: "list-o-prohlidce-zemreleho",
        },
        { label: "Novoropis", screen: "novoropis" },
      ],
    },
  ];
