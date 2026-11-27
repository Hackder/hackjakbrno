import { useQuery } from "@tanstack/react-query";

import { type BookingSlot } from "../../../shared/api/booking.ts";
import { formatDate, now, today, weekdayName } from "../../../shared/clock.ts";
import { useFaultedAction } from "../../faults.tsx";
import { api, call } from "../../api.ts";

/** Free means bookable: nobody booked and not blocked. */
export function isFree(slot: BookingSlot): boolean {
  return slot.patient === null && !slot.blocked;
}

/** The slots of a book over [from, to]; shared by the day view, offer and search. */
export function slotsQuery(range: {
  bookId: number;
  from: Temporal.PlainDate;
  to: Temporal.PlainDate;
}) {
  const { bookId } = range;
  const from = range.from.toString();
  const to = range.to.toString();
  return {
    queryKey: ["booking", "slots", bookId, from, to],
    queryFn: async () =>
      call(
        api.booking.books[":id"].slots.$get({
          param: { id: String(bookId) },
          query: { from, to },
        }),
      ),
  };
}

/** Nabídka termínů: the free slots of the next 90 days, one card per day; clicking a time books it. */
export function OfferView({
  bookName,
  bookId,
  from,
  onPick,
}: {
  bookName: string;
  bookId: number;
  from: Temporal.PlainDate;
  onPick: (slot: BookingSlot) => void;
}) {
  const to = from.add({ days: 90 });
  const slots =
    useQuery({
      ...slotsQuery({ bookId, from, to }),
      enabled: bookId !== 0,
    }).data?.slots ?? [];
  const pick = useFaultedAction("objednat-z-nabidky", onPick);

  // Group the free future slots by day (the list is ordered by date and time).
  const nowText = now().toString().slice(0, 16);
  const days = Map.groupBy(
    slots.filter((s) => isFree(s) && `${s.date}T${s.timeFrom}` > nowText),
    (s) => s.date,
  );
  const start = today();

  return (
    <div className="objednavani__offer">
      <div className="objednavani__offer-head">
        Nabídka termínů od {formatDate(from)} do {formatDate(to)} v knize{" "}
        {bookName}
      </div>
      <ul className="objednavani__cards" aria-label="Volné termíny">
        {[...days].map(([isoDate, free]) => {
          const day = Temporal.PlainDate.from(isoDate);
          const inDays = start.until(day).days;
          return (
            <li key={isoDate} className="objednavani__card">
              <div className="objednavani__card-head">
                <span>volné sloty: {free.length}</span>
                <span className="objednavani__card-date">
                  {weekdayName(day)} {formatDate(day)}
                  <br />
                  {inDays === 0 ? "(dnes)" : `(za ${String(inDays)} dní)`}
                </span>
              </div>
              <div className="objednavani__times">
                {free.map((slot) => (
                  <button
                    key={slot.id}
                    type="button"
                    aria-label={`Objednat ${formatDate(day)} ${slot.timeFrom}`}
                    onClick={() => pick(slot)}
                  >
                    {slot.timeFrom}
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
