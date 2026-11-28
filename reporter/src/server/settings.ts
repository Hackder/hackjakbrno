import assert from "node:assert/strict";
import { z } from "zod/v4";
import { jsonParse } from "../shared/std.ts";
import { exhaustiveCheck } from "./utils.ts";
import { HINT_PROMPT, PRIORITY_PROMPT, TITLE_PROMPT } from "./prompts.ts";

// Every operational setting of the server, declared once: the system it
// configures (one card of Nastavení), its group there, label, hint, kind
// and default. The settings page, its forms' validation and the typed
// reader (`settings()` in state.ts, by system and field) are derived from
// these; the database stores only what differs from the default (table
// `settings`, key `system.field`, JSON value), so a field's name is unique
// within its system. What cannot live in
// the database (port, database, login hash) stays in env.ts.

interface FieldBase {
  label: string;
  hint: string;
  /** In a group led by a choice: the option this field belongs to. */
  option?: string;
}

/** A string; "" is allowed only when `optional`. */
interface StringField extends FieldBase {
  kind: "text" | "url";
  default: string;
  optional?: boolean;
}

/** Write-only: never shown, only its end; "" in the form keeps it. */
interface SecretField extends FieldBase {
  kind: "secret";
  default: string;
}

/** Long text; saved empty, it is the default again. */
interface ProseField extends FieldBase {
  kind: "prose";
  default: string;
}

interface NumberField extends FieldBase {
  kind: "number";
  default: number;
  min: number;
}

/** Stored in milliseconds, edited as whole `unit`s within min..max. */
interface DurationField extends FieldBase {
  kind: "duration";
  unit: "s" | "min";
  /** Milliseconds. */
  default: number;
  min: number;
  max: number;
}

/** On or off; a checkbox, which the form sends only when it is on. */
interface ToggleField extends FieldBase {
  kind: "toggle";
  default: boolean;
}

/**
 * One of a few exclusive options (value -> label, in order, at most
 * three), each with its own fields (`option`): only the chosen option's
 * are shown and used; the others' stay stored until cleared.
 */
interface ChoiceField extends FieldBase {
  kind: "choice";
  options: Record<string, string>;
  default: string;
}

export type FieldDefinition =
  | ToggleField
  | ChoiceField
  | StringField
  | SecretField
  | ProseField
  | NumberField
  | DurationField;

/**
 * A part of a system's card: a subheading (if any) over its fields. A
 * group may be led by its first field: a toggle, whose other fields show
 * while it is on, or a choice, whose other fields each belong to one of
 * its options.
 */
interface GroupDefinition {
  title?: string;
  fields: Record<string, FieldDefinition>;
}

interface SystemDefinition {
  title: string;
  /** The section link in the side navigation, where the title is too long. */
  navTitle?: string;
  description: string;
  groups: Record<string, GroupDefinition>;
}

export const UNIT_MS = { s: 1000, min: 60_000 };

