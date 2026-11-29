import { serve } from "@hono/node-server";
import { sValidator } from "@hono/standard-validator";
import { Hono } from "hono";
import { basicAuth } from "hono/basic-auth";
import { HTTPException } from "hono/http-exception";
import { z } from "zod/v4";

import {
  type ActRow,
  type AttachmentInfo,
  deleteTickets,
  findAttachment,
  findTicket,
  insertAct,
  insertTicket,
  listActs,
  listPersons,
  listServices,
  listTickets,
  type Person,
  type TicketRow,
  updateTicketName,
  updateTicketPriority,
} from "./db.ts";
import { ticketListPage, ticketPage } from "./page.ts";

// A stand-in for the hospital's ALVAO Service Desk: the endpoints of its
// REST API v1.4 that the reporter calls, in the same JSON shapes, and a
// page that lists the tickets for the demo.

// oxlint-disable-next-line no-restricted-properties -- a scratch port for tests
const PORT = Number(process.env.ALVAO_PORT ?? 5191);
/** The application account the reporter signs in with (HTTP Basic). */
const ACCOUNT = { username: "reporter", password: "reporter" };

const PRIORITIES = ["Planning", "Low", "Medium", "High", "Critical"] as const;
const ACT_KINDS = [
  "Email",
  "PhoneCall",
  "Meeting",
  "Letter",
  "VoiceMessage",
  "PaperNote",
  "Form",
  "Note",
  "Process",
  "Other",
  "Notification",
] as const;

const AttachmentInputSchema = z.object({
  name: z.string().min(1),
  contentType: z.string().default("application/octet-stream"),
  contentBytes: z.base64(),
});

const CreateTicketRequestSchema = z.object({
  requester: z.object({
    id: z.number().int().optional(),
    name: z.string().nullish(),
    email: z.string().nullish(),
  }),
  serviceId: z.number().int(),
  name: z.string().default(""),
  descriptionHtml: z.string().default(""),
  priority: z.enum(PRIORITIES).default("Medium"),
  attachments: z.array(AttachmentInputSchema).default([]),
});

// PATCH /tickets/{id}: "set only properties to change" (ALVAO's UpdateTicket,
// as in its Power Platform connector's API definition). Of its columns only
// the priority and the name, the ones the reporter changes.
const UpdateTicketRequestSchema = z.object({
  priority: z.enum(PRIORITIES).optional(),
  name: z.string().min(1).optional(),
});

const CreateActRequestSchema = z.object({
  kind: z.enum(ACT_KINDS),
  subject: z.string(),
  contentHtml: z.string().nullish(),
  attachments: z.array(AttachmentInputSchema).default([]),
});

const IdParamSchema = z.object({ id: z.coerce.number().int() });

/** sValidator's hook: a failed validation answers 400 with ALVAO's `{ message }`. */
function rejectInvalid(result: {
  success: boolean;
  error?: readonly { message: string; path?: readonly unknown[] }[];
}): void {
  if (!result.success) {
    const detail = (result.error ?? [])
      .map(
        (issue) =>
          `${(issue.path ?? []).map(String).join(".")}: ${issue.message}`,
      )
      .join("; ");
    throw new HTTPException(400, { message: `Invalid request (${detail}).` });
  }
}

