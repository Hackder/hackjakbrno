import { Hono } from "hono";
import { z } from "zod/v4";

import { StaffRefSchema } from "../../shared/api/common.ts";
import { DepartmentSchema } from "../../shared/api/patients.ts";
import { execute, select, staffJson } from "../db/connection.ts";
import { APP_VERSION, loggedUser } from "../db/seed-data.ts";

const UserSchema = z.object({
  id: z.number(),
  login: z.string(),
  role: z.string(),
  workplace: z.string(),
  departmentCode: z.string(),
  doctor: StaffRefSchema.nullable(),
});

/** Every user who can log in (admin.html's picker), in login order. */
export function listUsers() {
  return select(
    UserSchema,
    `SELECT u.id, u.login, u.role, u.workplace, u.department_code AS departmentCode,
       ${staffJson("s")} AS "doctor:json"
     FROM users u LEFT JOIN staff s ON s.id = u.staff_id ORDER BY u.login`,
  );
}

/** The logged-in user's id: the one admin.html chose (in meta), else the seed's. */
export function loggedUserId(): number {
  const [row] = select(
    z.object({ value: z.coerce.number() }),
    "SELECT value FROM meta WHERE key = 'logged_user'",
  );
  return row?.value ?? loggedUser.id;
}

export function setLoggedUser(id: number): void {
  execute(
    "INSERT OR REPLACE INTO meta (key, value) VALUES ('logged_user', ?)",
    String(id),
  );
}

/** Who is logged in, where, and the reference lists every screen needs. */
export const sessionRoutes = new Hono().get("/session", (c) => {
  const id = loggedUserId();
  const user = listUsers().find((candidate) => candidate.id === id);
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
      departments.find((d) => d.code === user?.departmentCode) ?? null,
    departments,
    staff,
    version: APP_VERSION,
  });
});
