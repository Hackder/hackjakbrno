import { html, raw } from "hono/html";

import type { ActRow, AttachmentInfo, TicketRow } from "./db.ts";

// The helpdesk's web view for the demo: the ticket list (refreshing itself,
// so a reported problem shows up on its own) and one ticket with its log.

type Act = ActRow & { attachments: AttachmentInfo[] };

const STYLE = `
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.45 "Segoe UI", system-ui, sans-serif; color: #1f2933; background: #f3f4f6; }
  a { color: #0b5cad; text-decoration: none; }
  a:hover { text-decoration: underline; }
  header { display: flex; align-items: center; gap: 24px; padding: 0 24px; height: 48px; background: #12355b; color: #fff; }
  header strong { font-size: 16px; letter-spacing: .02em; }
  header nav a { color: #d6e4f5; }
  main { max-width: 1200px; margin: 24px auto; padding: 0 24px; }
  h1 { font-size: 20px; font-weight: 600; margin: 0 0 16px; }
  .card { background: #fff; border: 1px solid #dde1e6; border-radius: 4px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid #eceff2; vertical-align: top; }
  th { font-weight: 600; color: #52606d; background: #f8f9fb; font-size: 13px; }
  tr:hover td { background: #f5f9ff; }
  .muted { color: #6b7785; }
  .badge { display: inline-block; padding: 1px 8px; border-radius: 10px; font-size: 12px; background: #e4ecf7; color: #12355b; }
  .badge.High, .badge.Critical { background: #fde2e1; color: #a4262c; }
  .layout { display: grid; grid-template-columns: 1fr 300px; gap: 16px; align-items: start; }
  .section { padding: 16px 20px; border-bottom: 1px solid #eceff2; }
  .section:last-child { border-bottom: 0; }
  .section h2 { font-size: 15px; margin: 0 0 10px; }
  dl { margin: 0; padding: 16px 20px; display: grid; gap: 10px; }
  dt { font-size: 12px; color: #6b7785; }
  dd { margin: 0; }
  .description table { width: auto; }
  .description th, .description td { padding: 2px 12px 2px 0; border: 0; background: none; }
  .attachments { display: flex; flex-wrap: wrap; gap: 12px; }
  .attachments img { max-width: 100%; border: 1px solid #dde1e6; display: block; }
  .attachments figure { margin: 0; }
  .act { padding: 12px 20px; border-bottom: 1px solid #eceff2; }
  .act:last-child { border-bottom: 0; }
  .act .meta { font-size: 12px; color: #6b7785; }
  .empty { padding: 40px; text-align: center; color: #6b7785; }
`;

function layout(title: string, body: ReturnType<typeof html>, refresh = false) {
  return html`<!doctype html>
    <html lang="cs">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        ${refresh ? html`<meta http-equiv="refresh" content="5" />` : ""}
        <!-- Links in tickets lead out of ALVAO (the portal, its replays): a new tab. -->
        <base target="_blank" />
        <title>${title}</title>
        <style>
          ${raw(STYLE)}
        </style>
      </head>
      <body>
        <header>
          <strong>Service Desk</strong>
          <nav><a href="/" target="_self">Požadavky</a></nav>
          <span class="muted">Masarykův onkologický ústav · ONIS</span>
        </header>
        <main>${body}</main>
      </body>
    </html>`;
}

// ALVAO's priorities (the API's values) as its Czech UI names them.
const PRIORITY_LABEL = new Map([
  ["Planning", "Plánování"],
  ["Low", "Nízká"],
  ["Medium", "Střední"],
  ["High", "Vysoká"],
  ["Critical", "Kritická"],
]);

function time(iso: string): string {
  return Temporal.ZonedDateTime.from(`${iso}[Europe/Prague]`).toLocaleString(
    "cs-CZ",
    {
      day: "numeric",
      month: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    },
  );
}

