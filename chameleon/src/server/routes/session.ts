import { Hono } from "hono";
import { z } from "zod/v4";

import { StaffRefSchema } from "../../shared/api/common.ts";
import { DepartmentSchema } from "../../shared/api/patients.ts";
import { select, staffJson } from "../db/connection.ts";
import { APP_VERSION, loggedUser } from "../db/seed-data.ts";

/** Who is logged in, where, and the reference lists every screen needs. */
export const sessionRoutes = new Hono().get("/session", (c) => {
  const [user] = select(
    z.object({
      id: z.number(),
      login: z.string(),
      role: z.string(),
      workplace: z.string(),
      doctor: StaffRefSchema.nullable(),
    }),
    `SELECT u.id, u.login, u.role, u.workplace, ${staffJson("s")} AS "doctor:json"
     FROM users u LEFT JOIN staff s ON s.id = u.staff_id WHERE u.id = ?`,
    loggedUser.id,
  );
  const departments = select(
    DepartmentSchema,
    "SELECT code, name FROM departments ORDER BY code",
  );
  const staff = select(
    StaffRefSchema,
    "SELECT id, title, surname, first_name AS firstName FROM staff ORDER BY surname",
  );
  return c.json({
    user: user ?? null,
    department:
      departments.find((d) => d.code === loggedUser.departmentCode) ?? null,
    departments,
    staff,
    version: APP_VERSION,
  });
});
