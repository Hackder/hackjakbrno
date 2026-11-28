import { z } from "zod/v4";
import {
  ConsoleErrorSchema,
  FailedRequestSchema,
  type ReportInput,
} from "../shared/report.ts";
import { jsonParse } from "../shared/std.ts";
import type { Settings } from "./settings.ts";
import { PRIORITIES, type Priority } from "./triage/decision.ts";

// ALVAO Service Desk, the hospital's helpdesk: every report becomes a
// ticket there, created through its REST API v1.4 by an application
// account (HTTP Basic). The ticket carries the user's text, the page, the
// errors, and links to the replay in this portal. The connection and the
// ticket's fields are settings (system alvao), passed in by
// state.ts at use time.

/** Errors of each kind listed in the ticket; the replay shows them all. */
const LISTED_ERRORS = 10;

// ONIS's levels (the model's suggestion, triage/) as ALVAO ticket
// priorities. Only the level goes to ALVAO, never the probabilities (D7).
// ALVAO's fifth level, Planning, is not one of ONIS's.
const ALVAO_PRIORITY = {
  Kritická: "Critical",
  Vysoká: "High",
  Střední: "Medium",
  Nízká: "Low",
} as const satisfies Record<Priority, string>;
/** A ticket created without a priority gets ALVAO's Medium. */
const DEFAULT_PRIORITY = "Střední" satisfies Priority;

/** A person; `login` (the NIS login) only where ALVAO gives it. */
const PersonSchema = z.object({
  id: z.number().int(),
  login: z.string().optional(),
});
const TicketSchema = z.object({ id: z.number().int(), priority: z.string() });

/** SD.CreateTicketRequest, the fields we fill. */
interface CreateTicketRequest {
  requester: { id: number };
  serviceId: number;
  name: string;
  descriptionHtml: string;
  /** ALVAO's default (Medium) when left out. */
  priority?: (typeof ALVAO_PRIORITY)[Priority];
}

/** SD.CreateActRequest (a ticket log item), the fields we fill. */
interface CreateActRequest {
  kind: "Note";
  subject: string;
  contentHtml: string;
  attachments: { name: string; contentType: string; contentBytes: string }[];
}

/** SD.UpdateTicketRequest: only the properties to change. */
interface UpdateTicketRequest {
  priority?: (typeof ALVAO_PRIORITY)[Priority];
  name?: string;
}

/**
 * GET `path`, or POST or PATCH `body` to it; throws on a failed call or an
 * unexpected answer. An empty answer (204) is parsed as undefined.
 */
