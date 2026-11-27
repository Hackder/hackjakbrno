/**
 * Date/time helpers shared by server and client. Everything is in the
 * hospital's time zone; dates travel over the API as ISO strings
 * (`2026-11-27`, `2026-11-27T12:51`).
 */
export const HOSPITAL_TIME_ZONE = "Europe/Prague";

const weekdayNames = [
  "pondělí",
  "úterý",
  "středa",
  "čtvrtek",
  "pátek",
  "sobota",
  "neděle",
] as const;

const monthNames = [
  "Leden",
  "Únor",
  "Březen",
  "Duben",
  "Květen",
  "Červen",
  "Červenec",
  "Srpen",
  "Září",
  "Říjen",
  "Listopad",
  "Prosinec",
] as const;

export function today(): Temporal.PlainDate {
  return Temporal.Now.plainDateISO(HOSPITAL_TIME_ZONE);
}

export function now(): Temporal.PlainDateTime {
  return Temporal.Now.plainDateTimeISO(HOSPITAL_TIME_ZONE);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** "27.11.2026" */
export function formatDate(date: Temporal.PlainDate): string {
  return `${pad2(date.day)}.${pad2(date.month)}.${String(date.year)}`;
}

/** "27.11." */
export function formatDayMonth(date: Temporal.PlainDate): string {
  return `${pad2(date.day)}.${pad2(date.month)}.`;
}

/** "12:51" */
export function formatTime(time: Temporal.PlainTime): string {
  return `${pad2(time.hour)}:${pad2(time.minute)}`;
}

/** "27.11.2026 12:51" */
export function formatDateTime(dateTime: Temporal.PlainDateTime): string {
  return `${formatDate(dateTime.toPlainDate())} ${formatTime(dateTime.toPlainTime())}`;
}

/** "pátek" */
export function weekdayName(date: Temporal.PlainDate): string {
  return weekdayNames[date.dayOfWeek - 1] ?? "";
}

/** "Listopad" */
export function monthName(month: number): string {
  return monthNames[month - 1] ?? "";
}

/** Whole years between birth and the given day. */
export function ageInYears(
  birthDate: Temporal.PlainDate,
  onDay: Temporal.PlainDate,
): number {
  return birthDate.until(onDay, { largestUnit: "years" }).years;
}

/** "27.11.2026" from an ISO date or date-time string, or "" when absent. */
export function displayDate(value: string | null): string {
  return value === null
    ? ""
    : formatDate(Temporal.PlainDate.from(value.slice(0, 10)));
}

/** Formats an ISO date-time string for display, or "" when absent. */
export function displayDateTime(value: string | null): string {
  return value === null
    ? ""
    : formatDateTime(Temporal.PlainDateTime.from(value));
}

/** "12:51" from an ISO date-time string, or "" when absent. */
export function displayTime(value: string | null): string {
  return value === null
    ? ""
    : formatTime(Temporal.PlainDateTime.from(value).toPlainTime());
}

/** Typed "27.11.2026" → PlainDate, or null when it is not a valid date. */
export function parseDate(text: string): Temporal.PlainDate | null {
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/u.exec(text.trim());
  if (match === null) {
    return null;
  }
  try {
    return Temporal.PlainDate.from(
      {
        year: Number(match[3]),
        month: Number(match[2]),
        day: Number(match[1]),
      },
      { overflow: "reject" },
    );
  } catch {
    return null;
  }
}
