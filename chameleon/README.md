# Chameleon mock

Look-alike of the MOÚ hospital system Chameleon, built as the demo target for
the bug-reporting extension (`../reporter`). It is a real React app with a
REST backend and SQLite, rendered as plain DOM, plus an admin page that
injects faults on demand.

## Run

```sh
fnm exec --using=26.13.0 pnpm install                          # once, at the repo root
fnm exec --using=26.13.0 pnpm --filter @hack/chameleon dev     # API :5180 + Vite :5173
```

- App: http://localhost:5173 (best at 1920×1010)
- Fault admin: http://localhost:5173/admin.html
- Fresh data: `fnm exec --using=26.13.0 pnpm db:reset` in `chameleon/`. This
  also deletes all faults. Admin "Reset DB" keeps the faults.
- Production build: `pnpm build && pnpm start` (one server, port
  `CHAMELEON_PORT`).

The demo patient with the full history is **Hukill Jesus** (Čekárna row
12:41, card 61).
His newest chemo plan (#374631, Abraxane á 3 týdny, starting two days after
the seed) is **schválený**. Any save of a plan opened with F3-Opravit returns
it to návrh (only Schválit / Ukončit plán change the state), so editing a dose
and saving makes the next Verifikovat fail with "Plán není schválen".

## Screens

Every module opens as a window. The MENU column on the left lists the open
windows. In the title bar: blue = maximize/restore, olive = cascade all
windows, red × = close. Drag a window by its title bar and resize it from
its edges. Patient modules open inside the patient's card; the card's
right-hand column switches between them.

| Screen                                                                                     | How to open it                                                                                         |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Čekárna (start)                                                                            | 01 Moduly → Čekárna. Double-click a row to open the patient's card.                                    |
| Objednávání: day view, offer of free slots                                                 | 01 Moduly / 12 Objednávání → Objednávání. The 2nd icon top right shows the offer.                      |
| Kartotéka                                                                                  | 01 Moduly → Kartotéka                                                                                  |
| Kompletní dokumentace                                                                      | Patient card (default), or 02 Pacient → Kompletní dokumentace                                          |
| Nová událost Ambulance                                                                     | 04 Ambulance → Nová událost → Ambulance                                                                |
| Laboratorní výsledky: list, graph, trend                                                   | 02 Pacient → Laboratorní výsledky, or the card column                                                  |
| Chemoterapie: plan list, regimen picker                                                    | 03 Funkce → Chemoterapie, then Nové chemo / Nové nechemo                                               |
| Chemo plán: new and edit mode                                                              | Regimen picker OK, F3-Opravit in Chemoterapie, or 04 Ambulance → Nová instrukce → Chemo/nechemo - plán |
| Nová žádanka RT                                                                            | 04 Ambulance → Nová žádanka → Radioterapie (002), with a patient selected                              |
| Radioterapie a požadavky                                                                   | 01 Moduly / 06 Radioterapie → Radioterapie a požadavky                                                 |
| Karta radioterapie: konzilia, lokalizace, simulace, kontroly, ukončení, toxicita, účtování | F6-Zobrazit or Nová radioterapie in Radioterapie a požadavky                                           |

Other menu items open a placeholder module.

RT flow from the manual (sections 1–3):

1. Kartotéka → Karta pacienta, then Nová žádanka RT → OK.
2. Radioterapie a požadavky → Žádosti čekající na vyřízení → Nová radioterapie.
3. In the Karta radioterapie, use F4-Nový on each tab. Konzilium chains
   anamnéza, toxicita, ICD and objemy. Kontroly and Ukončení have
   "Přenést text". Simulace adds a Nový kurz/BRT. Účtovat opens the billing.

## Demo scenarios (admin page → Předpřipravené scénáře)

Each button adds an enabled fault. Untick it or press Smazat to stop it.

| Scenario                                                      | What the user sees                                                                                                                                              |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Čekárna: změna stavu vrací 500                                | A state button (přišel, ošetření…) shows a "Varování" box with a server error. The row keeps its state.                                                         |
| Pomalé načítání čekárny (4 s)                                 | The Čekárna list takes 4 s to load or refresh.                                                                                                                  |
| Čekárna se nenačte (visí 2 min)                               | The list stays empty. After 2 min a timeout "Varování" appears.                                                                                                 |
| Tichá ztráta uložení v čekárně                                | A state change or edit gives no error, but the row does not change.                                                                                             |
| Validační chyba při opravě zápisu                             | F3-Opravit → OK fails with "datum příchodu nesmí být v budoucnosti".                                                                                            |
| Čekárna: zamíchané hodnoty                                    | Names, doctors and notes are swapped between rows.                                                                                                              |
| Karta: data jiného pacienta                                   | Opening a patient's card shows another patient.                                                                                                                 |
| Čekárna: výjimka při „přišel“                                 | "přišel" throws an uncaught TypeError (console only, nothing visible).                                                                                          |
| Čekárna: rejection při F3-Opravit                             | F3-Opravit causes an unhandled promise rejection, and the dialog does not open.                                                                                 |
| Pád Kompletní dokumentace (bílá obrazovka)                    | Opening a card unmounts the app (white screen). Fires once; reload to recover.                                                                                  |
| Pád Laboratorních výsledků s hláškou                          | Laboratorní výsledky shows "Chyba při zobrazení modulu". After OK the module stays empty.                                                                       |
| Chemo plán: Chyba skriptu při uložení / verifikaci            | Saving an existing plan, or Verifikovat, shows "Chyba skriptu: Illegal record #1000".                                                                           |
| Chemo plán: validační chyba při uložení                       | Saving a plan fails with a dose validation message.                                                                                                             |
| Chemo plán: tichá ztráta uložení                              | Saving looks fine, but the plan is unchanged when reopened.                                                                                                     |
| Chemo: zkreslená výška/hmotnost → špatný BSA a dávky          | The regimen picker shows nonsense height, weight and BSA, so the computed doses are wrong.                                                                      |
| Chemo: zkreslené dávky v režimu                               | The regimen picker shows wrong doses and days.                                                                                                                  |
| Chemo: Verifikovat hlásí „bylo možné objednat pouze do 14:30“ | Verifikovat fails with the real cutoff error, unless a pharmacy note is filled in. Without this fault, the real rule applies only after 14:30 on the order day. |
| Zamrznutí UI při Aktualizovat (8 s)                           | Aktualizovat in Čekárna freezes the tab for 8 s.                                                                                                                |

The "Trigger now" buttons act on every open app tab immediately: uncaught
error, unhandled rejection, console.error, 5 s freeze. "Nová chyba" builds
any fault by hand: kind, route glob or screen + button id, mode
(always / once / probability), status, message, delay.