export const SYSTEMS = {
  // Local by default: the reports stay on the hospital's network
  // (error-categorization.md, D2).
  model: {
    title: "Model závažnosti",
    description:
      "Jazykový model, který posuzuje závažnost příchozích hlášení, přes rozhraní kompatibilní s OpenAI; závažnost může místo něj odhadovat Jev. Otestovat pošle uloženému modelu závažnosti vzorové hlášení a ukáže jeho návrh. Hlášení se uloží vždy hned; model ani ALVAO ho nezdrží.",
    groups: {
      connection: {
        title: "Připojení",
        fields: {
          baseUrl: {
            kind: "url",
            label: "Adresa API",
            hint: "Např. https://api.openai.com/v1 nebo adresa modelu v nemocnici.",
            default: "http://127.0.0.1:11434/v1",
          },
          model: {
            kind: "text",
            label: "Model",
            hint: "Název modelu tak, jak ho zná server.",
            default: "qwen3:8b",
          },
          apiKey: {
            kind: "secret",
            label: "API klíč",
            hint: "Místní modely ho často nepotřebují.",
            default: "",
          },
        },
      },
      // Jev returns calibrated probabilities, which the decision step
      // weighs (triage/jev.ts); the main model keeps the title and hint.
      priority: {
        title: "Odhad závažnosti",
        fields: {
          priorityModel: {
            kind: "choice",
            label: "Model závažnosti",
            hint: "Kdo odhaduje prioritu. Název a nápovědu píše vždy hlavní model výše. Jev (TypeSafe) vrací kalibrované pravděpodobnosti stupňů; hlášení posílá do cloudu TypeSafe.",
            options: { main: "Hlavní model", jev: "Jev (TypeSafe)" },
            default: "main",
          },
          jevUrl: {
            kind: "url",
            label: "Adresa API Jevu",
            option: "jev",
            hint: "Server přidá /systemone.",
            default: "https://api.typesafe.ai/v1",
          },
          jevModel: {
            kind: "text",
            label: "Model",
            option: "jev",
            hint: "jev-latest (nejnovější vydání) nebo pevná verze, např. jev-1.14.0.",
            default: "jev-latest",
          },
          jevKey: {
            kind: "secret",
            label: "API klíč",
            option: "jev",
            hint: "Z konzole TypeSafe (console.typesafe.ai).",
            default: "",
          },
          jevTimeoutMs: {
            kind: "duration",
            unit: "s",
            label: "Časový limit",
            option: "jev",
            hint: "Jak dlouho čekat na odhad Jevu; po něm zůstane priorita na ONIS.",
            default: 10_000,
            min: 1,
            max: 120,
          },
        },
      },
      prompt: {
        title: "Prompt",
        fields: {
          prompt: {
            kind: "prose",
            label: "Prompt pro závažnost",
            hint: "Systémový prompt modelu. Pokyn k odpovědi jedinou číslicí 1–4 (1 = Kritická, 2 = Vysoká, 3 = Střední, 4 = Nízká) přidá server. Jev ho dostane jako zadání otázky, bez pokynu k číslici. Když pole vymažete a uložíte, vrátí se výchozí.",
            default: PRIORITY_PROMPT,
          },
          titlePrompt: {
            kind: "prose",
            label: "Prompt pro název",
            hint: "Systémový prompt, podle kterého model napíše název hlášení. {{NO_DESCRIPTION}} se nahradí značkou, kterou model odpoví na nesmyslný text; nechte ji v textu. Když pole vymažete a uložíte, vrátí se výchozí.",
            default: TITLE_PROMPT,
          },
          hintPrompt: {
            kind: "prose",
            label: "Prompt pro nápovědu",
            hint: "Systémový prompt, podle kterého model radí uživateli při psaní hlášení. Tvar odpovědi (JSON) přidá server. Když pole vymažete a uložíte, vrátí se výchozí.",
            default: HINT_PROMPT,
          },
        },
      },
      triage: {
        title: "Posuzování",
        fields: {
          // A warm local model answers in about 2.5 s and writes the title
          // in under 1 s more, so the ticket is usually created with both;
          // a later suggestion follows as an update, a later title does not.
          graceMs: {
            kind: "duration",
            unit: "s",
            label: "Čekání tiketu na návrh",
            hint: "Jak dlouho nový tiket v ALVAO čeká na návrh priority; pozdější návrh se do tiketu doplní.",
            default: 4000,
            min: 0,
            max: 60,
          },
          // Generous: the first call loads the model into memory.
          timeoutMs: {
            kind: "duration",
            unit: "s",
            label: "Časový limit modelu",
            hint: "Celá odpověď modelu na jedno hlášení; po něm zůstane priorita na ONIS. První volání model teprve načítá.",
            default: 60_000,
            min: 1,
            max: 600,
          },
        },
      },
    },
  },
  // The defaults are the demo's fake ALVAO (alvao/ in the repository).
  alvao: {
    title: "ALVAO",
    description:
      "Service Desk, kde z každého hlášení vznikne tiket. Když ALVAO neodpovídá, hlášení počká na další pokus.",
    groups: {
      connection: {
        title: "Připojení",
        fields: {
          url: {
            kind: "url",
            label: "Adresa REST API",
            hint: "Končí /AlvaoRestApi/v1.",
            default: "http://127.0.0.1:5191/AlvaoRestApi/v1",
          },
          webUrl: {
            kind: "url",
            label: "Adresa webu ALVAO",
            hint: "Pro odkazy „Otevřít v ALVAO“ (adresa/Ticket/číslo). Prázdné: bez odkazů.",
            default: "http://127.0.0.1:5191",
            optional: true,
          },
          user: {
            kind: "text",
            label: "Uživatel",
            hint: "Aplikační účet (HTTP Basic), který tikety zakládá.",
            default: "reporter",
          },
          password: {
            kind: "secret",
            label: "Heslo",
            hint: "Heslo toho účtu.",
            default: "reporter",
          },
          timeoutMs: {
            kind: "duration",
            unit: "s",
            label: "Časový limit volání",
            hint: "Jak dlouho čekat na jednu odpověď ALVAO.",
            default: 10_000,
            min: 1,
            max: 120,
          },
        },
      },
      tickets: {
        title: "Tikety",
        fields: {
          serviceId: {
            kind: "number",
            label: "Služba",
            hint: "Id služby v ALVAO, do které tikety patří.",
            default: 1,
            min: 1,
          },
          // Tickets are filed as the NIS user who sent the report (Hlášení →
          // Uživatel NIS); this one only when ALVAO does not know that user.
          requester: {
            kind: "text",
            label: "Výchozí žadatel",
            hint: "Žadatel tiketu, jen když uživatele NIS z hlášení vyhledávání žadatelů v ALVAO nenajde (nebo ho rozšíření na stránce nepřečetlo). Jméno, které toto vyhledávání najde.",
            default: "Petr Křápek",
          },
          portalUrl: {
            kind: "url",
            label: "Adresa portálu",
            hint: "Adresa tohoto portálu, jak ji otevírá IT; z ní je odkaz na záznam v tiketu.",
            default: "http://127.0.0.1:5190",
          },
        },
      },
      sending: {
        title: "Odesílání",
        fields: {
          retryIntervalMs: {
            kind: "duration",
            unit: "min",
            label: "Opakování po výpadku",
            hint: "Jak často znovu zkusit tikety a priority, které ALVAO nepřijalo, a hlášení, která se nezaindexovala do vyhledávání (podobná hlášení).",
            default: 5 * 60_000,
            min: 1,
            max: 1440,
          },
          // The ticket waits up to the model's grace (Posuzování) before it
          // is filed, so this is that plus ALVAO's answer.
          ticketWaitMs: {
            kind: "duration",
            unit: "s",
            label: "Čekání rozšíření na číslo tiketu",
            hint: "Jak dlouho rozšíření po odeslání hlášení čeká na číslo tiketu z ALVAO; tiket nejdřív čeká na návrh priority (Čekání tiketu na návrh). Nepřijde-li včas, uživatel uvidí číslo hlášení.",
            default: 8000,
            min: 0,
            max: 60,
          },
        },
      },
    },
  },
  dictation: {
    title: "Diktování",
    description:
      "Přepis řeči na text v hlášení (tlačítko Diktovat). Zapnuté oba: uživatel si engine vybere. Vypnuté oba: rozšíření diktování nenabízí.",
    groups: {
      // Google needs nothing of the hospital; Whisper needs whisper-server
      // running, so it is off until the hospital runs one.
      google: {
        fields: {
          google: {
            kind: "toggle",
            label: "Google (Chrome)",
            hint: "Rozpoznávání řeči v Chromu; zvuk zpracují servery Googlu.",
            default: true,
          },
        },
      },
      whisper: {
        fields: {
          whisper: {
            kind: "toggle",
            label: "Whisper",
            hint: "Přepis na vlastním whisper-server (adresa níže); zvuk neopustí nemocnici.",
            default: false,
          },
          whisperUrl: {
            kind: "url",
            label: "Adresa whisper-server",
            hint: "Inference URL whisper.cpp serveru.",
            default: "http://127.0.0.1:8178/inference",
          },
        },
      },
    },
  },
  reports: {
    title: "Hlášení",
    description: "Co rozšíření nabízí v hlášení problému.",
    groups: {
      attachments: {
        fields: {
          attachments: {
            kind: "toggle",
            label: "Přílohy (obrázky)",
            hint: "Uživatel může k hlášení přiložit obrázky (vložit, přetáhnout, vybrat). Vypnuté: server přílohy odmítne.",
            default: true,
          },
        },
      },
      // Where the extension reads the logged-in NIS user; the defaults fit
      // Chameleon's header ("U5092(Superadmin) | A-ONK2 | Exit").
      nisUser: {
        title: "Uživatel NIS",
        fields: {
          nisUserSelector: {
            kind: "text",
            label: "Prvek s uživatelem",
            hint: "CSS selektor prvku stránky NIS, jehož text obsahuje přihlášeného uživatele; tiket v ALVAO se založí na něj. Prázdné nebo nenalezené: hlášení odejde bez uživatele a tiket dostane výchozího žadatele (ALVAO → Tikety).",
            default: ".header__status > span:nth-child(2)",
            optional: true,
          },
          nisUserPattern: {
            kind: "text",
            label: "Výběr z textu",
            hint: "Regulární výraz (JavaScript), který z textu prvku vybere přihlašovací kód uživatele: skupina (?<user>…), jinak první skupina v závorkách, bez skupin celá shoda; volitelná skupina (?<department>…) vybere oddělení. Prázdné: celý text. Neplatný nebo bez shody: bez uživatele.",
            default:
              "^\\s*(?<user>[^\\s(|]+)(?:\\([^)]*\\))?(?:\\s*\\|\\s*(?<department>[^\\s|]+))?",
            optional: true,
          },
        },
      },
      // Where the extension reads the open patient; the defaults fit
      // Chameleon: the header's name ("Bez pacienta" when none) and RČ
      // ("5609210882 | B", "ID | Číslo" when none), and the card number at
      // the end of the active window's name ("Karta Hukill Jesus 61").
      patient: {
        title: "Pacient",
        fields: {
          patientNameSelector: {
            kind: "text",
            label: "Prvek se jménem pacienta",
            hint: "CSS selektor prvku stránky NIS se jménem otevřeného pacienta. U každého údaje pacienta: prázdné, nenalezené nebo bez shody znamená, že hlášení odejde bez něj (např. když není otevřený žádný pacient).",
            default: ".header__name",
            optional: true,
          },
          patientNamePattern: {
            kind: "text",
            label: "Výběr jména z textu",
            hint: "Regulární výraz (JavaScript): první skupina v závorkách, bez skupin celá shoda; prázdné: celý text.",
            default: "^(?!Bez pacienta$).+",
            optional: true,
          },
          patientBirthNumberSelector: {
            kind: "text",
            label: "Prvek s rodným číslem",
            hint: "CSS selektor prvku s rodným číslem otevřeného pacienta.",
            default: ".header__rc",
            optional: true,
          },
          patientBirthNumberPattern: {
            kind: "text",
            label: "Výběr rodného čísla z textu",
            hint: "Regulární výraz jako u jména.",
            default: "^\\d{6}/?\\d{3,4}",
            optional: true,
          },
          patientIdSelector: {
            kind: "text",
            label: "Prvek s ID pacienta",
            hint: "CSS selektor prvku s číslem pacienta v NIS (v Chameleonu číslo karty v názvu aktivního okna).",
            default:
              '.window-list__item[aria-current="true"] .window-list__name',
            optional: true,
          },
          patientIdPattern: {
            kind: "text",
            label: "Výběr ID z textu",
            hint: "Regulární výraz jako u jména.",
            default: "^Karta .+ (\\d+)$",
            optional: true,
          },
        },
      },
      // One choice, not a toggle leading it: a group's choice must lead it.
      hint: {
        title: "Nápověda při hlášení",
        fields: {
          hint: {
            kind: "choice",
            label: "Kdy nabídnout možné řešení",
            hint: "Model podle záznamu, textu a návodů navrhne uživateli možné řešení (model závažnosti výše). Při otevření okna: hledá hned a znovu, když uživatel přestane psát. Po odeslání: ukáže ho až po odeslání hlášení.",
            options: {
              open: "Při otevření okna",
              sent: "Po odeslání",
              off: "Vypnuto",
            },
            default: "open",
          },
        },
      },
    },
  },
  // A local folder by default; S3 where the hospital runs one.
  storage: {
    title: "Úložiště záznamů a příloh",
    navTitle: "Úložiště",
    description:
      "Kam se ukládají záznamy hlášení a přiložené obrázky; databáze drží jen jejich klíče. Přepnutí úložiště existující soubory nepřesune: nejdřív zkopírujte složku do bucketu (klíče jsou v obou stejné, např. aws s3 sync data/objects s3://bucket/prefix), pak přepněte.",
    groups: {
      backend: {
        fields: {
          backend: {
            kind: "choice",
            label: "Kam ukládat",
            hint: "Místní složka, nebo bucket kompatibilní s S3 (AWS, MinIO, Ceph).",
            options: { folder: "Složka na serveru", s3: "S3" },
            default: "folder",
          },
          folder: {
            kind: "text",
            label: "Složka",
            hint: "Cesta ke složce na serveru. Prázdné: složka objects vedle databáze (data/objects).",
            default: "",
            optional: true,
            option: "folder",
          },
          endpoint: {
            kind: "url",
            label: "Adresa S3",
            option: "s3",
            hint: "Např. https://s3.eu-central-1.amazonaws.com nebo http://minio:9000; bucket se připojí do cesty.",
            default: "http://127.0.0.1:9000",
          },
          region: {
            kind: "text",
            label: "Region",
            option: "s3",
            hint: "MinIO a Ceph berou us-east-1.",
            default: "us-east-1",
          },
          bucket: {
            kind: "text",
            label: "Bucket",
            option: "s3",
            hint: "Musí už existovat.",
            default: "reporter",
          },
          prefix: {
            kind: "text",
            label: "Prefix klíčů",
            option: "s3",
            hint: "Volitelná složka v bucketu, např. reporter. Prázdné: kořen bucketu.",
            default: "",
            optional: true,
          },
          accessKeyId: {
            kind: "text",
            label: "Access key ID",
            option: "s3",
            hint: "Účet s právy číst, zapisovat a mazat v bucketu.",
            default: "",
            optional: true,
          },
          secretAccessKey: {
            kind: "secret",
            label: "Secret access key",
            option: "s3",
            hint: "Tajný klíč toho účtu.",
            default: "",
          },
          timeoutMs: {
            kind: "duration",
            unit: "s",
            label: "Časový limit volání",
            option: "s3",
            hint: "Jak dlouho čekat na jednu odpověď S3; déle se hlášení neuloží a rozšíření ho nabídne odeslat znovu.",
            default: 30_000,
            min: 1,
            max: 300,
          },
        },
      },
    },
  },
  // Built in by default: it needs nothing installed (words only until an
  // embeddings endpoint is set). IRIS runs only where someone started it
  // (reporter/iris/).
  search: {
    title: "Vyhledávání",
    description:
      "Podobná hlášení na detailu hlášení a hledání v návodech. Vestavěné vyhledávání běží v databázi portálu: hledá podle slov a s adresou embeddingů i podle významu. InterSystems IRIS hledá ve vlastní databázi podobná hlášení podle významu a návody podle významu i slov. Hlášení se uloží vždy hned; co se nezaindexuje, doplní se později.",
    groups: {
      backend: {
        fields: {
          backend: {
            kind: "choice",
            label: "Kde hledat",
            hint: "Vestavěné nepotřebuje nic dalšího; IRIS musí běžet (reporter/iris/start.sh).",
            options: {
              builtin: "Vestavěné (libSQL)",
              iris: "InterSystems IRIS",
            },
            default: "builtin",
          },
          embeddingsUrl: {
            kind: "url",
            label: "Adresa API embeddingů",
            option: "builtin",
            hint: "Rozhraní kompatibilní s OpenAI (/embeddings), např. http://127.0.0.1:11434/v1 pro Ollamu. Prázdné: jen podle slov.",
            default: "",
            optional: true,
          },
          embeddingsModel: {
            kind: "text",
            label: "Model embeddingů",
            option: "builtin",
            hint: "Vícejazyčný, aby rozuměl češtině. Po změně modelu se vektory všech hlášení spočítají znovu.",
            default: "bge-m3",
          },
          embeddingsKey: {
            kind: "secret",
            label: "API klíč",
            option: "builtin",
            hint: "Místní modely ho často nepotřebují.",
            default: "",
          },
          embeddingsTimeoutMs: {
            kind: "duration",
            unit: "s",
            label: "Časový limit volání",
            option: "builtin",
            hint: "Jak dlouho čekat na embeddingy; déle se hledá jen podle slov a vektory se doplní později.",
            default: 10_000,
            min: 1,
            max: 120,
          },
          irisUrl: {
            kind: "url",
            label: "Adresa IRIS",
            option: "iris",
            hint: "Webový port IRIS, např. http://127.0.0.1:52790.",
            default: "http://127.0.0.1:52790",
          },
          irisUser: {
            kind: "text",
            label: "Uživatel",
            option: "iris",
            hint: "Účet IRIS (HTTP Basic).",
            default: "_SYSTEM",
          },
          irisPassword: {
            kind: "secret",
            label: "Heslo",
            option: "iris",
            hint: "Heslo toho účtu.",
            default: "SYS",
          },
          irisTimeoutMs: {
            kind: "duration",
            unit: "s",
            label: "Časový limit volání",
            option: "iris",
            hint: "Jak dlouho čekat na IRIS; déle se podobná hlášení nezobrazí. První výpočet po startu IRIS model teprve načítá (pár sekund).",
            default: 5000,
            min: 1,
            max: 60,
          },
        },
      },
    },
  },
} as const satisfies Record<string, SystemDefinition>;

