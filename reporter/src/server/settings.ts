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
  // Two optional models by protocol, and which one does each task. Local
  // by default: the reports stay on the hospital's network
  // (error-categorization.md, D2); the decision model is a cloud service,
  // so it is off until chosen.
  model: {
    title: "Modely",
    description:
      "Jazykový model a rozhodovací model, oba volitelné, a který z nich dělá kterou úlohu. Úloha bez modelu (vypnutá, nebo její model se nepoužívá či neodpovídá) se nedělá: prioritu nastaví ONIS, hlášení zůstane bez názvu a bez nápovědy. Otestovat pošle vzorové hlášení modelu, který odhaduje prioritu, a ukáže jeho návrh. Hlášení se uloží vždy hned; model ani ALVAO ho nezdrží.",
    groups: {
      llm: {
        title: "Jazykový model (LLM)",
        fields: {
          llmProtocol: {
            kind: "choice",
            label: "Rozhraní",
            hint: "Chat Completions; odhad priority potřebuje logprobs (Ollama, OpenAI, vLLM).",
            options: { none: "Nepoužívat", openai: "OpenAI-kompatibilní" },
            default: "openai",
          },
          llmUrl: {
            kind: "url",
            label: "Adresa API",
            option: "openai",
            hint: "Např. https://api.openai.com/v1 nebo adresa modelu v nemocnici.",
            default: "http://127.0.0.1:11434/v1",
          },
          llmModel: {
            kind: "text",
            label: "Model",
            option: "openai",
            hint: "Název modelu tak, jak ho zná server.",
            default: "qwen3:8b",
          },
          llmKey: {
            kind: "secret",
            label: "API klíč",
            option: "openai",
            hint: "Místní modely ho často nepotřebují.",
            default: "",
          },
          // Generous: the first call loads the model into memory.
          llmTimeoutMs: {
            kind: "duration",
            unit: "s",
            label: "Časový limit",
            option: "openai",
            hint: "Celá odpověď modelu na jednu úlohu jednoho hlášení. První volání model teprve načítá.",
            default: 60_000,
            min: 1,
            max: 600,
          },
        },
      },
      // Calibrated probabilities per level, which the decision step weighs
      // as they are (triage/system-one.ts).
      decision: {
        title: "Rozhodovací model",
        fields: {
          decisionProtocol: {
            kind: "choice",
            label: "Rozhraní",
            hint: "Vrací kalibrované pravděpodobnosti stupňů priority. TypeSafe System One posílá hlášení do cloudu TypeSafe.",
            options: { none: "Nepoužívat", systemone: "TypeSafe System One" },
            default: "none",
          },
          decisionUrl: {
            kind: "url",
            label: "Adresa API",
            option: "systemone",
            hint: "Server přidá /systemone.",
            default: "https://api.typesafe.ai/v1",
          },
          decisionModel: {
            kind: "text",
            label: "Model",
            option: "systemone",
            hint: "jev-latest (nejnovější vydání) nebo pevná verze, např. jev-1.14.0.",
            default: "jev-latest",
          },
          decisionKey: {
            kind: "secret",
            label: "API klíč",
            option: "systemone",
            hint: "Z konzole TypeSafe (console.typesafe.ai).",
            default: "",
          },
          decisionTimeoutMs: {
            kind: "duration",
            unit: "s",
            label: "Časový limit",
            option: "systemone",
            hint: "Jak dlouho čekat na odhad; po něm zůstane priorita na ONIS.",
            default: 10_000,
            min: 1,
            max: 120,
          },
        },
      },
      // A task's fields without an option (its prompt) show whatever it is
      // set to.
      priority: {
        title: "Odhad priority",
        fields: {
          priority: {
            kind: "choice",
            label: "Model",
            hint: "Kdo navrhuje prioritu tiketu. Vypnuto, nebo model nepoužívaný či nedostupný: prioritu nastaví ONIS.",
            options: {
              llm: "Jazykový model",
              decision: "Rozhodovací model",
              off: "Vypnuto",
            },
            default: "llm",
          },
          priorityPrompt: {
            kind: "prose",
            label: "Prompt pro prioritu",
            hint: "Pro jazykový model systémový prompt; pokyn k odpovědi jedinou číslicí 1–4 (1 = Kritická, 2 = Vysoká, 3 = Střední, 4 = Nízká) přidá server. Rozhodovací model ho dostane jako zadání otázky, bez pokynu k číslici. Když pole vymažete a uložíte, vrátí se výchozí.",
            default: PRIORITY_PROMPT,
          },
          // A warm local model answers in about 2.5 s and writes the title
          // in under 1 s more, so the ticket is usually created with both;
          // a later suggestion follows as an update, a later title does not.
          graceMs: {
            kind: "duration",
            unit: "s",
            label: "Čekání tiketu na návrh",
            hint: "Jak dlouho nový tiket v ALVAO čeká na návrh priority a název; pozdější návrh se do tiketu doplní.",
            default: 4000,
            min: 0,
            max: 60,
          },
        },
      },
      title: {
        title: "Název hlášení",
        fields: {
          title: {
            kind: "choice",
            label: "Model",
            hint: "Kdo píše krátký název hlášení pro portál a tiket. Bez něj stojí místo názvu text uživatele.",
            options: { llm: "Jazykový model", off: "Vypnuto" },
            default: "llm",
          },
          titlePrompt: {
            kind: "prose",
            label: "Prompt pro název",
            hint: "Systémový prompt, podle kterého model napíše název hlášení. {{NO_DESCRIPTION}} se nahradí značkou, kterou model odpoví na nesmyslný text; nechte ji v textu. Když pole vymažete a uložíte, vrátí se výchozí.",
            default: TITLE_PROMPT,
          },
        },
      },
      // One choice for when and whether: only the language model writes
      // the hint, so "off" is one of its options, not a second setting.
      hint: {
        title: "Nápověda při hlášení",
        fields: {
          hint: {
            kind: "choice",
            label: "Kdy nabídnout možné řešení",
            hint: "Jazykový model podle záznamu, textu a návodů navrhne uživateli možné řešení. Při otevření okna: hledá hned a znovu, když uživatel přestane psát. Po odeslání: ukáže ho až po odeslání hlášení. Bez jazykového modelu se nenabízí.",
            options: {
              open: "Při otevření okna",
              sent: "Po odeslání",
              off: "Vypnuto",
            },
            default: "open",
          },
          hintPrompt: {
            kind: "prose",
            label: "Prompt pro nápovědu",
            hint: "Systémový prompt, podle kterého model radí uživateli při psaní hlášení. Tvar odpovědi (JSON) přidá server. Když pole vymažete a uložíte, vrátí se výchozí.",
            default: HINT_PROMPT,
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
            hint: "Regulární výraz (JavaScript), který z textu prvku vybere přihlašovací kód uživatele: skupina (?<user>…), jinak první skupina v závorkách, bez skupin celá shoda; volitelné skupiny (?<role>…) a (?<department>…) vyberou roli uživatele a oddělení. Prázdné: celý text. Neplatný nebo bez shody: bez uživatele.",
            default:
              "^\\s*(?<user>[^\\s(|]+)(?:\\((?<role>[^)]*)\\))?(?:\\s*\\|\\s*(?<department>[^\\s|]+))?",
            optional: true,
          },
          roleAudiences: {
            kind: "prose",
            label: "Návody podle role",
            hint: "Na každém řádku role, jak ji ukazuje NIS (skupina role výše; na velikosti písmen a diakritice nezáleží), rovnítko a čárkami oddělené hodnoty sloupce Určeno pro u návodů, které má role vidět první, v tomto pořadí; ostatní návody následují. Platí pro seznam návodů v rozšíření, jejich hledání a nápovědu. Role, která tu není: bez přednosti. Když pole vymažete a uložíte, vrátí se výchozí.",
            default: "Lékař = Lékař, Obecné\nSestra = Sestra, Obecné",
          },
        },
      },
      // Where the extension reads the NIS's version; the default fits
      // Chameleon's header ("verze programu 25-11-26 2026112500000376").
      nisVersion: {
        title: "Verze NIS",
        fields: {
          nisVersionSelector: {
            kind: "text",
            label: "Prvek s verzí",
            hint: "CSS selektor prvku stránky NIS, jehož text obsahuje verzi programu; přijde do tiketu a do detailu hlášení. Prázdné, nenalezené nebo bez shody: hlášení odejde bez verze.",
            default: ".header__version > span",
            optional: true,
          },
          nisVersionPattern: {
            kind: "text",
            label: "Výběr verze z textu",
            hint: "Regulární výraz (JavaScript): první skupina v závorkách, bez skupin celá shoda; prázdné: celý text.",
            default: "^verze programu\\s+(.+)$",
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
    },
  },
  // A local folder by default; S3 where the hospital runs one; IRIS on the
  // search's connection.
  storage: {
    title: "Úložiště záznamů a příloh",
    navTitle: "Úložiště",
    description:
      "Kam se ukládají záznamy hlášení a přiložené obrázky; databáze drží jen jejich klíče. Přepnutí úložiště existující soubory nepřesune: nejdřív je zkopírujte do nového úložiště (klíče jsou ve všech stejné, např. aws s3 sync data/objects s3://bucket/prefix), pak přepněte.",
    groups: {
      backend: {
        fields: {
          backend: {
            kind: "choice",
            label: "Kam ukládat",
            hint: "Místní složka, bucket kompatibilní s S3 (AWS, MinIO, Ceph), nebo databáze InterSystems IRIS: ta se připojí podle Vyhledávání → IRIS a musí běžet (reporter/iris/start.sh).",
            options: {
              folder: "Složka na serveru",
              s3: "S3",
              iris: "InterSystems IRIS",
            },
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
        field?.option === undefined || Object.hasOwn(options, field.option),
        `${system}.${name}: a field's option is one of the choice leading its group`,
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
 * stored: the stored JSON as it is, or by `values` (old JSON -> new JSON;
 * an old value not listed is not read). Nothing is written on read; the
 * next save of the new key's system stores it and deletes the old key in
 * one transaction (`saveSettings` in state.ts), and until then a save of
 * another system keeps the old key.
 */
export const LEGACY_KEYS: {
  from: string;
  to: string;
  values?: Record<string, string>;
}[] = [
  // The toggle before the storage choice.
  { from: "storage.s3", to: "storage.backend", values: { true: '"s3"' } },
  // IRIS's own system before the search choice.
  { from: "iris.enabled", to: "search.backend", values: { true: '"iris"' } },
  { from: "iris.url", to: "search.irisUrl" },
  { from: "iris.user", to: "search.irisUser" },
  { from: "iris.password", to: "search.irisPassword" },
  { from: "iris.timeoutMs", to: "search.irisTimeoutMs" },
  // The severity model's card before the two models and the tasks: the
  // main model became the language model, Jev the decision model.
  { from: "model.baseUrl", to: "model.llmUrl" },
  { from: "model.model", to: "model.llmModel" },
  { from: "model.apiKey", to: "model.llmKey" },
  { from: "model.timeoutMs", to: "model.llmTimeoutMs" },
  { from: "model.jevUrl", to: "model.decisionUrl" },
  { from: "model.jevModel", to: "model.decisionModel" },
  { from: "model.jevKey", to: "model.decisionKey" },
  { from: "model.jevTimeoutMs", to: "model.decisionTimeoutMs" },
  {
    from: "model.priorityModel",
    to: "model.priority",
    values: { '"main"': '"llm"', '"jev"': '"decision"' },
  },
  // Jev chosen for the priority was the only way to use it.
  {
    from: "model.priorityModel",
    to: "model.decisionProtocol",
    values: { '"jev"': '"systemone"' },
  },
  { from: "model.prompt", to: "model.priorityPrompt" },
  // The hint's choice moved from Hlášení to its model's card.
  { from: "reports.hint", to: "model.hint" },
];

for (const { from } of LEGACY_KEYS) {
  const [system = "", name] = from.split(".");
  assert(
    !SYSTEM_IDS.some(
      (id) => id === system && fieldsOf(id).some(([each]) => each === name),
    ),
    `${from}: an old key cannot also be a field's`,
  );
}

/**
 * The settings from the stored values (`system.field` -> JSON); a value
 * missing or not of its field's kind is the default.
 */
export function settingsFrom(stored: Map<string, string>): Settings {
  const saved = new Map(stored);
  for (const { from, to, values } of LEGACY_KEYS) {
    const old = stored.get(from);
    if (old === undefined || stored.has(to)) {
      continue;
    }
    if (values === undefined) {
      saved.set(to, old);
    } else if (Object.hasOwn(values, old)) {
      saved.set(to, values[old] ?? old);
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
