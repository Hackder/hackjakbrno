import { z } from "zod/v4";

import { IsoDate, IsoDateTime, StaffRefSchema } from "./common.ts";

/**
 * Radiotherapy module (manual "SONIS – modul radioterapie – lékař/ka"):
 * RT requests (Nová žádanka RT), series (Karta radioterapie) with their
 * records, simulation courses and billing. Request and record contents are
 * flat `{ field: value }` maps described by the form definitions below, so
 * the server checks the red (required) fields and the client renders forms
 * and previews from the same list.
 */

interface RtField {
  key: string;
  label: string;
  input:
    | "text"
    | "textarea"
    | "select"
    | "toggle"
    | "date"
    | "number"
    | "readonly";
  options?: readonly string[];
  /** Red label; OK is refused while empty. */
  required?: boolean;
}
export interface RtSection {
  title: string | null;
  fields: readonly RtField[];
}

const strategies = [
  "kurativní",
  "paliativní",
  "nenádorová",
  "symptomatická",
] as const;
const lateralities = [
  "vlevo",
  "vpravo",
  "oboustranně",
  "odpadá",
  "neznámo",
] as const;
const grades = ["0", "1", "2", "3", "4"] as const;
const karnofsky = Array.from(
  { length: 11 },
  (_, index) => `${String(100 - index * 10)} %`,
);

/** Nová žádanka RT; the right-hand "Žádost" / "Klasifikace" buttons jump to sections. */
export const requestSections: readonly RtSection[] = [
  {
    title: "Žadatel",
    fields: [
      { key: "icp", label: "IČP", input: "text" },
      { key: "odbornost", label: "odbornost", input: "text" },
      { key: "datum", label: "datum žádanky", input: "date" },
      { key: "cas", label: "čas žádanky", input: "text" },
      { key: "kdo", label: "kdo", input: "text" },
      { key: "oddeleni", label: "oddělení", input: "text" },
      { key: "kdoText", label: "kdo-text", input: "text" },
      { key: "telefon", label: "tel. číslo", input: "text" },
      { key: "adresa", label: "adresa žadatele", input: "text" },
    ],
  },
  {
    title: "Vyšetření",
    fields: [
      { key: "vysetreni", label: "vyšetření", input: "text" },
      { key: "kontrola", label: "vykázat jako kontrolu", input: "toggle" },
    ],
  },
  {
    title: "Žádost",
    fields: [
      {
        key: "strategie",
        label: "plánovaná strategie",
        input: "select",
        options: strategies,
      },
      {
        key: "upresneni",
        label: "upřesnění kurativní str.",
        input: "select",
        options: [
          "kurativní neoper. léčba",
          "adjuvantní",
          "neoadjuvantní",
          "radikální",
        ],
      },
      { key: "lokalita", label: "lokalita", input: "text" },
      {
        key: "pozadavek",
        label: "požadavek",
        input: "textarea",
        required: true,
      },
    ],
  },
  {
    title: "Klasifikace ICD-O-3",
    fields: [
      { key: "topografie", label: "topografie", input: "text" },
      { key: "morfologie", label: "morfologie", input: "text" },
      { key: "dg", label: "DG", input: "text", required: true },
      {
        key: "lateralita",
        label: "lateralita",
        input: "select",
        options: lateralities,
        required: true,
      },
      { key: "tnm", label: "TNM klin. klasifikace (TNM8)", input: "readonly" },
    ],
  },
];

const RtRecordKindSchema = z.enum([
  "anamneza",
  "konzilium",
  "toxicita",
  "icd",
  "objem",
  "lokalizace",
  "simulace",
  "kontrola",
  "ukonceni",
  "zprava",
  "ozareni",
  "zadanka-ozareni",
]);
export type RtRecordKind = z.infer<typeof RtRecordKindSchema>;

const textOnly: readonly RtSection[] = [
  {
    title: null,
    fields: [{ key: "text", label: "text", input: "textarea", required: true }],
  },
];

