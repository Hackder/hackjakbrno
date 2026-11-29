import { mkdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import { z } from "zod/v4";

// The fake helpdesk's data: persons and services (seeded), tickets, their
// log (acts) and the acts' attachments. Every query parses its rows with zod.

// ALVAO_DB: another database file, for a scratch instance (with ALVAO_PORT)
// that must not touch the demo's tickets.
// oxlint-disable-next-line no-restricted-properties -- a scratch database for tests
const dbPath = process.env.ALVAO_DB;
const dataDir = new URL("../data/", import.meta.url);
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(dbPath ?? new URL("alvao.sqlite", dataDir));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS persons (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    department TEXT NOT NULL,
    work_position TEXT NOT NULL,
    login TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    service_id INTEGER NOT NULL REFERENCES services(id),
    requester_id INTEGER NOT NULL REFERENCES persons(id),
    priority TEXT NOT NULL,
    description_html TEXT NOT NULL,
    created TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS acts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL REFERENCES tickets(id),
    kind TEXT NOT NULL,
    subject TEXT NOT NULL,
    content_html TEXT,
    from_name TEXT NOT NULL,
    created TEXT NOT NULL,
    is_initial INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    act_id INTEGER NOT NULL REFERENCES acts(id),
    name TEXT NOT NULL,
    content_type TEXT NOT NULL,
    content BLOB NOT NULL
  );
`);

// A database from before the login column.
if (
  !db
    .prepare("SELECT name FROM pragma_table_info('persons')")
    .all()
    .some((column) => column.name === "login")
) {
  db.exec("ALTER TABLE persons ADD COLUMN login TEXT NOT NULL DEFAULT ''");
}

// The hospital's people and the NIS department's services, as the demo needs
// them. The login is the person's NIS login, which the reporter files tickets
// by: Chameleon's users (chameleon/src/server/db/seed-data.ts, switched in its
// admin.html) are U5092 (Petr Křápek), U5093 (Alexandr Poprach) and U5097
// (Kristýna Malá).
const PERSONS = [
  [
    1,
    "Petr Křápek",
    "petr.krapek@mou.cz",
    "ONIS",
    "Aplikační administrátor",
    "U5092",
  ],
  [
    2,
    "Jana Dvořáková",
    "jana.dvorakova@mou.cz",
    "Onkologická ambulance 2",
    "Všeobecná sestra",
    "",
  ],
  [
    3,
    "Tomáš Novotný",
    "tomas.novotny@mou.cz",
    "Klinika radiační onkologie",
    "Lékař",
    "",
  ],
  [4, "Eva Svobodová", "eva.svobodova@mou.cz", "ONIS", "Správce NIS", ""],
  [
    5,
    "Alexandr Poprach",
    "alexandr.poprach@mou.cz",
    "Onkologická ambulance 2",
    "Lékař",
    "U5093",
  ],
  [
    6,
    "Jana Nováková",
    "jana.novakova@mou.cz",
    "Onkologická ambulance 1",
    "Lékař",
    "",
  ],
  [
    7,
    "Ondřej Dvořák",
    "ondrej.dvorak@mou.cz",
    "Ambulance chemoterapie",
    "Lékař",
    "",
  ],
  [
    8,
    "Radek Šimek",
    "radek.simek@mou.cz",
    "Radioterapeutická ambulance",
    "Lékař",
    "",
  ],
  [
    9,
    "Kristýna Malá",
    "kristyna.mala@mou.cz",
    "Onkologická ambulance 2",
    "Všeobecná sestra",
    "U5097",
  ],
] as const;
const SERVICES = [
  [
    1,
    "ONIS/NIS Chameleon/Chyba",
    "Chyby a výpadky nemocničního informačního systému.",
  ],
  [
    2,
    "ONIS/NIS Chameleon/Požadavek na změnu",
    "Návrhy úprav a nových funkcí NIS.",
  ],
  [3, "ONIS/Hardware/Tiskárny", "Poruchy tiskáren a čteček."],
] as const;
for (const person of PERSONS) {
  db.prepare(
    `INSERT INTO persons (id, name, email, department, work_position, login)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET name = excluded.name, email = excluded.email,
       department = excluded.department, work_position = excluded.work_position,
       login = excluded.login`,
  ).run(...person);
}
for (const service of SERVICES) {
  db.prepare("INSERT OR IGNORE INTO services VALUES (?, ?, ?)").run(...service);
}

function all<T>(
  schema: z.ZodType<T>,
  sql: string,
  ...params: SQLInputValue[]
): T[] {
  return db
    .prepare(sql)
    .all(...params)
    .map((row) => schema.parse(row));
}

function insert(sql: string, ...params: SQLInputValue[]): number {
  return Number(db.prepare(sql).run(...params).lastInsertRowid);
}

export const PersonSchema = z.object({
  id: z.number(),
  name: z.string(),
  email: z.string(),
  department: z.string(),
  workPosition: z.string(),
  login: z.string(),
});
export type Person = z.infer<typeof PersonSchema>;

export function listPersons(): Person[] {
  return all(
    PersonSchema,
    "SELECT id, name, email, department, work_position AS workPosition, login FROM persons ORDER BY name",
  );
}

export const ServiceSchema = z.object({
  id: z.number(),
  name: z.string(),
  description: z.string(),
});
export type Service = z.infer<typeof ServiceSchema>;

export function listServices(): Service[] {
  return all(
    ServiceSchema,
    "SELECT id, name, description FROM services ORDER BY id",
  );
}

const TicketRowSchema = z.object({
  id: z.number(),
  name: z.string(),
  serviceId: z.number(),
  serviceName: z.string(),
  requesterId: z.number(),
  requesterName: z.string(),
  priority: z.string(),
  descriptionHtml: z.string(),
  created: z.string(),
  initialActId: z.number(),
});
export type TicketRow = z.infer<typeof TicketRowSchema>;

const TICKETS = `
  SELECT t.id, t.name, t.service_id AS serviceId, s.name AS serviceName,
    t.requester_id AS requesterId, p.name AS requesterName, t.priority,
    t.description_html AS descriptionHtml, t.created,
    (SELECT id FROM acts WHERE ticket_id = t.id AND is_initial = 1) AS initialActId
  FROM tickets t JOIN services s ON s.id = t.service_id JOIN persons p ON p.id = t.requester_id`;

/** Every ticket, newest first. */
export function listTickets(): TicketRow[] {
  return all(TicketRowSchema, `${TICKETS} ORDER BY t.id DESC`);
}

export function findTicket(id: number): TicketRow | undefined {
  return all(TicketRowSchema, `${TICKETS} WHERE t.id = ?`, id)[0];
}

export interface NewAttachment {
  name: string;
  contentType: string;
  content: Uint8Array;
}

export interface NewAct {
  ticketId: number;
  kind: string;
  subject: string;
  contentHtml: string | null;
  fromName: string;
  attachments: NewAttachment[];
}

/** Adds an item to the ticket's log with its attachments; returns its id. */
export function insertAct(act: NewAct, isInitial = false): number {
  const id = insert(
    "INSERT INTO acts (ticket_id, kind, subject, content_html, from_name, created, is_initial) VALUES (?, ?, ?, ?, ?, ?, ?)",
    act.ticketId,
    act.kind,
    act.subject,
    act.contentHtml,
    act.fromName,
    now(),
    isInitial ? 1 : 0,
  );
  for (const attachment of act.attachments) {
    insert(
      "INSERT INTO attachments (act_id, name, content_type, content) VALUES (?, ?, ?, ?)",
      id,
      attachment.name,
      attachment.contentType,
      attachment.content,
    );
  }
  return id;
}

export interface NewTicket {
  name: string;
  serviceId: number;
  requester: Person;
  priority: string;
  descriptionHtml: string;
  attachments: NewAttachment[];
}

/** Creates the ticket and its initial log item, which holds the attachments; returns its id. */
export function insertTicket(ticket: NewTicket): number {
  db.exec("BEGIN");
  try {
    const id = insert(
      "INSERT INTO tickets (name, service_id, requester_id, priority, description_html, created) VALUES (?, ?, ?, ?, ?, ?)",
      ticket.name,
      ticket.serviceId,
      ticket.requester.id,
      ticket.priority,
      ticket.descriptionHtml,
      now(),
    );
    insertAct(
      {
        ticketId: id,
        kind: "Form",
        subject: ticket.name,
        contentHtml: ticket.descriptionHtml,
        fromName: ticket.requester.name,
        attachments: ticket.attachments,
      },
      true,
    );
    db.exec("COMMIT");
    return id;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const ActRowSchema = z.object({
  id: z.number(),
  ticketId: z.number(),
  kind: z.string(),
  subject: z.string(),
  contentHtml: z.string().nullable(),
  fromName: z.string(),
  created: z.string(),
  isInitial: z.number().transform((value) => value === 1),
});
export type ActRow = z.infer<typeof ActRowSchema>;

const AttachmentInfoSchema = z.object({
  id: z.number(),
  actId: z.number(),
  name: z.string(),
  contentType: z.string(),
});
export type AttachmentInfo = z.infer<typeof AttachmentInfoSchema>;

/** Sets a ticket's priority; false when there is no such ticket. */
export function updateTicketPriority(id: number, priority: string): boolean {
  const result = db
    .prepare("UPDATE tickets SET priority = ? WHERE id = ?")
    .run(priority, id);
  return result.changes > 0;
}

/** Sets a ticket's name. */
export function updateTicketName(id: number, name: string): void {
  db.prepare("UPDATE tickets SET name = ? WHERE id = ?").run(name, id);
}

/** The ticket's log, newest first, each item with its attachments (without content). */
export function listActs(
  ticketId: number,
): (ActRow & { attachments: AttachmentInfo[] })[] {
  const acts = all(
    ActRowSchema,
    `SELECT id, ticket_id AS ticketId, kind, subject, content_html AS contentHtml,
      from_name AS fromName, created, is_initial AS isInitial
    FROM acts WHERE ticket_id = ? ORDER BY id DESC`,
    ticketId,
  );
  const attachments = all(
    AttachmentInfoSchema,
    `SELECT a.id, a.act_id AS actId, a.name, a.content_type AS contentType
    FROM attachments a JOIN acts ON acts.id = a.act_id WHERE acts.ticket_id = ? ORDER BY a.id`,
    ticketId,
  );
  return acts.map((act) => ({
    ...act,
    attachments: attachments.filter(
      (attachment) => attachment.actId === act.id,
    ),
  }));
}

const AttachmentSchema = z.object({
  id: z.number(),
  name: z.string(),
  contentType: z.string(),
  content: z.instanceof(Uint8Array),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

export function findAttachment(id: number): Attachment | undefined {
  return all(
    AttachmentSchema,
    "SELECT id, name, content_type AS contentType, content FROM attachments WHERE id = ?",
    id,
  )[0];
}

/**
 * Deletes every ticket except those in `keep`, with their logs and
 * attachments; returns how many were deleted. Ids are never reused, so a
 * reporter still holding a deleted ticket's id never finds another ticket
 * under it.
 */
export function deleteTickets(keep: number[]): number {
  const kept = JSON.stringify(keep);
  const others = "NOT IN (SELECT value FROM json_each(?))";
  db.exec("BEGIN");
  try {
    db.prepare(
      `DELETE FROM attachments WHERE act_id IN (SELECT id FROM acts WHERE ticket_id ${others})`,
    ).run(kept);
    db.prepare(`DELETE FROM acts WHERE ticket_id ${others}`).run(kept);
    const { changes } = db
      .prepare(`DELETE FROM tickets WHERE id ${others}`)
      .run(kept);
    db.exec("COMMIT");
    return Number(changes);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** ALVAO's time format: ISO 8601 with the local offset. */
function now(): string {
  return Temporal.Now.zonedDateTimeISO("Europe/Prague")
    .round("second")
    .toString({ timeZoneName: "never" });
}
