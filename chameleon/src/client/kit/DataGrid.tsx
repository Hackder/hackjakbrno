import { type KeyboardEvent, type ReactNode, useState } from "react";

export interface GridColumn<Row> {
  id: string;
  header: string;
  /** Width in px; the last column takes the rest. */
  width: number;
  /** Cell content. */
  render: (row: Row) => ReactNode;
  /** Text used for sorting and type-to-search (default: none, not sortable). */
  text?: (row: Row) => string;
}

interface Sort {
  columnId: string;
  direction: "asc" | "desc";
}

interface DataGridProps<Row extends { id: number }> {
  /** Accessible name, e.g. "Čekárna". */
  label: string;
  columns: readonly GridColumn<Row>[];
  rows: readonly Row[];
  selectedId: number | null;
  onSelect: (row: Row) => void;
  /** Double-click or Enter on a row. */
  onActivate?: (row: Row) => void;
  /** Extra class per row, e.g. a state color ("row--green"). */
  rowClass?: (row: Row) => string;
  /** Initial sort, primary first ("Akutní ↑1", "Příchod ↑2"). */
  initialSort?: readonly Sort[];
}

const noSort: readonly Sort[] = [];

/** Keeps the selected row visible (callback ref: runs when a row becomes selected). */
function scrollIntoView(row: HTMLTableRowElement | null) {
  row?.scrollIntoView({ block: "nearest" });
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * The Chameleon grid: sortable headers with sort order numbers (shift+click
 * adds a level), row selection (click, arrows), activation (double-click,
 * Enter), and type-to-search while focused, shown in the faint
 * "vyhledávání: text (n)" box only while searching. Rows alternate unless
 * rowClass colors them.
 */
export function DataGrid<Row extends { id: number }>({
  label,
  columns,
  rows,
  selectedId,
  onSelect,
  onActivate,
  rowClass,
  initialSort = noSort,
}: DataGridProps<Row>) {
  const [sorts, setSorts] = useState<readonly Sort[]>(initialSort);
  const [search, setSearch] = useState("");

  // Filter by the typed text over all searchable columns, then sort.
  const needle = normalize(search);
  const visible = rows.filter(
    (row) =>
      needle === "" ||
      columns.some(
        (column) =>
          column.text !== undefined &&
          normalize(column.text(row)).includes(needle),
      ),
  );
  const sorted = visible.toSorted((a, b) => {
    for (const sort of sorts) {
      const text = columns.find((column) => column.id === sort.columnId)?.text;
      const order =
        text === undefined
          ? 0
          : text(a).localeCompare(text(b), "cs", { numeric: true });
      if (order !== 0) {
        return sort.direction === "asc" ? order : -order;
      }
    }
    return 0;
  });

  function clickHeader(columnId: string, addLevel: boolean) {
    const current = sorts.find((sort) => sort.columnId === columnId);
    const toggled: Sort = {
      columnId,
      direction: current?.direction === "asc" ? "desc" : "asc",
    };
    if (!addLevel) {
      setSorts([toggled]);
    } else if (current === undefined) {
      setSorts([...sorts, toggled]);
    } else {
      setSorts(
        sorts.map((sort) => (sort.columnId === columnId ? toggled : sort)),
      );
    }
  }

  function keyDown(event: KeyboardEvent) {
    const index = sorted.findIndex((row) => row.id === selectedId);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const move = event.key === "ArrowDown" ? 1 : -1;
      const next =
        sorted[Math.min(Math.max(index + move, 0), sorted.length - 1)];
      if (next !== undefined) {
        onSelect(next);
      }
      event.preventDefault();
    } else if (event.key === "Enter") {
      const row = sorted[index];
      if (row !== undefined) {
        onActivate?.(row);
      }
    } else if (event.key === "Escape") {
      setSearch("");
    } else if (event.key === "Backspace") {
      setSearch(search.slice(0, -1));
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
      setSearch(search + event.key);
      event.preventDefault();
    }
  }

  return (
    <div className="grid">
      <div
        className="grid__body"
        role="grid"
        aria-label={label}
        tabIndex={0}
        onKeyDown={keyDown}
      >
        <table>
          <colgroup>
            {columns.map((column) => (
              <col key={column.id} style={{ width: column.width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map((column) => {
                const order = sorts.findIndex(
                  (sort) => sort.columnId === column.id,
                );
                const sort = sorts[order];
                return (
                  <th
                    key={column.id}
                    scope="col"
                    aria-sort={
                      sort === undefined ? undefined : `${sort.direction}ending`
                    }
                  >
                    {column.text === undefined ? (
                      column.header
                    ) : (
                      <button
                        type="button"
                        onClick={(event) =>
                          clickHeader(column.id, event.shiftKey)
                        }
                      >
                        {column.header}
                        {sort === undefined ? null : (
                          <span className="grid__sort">
                            {sort.direction === "asc" ? "↑" : "↓"}
                            {order + 1}
                          </span>
                        )}
                      </button>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => (
              <tr
                key={row.id}
                className={rowClass?.(row)}
                aria-selected={row.id === selectedId}
                ref={row.id === selectedId ? scrollIntoView : undefined}
                onClick={() => onSelect(row)}
                onDoubleClick={() => onActivate?.(row)}
              >
                {columns.map((column) => (
                  <td key={column.id}>{column.render(row)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {search !== "" && (
        <div className="grid__search" aria-live="polite">
          vyhledávání: {search} ({sorted.length})
        </div>
      )}
    </div>
  );
}
