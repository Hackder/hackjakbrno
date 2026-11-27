import { db } from "./connection.ts";

/**
 * Tables holding hospital data, in dependency order. Every module of the
 * screenshots has its tables here so screen work only adds endpoints.
 * Columns are snake_case; queries alias them to the camelCase API fields.
 */
const dataTables = {
  meta: `
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL`,
  departments: `
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL`,
  staff: `
    id INTEGER PRIMARY KEY,
    title TEXT,
    surname TEXT NOT NULL,
    first_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('lekar', 'sestra', 'admin'))`,
  users: `
    id INTEGER PRIMARY KEY,
    login TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL,
    staff_id INTEGER REFERENCES staff(id),
    department_code TEXT NOT NULL REFERENCES departments(code),
    workplace TEXT NOT NULL`,
  patients: `
    id INTEGER PRIMARY KEY,
    card_no INTEGER NOT NULL,
    title TEXT,
    surname TEXT NOT NULL,
    first_name TEXT NOT NULL,
    birth_number TEXT NOT NULL UNIQUE,
    birth_date TEXT NOT NULL,
    sex TEXT NOT NULL CHECK (sex IN ('M', 'F')),
    insurer_code TEXT NOT NULL,
    blood_group TEXT,
    flag TEXT,
    phone TEXT,
    city TEXT`,
  waiting_entries: `
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    planned TEXT NOT NULL,
    arrival TEXT,
    departure TEXT,
    doctor_id INTEGER REFERENCES staff(id),
    department_code TEXT NOT NULL REFERENCES departments(code),
    room TEXT,
    call_id TEXT,
    acute INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    workplace TEXT,
    state TEXT NOT NULL,
    updated_at TEXT NOT NULL`,
  record_types: `
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    grp TEXT NOT NULL CHECK (grp IN ('ambul', 'hospit', 'both')),
    color TEXT NOT NULL,
    category TEXT NOT NULL,
    sort INTEGER NOT NULL`,
  documents: `
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    record_type_id INTEGER NOT NULL REFERENCES record_types(id),
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    author_id INTEGER NOT NULL REFERENCES staff(id),
    approved_at TEXT,
    approved_by_id INTEGER REFERENCES staff(id),
    status TEXT NOT NULL,
    department_code TEXT NOT NULL,
    continuous INTEGER NOT NULL DEFAULT 0,
    billed INTEGER NOT NULL DEFAULT 1,
    diagnosis TEXT,
    body TEXT NOT NULL`,
  lab_results: `
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    source TEXT NOT NULL,
    sampled_at TEXT NOT NULL,
    method TEXT NOT NULL,
    profile TEXT NOT NULL,
    lab_date TEXT NOT NULL,
    unit TEXT,
    value_text TEXT,
    value_number REAL,
    range TEXT,
    note TEXT,
    evaluation TEXT NOT NULL,
    product_id TEXT`,
  chemo_regimens: `
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('chemo', 'nechemo')),
    diagnosis_range TEXT,
    cycle_days INTEGER NOT NULL,
    remark TEXT`,
  chemo_regimen_items: `
    id INTEGER PRIMARY KEY,
    regimen_id INTEGER NOT NULL REFERENCES chemo_regimens(id),
    day_in_cycle INTEGER NOT NULL,
    relative_time TEXT NOT NULL,
    duration TEXT NOT NULL,
    phase TEXT NOT NULL,
    medication TEXT NOT NULL,
    dose REAL,
    dose_unit TEXT`,
  chemo_plans: `
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    regimen_id INTEGER REFERENCES chemo_regimens(id),
    name TEXT NOT NULL,
    code TEXT,
    kind TEXT NOT NULL,
    date_from TEXT NOT NULL,
    date_to TEXT,
    cycle INTEGER NOT NULL,
    line INTEGER NOT NULL,
    diagnosis TEXT,
    approved_by_id INTEGER REFERENCES staff(id),
    status TEXT NOT NULL,
    created_at TEXT NOT NULL`,
  chemo_plan_items: `
    id INTEGER PRIMARY KEY,
    plan_id INTEGER NOT NULL REFERENCES chemo_plans(id),
    day INTEGER NOT NULL,
    date TEXT NOT NULL,
    ord INTEGER NOT NULL,
    type TEXT NOT NULL,
    time TEXT NOT NULL,
    duration TEXT NOT NULL,
    medication1 TEXT NOT NULL,
    unit_dose1 TEXT,
    reduction1 INTEGER NOT NULL DEFAULT 100,
    total_dose1 TEXT,
    medication2 TEXT,
    unit_dose2 TEXT,
    reduction2 INTEGER,
    total_dose2 TEXT,
    administered INTEGER NOT NULL DEFAULT 0`,
  measurements: `
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    kind TEXT NOT NULL,
    value REAL NOT NULL,
    unit TEXT NOT NULL,
    measured_at TEXT NOT NULL,
    measured_by_id INTEGER REFERENCES staff(id)`,
  patient_alerts: `
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    atc TEXT,
    hvlp TEXT,
    description TEXT,
    medication TEXT`,
  booking_books: `
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    department_code TEXT NOT NULL`,
  booking_exams: `
    id INTEGER PRIMARY KEY,
    book_id INTEGER NOT NULL REFERENCES booking_books(id),
    name TEXT NOT NULL`,
  booking_slots: `
    id INTEGER PRIMARY KEY,
    book_id INTEGER NOT NULL REFERENCES booking_books(id),
    date TEXT NOT NULL,
    time_from TEXT NOT NULL,
    time_to TEXT NOT NULL,
    patient_id INTEGER REFERENCES patients(id),
    label TEXT,
    note TEXT,
    blocked INTEGER NOT NULL DEFAULT 0,
    exam_id INTEGER REFERENCES booking_exams(id),
    contact TEXT`,
  rt_requests: `
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    created_at TEXT NOT NULL,
    author_id INTEGER NOT NULL REFERENCES staff(id),
    state TEXT NOT NULL CHECK (state IN ('pending', 'done')),
    data TEXT NOT NULL`,
  rt_series: `
    id INTEGER PRIMARY KEY,
    number INTEGER NOT NULL,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    request_id INTEGER NOT NULL REFERENCES rt_requests(id),
    started_at TEXT NOT NULL,
    closed_at TEXT`,
  rt_courses: `
    id INTEGER PRIMARY KEY,
    series_id INTEGER NOT NULL REFERENCES rt_series(id),
    kind TEXT NOT NULL CHECK (kind IN ('kurz', 'brt')),
    name TEXT NOT NULL,
    created_at TEXT NOT NULL`,
  rt_records: `
    id INTEGER PRIMARY KEY,
    series_id INTEGER NOT NULL REFERENCES rt_series(id),
    course_id INTEGER REFERENCES rt_courses(id),
    kind TEXT NOT NULL,
    created_at TEXT NOT NULL,
    author_id INTEGER NOT NULL REFERENCES staff(id),
    signed INTEGER NOT NULL DEFAULT 0,
    billed INTEGER NOT NULL DEFAULT 0,
    data TEXT NOT NULL`,
  rt_billing_items: `
    id INTEGER PRIMARY KEY,
    record_id INTEGER NOT NULL REFERENCES rt_records(id),
    date TEXT NOT NULL,
    code TEXT NOT NULL,
    quantity INTEGER NOT NULL`,
} as const;

