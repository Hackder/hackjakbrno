import { z } from "zod/v4";

import { IdParams, IsoDateTime, StaffRefSchema } from "./common.ts";

/** Typ záznamu, e.g. "Ambulance", "CT vyšetření". */
export const RecordTypeSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  /** Which tab of the record-type list it belongs to (Ambul., Hospit.). */
  group: z.enum(["ambul", "hospit", "both"]),
  /** Row background in the record-type grid, a CSS color. */
  color: z.string(),
  /** Category used by the bottom filter buttons (Události, Žádanky, RT…). */
  category: z.string(),
});
export type RecordType = z.infer<typeof RecordTypeSchema>;

const DocumentStatusSchema = z.enum(["rozepsany", "nepodepsany", "podepsany"]);
export type DocumentStatus = z.infer<typeof DocumentStatusSchema>;

export const DocumentDetailSchema = z.object({
  id: z.number().int(),
  recordTypeId: z.number().int(),
  /** Záznam column: "Ambulantní zpráva (402)". */
  title: z.string(),
  /** Datum */
  createdAt: IsoDateTime,
  /** Zapsal(a) */
  author: StaffRefSchema,
  /** Datum odsouhlasení */
  approvedAt: IsoDateTime.nullable(),
  /** Odsouhlasil(a) */
  approvedBy: StaffRefSchema.nullable(),
  status: DocumentStatusSchema,
  departmentCode: z.string(),
  /** Vlastní / Jednorázové / Kontinuální / Nevyúčtované flags. */
  continuous: z.boolean(),
  billed: z.boolean(),
  /** Plain text with line breaks; the preview pane renders it. */
  body: z.string(),
});
export type DocumentDetail = z.infer<typeof DocumentDetailSchema>;

/** POST /api/patients/:id/documents (Nová událost Ambulance: uložit) */
export const CreateDocumentBodySchema = z.object({
  /** Hlavní DG and DG 2–5, codes ("C509"); empty fields left out. */
  diagnoses: z.array(z.string().max(10)).max(5),
  examination: z.string().trim().min(1, "Vyplňte vyšetření.").max(20_000),
  conclusion: z.string().max(20_000),
  status: DocumentStatusSchema,
});

/** Params of /api/patients/:id/documents/:documentId routes. */
export const DocumentParams = IdParams.extend({
  documentId: z.coerce.number().int().positive(),
});

/** PATCH /api/patients/:id/documents/:documentId (F3-Opravit) */
export const UpdateDocumentBodySchema = z.object({
  body: z.string().trim().min(1, "Text záznamu nesmí být prázdný.").max(40_000),
});

/** Diagnoses offered by the "?" pickers: [code, name]. */
export const diagnoses = [
  ["C500", "ZN - bradavka a dvorec"],
  ["C501", "ZN - centrální část prsu"],
  ["C504", "ZN - horní zevní kvadrant prsu"],
  ["C508", "ZN - přesahující léze prsu"],
  ["C509", "ZN - prs NS"],
  ["C180", "ZN - slepé střevo"],
  ["C187", "ZN - esovitá klička"],
  ["C20", "ZN - konečník"],
  ["C341", "ZN - horní lalok, průdušky nebo plíce"],
  ["C61", "ZN - předstojná žláza"],
  ["C780", "Sekundární ZN plic"],
  ["C787", "Sekundární ZN jater"],
  ["C795", "Sekundární ZN kosti a kostní dřeně"],
  ["Z511", "Chemoterapie pro novotvar"],
] as const;