/** Every record form of the series: preview heading ("RT - Konzilium") and fields. */
export const recordForms = {
  anamneza: {
    title: "Anamnéza",
    sections: [
      {
        title: null,
        fields: [
          { key: "rodinna", label: "rodinná anamnéza", input: "textarea" },
          { key: "osobni", label: "osobní anamnéza", input: "textarea" },
          { key: "lekova", label: "léková anamnéza", input: "textarea" },
          { key: "alergie", label: "alergie", input: "text" },
        ],
      },
    ],
  },
  konzilium: {
    title: "Konzilium",
    sections: [
      {
        title: null,
        fields: [
          { key: "datum", label: "datum", input: "date", required: true },
          {
            key: "karnofsky",
            label: "Karnofského index",
            input: "select",
            options: karnofsky,
            required: true,
          },
          {
            key: "ps",
            label: "Performance status",
            input: "select",
            options: grades,
          },
          {
            key: "subjektivni",
            label: "subjektivní potíže",
            input: "textarea",
          },
          {
            key: "objektivni",
            label: "objektivní vyšetření",
            input: "textarea",
          },
          { key: "souhrn", label: "diagnostický souhrn", input: "textarea" },
          {
            key: "rozvaha",
            label: "léčebná rozvaha",
            input: "textarea",
            required: true,
          },
        ],
      },
      {
        title: "závěr",
        fields: [
          {
            key: "bezPredchozi",
            label: "Bez předchozí radioterapie",
            input: "toggle",
          },
          {
            key: "strategie",
            label: "plánovaná strategie",
            input: "select",
            options: strategies,
            required: true,
          },
          { key: "adjuvance", label: "adjuvance", input: "toggle" },
          { key: "hospitalizace", label: "hospitalizace", input: "toggle" },
          { key: "oddeleni", label: "oddělení", input: "text" },
          {
            key: "typ",
            label: "Typ konzilia",
            input: "select",
            options: [
              "S vystavením chorobopisu",
              "Bez vystavení chorobopisu",
              "Jako kontrola",
            ],
            required: true,
          },
        ],
      },
    ],
  },
  toxicita: {
    title: "Záznam toxicity",
    sections: [
      {
        title: null,
        fields: [
          {
            key: "typ",
            label: "typ toxicity",
            input: "select",
            options: ["akutní", "chronická"],
            required: true,
          },
          { key: "kuze", label: "kůže", input: "select", options: grades },
          {
            key: "sliznice",
            label: "sliznice",
            input: "select",
            options: grades,
          },
          { key: "git", label: "GIT", input: "select", options: grades },
          {
            key: "mocovy",
            label: "močový měchýř",
            input: "select",
            options: grades,
          },
          { key: "jine", label: "jiné", input: "textarea" },
        ],
      },
    ],
  },
  icd: {
    title: "ICD klasifikace",
    sections: [
      {
        title: null,
        fields: [
          { key: "dg", label: "diagnóza", input: "text", required: true },
          { key: "sublokalizace", label: "sublokalizace", input: "text" },
          {
            key: "lateralita",
            label: "lateralita",
            input: "select",
            options: lateralities,
            required: true,
          },
          { key: "tnm", label: "TNM klasifikace", input: "readonly" },
        ],
      },
    ],
  },
  objem: {
    title: "Kapacitní objemy",
    sections: [
      {
        title: null,
        fields: [
          { key: "datum", label: "datum", input: "date" },
          { key: "lokalita", label: "lokalita", input: "text", required: true },
          {
            key: "typPlanu",
            label: "typ plánu",
            input: "select",
            options: [
              "CT sim. [Cs]",
              "3D konformní [3D]",
              "IMRT",
              "VMAT",
              "Stereotaxe [SBRT]",
              "Brachyterapie [BRT]",
            ],
            required: true,
          },
          { key: "popis", label: "popis", input: "textarea" },
        ],
      },
    ],
  },
  lokalizace: {
    title: "Lokalizace a plánování",
    sections: [
      {
        title: null,
        fields: [
          { key: "datum", label: "datum", input: "date", required: true },
          { key: "zodpovedna", label: "zodpovědná osoba", input: "text" },
          {
            key: "text",
            label: "lokalizace a plánování",
            input: "textarea",
            required: true,
          },
          { key: "poznamka", label: "poznámka", input: "textarea" },
        ],
      },
    ],
  },
  simulace: {
    title: "Simulace",
    sections: [
      {
        title: "Dokreslení TV",
        fields: [
          { key: "nazev", label: "název", input: "text", required: true },
          { key: "datumObjemu", label: "datum objemu", input: "date" },
          {
            key: "strategie",
            label: "plánovaná strategie",
            input: "select",
            options: strategies,
          },
          { key: "upresneni", label: "upřesnění", input: "text" },
          { key: "adjuvance", label: "adjuvance", input: "toggle" },
          {
            key: "pristroj",
            label: "přístroj",
            input: "select",
            options: [
              "TrueBeam 1",
              "TrueBeam 2",
              "Halcyon",
              "Clinac iX",
              "Flexitron (BRT)",
            ],
            required: true,
          },
          {
            key: "frakcionace",
            label: "frakcionace",
            input: "select",
            options: ["konvenční", "hypofrakcionace", "akcelerovaná", "SBRT"],
            required: true,
          },
          {
            key: "pocetFrakci",
            label: "počet frakcí celkem",
            input: "number",
            required: true,
          },
          { key: "tyden", label: "/týden", input: "number" },
          { key: "den", label: "/den", input: "number" },
          {
            key: "davka",
            label: "dávka na frakci [Gy]",
            input: "number",
            required: true,
          },
          { key: "celkova", label: "celková", input: "number" },
          { key: "denni", label: "denní", input: "number" },
          {
            key: "zahajeni",
            label: "datum zahájení RT",
            input: "date",
            required: true,
          },
          {
            key: "osetrujici",
            label: "ošetřující",
            input: "text",
            required: true,
          },
          {
            key: "harmonogram",
            label: "harmonogram radioterapie",
            input: "textarea",
          },
          { key: "doporuceni", label: "doporučení", input: "textarea" },
        ],
      },
    ],
  },
  kontrola: {
    title: "Průběžné kontroly",
    sections: [
      {
        title: null,
        fields: [
          { key: "datum", label: "datum", input: "date", required: true },
          {
            key: "karnofsky",
            label: "Karnofského index",
            input: "select",
            options: karnofsky,
            required: true,
          },
          {
            key: "subjektivni",
            label: "subjektivní potíže",
            input: "textarea",
          },
          {
            key: "objektivni",
            label: "objektivní vyšetření",
            input: "textarea",
          },
          { key: "zaver", label: "závěr", input: "textarea", required: true },
          { key: "preruseni", label: "přerušení léčby", input: "toggle" },
          { key: "duvod", label: "důvod přerušení", input: "text" },
        ],
      },
    ],
  },
  ukonceni: {
    title: "Ukončení",
    sections: [
      {
        title: null,
        fields: [
          { key: "datum", label: "datum", input: "date", required: true },
          {
            key: "strategie",
            label: "plánovaná strategie",
            input: "select",
            options: strategies,
            required: true,
          },
          {
            key: "davka",
            label: "dosažená dávka [Gy]",
            input: "number",
            required: true,
          },
          {
            key: "pocetFrakci",
            label: "počet frakcí",
            input: "number",
            required: true,
          },
          { key: "prubeh", label: "průběh léčby", input: "textarea" },
          { key: "zaver", label: "závěr", input: "textarea", required: true },
          { key: "doporuceni", label: "doporučení", input: "textarea" },
        ],
      },
    ],
  },
  zprava: { title: "Lékařské zprávy", sections: textOnly },
  ozareni: { title: "Ozařování", sections: textOnly },
  "zadanka-ozareni": { title: "Žádanka k ozáření", sections: textOnly },
} satisfies Record<
  RtRecordKind,
  { title: string; sections: readonly RtSection[] }