export type SystemId = keyof typeof SYSTEMS;

// A system's fields, all groups together: a union of the groups' field
// records, so its keys and each key's definition are taken per member.
type Groups<S extends SystemId> = (typeof SYSTEMS)[S]["groups"];
type GroupFields<S extends SystemId> =
  Groups<S>[keyof Groups<S>] extends infer G
    ? G extends { fields: infer F }
      ? F
      : never
    : never;
type KeysOf<U> = U extends unknown ? keyof U : never;
type FieldAt<U, K extends PropertyKey> =
  U extends Record<K, infer F> ? F : never;
type ValueOf<F> = F extends { kind: "toggle" }
  ? boolean
  : F extends { kind: "number" | "duration" }
    ? number
    : F extends { kind: "choice"; options: infer O }
      ? keyof O & string
      : string;

/** Every setting, by system and field, typed by its kind. */
export type Settings = {
  [S in SystemId]: {
    [K in KeysOf<GroupFields<S>>]: ValueOf<FieldAt<GroupFields<S>, K>>;
  };
};

export type SettingValue = string | number | boolean;

// SAFETY: the keys of SYSTEMS.
export const SYSTEM_IDS = Object.keys(SYSTEMS) as SystemId[];

/** A system's groups as [name, definition] pairs, in declaration order. */
export function groupsOf(system: SystemId): [string, GroupDefinition][] {
  const groups: Record<string, GroupDefinition> = SYSTEMS[system].groups;
  return Object.entries(groups);
}

