import assert from "node:assert/strict";
import { z } from "zod/v4";
import { jsonParse } from "../shared/std.ts";
import { exhaustiveCheck } from "./utils.ts";
import { SYSTEM_PROMPT } from "./triage/prompt.ts";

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
}

/** A string; "" is allowed only when `optional`. */
interface StringField extends FieldBase {
  kind: "text" | "url";
  default: string;
  optional?: boolean;
  /** The group's toggle it belongs to: shown under it. */
  toggle?: string;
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

export type FieldDefinition =
  | ToggleField
  | StringField
  | SecretField
  | ProseField
  | NumberField
  | DurationField;

/** A part of a system's card: a subheading (if any) over its fields. */
interface GroupDefinition {
  title?: string;
  fields: Record<string, FieldDefinition>;
}

interface SystemDefinition {
  title: string;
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
      "Jazykový model, který posuzuje závažnost příchozích hlášení, přes rozhraní kompatibilní s OpenAI. Otestovat pošle uloženému modelu vzorové hlášení a ukáže jeho návrh. Hlášení se uloží vždy hned; model ani ALVAO ho nezdrží.",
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
      prompt: {
        title: "Prompt",
        fields: {
          prompt: {
            kind: "prose",
            label: "Prompt pro závažnost",
            hint: "Systémový prompt modelu. Musí model vést k odpovědi jedinou číslicí 1–4 (1 = Kritická, 2 = Vysoká, 3 = Střední, 4 = Nízká). Když pole vymažete a uložíte, vrátí se výchozí.",
            default: SYSTEM_PROMPT,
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
          requester: {
            kind: "text",
            label: "Žadatel",
            hint: "Jméno, které najde vyhledávání žadatelů v ALVAO.",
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
            hint: "Jak často znovu zkusit tikety a priority, které ALVAO nepřijalo, a hlášení, která nepřijalo IRIS (podobná hlášení).",
            default: 5 * 60_000,
            min: 1,
            max: 1440,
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
            toggle: "whisper",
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
    },
  },
  // A local folder by default; S3 where the hospital runs one.
  storage: {
    title: "Úložiště záznamů a příloh",
    description:
      "Kam se ukládají záznamy hlášení a přiložené obrázky; databáze drží jen jejich klíče. Přepnutí úložiště existující soubory nepřesune: nejdřív zkopírujte složku do bucketu (klíče jsou v obou stejné, např. aws s3 sync data/objects s3://bucket/prefix), pak přepněte.",
    groups: {
      folder: {
        title: "Místní složka",
        fields: {
          folder: {
            kind: "text",
            label: "Složka",
            hint: "Cesta ke složce na serveru. Prázdné: složka objects vedle databáze (data/objects).",
            default: "",
            optional: true,
          },
        },
      },
      s3: {
        title: "S3",
        fields: {
          s3: {
            kind: "toggle",
            label: "Ukládat do S3",
            hint: "Místo místní složky do bucketu kompatibilního s S3 (AWS, MinIO, Ceph).",
            default: false,
          },
          endpoint: {
            kind: "url",
            label: "Adresa S3",
            hint: "Např. https://s3.eu-central-1.amazonaws.com nebo http://minio:9000; bucket se připojí do cesty.",
            default: "http://127.0.0.1:9000",
            toggle: "s3",
          },
          region: {
            kind: "text",
            label: "Region",
            hint: "MinIO a Ceph berou us-east-1.",
            default: "us-east-1",
            toggle: "s3",
          },
          bucket: {
            kind: "text",
            label: "Bucket",
            hint: "Musí už existovat.",
            default: "reporter",
            toggle: "s3",
          },
          prefix: {
            kind: "text",
            label: "Prefix klíčů",
            hint: "Volitelná složka v bucketu, např. reporter. Prázdné: kořen bucketu.",
            default: "",
            optional: true,
            toggle: "s3",
          },
          accessKeyId: {
            kind: "text",
            label: "Access key ID",
            hint: "Účet s právy číst, zapisovat a mazat v bucketu.",
            default: "",
            optional: true,
            toggle: "s3",
          },
          secretAccessKey: {
            kind: "secret",
            label: "Secret access key",
            hint: "Tajný klíč toho účtu.",
            default: "",
          },
          timeoutMs: {
            kind: "duration",
            unit: "s",
            label: "Časový limit volání",
            hint: "Jak dlouho čekat na jednu odpověď S3; déle se hlášení neuloží a rozšíření ho nabídne odeslat znovu.",
            default: 30_000,
            min: 1,
            max: 300,
          },
        },
      },
    },
  },
  // Off by default: IRIS runs only where someone started it (reporter/iris/).
  iris: {
    title: "Podobná hlášení (InterSystems IRIS)",
    description:
      "Vyhledávání podobných hlášení podle významu textu v InterSystems IRIS. Hlášení se uloží vždy hned; když IRIS neodpovídá, podobná hlášení se jen nezobrazí a doplní se později.",
    groups: {
      connection: {
        fields: {
          enabled: {
            kind: "toggle",
            label: "Zapnuto",
            hint: "Hledat podobná hlášení v IRIS.",
            default: false,
          },
          url: {
            kind: "url",
            label: "Adresa IRIS",
            hint: "Webový port IRIS, např. http://127.0.0.1:52790.",
            default: "http://127.0.0.1:52790",
            toggle: "enabled",
          },
          user: {
            kind: "text",
            label: "Uživatel",
            hint: "Účet IRIS (HTTP Basic).",
            default: "_SYSTEM",
            toggle: "enabled",
          },
          password: {
            kind: "secret",
            label: "Heslo",
            hint: "Heslo toho účtu.",
            default: "SYS",
          },
          timeoutMs: {
            kind: "duration",
            unit: "s",
            label: "Časový limit volání",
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
}

/**
 * The settings from the stored values (`system.field` -> JSON); a value
 * missing or not of its field's kind is the default.
 */
export function settingsFrom(stored: Map<string, string>): Settings {
  const systems = SYSTEM_IDS.map((system) => [
    system,
    Object.fromEntries(
      fieldsOf(system).map(([name, field]) => {
        const json = jsonParse(stored.get(`${system}.${name}`) ?? "null");
        const numeric = field.kind === "number" || field.kind === "duration";
        const scalar = numeric ? z.number() : z.string();
        const kind = field.kind === "toggle" ? z.boolean() : scalar;
        const value = kind.safeParse(json.ok ? json.value : null);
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
