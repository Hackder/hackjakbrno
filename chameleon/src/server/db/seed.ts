import { type SQLInputValue } from "node:sqlite";

import { z } from "zod/v4";

import {
  formatDateTime,
  HOSPITAL_TIME_ZONE,
  today,
} from "../../shared/clock.ts";
import { execute, select, transaction } from "./connection.ts";
import { createSchema, dropSchema } from "./schema.ts";
import {
  bookingBooks,
  categoryColors,
  cities,
  departments,
  insurers,
  labMethods,
  loggedUser,
  mainPatient,
  mainPatientDocuments,
  otherPatients,
  recordTypes,
  regimens,
  slotTemplate,
  staff,
  users,
} from "./seed-data.ts";

/** Creates missing tables and seeds them once (idempotent). */
export function ensureDatabase(): void {
  createSchema();
  const seeded = select(
    z.object({ value: z.string() }),
    "SELECT value FROM meta WHERE key = 'seeded_on'",
  );
  if (seeded.length === 0) {
    transaction(seed);
  }
  // Also into a database seeded before there were several users.
  for (const user of users) {
    execute(
      `INSERT OR IGNORE INTO users (id, login, role, staff_id, department_code, workplace)
       VALUES (?, ?, ?, ?, ?, ?)`,
      user.id,
      user.login,
      user.role,
      user.staffId,
      user.departmentCode,
      user.workplace,
    );
  }
}

/** Drops and re-creates the hospital data; faults survive unless asked. */
export function resetDatabase(faults: "keep-faults" | "drop-faults"): void {
  // One transaction: a failed reset leaves the old data, never half of it.
  transaction(() => {
    dropSchema(faults);
    ensureDatabase();
  });
}

/**
 * Deterministic fake data. Dates around "today" (waiting room, slots) are
 * relative to the seed day; the main patient's history uses the fixed dates
 * from the screenshots.
 */