export function ticketListPage(tickets: TicketRow[]) {
  const rows = tickets.map(
    (ticket) =>
      html`<tr>
        <td>
          <a href="/Ticket/${ticket.id}" target="_self">T${ticket.id}SD</a>
        </td>
        <td>
          <a href="/Ticket/${ticket.id}" target="_self">${ticket.name}</a>
        </td>
        <td class="muted">${ticket.serviceName}</td>
        <td>${ticket.requesterName}</td>
        <td>
          <span class="badge ${ticket.priority}"
            >${PRIORITY_LABEL.get(ticket.priority) ?? ticket.priority}</span
          >
        </td>
        <td>Nový</td>
        <td class="muted">${time(ticket.created)}</td>
      </tr>`,
  );
  return layout(
    "Požadavky",
    html`<h1>Požadavky</h1>
      <div class="card">
        ${
          tickets.length === 0
            ? html`<p class="empty">Žádné požadavky.</p>`
            : html`<table>
                <thead>
                  <tr>
                    <th>Číslo</th>
                    <th>Název</th>
                    <th>Služba</th>
                    <th>Žadatel</th>
                    <th>Priorita</th>
                    <th>Stav</th>
                    <th>Vytvořeno</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows}
                </tbody>
              </table>`
        }
      </div>`,
    true,
  );
}

function attachmentList(attachments: AttachmentInfo[]) {
  return html`<div class="attachments">
    ${attachments.map((attachment) =>
      attachment.contentType.startsWith("image/")
        ? html`<figure>
            <a href="/files/${attachment.id}"
              ><img src="/files/${attachment.id}" alt="${attachment.name}"
            /></a>
            <figcaption class="muted">${attachment.name}</figcaption>
          </figure>`
        : html`<a href="/files/${attachment.id}">${attachment.name}</a>`,
    )}
  </div>`;
}

export function ticketPage(ticket: TicketRow, acts: Act[]) {
  const initial = acts.find((act) => act.isInitial);
  const log = acts.filter((act) => !act.isInitial);
  return layout(
    `T${String(ticket.id)}SD ${ticket.name}`,
    html`<p class="muted">
        <a href="/" target="_self">Požadavky</a> › T${ticket.id}SD
      </p>
      <h1>T${ticket.id}SD ${ticket.name}</h1>
      <div class="layout">
        <div class="card">
          <div class="section description">
            <h2>Popis</h2>
            ${raw(ticket.descriptionHtml)}
          </div>
          ${
            initial !== undefined && initial.attachments.length > 0
              ? html`<div class="section">
                  <h2>Přílohy</h2>
                  ${attachmentList(initial.attachments)}
                </div>`
              : ""
          }
          <div class="section"><h2>Záznamy</h2></div>
          ${
            log.length === 0
              ? html`<p class="act muted">Zatím žádné záznamy.</p>`
              : log.map(
                  (act) =>
                    html`<div class="act">
                      <div class="meta">
                        ${time(act.created)} · ${act.kind} · ${act.fromName}
                      </div>
                      <strong>${act.subject}</strong>
                      <div>${raw(act.contentHtml ?? "")}</div>
                      ${attachmentList(act.attachments)}
                    </div>`,
                )
          }
        </div>
        <div class="card">
          <dl>
            <div>
              <dt>Stav</dt>
              <dd>Nový</dd>
            </div>
            <div>
              <dt>Priorita</dt>
              <dd>
                <span class="badge ${ticket.priority}"
                  >${PRIORITY_LABEL.get(ticket.priority) ?? ticket.priority}</span
                >
              </dd>
            </div>
            <div>
              <dt>Služba</dt>
              <dd>${ticket.serviceName}</dd>
            </div>
            <div>
              <dt>Žadatel</dt>
              <dd>${ticket.requesterName}</dd>
            </div>
            <div>
              <dt>Vytvořeno</dt>
              <dd>${time(ticket.created)}</dd>
            </div>
            <div>
              <dt>Řešitel</dt>
              <dd class="muted">nepřiřazen</dd>
            </div>
          </dl>
        </div>
      </div>`,
  );
}
