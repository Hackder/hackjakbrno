import { fold } from "../../shared/manuals.ts";
import type { ReportInput } from "../../shared/report.ts";

// What the extension reads off the NIS page, written for our mock Chameleon
// (chameleon/src/client/shell/Shell.tsx); rewritten for the real NIS at
// deployment. A fact the page does not show is "" (unknown), never an error.

function text(selector: string): string {
  return (document.querySelector(selector)?.textContent ?? "").trim();
}

// The screen the user is on, for the manuals "Pro tuto obrazovku":
// Chameleon's active window (a patient card's module, else the window's
// title up to its details), else the tab's title.
export function screenTitle(): string {
  const active = document.querySelector(".window.is-active");
  const title =
    active?.querySelector(".card__module")?.textContent ??
    active?.getAttribute("aria-label")?.split(" | ")[0] ??
    document.title;
  return title.trim();
}

export type NisFacts = Required<
  Pick<
    ReportInput,
    | "nisUser"
    | "nisRole"
    | "nisDepartment"
    | "nisVersion"
    | "patientName"
    | "patientBirthNumber"
    | "patientId"
  >
>;

/**
 * The logged-in user, role and department from the header's status
 * ("U5093(Lékař) | A-CHT | Exit"), the version ("verze programu 25-11-26
 * 2026112500000376"), and the open patient: the header's name ("Bez
 * pacienta" when none) and RČ ("5609210882 | B"), and the card number
 * ending the active window's name ("Karta Hukill Jesus 61").
 */
export function nisFacts(): NisFacts {
  const status =
    /^(?<user>[^\s(|]*)\((?<role>[^)]*)\) \| (?<department>[^\s|]*)/u.exec(
      text(".header__status > span:nth-child(2)"),
    )?.groups;
  const name = text(".header__name");
  return {
    nisUser: status?.user ?? "",
    nisRole: status?.role ?? "",
    nisDepartment: status?.department ?? "",
    nisVersion:
      /^verze programu\s+(.+)$/u.exec(text(".header__version > span"))?.[1] ??
      "",
    patientName: name === "Bez pacienta" ? "" : name,
    patientBirthNumber:
      /^\d{6}\/?\d{3,4}/u.exec(text(".header__rc"))?.[0] ?? "",
    patientId:
      /^Karta .+ (\d+)$/u.exec(
        text('.window-list__item[aria-current="true"] .window-list__name'),
      )?.[1] ?? "",
  };
}

// The manuals' audiences ("Určeno pro") each role prefers, best first; the
// roles folded (shared/manuals.ts).
const ROLE_AUDIENCES = new Map([
  ["lekar", ["Lékař", "Obecné"]],
  ["sestra", ["Sestra", "Obecné"]],
]);

/** The manuals' audiences the logged-in user's role prefers; none for an unknown role. */
export function userAudiences(): string[] {
  return ROLE_AUDIENCES.get(fold(nisFacts().nisRole)) ?? [];
}
