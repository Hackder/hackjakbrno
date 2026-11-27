import { useState } from "react";

import { monthName, today } from "../../shared/clock.ts";
import { Icon } from "../shell/icons.tsx";

/** Vertical stack of month grids (the čekárna date column); weekends tinted, today yellow. */
export function MonthCalendar({
  value,
  onChange,
  months = 7,
}: {
  value: Temporal.PlainDate;
  onChange: (date: Temporal.PlainDate) => void;
  months?: number;
}) {
  const [first, setFirst] = useState(() =>
    value.toPlainYearMonth().subtract({ months: 1 }),
  );
  const now = today();
  return (
    <fieldset className="calendar" aria-label="Kalendář">
      {Array.from({ length: months }, (_, index) => {
        const month = first.add({ months: index });
        const start = month.toPlainDate({ day: 1 });
        const gridStart = start.subtract({ days: start.dayOfWeek - 1 });
        const title =
          month.year === now.year
            ? monthName(month.month)
            : `${monthName(month.month)} ${String(month.year)}`;
        return (
          <div className="calendar__month" key={month.toString()}>
            <div className="calendar__head">
              <button
                type="button"
                aria-label="Předchozí měsíc"
                onClick={() => setFirst(first.subtract({ months: 1 }))}
              >
                <Icon name="chevronLeft" size={14} />
              </button>
              <span>{title}</span>
              <button
                type="button"
                aria-label="Další měsíc"
                onClick={() => setFirst(first.add({ months: 1 }))}
              >
                <Icon name="chevronRight" size={14} />
              </button>
            </div>
            <div className="calendar__days">
              {Array.from(
                {
                  length:
                    Math.ceil((start.dayOfWeek - 1 + start.daysInMonth) / 7) *
                    7,
                },
                (_, offset) => {
                  const day = gridStart.add({ days: offset });
                  const classes = [
                    day.month === month.month ? "" : "is-other",
                    day.dayOfWeek > 5 ? "is-weekend" : "",
                    day.equals(now) ? "is-today" : "",
                    day.equals(value) ? "is-selected" : "",
                  ].join(" ");
                  return (
                    <button
                      type="button"
                      key={day.toString()}
                      className={classes}
                      aria-label={day.toLocaleString("cs-CZ")}
                      aria-pressed={day.equals(value)}
                      onClick={() => onChange(day)}
                    >
                      {day.day}
                    </button>
                  );
                },
              )}
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}