async function call<T>(
  { url, user, password, timeoutMs }: Settings["alvao"],
  path: string,
  schema: z.ZodType<T>,
  request?:
    | { method: "POST"; body: CreateTicketRequest | CreateActRequest }
    | { method: "PATCH"; body: UpdateTicketRequest },
): Promise<T> {
  const body = request?.body;
  const response = await fetch(`${url}${path}`, {
    method: request?.method ?? "GET",
    headers: {
      Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `ALVAO ${path} answered ${String(response.status)}: ${text.slice(0, 500)}`,
    );
  }
  if (text === "") {
    return schema.parse(undefined);
  }
  const json = jsonParse(text);
  if (!json.ok) {
    throw new Error(`ALVAO ${path} answered no JSON: ${text.slice(0, 500)}`);
  }
  return schema.parse(json.value);
}

/**
 * The ticket's name: the model's title, else the first line of the user's
 * text, else the screen.
 */
function ticketName({
  title,
  message,
  pageTitle,
}: Pick<ReportInput, "message" | "pageTitle"> & {
  title: string | null;
}): string {
  const firstLine = message.split("\n", 1)[0]?.trim() ?? "";
  const screen = pageTitle === "" ? "NIS" : pageTitle;
  const name =
    title ?? (firstLine === "" ? `Problém v NIS: ${screen}` : firstLine);
  return name.length > 100 ? `${name.slice(0, 99)}…` : name;
}

interface DescriptionProps {
  id: number;
  report: Omit<ReportInput, "attachments">;
  portalUrl: string;
}

function Description({ id, report, portalUrl }: DescriptionProps) {
  const failedRequests = report.events.flatMap((event) => {
    const parsed = FailedRequestSchema.safeParse(event);
    return parsed.success
      ? [{ at: event.timestamp, ...parsed.data.data.payload }]
      : [];
  });
  const consoleErrors = report.events.flatMap((event) => {
    const parsed = ConsoleErrorSchema.safeParse(event);
    return parsed.success
      ? [
          {
            at: event.timestamp,
            text: parsed.data.data.payload.payload.join(" "),
          },
        ]
      : [];
  });
  return (
    <>
      {report.message === "" ? (
        <p>
          <i>Uživatel nepřipsal popis.</i>
        </p>
      ) : (
        <p style={{ whiteSpace: "pre-line" }}>{report.message}</p>
      )}
      <p>
        <a href={new URL(`/reports/${String(id)}`, portalUrl).href}>
          Záznam obrazovky před nahlášením (hlášení č. {id})
        </a>
      </p>
      <table>
        <tr>
          <th>Obrazovka</th>
          <td>{report.pageTitle}</td>
        </tr>
        <tr>
          <th>Adresa</th>
          <td>{report.pageUrl}</td>
        </tr>
        <tr>
          <th>Uživatel NIS</th>
          <td>
            {report.nisUser === undefined || report.nisUser === ""
              ? "neznámý"
              : report.nisUser}
            {report.nisDepartment === undefined || report.nisDepartment === ""
              ? ""
              : `, oddělení ${report.nisDepartment}`}
          </td>
        </tr>
        <tr>
          <th>Prohlížeč</th>
          <td>{report.userAgent}</td>
        </tr>
      </table>
      <p>
        <b>Neúspěšné požadavky: {failedRequests.length}</b>
      </p>
      <ul>
        {failedRequests.slice(-LISTED_ERRORS).map((request) => (
          <li key={request.at}>
            {request.status === 0 ? "bez odpovědi" : request.status}{" "}
            {request.method} {request.url}
          </li>
        ))}
      </ul>
      <p>
        <b>Chyby v konzoli: {consoleErrors.length}</b>
      </p>
      <ul>
        {consoleErrors.slice(-LISTED_ERRORS).map((error) => (
          <li key={error.at}>{error.text.slice(0, 500)}</li>
        ))}
      </ul>
    </>
  );
}

/**
 * Creates the ticket of report `id`, with the model's suggestion as its
 * priority when there is one (else ALVAO's default); returns its id.
 */
export async function createTicket(
  { alvao }: Settings,
  id: number,
  report: Omit<ReportInput, "attachments" | "hint"> & {
    title: string | null;
    suggestedPriority: Priority | null;
  },
): Promise<number> {
  // The requester: the person whose login is the NIS user who sent the
  // report (exactly: a login is a code, never a fuzzy first hit), else (none
  // sent, or ALVAO knows no such login) the default requester of the
  // settings, its search's first hit. Only a default unknown to ALVAO fails
  // (all reports alike), and the report waits for the retry pass.
  async function suggestRequesters(query: string) {
    // OData string literal: a quote is doubled.
    const literal = encodeURIComponent(query.replaceAll("'", "''"));
    return call(
      alvao,
      `/users/suggestRequesters(query='${literal}')`,
      z.array(PersonSchema),
    );
  }
  const nisUser = report.nisUser ?? "";
  const requester =
    (nisUser === ""
      ? undefined
      : (await suggestRequesters(nisUser)).find(
          (person) => person.login?.toLowerCase() === nisUser.toLowerCase(),
        )) ?? (await suggestRequesters(alvao.requester))[0];
  if (requester === undefined) {
    throw new Error(`ALVAO finds no requester "${alvao.requester}"`);
  }
  const ticket = await call(alvao, "/tickets", TicketSchema, {
    method: "POST",
    body: {
      requester: { id: requester.id },
      serviceId: alvao.serviceId,
      name: ticketName(report),
      descriptionHtml: String(
        await (
          <Description id={id} report={report} portalUrl={alvao.portalUrl} />
        ),
      ),
      ...(report.suggestedPriority !== null && {
        priority: ALVAO_PRIORITY[report.suggestedPriority],
      }),
    },
  });
  return ticket.id;
}

/**
 * The priority of ticket `ticketId` in ALVAO: one of ONIS's levels, else
 * ALVAO's own name for it (Planning, which ONIS does not use).
 */
export async function ticketPriority(
  { alvao }: Settings,
  ticketId: number,
): Promise<string> {
  const { priority } = await call(
    alvao,
    `/tickets/${String(ticketId)}`,
    TicketSchema,
  );
  return (
    PRIORITIES.find((level) => ALVAO_PRIORITY[level] === priority) ?? priority
  );
}

/**
 * Sets the priority of ticket `ticketId` to the model's suggestion, unless
 * a person has changed it in ALVAO since: that is when it is neither the
 * default it was created with nor the suggestion (pushed earlier), and then
 * it returns false and leaves the priority to ONIS. A person who sets
 * exactly the default by hand is not told apart from it.
 * PATCH /tickets/{id} with only the priority, answered 204: the shape of
 * ALVAO's UpdateTicket in its Power Platform connector's API definition,
 * not yet tried against the hospital's ALVAO.
 */
export async function pushPriority(
  settings: Settings,
  ticketId: number,
  priority: Priority,
): Promise<boolean> {
  const current = await ticketPriority(settings, ticketId);
  if (current === priority) {
    return true;
  }
  if (current !== DEFAULT_PRIORITY) {
    return false;
  }
  await call(settings.alvao, `/tickets/${String(ticketId)}`, z.undefined(), {
    method: "PATCH",
    body: { priority: ALVAO_PRIORITY[priority] },
  });
  return true;
}

/**
 * Renames ticket `ticketId` to the model's title, unless it no longer has
 * the name it was created with without one (a person renamed it in ALVAO):
 * then it returns false and leaves the name to ONIS. PATCH /tickets/{id}
 * with only the name, like `pushPriority`; not yet tried against the
 * hospital's ALVAO.
 */
export async function pushTitle(
  { alvao }: Settings,
  ticketId: number,
  report: Pick<ReportInput, "message" | "pageTitle"> & { title: string },
): Promise<boolean> {
  const path = `/tickets/${String(ticketId)}`;
  const { name } = await call(alvao, path, z.object({ name: z.string() }));
  const titled = ticketName(report);
  if (name === titled) {
    return true;
  }
  if (name !== ticketName({ ...report, title: null })) {
    return false;
  }
  await call(alvao, path, z.undefined(), {
    method: "PATCH",
    body: { name: titled },
  });
  return true;
}

/**
 * Adds the user's images to ticket `ticketId` as one log item. POST
 * /tickets/{id}/log with `attachments` ({ name, contentType, contentBytes
 * in base64 }): ALVAO's CreateRecordInTicketLog in its Power Platform
 * connector's API definition (the fake ALVAO takes the same), not yet tried
 * against the hospital's ALVAO.
 */
export async function pushAttachments(
  { alvao }: Settings,
  ticketId: number,
  attachments: { name: string; type: string; data: Buffer }[],
): Promise<void> {
  await call(alvao, `/tickets/${String(ticketId)}/log`, z.unknown(), {
    method: "POST",
    body: {
      kind: "Note",
      subject: "Přílohy z hlášení",
      contentHtml: "<p>Obrázky, které uživatel přiložil k hlášení.</p>",
      attachments: attachments.map(({ name, type, data }) => ({
        name,
        contentType: type,
        contentBytes: data.toString("base64"),
      })),
    },
  });
}