function seed(): void {
  let randomState = 20_261_127;
  function random(): number {
    randomState = (randomState + 0x6d_2b_79_f5) | 0;
    let value = Math.imul(randomState ^ (randomState >>> 15), 1 | randomState);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  }
  function pick<T>(items: readonly T[]): T {
    const item = items[Math.floor(random() * items.length)];
    if (item === undefined) {
      throw new Error("pick() needs a non-empty list");
    }
    return item;
  }
  function insert(table: string, row: Record<string, SQLInputValue>): number {
    const columns = Object.keys(row);
    const sql = `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
    return execute(sql, ...Object.values(row)).lastId;
  }
  const seedDay = today();
  function pad(value: number): string {
    return String(value).padStart(2, "0");
  }
  function at(date: Temporal.PlainDate, minutes: number): string {
    return `${date.toString()}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  }

  // Reference data: departments, staff, the logged-in user.
  for (const department of departments) {
    insert("departments", department);
  }
  for (const person of staff) {
    insert("staff", {
      id: person.id,
      title: person.title,
      surname: person.surname,
      first_name: person.firstName,
      role: person.role,
    });
  }
  const doctorIds = staff.filter((p) => p.role === "lekar").map((p) => p.id);

  // Patients: the main patient first (id 1), then the others with valid RČ.
  const mainPatientId = insert("patients", {
    card_no: mainPatient.cardNo,
    title: mainPatient.title,
    surname: mainPatient.surname,
    first_name: mainPatient.firstName,
    birth_number: mainPatient.birthNumber,
    birth_date: mainPatient.birthDate,
    sex: mainPatient.sex,
    insurer_code: mainPatient.insurerCode,
    blood_group: mainPatient.bloodGroup,
    flag: mainPatient.flag,
    phone: mainPatient.phone,
    city: mainPatient.city,
  });
  const patientIds = [mainPatientId];
  for (const [surname, firstName, sex, birthDate] of otherPatients) {
    const date = Temporal.PlainDate.from(birthDate);
    const month = date.month + (sex === "F" ? 50 : 0);
    const prefix = Number(
      `${pad(date.year % 100)}${pad(month)}${pad(date.day)}`,
    );
    let suffix = Math.floor(random() * 900) * 10;
    while ((prefix * 10_000 + suffix) % 11 !== 0) {
      suffix += 1;
    }
    patientIds.push(
      insert("patients", {
        card_no: 100 + Math.floor(random() * 9000),
        title: null,
        surname,
        first_name: firstName,
        birth_number: `${String(prefix).padStart(6, "0")}${String(suffix).padStart(4, "0")}`,
        birth_date: birthDate,
        sex,
        insurer_code: pick(insurers),
        blood_group:
          random() < 0.6 ? pick(["A+", "A-", "B+", "0+", "0-", "AB+"]) : null,
        flag: null,
        phone: `+420 7${String(Math.floor(random() * 1e8)).padStart(8, "0")}`,
        city: pick(cities),
      }),
    );
  }

  // Waiting room: every day from two weeks back to two weeks ahead, a
  // smaller list on weekends (the demo may fall on one).
  const nowTime = Temporal.Now.plainTimeISO(HOSPITAL_TIME_ZONE);
  // Outside clinic hours, pretend it is midday so today's list is still busy.
  const nowMinutes = Math.min(
    Math.max(nowTime.hour * 60 + nowTime.minute, 9 * 60),
    12 * 60 + 50,
  );
  for (let offset = -14; offset <= 14; offset += 1) {
    const date = seedDay.add({ days: offset });
    const weekend = date.dayOfWeek > 5;
    for (const department of departments) {
      const ownDepartment = department.code === loggedUser.departmentCode;
      let count = ownDepartment
        ? 10 + Math.floor(random() * 6)
        : 2 + Math.floor(random() * 4);
      if (weekend) {
        count = ownDepartment
          ? 5 + Math.floor(random() * 3)
          : 1 + Math.floor(random() * 2);
      }
      const isMainDay = offset === 0 && ownDepartment;
      const dayPatients = patientIds
        .filter((id) => !isMainDay || id !== mainPatientId)
        .sort(() => random() - 0.5)
        .slice(0, count);
      if (isMainDay) {
        // The main patient is booked for "now" and has just arrived.
        const slot = Math.ceil((nowMinutes - 7 * 60 - 30) / 20);
        dayPatients.splice(
          Math.min(Math.max(slot, 0), dayPatients.length),
          0,
          mainPatientId,
        );
      }
      for (const [index, patientId] of dayPatients.entries()) {
        const planned = 7 * 60 + 30 + index * 20;
        let state = "objednan";
        if (offset < 0) {
          state = random() < 0.08 ? "storno" : "ukonceno";
        } else if (offset === 0) {
          const ago = nowMinutes - planned;
          if (ago > 120) {
            state = pick([
              "ukonceno",
              "ukonceno",
              "odbaveni",
              "tel_konzultace",
            ]);
          } else if (ago > 30) {
            state = pick(["osetreni", "ceka", "odbaveni"]);
          } else if (ago > -30) {
            state = pick(["prisel", "ceka"]);
          }
        }
        if (isMainDay && patientId === mainPatientId) {
          state = "prisel";
        }
        const arrived = state !== "objednan" && state !== "storno";
        const arrival = arrived
          ? at(date, planned - 10 + Math.floor(random() * 25))
          : null;
        const left = ["ukonceno", "odbaveni"].includes(state);
        insert("waiting_entries", {
          date: date.toString(),
          patient_id: patientId,
          planned: at(date, planned),
          arrival,
          departure: left
            ? at(date, planned + 30 + Math.floor(random() * 40))
            : null,
          doctor_id: random() < 0.45 ? loggedUser.staffId : pick(doctorIds),
          department_code: department.code,
          room: pick(["1", "2", "3", "4a", null]),
          call_id: arrived
            ? `A${String(100 + index * 7 + offset * 3 + 40)}`
            : null,
          acute: random() < 0.1 ? 1 : 0,
          note:
            patientId === mainPatientId
              ? "kontrola po CHT"
              : pick([
                  null,
                  null,
                  null,
                  "odběry",
                  "kontrola",
                  "CT výsledky",
                  "převaz",
                  "doprava RZP",
                ]),
          workplace:
            department.code === loggedUser.departmentCode
              ? pick(["AMB2", "AMB2", "AMB1"])
              : "AMB1",
          state,
          updated_at: at(date, planned),
        });
      }
    }
  }

  // Record types and documents (130 for the main patient, as in the screenshot).
  const recordTypeIds = new Map<string, number>();
  for (const [index, [name, group, category]] of recordTypes.entries()) {
    recordTypeIds.set(
      name,
      insert("record_types", {
        code: `RT${pad(index + 1)}`,
        name,
        grp: group,
        color: categoryColors[category],
        category,
        sort: index,
      }),
    );
  }
  const documentPlan: [number, string, number][] = mainPatientDocuments.map(
    ([type, count]) => [mainPatientId, type, count],
  );
  for (const patientId of patientIds.slice(1)) {
    documentPlan.push(
      [patientId, "Ambulance", 3 + Math.floor(random() * 12)],
      [patientId, pick(recordTypes)[0], 1 + Math.floor(random() * 4)],
      [patientId, "Laboratorní žádanka", Math.floor(random() * 6)],
    );
  }
  for (const [patientId, typeName, count] of documentPlan) {
    for (let index = 0; index < count; index += 1) {
      const created = Temporal.PlainDate.from("2026-10-21")
        .subtract({ days: Math.floor(random() * 420) })
        .toPlainDateTime({
          hour: 8 + Math.floor(random() * 6),
          minute: Math.floor(random() * 60),
        });
      const author = random() < 0.85 ? 1 : 2;
      const approved =
        random() < 0.15
          ? created.add({ minutes: 5 + Math.floor(random() * 90) })
          : null;
      const title =
        typeName === "Ambulance" ? "Ambulantní zpráva (402)" : typeName;
      insert("documents", {
        patient_id: patientId,
        record_type_id: recordTypeIds.get(typeName) ?? 1,
        title,
        created_at: created.toString().slice(0, 16),
        author_id: author,
        approved_at:
          approved === null ? null : approved.toString().slice(0, 16),
        approved_by_id: approved === null ? null : 1,
        status: pick([
          "podepsany",
          "podepsany",
          "podepsany",
          "nepodepsany",
          "rozepsany",
        ]),
        department_code: "A-ONK2",
        continuous: random() < 0.1 ? 1 : 0,
        billed: random() < 0.9 ? 1 : 0,
        diagnosis: "C509",
        body: `${typeName}: ${formatDateTime(created)}, odd.: Onkologická ambulance 2, lékař: Bc. Petr Křápek\nhlavní DG: ZN - prs NS [C509]\nvyšetření:\n${pick(["lab", "lab, CT hrudníku bez progrese", "klinicky stabilní, bez obtíží", "pokračovat v CHT dle plánu"])}`,
      });
    }
  }

  // Lab results: a sample set every few weeks; the main patient every two weeks
  // for over a year, with tumour markers falling under chemotherapy and rising again.
  const markerCourses = new Map([
    ["S_CA 15-3", [82, 15, 38]],
    ["S_CEA", [11, 2.6, 7.4]],
  ]);
  function czech(value: number): string {
    return String(value).replace(".", ",");
  }
  for (const patientId of patientIds) {
    const isMain = patientId === mainPatientId;
    const sets = isMain ? 30 : 3 + Math.floor(random() * 5);
    for (let set = 0; set < sets; set += 1) {
      const sampled = seedDay
        .subtract({
          days: set * (isMain ? 14 : 18) + Math.floor(random() * 3),
        })
        .toPlainDateTime({ hour: 7, minute: 10 + Math.floor(random() * 50) });
      const age = 1 - set / (sets - 1);
      for (const [method, profile, unit, low, high] of labMethods) {
        const course = isMain ? markerCourses.get(method) : undefined;
        if (course !== undefined && set % 2 === 1) {
          continue;
        }
        const spread = (high - low) * 0.3;
        let value = low - spread + random() * (high - low + spread * 2);
        if (course !== undefined) {
          const [start = 0, nadir = 0, end = 0] = course;
          const trend =
            age < 0.6
              ? start + ((nadir - start) * age) / 0.6
              : nadir + ((end - nadir) * (age - 0.6)) / 0.4;
          value = trend * (0.93 + random() * 0.14);
        }
        const rounded = Number(value.toFixed(high < 10 ? 2 : 1));
        let evaluation = "N";
        if (rounded > high) {
          evaluation = "H";
        } else if (rounded < low) {
          evaluation = "L";
        }
        insert("lab_results", {
          patient_id: patientId,
          source: "LAB",
          sampled_at: sampled.toString().slice(0, 16),
          method,
          profile,
          lab_date: sampled.add({ hours: 2 }).toString().slice(0, 16),
          unit: unit === "" ? null : unit,
          value_text: null,
          value_number: rounded,
          range: `${czech(low)} - ${czech(high)}`,
          note: evaluation === "N" ? null : "ověřeno",
          evaluation,
          product_id: `P${String(1000 + labMethods.findIndex((m) => m[0] === method))}`,
        });
      }
    }
  }
  // Predictive pathology of the diagnostic biopsy.
  for (const [method, text, number, range, evaluation] of [
    ["ER", "pozitivní", 90, "0 - 1", "P"],
    ["PR", "pozitivní", 40, "0 - 1", "P"],
    ["HER2 IHC", "1+ (negativní)", null, null, "N"],
    ["Ki-67", "zvýšený", 25, "0 - 20", "H"],
  ] as const) {
    insert("lab_results", {
      patient_id: mainPatientId,
      source: "PAT_PREDIKCE",
      sampled_at: "2025-09-30T10:15",
      method,
      profile: "Prediktivní patologie",
      lab_date: "2025-10-08T11:05",
      unit: number === null ? null : "%",
      value_text: text,
      value_number: number,
      range,
      note: "B-2025-18342",
      evaluation,
      product_id: null,
    });
  }
  insert("lab_results", {
    patient_id: mainPatientId,
    source: "PAT_BIOPSIE",
    sampled_at: "2025-09-30T10:15",
    method: "Histologie",
    profile: "Bioptické vyšetření",
    lab_date: "2025-10-06T13:40",
    unit: null,
    value_text: "Invazivní karcinom NST, G2, ER 90 %, PR 40 %, HER2 negativní",
    value_number: null,
    range: null,
    note: "B-2025-18342",
    evaluation: "P",
    product_id: null,
  });

  // Chemotherapy: regimen catalogue with its items, the main patient's plans
  // (ids continue from the real system's numbering: the next new plan is #374630).
  const regimenIds = new Map<string, number>();
  for (const [
    name,
    kind,
    diagnosisRange,
    cycleDays,
    days,
    premed,
    drugs,
  ] of regimens) {
    const regimenId = insert("chemo_regimens", {
      name,
      kind,
      diagnosis_range: diagnosisRange,
      cycle_days: cycleDays,
      remark: name.startsWith("Abrax")
        ? "přípravek Abraxane nelze vykázat za hospitalizace"
        : null,
    });
    regimenIds.set(name, regimenId);
    for (const day of days) {
      let minutes = 0;
      if (premed) {
        insert("chemo_regimen_items", {
          regimen_id: regimenId,
          day_in_cycle: day,
          relative_time: "00:00",
          duration: "00:20",
          phase: "premedikace",
          medication: "DEXAMETHASON",
          dose: 20,
          dose_unit: "mg",
        });
        minutes = 20;
      }
      for (const [drug, dose, unit] of drugs) {
        insert("chemo_regimen_items", {
          regimen_id: regimenId,
          day_in_cycle: day,
          relative_time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`,
          duration: "00:30",
          phase: "medikace",
          medication: drug,
          dose,
          dose_unit: unit,
        });
        minutes += 30;
      }
    }
  }
  // The approved plan of the demo (edit a dose, save, Verifikovat → "Plán
  // není schválen"): all three days in the future, none verified yet.
  const approvedFrom = seedDay.add({ days: 2 });
  const plans = [
    [
      374_631,
      approvedFrom.toString(),
      approvedFrom.add({ days: 20 }).toString(),
      "Abraxane á 3 týdny",
      "abrax1",
      "schvaleny",
    ],
    [374_626, "2026-09-22", "2026-09-22", null, "", "ukonceny"],
    [
      374_627,
      "2026-03-31",
      "2026-04-20",
      "Abraxane á 3 týdny",
      "abrax1",
      "ukonceny",
    ],
    [374_628, "2026-03-02", "2026-03-22", "CMF21", "cmf21", "ukonceny"],
    [
      374_629,
      "2025-10-23",
      "2025-11-12",
      "Abraxane á 3 týdny",
      "abrax1",
      "ukonceny",
    ],
  ] as const;
  for (const [planId, from, to, regimen, code, status] of plans) {
    insert("chemo_plans", {
      id: planId,
      patient_id: mainPatientId,
      regimen_id: regimen === null ? null : (regimenIds.get(regimen) ?? null),
      name: regimen ?? "",
      code,
      kind: "chemo",
      date_from: from,
      date_to: to,
      cycle: 0,
      line: 0,
      diagnosis: "C509",
      approved_by_id: 1,
      status,
      created_at:
        status === "schvaleny"
          ? `${seedDay.subtract({ days: 1 }).toString()}T10:15`
          : `${from}T08:00`,
    });
    for (const day of regimen === null ? [] : [1, 8, 15]) {
      insert("chemo_plan_items", {
        plan_id: planId,
        day,
        date: Temporal.PlainDate.from(from)
          .add({ days: day - 1 })
          .toString(),
        ord: 40,
        type: "M",
        time: "00:00",
        duration: "00:30",
        medication1: regimen === "CMF21" ? "CYKLOFOSFAMID" : "ABRAXANE",
        unit_dose1: regimen === "CMF21" ? "600.00 mg/m2" : "100.00 mg/m2",
        reduction1: 100,
        total_dose1: regimen === "CMF21" ? "1038.00 mg" : "173.00 mg",
        administered: status === "ukonceny" ? 1 : 0,
      });
    }
  }
  for (const [kind, value, unit] of [
    ["weight", 65, "kg"],
    ["height", 167, "cm"],
    ["bsa", 1.73, "m2"],
    ["gfr", 1.42, "ml/s/1.73m2"],
  ] as const) {
    for (const date of ["2026-03-02", "2026-09-22", seedDay.toString()]) {
      insert("measurements", {
        patient_id: mainPatientId,
        kind,
        value:
          kind === "weight" && date !== seedDay.toString() ? value + 3 : value,
        unit,
        measured_at: `${date}T09:00`,
        measured_by_id: 1,
      });
    }
  }
  insert("patient_alerts", {
    patient_id: mainPatientId,
    kind: "extravazat",
    title: "EXTRAVAZÁT CL",
    recorded_at: "2025-10-23T11:20",
    atc: null,
    hvlp: null,
    description: null,
    medication: null,
  });
  insert("patient_alerts", {
    patient_id: mainPatientId,
    kind: "senzitivni_reakce",
    title: "?",
    recorded_at: "2025-10-23T11:20",
    atc: "-",
    hvlp: "-",
    description: "test",
    medication: "test",
  });

  // Booking: books with exams; slots for three books, busy today, free later.
  for (const [index, [name, departmentCode]] of bookingBooks.entries()) {
    const bookId = insert("booking_books", {
      name,
      department_code: departmentCode,
    });
    const examIds = [
      insert("booking_exams", { book_id: bookId, name: "kontrola" }),
      insert("booking_exams", { book_id: bookId, name: "první vyšetření" }),
    ];
    if (index > 2) {
      continue;
    }
    for (let offset = -7; offset <= 90; offset += 1) {
      const date = seedDay.add({ days: offset });
      if (date.dayOfWeek > 5) {
        continue;
      }
      let occupancy = 0.1 + random() * 0.15;
      if (offset < 0) {
        occupancy = 0.8;
      } else if (offset === 0) {
        occupancy = 0.35;
      }
      for (const [timeFrom, timeTo, blockNote] of slotTemplate) {
        const patientId =
          blockNote === null && random() < occupancy ? pick(patientIds) : null;
        insert("booking_slots", {
          book_id: bookId,
          date: date.toString(),
          time_from: timeFrom,
          time_to: timeTo,
          patient_id: patientId,
          label: blockNote === null ? null : "blok",
          note: blockNote,
          blocked: blockNote === null ? 0 : 1,
          exam_id: patientId === null ? null : pick(examIds),
          contact: null,
        });
      }
    }
  }

  // Radiotherapy: pending requests, two running series and one finished.
  const rtCases = [
    [
      "kurativní",
      "levý prs",
      "C504",
      "vlevo",
      "adjuvantní RT po parciální mastektomii",
    ],
    [
      "paliativní",
      "páteř Th8-L1",
      "C795",
      "odpadá",
      "analgetická RT, kostní meta",
    ],
    ["nenádorová", "levá pata", "M772", "vlevo", "prosím o RT na levou patu"],
    ["kurativní", "prostata", "C61", "odpadá", "radikální RT prostaty"],
    ["kurativní", "rektum", "C20", "odpadá", "neoadjuvantní CHRT"],
    ["paliativní", "mozek", "C793", "odpadá", "WBRT, mnohočetné meta"],
    ["kurativní", "děloha", "C541", "odpadá", "brt"],
    [
      "symptomatická",
      "plíce vpravo",
      "C341",
      "vpravo",
      "hemoptýza, paliativní RT",
    ],
  ] as const;
  const rtRequestIds = rtCases.map(
    ([strategie, lokalita, dg, lateralita, pozadavek], index) =>
      insert("rt_requests", {
        patient_id: patientIds[index] ?? mainPatientId,
        created_at: at(seedDay.subtract({ days: 1 + index }), 480 + index * 37),
        author_id: pick(doctorIds),
        state: "pending",
        data: JSON.stringify({
          icp: "72945112",
          kdo: "MUDr. Jana Nováková",
          odbornost: "klinická onkologie",
          oddeleni: "A-ONK2",
          vysetreni: "3",
          kontrola: "NE",
          strategie,
          upresneni: strategie === "kurativní" ? "kurativní neoper. léčba" : "",
          lokalita,
          dg,
          lateralita,
          pozadavek,
        }),
      }),
  );
  for (const [index, requestId] of rtRequestIds.slice(5).entries()) {
    const patientId = patientIds[index + 5] ?? mainPatientId;
    const started = at(seedDay.subtract({ days: 20 + index * 15 }), 570);
    const closed = index === 2 ? at(seedDay.subtract({ days: 3 }), 610) : null;
    execute("UPDATE rt_requests SET state = 'done' WHERE id = ?", requestId);
    const seriesId = insert("rt_series", {
      number: 0,
      patient_id: patientId,
      request_id: requestId,
      started_at: started,
      closed_at: closed,
    });
    execute("UPDATE rt_series SET number = 13700 + id WHERE id = ?", seriesId);
    const [strategie, lokalita, dg, lateralita] =
      rtCases[index + 5] ?? rtCases[0];
    const records = [
      [
        "konzilium",
        {
          datum: started.slice(0, 10),
          karnofsky: "90 %",
          ps: "1",
          subjektivni: "bolesti v lokalitě",
          objektivni: "bez ložiskové symptomatologie",
          souhrn: dg,
          rozvaha: `RT ${lokalita}`,
          bezPredchozi: "NE",
          strategie,
          adjuvance: "NE",
          hospitalizace: "NE",
          typ: "S vystavením chorobopisu",
        },
      ],
      ["icd", { dg, sublokalizace: lokalita, lateralita }],
      [
        "objem",
        {
          datum: started.slice(0, 10),
          lokalita,
          typPlanu: "CT sim. [Cs]",
          popis: "pzn",
        },
      ],
      [
        "lokalizace",
        {
          datum: started.slice(0, 10),
          zodpovedna: "Bc. Petr Křápek",
          text: `CT simulace, ${lokalita}, fixace maskou`,
        },
      ],
      ...(closed === null
        ? []
        : [
            [
              "ukonceni",
              {
                datum: closed.slice(0, 10),
                strategie,
                davka: "30",
                pocetFrakci: "10",
                prubeh: "bez komplikací",
                zaver: "RT ukončena dle plánu",
              },
            ] as const,
          ]),
    ] as const;
    for (const [kind, data] of records) {
      const recordId = insert("rt_records", {
        series_id: seriesId,
        course_id: null,
        kind,
        created_at: kind === "ukonceni" && closed !== null ? closed : started,
        author_id: 1,
        signed: 1,
        billed: kind === "konzilium" || kind === "ukonceni" ? 1 : 0,
        data: JSON.stringify(data),
      });
      if (kind === "konzilium" || kind === "ukonceni") {
        for (const code of [
          "09543",
          kind === "konzilium" ? "43021" : "43022",
        ]) {
          insert("rt_billing_items", {
            record_id: recordId,
            date: started.slice(0, 10),
            code,
            quantity: 1,
          });
        }
      }
    }
  }

  insert("meta", { key: "seeded_on", value: seedDay.toString() });
}
