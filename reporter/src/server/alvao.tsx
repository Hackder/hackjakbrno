import { z } from "zod/v4";
import {
  ConsoleErrorSchema,
  FailedRequestSchema,
  type ReportInput,
} from "../shared/report.ts";
import { jsonParse } from "../shared/std.ts";
import { env } from "./env.ts";
import type { Priority } from "./triage/decision.ts";

// ALVAO Service Desk, the hospital's helpdesk: every report becomes a
// ticket there, created through its REST API v1.4 by an application
// account (HTTP Basic). The ticket carries the user's text, the page, the
// errors, and links to the replay in this portal.

const AUTHORIZATION = `Basic ${Buffer.from(`${env.ALVAO_USER}:${env.ALVAO_PASSWORD}`).toString("base64")}`;
const TIMEOUT_MS = 10_000;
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
/** A ticket created without a priority gets this one. */
const DEFAULT_PRIORITY = "Medium";

const PersonSchema = z.object({ id: z.number().int() });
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

/** SD.UpdateTicketRequest: only the properties to change. */
interface UpdateTicketRequest {
  priority: (typeof ALVAO_PRIORITY)[Priority];
}

/**
 * GET `path`, or POST or PATCH `body` to it; throws on a failed call or an
 * unexpected answer. An empty answer (204) is parsed as undefined.
 */
async function call<T>(
  path: string,
  schema: z.ZodType<T>,
  request?:
    | { method: "POST"; body: CreateTicketRequest }
    | { method: "PATCH"; body: UpdateTicketRequest },
): Promise<T> {
  const body = request?.body;
  const response = await fetch(`${env.ALVAO_URL}${path}`, {
    method: request?.method ?? "GET",
    headers: {
      Authorization: AUTHORIZATION,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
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

/** The ticket's title: the first line of the user's text, else the screen. */
function ticketName({ message, pageTitle }: ReportInput): string {
  const firstLine = message.split("\n", 1)[0]?.trim() ?? "";
  const screen = pageTitle === "" ? "NIS" : pageTitle;
  const name = firstLine === "" ? `Problém v NIS: ${screen}` : firstLine;
  return name.length > 100 ? `${name.slice(0, 99)}…` : name;
}

interface DescriptionProps {
  id: number;
  report: ReportInput;
}

function Description({ id, report }: DescriptionProps) {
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
        <a href={new URL(`/reports/${String(id)}`, env.PORTAL_URL).href}>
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
  id: number,
  report: ReportInput & { suggestedPriority: Priority | null },
): Promise<number> {
  // OData string literal: a quote is doubled.
  const query = encodeURIComponent(env.ALVAO_REQUESTER.replaceAll("'", "''"));
  const [requester] = await call(
    `/users/suggestRequesters(query='${query}')`,
    z.array(PersonSchema),
  );
  if (requester === undefined) {
    throw new Error(`ALVAO finds no requester "${env.ALVAO_REQUESTER}"`);
  }
  const ticket = await call("/tickets", TicketSchema, {
    method: "POST",
    body: {
      requester: { id: requester.id },
      serviceId: env.ALVAO_SERVICE_ID,
      name: ticketName(report),
      descriptionHtml: String(await (<Description id={id} report={report} />)),
      ...(report.suggestedPriority !== null && {
        priority: ALVAO_PRIORITY[report.suggestedPriority],
      }),
    },
  });
  return ticket.id;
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
  ticketId: number,
  priority: Priority,
): Promise<boolean> {
  const path = `/tickets/${String(ticketId)}`;
  const wanted = ALVAO_PRIORITY[priority];
  const { priority: current } = await call(path, TicketSchema);
  if (current === wanted) {
    return true;
  }
  if (current !== DEFAULT_PRIORITY) {
    return false;
  }
  await call(path, z.undefined(), {
    method: "PATCH",
    body: { priority: wanted },
  });
  return true;
}
