import type { HonoRequest } from "hono";

// Who sent a report (error-categorization.md, D10): what staff used to type
// into the helpdesk form by hand. It is taken on the server, never from
// fields the extension sends, so it can be trusted. It is stored with the
// report and shown to ONIS, and never goes to the triage model (D11).

export interface Identity {
  name: string;
  login: string;
  role: string;
  department: string;
  workstation: string;
  nisVersion: string;
}

/**
 * The identity behind a report request. A fixed test user for now: in
 * production this reads the authenticated NIS session or AD (the request's
 * Kerberos/NTLM user, looked up in the hospital directory).
 */
export function identityOf(_request: HonoRequest): Identity {
  return {
    name: "MUDr. Jana Testová",
    login: "testova",
    role: "Lékař",
    department: "Klinika komplexní onkologické péče, ambulance",
    workstation: "MOU-AMB-PC042",
    nisVersion: "Chameleon (testovací)",
  };
}