const indexes = [
  "CREATE INDEX IF NOT EXISTS waiting_by_date ON waiting_entries(date, department_code)",
  "CREATE INDEX IF NOT EXISTS documents_by_patient ON documents(patient_id, created_at)",
  "CREATE INDEX IF NOT EXISTS lab_by_patient ON lab_results(patient_id, sampled_at)",
  "CREATE INDEX IF NOT EXISTS slots_by_book_date ON booking_slots(book_id, date, time_from)",
  "CREATE INDEX IF NOT EXISTS plan_items_by_plan ON chemo_plan_items(plan_id, day)",
];

/** Fault definitions survive a data reset (admin "Reset DB"). */
const faultTable = `
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  mode TEXT NOT NULL,
  probability REAL NOT NULL,
  method TEXT,
  route_pattern TEXT,
  screen_id TEXT,
  action_id TEXT,
  status INTEGER,
  message TEXT,
  delay_ms INTEGER,
  variant TEXT,
  hits INTEGER NOT NULL DEFAULT 0`;

export function createSchema(): void {
  const connection = db();
  for (const [name, columns] of Object.entries(dataTables)) {
    connection.exec(`CREATE TABLE IF NOT EXISTS ${name} (${columns})`);
  }
  connection.exec(`CREATE TABLE IF NOT EXISTS faults (${faultTable})`);
  for (const statement of indexes) {
    connection.exec(statement);
  }
}

/** Drops hospital data tables (and with `includeFaults`, the faults). */
export function dropSchema(includeFaults: "keep-faults" | "drop-faults"): void {
  const connection = db();
  connection.exec("PRAGMA foreign_keys = OFF");
  for (const name of Object.keys(dataTables).toReversed()) {
    connection.exec(`DROP TABLE IF EXISTS ${name}`);
  }
  if (includeFaults === "drop-faults") {
    connection.exec("DROP TABLE IF EXISTS faults");
  }
  connection.exec("PRAGMA foreign_keys = ON");
}