>;

/** The red fields left empty, as their labels (empty when the form may be saved). */
export function missingRequired(
  sections: readonly RtSection[],
  data: RtData,
): string[] {
  return sections
    .flatMap((section) => section.fields)
    .filter((field) => field.required === true && field.input !== "readonly")
    .filter((field) => (data[field.key] ?? "").trim() === "")
    .map((field) => field.label);
}

const RtDataSchema = z.record(z.string(), z.string().max(4000));
export type RtData = z.infer<typeof RtDataSchema>;

/** IČP of the RT ambulance itself; a request from it cannot be billed (requester = performer). */
export const OWN_ICP = "72931507";

/** Requesters offered by the "??" pickers of Nová žádanka RT. */
export const requesters = [
  { icp: OWN_ICP, kdo: "Ambulance KRO", odbornost: "radiační onkologie" },
  {
    icp: "72945112",
    kdo: "MUDr. Jana Nováková",
    odbornost: "klinická onkologie",
  },
  { icp: "72018334", kdo: "MUDr. Ondřej Dvořák", odbornost: "chirurgie" },
  { icp: "62411907", kdo: "MUDr. Radek Šimek", odbornost: "gynekologie" },
  { icp: "81233450", kdo: "MUDr. Eva Malinová", odbornost: "urologie" },
] as const;

