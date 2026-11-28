# Chameleon – základní ovládání

Návod popisuje rozložení obrazovky Chameleonu, výběr pacienta, funkční klávesy a co dělat, když se obrazovka chová neobvykle.

Vypracovalo: ONIS, platí pro verzi programu 25-11-26.

## Rozložení obrazovky

- **Hlavička** (nahoře): jméno vybraného pacienta, rodné číslo, datum a čas, přihlášený uživatel a oddělení.
- **Zelená lišta menu**: „01 Moduly“, „02 Pacient“, „03 Funkce“, „04 Ambulance“, „05 Hospitalizace“ a další.
- **Levý panel**: otevřená okna (např. Kartotéka, Karta pacienta).
- **Pravý panel**: tlačítka modulu (F3-Opravit, F4-Nový, Aktualizovat …) a moduly karty pacienta.
- **Vlevo dole**: tlačítko „Nahlásit problém“ pro hlášení chyb ONIS.

## Výběr pacienta

1. V zelené liště klikněte na „02 Pacient“ → „Výběr pacienta…“.
2. Do pole „Příjmení, jméno nebo rodné číslo“ napište začátek příjmení nebo rodného čísla.
3. V tabulce „Pacienti“ dvakrát klikněte na řádek pacienta (nebo vyberte řádek a klikněte na „OK“).

## Pacient se ve výběru nenajde

Vyhledávání hledá od **začátku** příjmení, jména nebo rodného čísla. Pacient „nezmizel“, pokud je tabulka „Pacienti“ prázdná. Nejčastější příčinou je překlep.

1. Smažte text v poli a napište jen první 3–4 písmena příjmení (např. „Huk“ místo „Hukkil“).
2. Zkuste hledat podle rodného čísla (stačí jeho začátek, bez lomítka).
3. Zkontrolujte, zda nepíšete jméno před příjmením. Správně je „Příjmení Jméno“.

==Tabulka „Pacienti“ ukazuje jen pacienty, jejichž údaje začínají zadaným textem.==

## Kontrola totožnosti pacienta

Po otevření karty vždy zkontrolujte jméno a rodné číslo:

- vlevo nahoře v hlavičce Chameleonu,
- v šedém záhlaví karty pod hlavičkou.

Pokud se otevřela karta **jiného pacienta**, než jste vybrali:

1. Nic do karty nezapisujte.
2. Okno karty zavřete (menu „Funkce modulu“ → „Zavřít okno“) a vyberte pacienta znovu.
3. Pokud se chyba opakuje, ihned ji nahlaste tlačítkem „Nahlásit problém“. Jde o riziko záměny pacientů.

## Funkční klávesy a tlačítka

| Tlačítko     | Funkce                    |
| ------------ | ------------------------- |
| F1 Nápověda  | Nápověda k modulu         |
| F3-Opravit   | Oprava vybraného záznamu  |
| F4-Nový      | Nový záznam               |
| F5-Smazat    | Smazání vybraného záznamu |
| F6-Zobrazit  | Zobrazení detailu záznamu |
| Aktualizovat | Znovu načte data modulu   |

==V Chameleonu je F5 tlačítko „Smazat“.== Obnovení stránky prohlížeče proto dělejte tlačítkem obnovit vedle adresy nebo zkratkou Ctrl+R.

## Bílá obrazovka nebo zamrznutí

Pokud po otevření okna zbělá celá obrazovka nebo Chameleon nereaguje na kliknutí:

1. Počkejte asi 15 sekund, některé operace trvají déle.
2. Nejprve nahlaste problém tlačítkem „Nahlásit problém“ vlevo dole (zůstává dostupné i na bílé obrazovce). Hlášení zachytí, co se stalo.
3. Poté obnovte stránku (Ctrl+R) a znovu vyberte pacienta.
4. Rozepsaný text, který nebyl uložen, se obnovením ztratí. Před obnovením si ho zkopírujte, pokud je to možné.

## Okno Varování

Chybové hlášky se zobrazují v okně „Varování“ s tlačítkem „OK“.

- Hlášku si přečtěte celou, často říká, co doplnit (např. chybějící diagnózu nebo poznámku).
- Pokud hláška končí „Kontaktujte ONIS“ nebo obsahuje technický kód (ORA-…, Chyba skriptu …), jde o chybu systému. Nechte okno otevřené a klikněte na „Nahlásit problém“.
