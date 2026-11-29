import { z } from "zod/v4";
import {
  ConsoleErrorSchema,
  FailedRequestSchema,
  patientLabel,
  reporterLabel,
  type ReportInput,
} from "../shared/report.ts";
import type { HintResponse } from "../shared/hint.ts";
import { jsonParse } from "../shared/std.ts";
import type { Settings } from "./settings.ts";
import { PRIORITIES, type Priority } from "./triage/decision.ts";

// ALVAO Service Desk, the hospital's helpdesk: every report becomes a
// ticket there, created through its REST API v1.4 by an application
// account (HTTP Basic). The ticket carries everything the report has (who,
// where, when, the patient, the user's text, the help they saw, the errors,
// similar reports) and links to the replay in this portal. The connection and the
// ticket's fields are settings (system alvao), passed in by
// state.ts at use time.

/** The hospital's time zone: the report time in the ticket. */
const ZONE = "Europe/Prague";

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
  name: z.string().nullish(),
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

/** ALVAO's own tag of a ticket: "T48213SD". */
export function ticketTag(ticketId: number): string {
  return `T${String(ticketId)}SD`;
}

/** A report like the one filed (search/), as its ticket lists it. */
export interface SimilarTicket {
  id: number;
  ticketId: number | null;
  title: string | null;
  message: string;
  pageTitle: string;
  /** The same error signature ("stejná chyba"), not only alike. */
  sameError: boolean;
}

/**
 * What a ticket is made of: the report as stored (its events read back),
 * and what filing found out about it.
 */
export interface TicketReport extends Omit<
  ReportInput,
  "attachments" | "hint"
> {
  createdAt: Temporal.Instant;
  title: string | null;
  suggestedPriority: Priority | null;
  /** The help suggestion the user saw. */
  hint?: HintResponse | null;
  attachmentCount?: number;
  similar?: SimilarTicket[];
  /**
   * Unique to the report, written into the ticket: an earlier call that
   * failed after ALVAO created the ticket left it there to be found.
   */
  reference: string;
  /** An earlier call was made: look for its ticket before creating one. */
  retry?: boolean;
}

interface DescriptionProps {
  id: number;
  report: TicketReport;
  portalUrl: string;
  /** The reporter's name in ALVAO; "": ALVAO knows no such login. */
  requesterName: string;
}