/** A system's fields as [name, definition] pairs, all groups, in order. */
export function fieldsOf(system: SystemId): [string, FieldDefinition][] {
  return groupsOf(system).flatMap(([, group]) => Object.entries(group.fields));
}

for (const system of SYSTEM_IDS) {
  const names = fieldsOf(system).map(([name]) => name);
  assert.equal(
    new Set(names).size,
    names.length,
    `a field name is unique within system ${system}: it is the stored key`,
  );
  for (const [name, group] of groupsOf(system)) {
    const [lead, ...rest] = Object.values(group.fields);
    const options = lead?.kind === "choice" ? lead.options : {};
    assert(
      Object.keys(options).length <= 3,
      `${system}.${name}: the page shows a choice's fields by position, for up to three options`,
    );
    for (const field of [lead, ...rest]) {
      assert(
        field?.kind !== "choice" || field === lead,
        `${system}.${name}: a choice leads its group`,
      );
      assert(
        lead?.kind === "choice"
          ? field === lead || Object.hasOwn(options, field?.option ?? "")
          : field?.option === undefined,
        `${system}.${name}: the fields of a group led by a choice belong to one of its options, others to none`,
      );
    }
  }
}

/** The fields of one option of the choice leading a group. */
export function optionFields({
  system,
  group,
  option,
}: {
  system: SystemId;
  group: string;
  option: string;
}): [string, FieldDefinition][] {
  const fields = groupsOf(system).find(([name]) => name === group)?.[1].fields;
  return Object.entries(fields ?? {}).filter(
    ([, field]) => field.option === option,
  );
}

