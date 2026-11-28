import type { TechnicalContext } from "./context.ts";
import { userMessage } from "./prompt.ts";

// The few-shot examples: two per level, ONIS's four from its prompt plus
// four more, and two gibberish reports (no errors: 4; with errors: the
// context decides, 3), sent as chat turns (the report as the user, the digit as the
// assistant) in the form of a real report, so the admin-editable system
// prompt holds only the rules. Each ensemble variant (./calibration.ts)
// sends them in another fixed order: the order, and which level comes
// last, sways a small model, and averaging over orders evens that out.

interface Example {
  text: string;
  context: TechnicalContext;
  /** The answer: 1 = Kritická … 4 = Nízká. */
  digit: "1" | "2" | "3" | "4";
}

const NOTHING_RECORDED = { consoleErrors: [], requests: [] };

const EXAMPLES: Example[] = [
  {
    text: "Na celé onkologické klinice od rána nejdou odeslat žádanky na OLM, sestry je píšou ručně.",
    context: {
      screen: "Žádanky",
      url: "http://nis.local/zadanky",
      recording: {
        consoleErrors: [],
        requests: [
          {
            method: "POST",
            url: "http://nis.local/api/zadanky/olm",
            status: 500,
            durationMs: 230,
          },
        ],
      },
    },
    digit: "2",
  },
  {
    text: "Nikomu na chemostacionáři nejde otevřít preskripce chemoterapie, pacienti čekají.",
    context: {
      screen: "Chemoterapie",
      url: "http://nis.local/chemoterapie",
      recording: {
        consoleErrors: [],
        requests: [
          {
            method: "GET",
            url: "http://nis.local/api/patients/1187/chemo-plans",
            status: 503,
            durationMs: 30_000,
          },
        ],
      },
    },
    digit: "1",
  },
  {
    text: "Prosím přesunout sloupec Datum na začátek v přehledu hospitalizací.",
    context: {
      screen: "Hospitalizace",
      url: "http://nis.local/hospitalizace",
      recording: NOTHING_RECORDED,
    },
    digit: "4",
  },
  {
    text: "MUDr. X nemůže podepsat propouštěcí zprávu, píše normálně, jen nejde odeslat. URGENTNÍ!",
    context: {
      screen: "Kompletní dokumentace",
      url: "http://nis.local/dokumentace",
      recording: {
        consoleErrors: ["Error: Podpis se nezdařil: certifikát nenalezen"],
        requests: [],
      },
    },
    digit: "3",
  },
  {
    text: "Na lůžkovém oddělení nejde propustit žádného pacienta, propouštíme na papír a do systému to doplníme později.",
    context: {
      screen: "Hospitalizace",
      url: "http://nis.local/hospitalizace/propusteni",
      recording: {
        consoleErrors: [],
        requests: [
          {
            method: "POST",
            url: "http://nis.local/api/hospitalizace/5521/propusteni",
            status: 500,
            durationMs: 180,
          },
        ],
      },
    },
    digit: "2",
  },
  {
    text: "Mně jedné se v přehledu objednaných nezobrazuje filtr podle ambulance, kolegyně ho má.",
    context: {
      screen: "Objednávání",
      url: "http://nis.local/objednavani",
      recording: NOTHING_RECORDED,
    },
    digit: "3",
  },
  {
    text: "Dotaz: jde si v laboratorních výsledcích uložit vlastní pořadí vyšetření?",
    context: {
      screen: "Laboratorní výsledky",
      url: "http://nis.local/laborator",
      recording: NOTHING_RECORDED,
    },
    digit: "4",
  },
  {
    text: "Chameleon se nikomu v ústavu nenačte, po přihlášení zůstane prázdná obrazovka.",
    context: {
      screen: "",
      url: "http://nis.local/",
      recording: {
        consoleErrors: [
          "Uncaught TypeError: Cannot read properties of undefined (reading 'user')",
        ],
        requests: [
          {
            method: "GET",
            url: "http://nis.local/api/session",
            status: 502,
            durationMs: 45,
          },
        ],
      },
    },
    digit: "1",
  },
  {
    text: "sdfsdf",
    context: {
      screen: "Objednávání",
      url: "http://nis.local/objednavani",
      recording: NOTHING_RECORDED,
    },
    digit: "4",
  },
  {
    text: "kkkk lll",
    context: {
      screen: "Objednávání",
      url: "http://nis.local/objednavani",
      recording: {
        consoleErrors: [
          "Uncaught TypeError: Cannot read properties of undefined (reading 'slots')",
        ],
        requests: [
          {
            method: "GET",
            url: "http://nis.local/api/booking/books/3/slots",
            status: 500,
            durationMs: 160,
          },
        ],
      },
    },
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
  return order.flatMap(({ example: { text, context, digit } }) => [
    { role: "user" as const, content: userMessage(text, context) },
    { role: "assistant" as const, content: digit },
  ]);
}