function notFound(what: string): never {
  throw new HTTPException(404, { message: `${what} not found.` });
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function decodeAttachments(
  attachments: z.infer<typeof AttachmentInputSchema>[],
): { name: string; contentType: string; content: Uint8Array }[] {
  return attachments.map(({ name, contentType, contentBytes }) => ({
    name,
    contentType,
    content: Buffer.from(contentBytes, "base64"),
  }));
}

function personJson(person: Person) {
  return {
    id: person.id,
    name: person.name,
    email: person.email,
    department: person.department,
    workPosition: person.workPosition,
    login: person.login,
    organization: "Masarykův onkologický ústav",
  };
}

function ticketJson(ticket: TicketRow) {
  return {
    id: ticket.id,
    name: ticket.name,
    nameShort: ticket.name,
    messageTag: `T${String(ticket.id)}SD`,
    priority: ticket.priority,
    impact: "Medium",
    urgency: "Medium",
    serviceId: ticket.serviceId,
    serviceName: ticket.serviceName,
    requesterId: ticket.requesterId,
    requesterName: ticket.requesterName,
    requestedForId: ticket.requesterId,
    requestedForName: ticket.requesterName,
    solverId: null,
    solverName: null,
    stateId: 1,
    stateName: "Nový",
    state: { id: 1, name: "Nový", order: 1, behavior: "NewRequest" },
    createdDate: ticket.created,
    resolvedDate: null,
    closedDate: null,
    initialActId: ticket.initialActId,
    descriptionHtml: ticket.descriptionHtml,
    _links: { self: { href: `tickets/${String(ticket.id)}` } },
  };
}

function actJson(act: ActRow & { attachments: AttachmentInfo[] }) {
  return {
    id: act.id,
    kind: act.kind,
    subject: act.subject,
    contentHtml: act.contentHtml,
    created: act.created,
    from: act.fromName,
    isInitialAct: act.isInitial,
    attachments: act.attachments.map(({ id, name }) => ({
      id,
      name,
      link: `attachments/${String(id)}`,
    })),
    _links: {
      self: { href: `acts/${String(act.id)}` },
      ticket: { href: `tickets/${String(act.ticketId)}` },
    },
  };
}

const api = new Hono()
  .use(
    basicAuth({
      ...ACCOUNT,
      invalidUserMessage: { message: "Invalid user name or password." },
    }),
  )
  .post(
    "/tickets",
    sValidator("json", CreateTicketRequestSchema, rejectInvalid),
    (context) => {
      const request = context.req.valid("json");
      const { id, email, name } = request.requester;
      const requester = listPersons().find(
        (person) =>
          person.id === id ||
          (email != null && fold(person.email) === fold(email)) ||
          (name != null && fold(person.name) === fold(name)),
      );
      if (requester === undefined) {
        throw new HTTPException(400, { message: "Requester not found." });
      }
      if (!listServices().some((service) => service.id === request.serviceId)) {
        throw new HTTPException(400, { message: "Service not found." });
      }
      const ticketId = insertTicket({
        name: request.name,
        serviceId: request.serviceId,
        requester,
        priority: request.priority,
        descriptionHtml: request.descriptionHtml,
        attachments: decodeAttachments(request.attachments),
      });
      const ticket = findTicket(ticketId) ?? notFound("Ticket");
      context.header("Location", `/tickets/${String(ticketId)}`);
      return context.json(ticketJson(ticket), 201);
    },
  )
  // OData query options, the part the reporter uses: $filter with one
  // contains(name|descriptionHtml,'text') ('' escapes a quote), and $top.
  .get(
    "/tickets",
    sValidator(
      "query",
      z.object({
        $filter: z.string().optional(),
        $top: z.coerce.number().int().positive().optional(),
      }),
      rejectInvalid,
    ),
    (context) => {
      const { $filter, $top } = context.req.valid("query");
      const contains =
        $filter === undefined
          ? undefined
          : (/^contains\((name|descriptionHtml),'(.*)'\)$/su.exec($filter) ??
            undefined);
      if ($filter !== undefined && contains === undefined) {
        throw new HTTPException(400, { message: "Unsupported $filter." });
      }
      const [, field, text = ""] = contains ?? [];
      const tickets = listTickets()
        .filter(
          (ticket) =>
            field === undefined ||
            (field === "name" ? ticket.name : ticket.descriptionHtml).includes(
              text.replaceAll("''", "'"),
            ),
        )
        .slice(0, $top)
        .map(ticketJson);
      return context.json({ "@odata.count": tickets.length, value: tickets });
    },
  )
  .get(
    "/tickets/:id",
    sValidator("param", IdParamSchema, rejectInvalid),
    (context) =>
      context.json(
        ticketJson(
          findTicket(context.req.valid("param").id) ?? notFound("Ticket"),
        ),
      ),
  )
  .patch(
    "/tickets/:id",
    sValidator("param", IdParamSchema, rejectInvalid),
    sValidator("json", UpdateTicketRequestSchema, rejectInvalid),
    (context) => {
      const { id } = context.req.valid("param");
      const { priority, name } = context.req.valid("json");
      if (findTicket(id) === undefined) {
        notFound("Ticket");
      }
      if (priority !== undefined) {
        updateTicketPriority(id, priority);
      }
      if (name !== undefined) {
        updateTicketName(id, name);
      }
      return context.body(null, 204);
    },
  )
  .get(
    "/tickets/:id/log",
    sValidator("param", IdParamSchema, rejectInvalid),
    (context) => {
      const { id } = context.req.valid("param");
      if (findTicket(id) === undefined) {
        notFound("Ticket");
      }
      const acts = listActs(id).map(actJson);
      return context.json({ "@odata.count": acts.length, value: acts });
    },
  )
  .post(
    "/tickets/:id/log",
    sValidator("param", IdParamSchema, rejectInvalid),
    sValidator("json", CreateActRequestSchema, rejectInvalid),
    (context) => {
      const { id } = context.req.valid("param");
      const request = context.req.valid("json");
      if (findTicket(id) === undefined) {
        notFound("Ticket");
      }
      const actId = insertAct({
        ticketId: id,
        kind: request.kind,
        subject: request.subject,
        contentHtml: request.contentHtml ?? null,
        fromName: ACCOUNT.username,
        attachments: decodeAttachments(request.attachments),
      });
      const act =
        listActs(id).find((item) => item.id === actId) ?? notFound("Act");
      context.header("Location", `/acts/${String(actId)}`);
      return context.json(actJson(act), 201);
    },
  )
  .get(
    "/attachments/:id",
    sValidator("param", IdParamSchema, rejectInvalid),
    (context) => {
      const attachment =
        findAttachment(context.req.valid("param").id) ?? notFound("Attachment");
      return context.json({
        id: attachment.id,
        name: attachment.name,
        contentType: attachment.contentType,
        contentBytes: Buffer.from(attachment.content).toString("base64"),
      });
    },
  )
  .get("/services", (context) => {
    const services = listServices().map((service) => ({
      id: service.id,
      name: service.name,
      nameShort: service.name.split("/").at(-1) ?? service.name,
      description: service.description,
      isFolder: false,
      _links: { self: { href: `services/${String(service.id)}` } },
    }));
    return context.json({ "@odata.count": services.length, value: services });
  })
  // OData function call: /users/suggestRequesters(query='...'), '' escapes a quote.
  .get("/users/:call", (context) => {
    const call = /^suggestRequesters\(query='(.*)'\)$/u.exec(
      context.req.param("call"),
    );
    const query = call?.[1] ?? notFound("Function");
    const words = fold(query.replaceAll("''", "'"))
      .split(/\s+/u)
      .filter(Boolean);
    // A login matches exactly and alone; anything else by words of the name
    // and email.
    const login = listPersons().filter(
      (person) =>
        person.login !== "" &&
        fold(person.login) === fold(query.replaceAll("''", "'")),
    );
    if (login.length > 0) {
      return context.json(login.map(personJson));
    }
    const persons = listPersons().filter((person) => {
      const text = fold(`${person.name} ${person.email}`);
      return words.every((word) => text.includes(word));
    });
    return context.json(persons.map(personJson));
  });

// Not ALVAO's: the demo's reset. Deletes every ticket except the ids in
// `keep` (e.g. the tickets the reporter's reports hold); all without a
// body. A body that is not that JSON deletes nothing.
const admin = new Hono().post("/reset-db", async (context) => {
  let keep: number[] = [];
  if ((await context.req.text()) !== "") {
    try {
      keep = z
        .object({ keep: z.array(z.number().int()) })
        .parse(await context.req.json()).keep;
    } catch {
      throw new HTTPException(400, {
        message: 'Invalid request (expected no body or {"keep": [ids]}).',
      });
    }
  }
  return context.json({ deleted: deleteTickets(keep) });
});

const app = new Hono()
  .route("/AlvaoRestApi/v1", api)
  .route("/admin-api", admin)
  .get("/", (context) => context.html(ticketListPage(listTickets())))
  .get(
    "/Ticket/:id",
    sValidator("param", IdParamSchema, rejectInvalid),
    (context) => {
      const { id } = context.req.valid("param");
      return context.html(
        ticketPage(findTicket(id) ?? notFound("Ticket"), listActs(id)),
      );
    },
  )
  .get(
    "/files/:id",
    sValidator("param", IdParamSchema, rejectInvalid),
    (context) => {
      const attachment =
        findAttachment(context.req.valid("param").id) ?? notFound("Attachment");
      return context.body(new Uint8Array(attachment.content), 200, {
        "Content-Type": attachment.contentType,
      });
    },
  );

app.onError((error, context) => {
  if (error instanceof HTTPException) {
    return error.res ?? context.json({ message: error.message }, error.status);
  }
  console.error(error);
  return context.json({ message: "Internal server error." }, 500);
});

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`\n  ALVAO (fake)   http://localhost:${String(info.port)}\n`);
});