/** Whether a value is one of a choice's options. */
function isOption(field: ChoiceField, value: string): boolean {
  return Object.hasOwn(field.options, value);
}

// A stored value of the field's kind.
function storedSchema(field: FieldDefinition): z.ZodType<SettingValue> {
  switch (field.kind) {
    case "toggle":
      return z.boolean();
    case "number":
    case "duration":
      return z.number();
    case "choice":
      return z.string().refine((value) => isOption(field, value));
    case "text":
    case "url":
    case "secret":
    case "prose":
      return z.string();
    default:
      return exhaustiveCheck(field);
  }
}

/**
 * Keys older versions saved, read as their new key while that is not
 * stored (the stored JSON, or what a toggle's `true` became); the next save
 * of the new key's system stores it and deletes the old one.
 */
export const LEGACY_KEYS: { from: string; to: string; on?: string }[] = [
  // The toggle before the storage choice.
  { from: "storage.s3", to: "storage.backend", on: '"s3"' },
  // IRIS's own system before the search choice.
  { from: "iris.enabled", to: "search.backend", on: '"iris"' },
  { from: "iris.url", to: "search.irisUrl" },
  { from: "iris.user", to: "search.irisUser" },
  { from: "iris.password", to: "search.irisPassword" },
  { from: "iris.timeoutMs", to: "search.irisTimeoutMs" },
];