// The ticket's description: a table of the key facts, then the user's text,
// the help they saw, the errors, the similar reports. Plain HTML that
// ALVAO's editor keeps: tables, headings, lists, links. Every link leads out
// of ALVAO, into this portal: a new tab, so ALVAO stays open.
function Description({
  id,
  report,
  portalUrl,
  requesterName,
}: DescriptionProps) {
  function portal(path: string): string {
    return new URL(path, portalUrl).href;
  }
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
  const facts: [string, string | null | undefined][] = [
    [
      "Nahlášeno",
      report.createdAt.toZonedDateTimeISO(ZONE).toLocaleString("cs-CZ", {
        dateStyle: "medium",
        timeStyle: "medium",
      }),
    ],
    ["Nahlásil(a)", reporterLabel(report, requesterName)],
    ["Pacient", patientLabel(report)],
    ["Obrazovka", report.pageTitle],
    ["Verze NIS", report.nisVersion],
    ["Adresa", report.pageUrl],
    ["Prohlížeč", report.userAgent],
    ["Odhad závažnosti", report.suggestedPriority],
    ["Přílohy", String(report.attachmentCount ?? 0)],
  ];
  const { hint, similar = [] } = report;
  return (
    <>
      <table>
        {facts.map(([label, value]) =>
          value == null || value === "" ? null : (
            <tr key={label}>
              <th>{label}</th>
              <td>{value}</td>
            </tr>
          ),
        )}
      </table>
      <p>
        <a
          href={portal(`/reports/${String(id)}`)}
          target="_blank"
          rel="noopener"
        >
          Záznam obrazovky před nahlášením (hlášení č. {id})
        </a>
      </p>
      <h3>Popis od uživatele</h3>
      {report.message === "" ? (
        <p>
          <i>Uživatel nepřipsal popis.</i>
        </p>
      ) : (
        <p style={{ whiteSpace: "pre-line" }}>{report.message}</p>
      )}
      {hint != null && hint.status === "hint" && (
        <>
          <h3>Nápověda, kterou uživatel viděl</h3>
          <p>{hint.text}</p>
          {hint.steps.length > 0 && (
            <ol>
              {hint.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          )}
          {hint.manuals.length > 0 && (
            <ul>
              {hint.manuals.map((manual) => (
                <li key={manual.url}>
                  <a href={portal(manual.url)} target="_blank" rel="noopener">
                    {manual.label === ""
                      ? manual.title
                      : `${manual.title}, ${manual.label}`}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <h3>Neúspěšné požadavky: {failedRequests.length}</h3>
      {failedRequests.length > 0 && (
        <ul>
          {failedRequests.slice(-LISTED_ERRORS).map((request) => (
            <li key={request.at}>
              {request.status === 0 ? "bez odpovědi" : request.status}{" "}
              {request.method} {request.url}
            </li>
          ))}
        </ul>
      )}
      <h3>Chyby v konzoli: {consoleErrors.length}</h3>
      {consoleErrors.length > 0 && (
        <ul>
          {consoleErrors.slice(-LISTED_ERRORS).map((error) => (
            <li key={error.at}>{error.text.slice(0, 500)}</li>
          ))}
        </ul>
      )}
      {similar.length > 0 && (
        <>
          <h3>Podobná hlášení</h3>
          <ul>
            {similar.map((other) => (
              <li key={other.id}>
                {other.ticketId === null
                  ? "bez tiketu"
                  : ticketTag(other.ticketId)}
                {": "}
                <a
                  href={portal(`/reports/${String(other.id)}`)}
                  target="_blank"
                  rel="noopener"
                >
                  {ticketName(other)} (hlášení č. {other.id})
                </a>
                {other.sameError ? ", stejná chyba" : ""}
              </li>
            ))}
          </ul>
        </>
      )}
      <p>
        <small>Značka hlášení: {report.reference}</small>
      </p>
    </>
  );
}

/**
 * Creates the ticket of report `id`, with the model's suggestion as its
 * priority when there is one (else ALVAO's default); returns its id. On a
 * retry, a ticket an earlier call created (its reference in the
 * description) is returned instead: one ticket per report. GET /tickets
 * with an OData $filter, as the fake ALVAO takes it; not yet tried against
 * the hospital's ALVAO.
 */
export async function createTicket(
  { alvao }: Settings,
  id: number,
  report: TicketReport,
): Promise<number> {
  if (report.retry === true) {
    const literal = encodeURIComponent(report.reference.replaceAll("'", "''"));
    const { value } = await call(
      alvao,
      `/tickets?$filter=contains(descriptionHtml,'${literal}')&$top=1`,
      z.object({ value: z.array(TicketSchema) }),
    );
    const existing = value[0];
    if (existing !== undefined) {
      return existing.id;
    }
  }
  // The requester: the person whose login is the NIS user who sent the
  // report (exactly: a login is a code, never a fuzzy first hit), else (none
  // sent, or ALVAO knows no such login) the default requester of the
  // settings, its search's first hit. A failed search for the NIS user (e.g.
  // ALVAO refusing an odd login) is an unknown login too; only the
  // default's failing or being unknown to ALVAO fails (all reports alike),
  // and the report waits for the retry pass.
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
  let found: z.infer<typeof PersonSchema>[] = [];
  if (nisUser !== "") {
    try {
      found = await suggestRequesters(nisUser);
    } catch (error) {
      console.warn(`ALVAO requester search failed: ${String(error)}`);
    }
  }
  const reporter = found.find(
    (person) => person.login?.toLowerCase() === nisUser.toLowerCase(),
  );
  const requester = reporter ?? (await suggestRequesters(alvao.requester))[0];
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
          <Description
            id={id}
            report={report}
            portalUrl={alvao.portalUrl}
            requesterName={reporter?.name ?? ""}
          />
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
  await call(settings.alvao, `/tickets/${String(ticketId)}`, z.unknown(), {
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
  await call(alvao, path, z.unknown(), {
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
