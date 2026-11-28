import { z } from "zod/v4";
import {
  ConsoleErrorSchema,
  FailedRequestSchema,
  JPEG_DATA_URL_PREFIX,
  type ReportInput,
} from "../shared/report.ts";
import { jsonParse } from "../shared/std.ts";
import { env } from "./env.ts";

// ALVAO Service Desk, the hospital's helpdesk: every report becomes a
// ticket there, created through its REST API v1.4 by an application
// account (HTTP Basic). The ticket carries the user's text, the page, the
// errors and the screenshot, and links to the replay in this portal.

const AUTHORIZATION = `Basic ${Buffer.from(`${env.ALVAO_USER}:${env.ALVAO_PASSWORD}`).toString("base64")}`;
const TIMEOUT_MS = 10_000;
/** Errors of each kind listed in the ticket; the replay shows them all. */
const LISTED_ERRORS = 10;

const PersonSchema = z.object({ id: z.number().int() });
const TicketSchema = z.object({ id: z.number().int() });

/** SD.CreateTicketRequest, the fields we fill. */
interface CreateTicketRequest {
  requester: { id: number };
  serviceId: number;
  name: string;
  descriptionHtml: string;
  attachments: { name: string; contentType: string; contentBytes: string }[];
}

/** GET `path`, or POST `body` to it; throws on a failed call or an unexpected answer. */
async function call<T>(
  path: string,
  schema: z.ZodType<T>,
  body?: CreateTicketRequest,
): Promise<T> {
  const response = await fetch(`${env.ALVAO_URL}${path}`, {
    method: body === undefined ? "GET" : "POST",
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

/** Creates the ticket of report `id`; returns the ticket's id. */
export async function createTicket(
  id: number,
  report: ReportInput,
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
    requester: { id: requester.id },
    serviceId: env.ALVAO_SERVICE_ID,
    name: ticketName(report),
    descriptionHtml: String(await (<Description id={id} report={report} />)),
    attachments:
      report.screenshot === ""
        ? []
        : [
            {
              name: `hlaseni-${String(id)}.jpg`,
              contentType: "image/jpeg",
              contentBytes: report.screenshot.slice(
                JPEG_DATA_URL_PREFIX.length,
              ),
            },
          ],
  });
  return ticket.id;
}
