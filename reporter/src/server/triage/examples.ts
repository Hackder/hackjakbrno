import { userMessage } from "./prompt.ts";

// The few-shot examples: two per level, ONIS's four from its prompt plus
// four more (among them a patient mix-up and a silently lost entry, with
// nothing in the recording: the model rated such reports Střední), a
// refusal that is the user's own mistake (4) and a gibberish report with
// errors (3; without errors the prompt's step 2 says 4),
// sent as chat turns (the report as the user, the digit as the assistant)
// in the form of a real report, its recording as a digest (./digest.ts), so
// the admin-editable system prompt holds only the rules. Each ensemble
// variant (./calibration.ts) sends them in another fixed order: the order,
// and which level comes last, sways a small model, and averaging over
// orders evens that out.

interface Example {
  text: string;
  /** The digest of the report's recording, as digestText renders it. */
  recording: string;
  /** The answer: 1 = Kritická … 4 = Nízká. */
  digit: "1" | "2" | "3" | "4";
}

/** A digest without steps or errors on `screen`. */
function quiet(screen: string): string {
  return `OBRAZOVKA: ${screen}
KROKY (čas před otevřením hlášení):
žádné zaznamenané kroky
STAV PŘI HLÁŠENÍ:
Aktivní okno: „${screen}“
CHYBY:
Požadavky: žádné chybné ani pomalé
Konzole: žádné`;
}

const EXAMPLES: Example[] = [
  {
    text: "Na celé onkologické klinice od rána nejdou odeslat žádanky na OLM, sestry je píšou ručně.",
    recording: `OBRAZOVKA: Žádanka OLM
KROKY (čas před otevřením hlášení):
-4 s  klik „Odeslat“ [Žádanka] → POST /api/zadanky/:id/odeslat HTTP 500 → dialog „Varování“
STAV PŘI HLÁŠENÍ:
Dialog „Varování“: Žádanku se nepodařilo odeslat. [OK]
Aktivní okno: „Žádanka OLM“
CHYBY:
Požadavky: POST /api/zadanky/:id/odeslat HTTP 500 (1×)
Konzole: žádné`,
    digit: "2",
  },
  {
    text: "Otevřu dekurz pacientky Svobodové a v hlavičce i v záznamech je jiný pacient, jiné rodné číslo.",
    recording: `OBRAZOVKA: Karta Dvořák Pavel 2210 | Dekurz
KROKY (čas před otevřením hlášení):
-6 s  klik řádek „Svobodová Eva“ [Hospitalizovaní] → okno „Karta Dvořák Pavel 2210 | Dekurz“
STAV PŘI HLÁŠENÍ:
Aktivní okno: „Karta Dvořák Pavel 2210 | Dekurz“
Pacient v záhlaví: „Dvořák Pavel“
CHYBY:
Požadavky: žádné chybné ani pomalé
Konzole: žádné`,
    digit: "1",
  },
  {
    text: "Prosím přesunout sloupec Datum na začátek v přehledu hospitalizací.",
    recording: quiet("Hospitalizace"),
    digit: "4",
  },
  {
    text: "MUDr. X nemůže podepsat propouštěcí zprávu, píše normálně, jen nejde odeslat. URGENTNÍ!",
    recording: `OBRAZOVKA: Propouštěcí zpráva
KROKY (čas před otevřením hlášení):
-3 s  klik „Podepsat“ [Akce] → beze změny
STAV PŘI HLÁŠENÍ:
Aktivní okno: „Propouštěcí zpráva“
CHYBY:
Požadavky: žádné chybné ani pomalé
Konzole: Error: Podpis se nezdařil: certifikát nenalezen`,
    digit: "3",
  },
  {
    text: "Dekurz po Uložit hlásí uloženo, ale po znovuotevření v dokumentaci chybí. Píšu si ho zatím do Wordu.",
    recording: quiet("Kompletní dokumentace"),
    digit: "2",
  },
  {
    text: "Mně jedné se v přehledu objednaných nezobrazuje filtr podle ambulance, kolegyně ho má.",
    recording: quiet("Objednávání"),
    digit: "3",
  },
  {
    text: "Dotaz: jde si v laboratorních výsledcích uložit vlastní pořadí vyšetření?",
    recording: quiet("Laboratorní výsledky"),
    digit: "4",
  },
  {
    text: "Chameleon se nikomu v ústavu nenačte, po přihlášení zůstane prázdná obrazovka.",
    recording: `OBRAZOVKA: Chameleon
KROKY (čas před otevřením hlášení):
-5 s  klik „Přihlásit“ [Přihlášení] → GET /api/session HTTP 502
STAV PŘI HLÁŠENÍ:
Stránka je prázdná: nezobrazuje žádný text (bílá obrazovka).
Aktivní okno: žádné
CHYBY:
Požadavky: GET /api/session HTTP 502 (1×)
Konzole: Uncaught TypeError: Cannot read properties of undefined (reading 'user')`,
    digit: "1",
  },
  {
    text: "Nejde mi odeslat žádanku na ORDG, vyskočí nějaké varování. Co s tím?",
    recording: `OBRAZOVKA: Žádanka ORDG
KROKY (čas před otevřením hlášení):
-3 s  klik „Odeslat“ [Žádanka] → POST /api/zadanky HTTP 422 → dialog „Varování“
STAV PŘI HLÁŠENÍ:
Dialog „Varování“: Žádanku nelze odeslat: vyplňte klinickou indikaci. [OK]
Aktivní okno: „Žádanka ORDG“
CHYBY:
Požadavky: POST /api/zadanky HTTP 422 (1×)
Konzole: žádné`,
    digit: "4",
  },
  {
    text: "kkkk lll",
    recording: `OBRAZOVKA: Objednávání
KROKY (čas před otevřením hlášení):
-2 s  klik „+ Den“ [Kalendář] → GET /api/booking/books/:id/slots HTTP 500
STAV PŘI HLÁŠENÍ:
Aktivní okno: „Objednávání“
CHYBY:
Požadavky: GET /api/booking/books/:id/slots HTTP 500 (1×)
Konzole: Uncaught TypeError: Cannot read properties of undefined (reading 'slots')`,
    digit: "3",
  },
];

/**
 * The examples as chat turns in variant `variant`'s order: variant 0 as
 * written, the others a shuffle seeded by their number, so every call of
 * the same variant sends the same prompt.
 */
export function exampleTurns(
  variant: number,
): { role: "user" | "assistant"; content: string }[] {
  // Sorted by keys from a tiny linear congruential generator (Numerical
  // Recipes' constants): reproducible, and nothing here needs more.
  // Variant 0 has equal keys, and the sort is stable.
  let seed = variant;
  const order = EXAMPLES.map((example) => {
    seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
    return { example, key: variant === 0 ? 0 : seed };
  }).toSorted((a, b) => a.key - b.key);
  return order.flatMap(({ example: { text, recording, digit } }) => [
    { role: "user" as const, content: userMessage(text, recording) },
    { role: "assistant" as const, content: digit },
  ]);
}