/**
 * The settings from the stored values (`system.field` -> JSON); a value
 * missing or not of its field's kind is the default.
 */
export function settingsFrom(stored: Map<string, string>): Settings {
  const saved = new Map(stored);
  for (const { from, to, on } of LEGACY_KEYS) {
    const old = stored.get(from);
    if (old === undefined || stored.has(to)) {
      continue;
    }
    if (on === undefined) {
      saved.set(to, old);
    } else if (old === "true") {
      saved.set(to, on);
    }
  }
  const systems = SYSTEM_IDS.map((system) => [
    system,
    Object.fromEntries(
      fieldsOf(system).map(([name, field]) => {
        const json = jsonParse(saved.get(`${system}.${name}`) ?? "null");
        const value = storedSchema(field).safeParse(
          json.ok ? json.value : null,
        );
        return [name, value.success ? value.data : field.default];
      }),
    ),
  ]);
  // SAFETY: every system and field of SYSTEMS, each of its kind's type.
  return Object.fromEntries(systems) as Settings;
}

const HTTP_URL = z.url({
  protocol: /^https?$/,
  error: "Zadejte adresu začínající http:// nebo https://.",
});

// A form field's value as stored: trimmed text, a whole number (a duration
// in its unit, stored in milliseconds), or whether a checkbox was sent.
function fieldSchema(field: FieldDefinition): z.ZodType<SettingValue> {
  switch (field.kind) {
    case "toggle":
      return z
        .literal("on")
        .optional()
        .transform((value) => value !== undefined);
    case "choice":
      return z
        .string()
        .refine((value) => isOption(field, value), "Vyberte jednu z možností.");
    case "secret":
      return z.string().trim();
    case "text":
      return z
        .string()
        .trim()
        .min(field.optional === true ? 0 : 1, "Vyplňte toto pole.");
    case "url":
      return z
        .string()
        .trim()
        .pipe(field.optional === true ? z.literal("").or(HTTP_URL) : HTTP_URL);
    case "prose":
      return z
        .string()
        .trim()
        .transform((value) => (value === "" ? field.default : value));
    case "number":
    case "duration": {
      const unit = field.kind === "duration" ? UNIT_MS[field.unit] : 1;
      const max = field.kind === "duration" ? field.max : Infinity;
      return z
        .string()
        .trim()
        .min(1, "Zadejte celé číslo.")
        .transform(Number)
        .pipe(
          z
            .number({ error: "Zadejte celé číslo." })
            .int("Zadejte celé číslo.")
            .min(field.min, `Nejméně ${String(field.min)}.`)
            .max(max, `Nejvýše ${String(max)}.`),
        )
        .transform((value) => value * unit);
    }
    default:
      return exhaustiveCheck(field);
  }
}

/**
 * A system's form: every field, validated and converted to its stored
 * value. A secret left empty is dropped: it keeps the stored one.
 */
export function systemFormSchema(
  system: SystemId,
): z.ZodType<Record<string, SettingValue>> {
  const fields = fieldsOf(system);
  const secrets = new Set(
    fields.filter(([, field]) => field.kind === "secret").map(([name]) => name),
  );
  return z
    .object(
      Object.fromEntries(
        fields.map(([name, field]) => [name, fieldSchema(field)]),
      ),
    )
    .transform((values) =>
      Object.fromEntries(
        Object.entries(values).filter(
          ([name, value]) => !secrets.has(name) || value !== "",
        ),
      ),
    );
}
