import { z } from "zod/v4";

/** "2026-11-27" */
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
/** "2026-11-27T12:51" (seconds optional) */
export const IsoDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/u);
/** "12:51" */
export const IsoTime = z.string().regex(/^\d{2}:\d{2}$/u);

/** Route params of `/:id` endpoints. */
export const IdParams = z.object({ id: z.coerce.number().int().positive() });

/** Body of every non-2xx JSON response. `message` is Czech, user-facing. */
export const ApiErrorBodySchema = z.object({
  error: z.string(),
  message: z.string(),
});

/** A doctor or nurse reference as shown in grids ("Křápek Petr"). */
export const StaffRefSchema = z.object({
  id: z.number().int(),
  title: z.string().nullable(),
  surname: z.string(),
  firstName: z.string(),
});
export type StaffRef = z.infer<typeof StaffRefSchema>;

/** "Křápek Petr" */
export function staffName(staff: StaffRef | null): string {
  return staff === null ? "" : `${staff.surname} ${staff.firstName}`;
}

/** "Bc. Petr Křápek" */
export function staffFormalName(staff: StaffRef | null): string {
  if (staff === null) {
    return "";
  }
  const prefix = staff.title === null ? "" : `${staff.title} `;
  return `${prefix}${staff.firstName} ${staff.surname}`;
}