/** Výkony that can be billed, with points; looked up by any typed code (Zpracuj). */
export const billingCodes = new Map<string, { name: string; points: number }>([
  [
    "09543",
    {
      name: "SIGNÁLNÍ VÝKON KLINICKÉHO VYŠETŘENÍ / KONTROLY PACIENTA STARŠÍHO 18 LET",
      points: 0,
    },
  ],
  ["43021", { name: "KOMPLEXNÍ VYŠETŘENÍ RADIAČNÍM ONKOLOGEM", points: 642 }],
  ["43022", { name: "CÍLENÉ VYŠETŘENÍ RADIAČNÍM ONKOLOGEM", points: 323 }],
  ["43023", { name: "KONTROLNÍ VYŠETŘENÍ RADIAČNÍM ONKOLOGEM", points: 162 }],
  ["43111", { name: "PLÁNOVÁNÍ RADIOTERAPIE - 3D PLÁNOVÁNÍ", points: 2140 }],
  ["43311", { name: "CT SIMULACE", points: 1530 }],
]);

/** "Seznamy": výkon packages of the billing form. */
export const billingPackages = [
  { name: "Kompl. vyš. radioterapeutem", codes: ["09543", "43021"] },
  { name: "Cílené vyš. radioterapeutem", codes: ["09543", "43022"] },
  { name: "Kontr. vyš. radioterapeutem", codes: ["09543", "43023"] },
] as const;

/** Výkony a new record of these kinds gets automatically ("automaticky doplněný výkon"). */
export const autoBilledCodes = new Map<RtRecordKind, readonly string[]>([
  ["kontrola", ["09543", "43023"]],
  ["ukonceni", ["09543", "43022"]],
]);

const RtPatientSchema = z.object({
  id: z.number().int(),
  cardNo: z.number().int(),
  surname: z.string(),
  firstName: z.string(),
  birthNumber: z.string(),
  birthDate: IsoDate,
  city: z.string().nullable(),
});
export type RtPatient = z.infer<typeof RtPatientSchema>;

export const RtRequestSchema = z.object({
  id: z.number().int(),
  patient: RtPatientSchema,
  createdAt: IsoDateTime,
  author: StaffRefSchema,
  state: z.enum(["pending", "done"]),
  data: RtDataSchema,
});
export type RtRequest = z.infer<typeof RtRequestSchema>;

export const RtSeriesSchema = z.object({
  id: z.number().int(),
  /** "série: 13784" */
  number: z.number().int(),
  patient: RtPatientSchema,
  request: RtRequestSchema.omit({ patient: true }),
  startedAt: IsoDateTime,
  closedAt: IsoDateTime.nullable(),
});
export type RtSeries = z.infer<typeof RtSeriesSchema>;

export const RtRecordSchema = z.object({
  id: z.number().int(),
  kind: RtRecordKindSchema,
  courseId: z.number().int().nullable(),
  createdAt: IsoDateTime,
  author: StaffRefSchema,
  signed: z.boolean(),
  billed: z.boolean(),
  data: RtDataSchema,
});
export type RtRecord = z.infer<typeof RtRecordSchema>;

export const RtCourseSchema = z.object({
  id: z.number().int(),
  kind: z.enum(["kurz", "brt"]),
  name: z.string(),
  createdAt: IsoDateTime,
});
export type RtCourse = z.infer<typeof RtCourseSchema>;

export const RtBillingItemSchema = z.object({
  id: z.number().int(),
  date: IsoDate,
  code: z.string(),
  quantity: z.number().int(),
});

/** GET /api/rt/requests, GET /api/rt/series */
export const RtListQuerySchema = z.object({
  state: z.enum(["pending", "done", "active", "closed"]),
  /** "V čekárně": only patients in today's waiting room. */
  waiting: z.enum(["0", "1"]).default("0"),
});

/** POST /api/patients/:id/rt-requests */
export const CreateRtRequestBodySchema = z.object({ data: RtDataSchema });

/** POST /api/rt/series/:id/records; PUT /api/rt/records/:id takes `data` and `sign` only. */
export const SaveRtRecordBodySchema = z.object({
  kind: RtRecordKindSchema,
  courseId: z.number().int().nullable(),
  data: RtDataSchema,
  /** OK + Souhlas: signs and locks the record. */
  sign: z.boolean(),
});

/** POST /api/rt/series/:id/courses (Nový kurz / Nový BRT) */
export const CreateRtCourseBodySchema = z.object({
  kind: z.enum(["kurz", "brt"]),
});

/** POST /api/rt/records/:id/billing (Zpracuj, or a package from Seznamy) */
export const AddBillingBodySchema = z.object({
  codes: z.array(z.string()).min(1),
  date: IsoDate,
  quantity: z.number().int().min(1).max(99),
});

/** PUT /api/rt/billing-items/:id (+1 / -1) */
export const ChangeBillingQuantityBodySchema = z.object({
  quantity: z.number().int().min(1).max(99),
});
