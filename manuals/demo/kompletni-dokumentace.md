# Kompletní dokumentace pacienta

Návod popisuje modul Kompletní dokumentace: vyhledání záznamu podle typu, filtry a stavy záznamů a nejčastější důvody, proč záznam „není vidět“.

Vypracovalo: ONIS, platí pro verzi programu 25-11-26.

## Otevření modulu

1. Vyberte pacienta („02 Pacient“ → „Výběr pacienta…“).
2. Karta pacienta se otevře v modulu Kompletní dokumentace. Jinak klikněte v pravém sloupci karty na „Kompletní dokumentace“ nebo v menu „02 Pacient“ → „Kompletní dokumentace“.

Obrazovka má tři části: vlevo **Typy záznamů**, uprostřed seznam **Záznamy**, vpravo dole **Náhled záznamů** s textem vybraného záznamu.

## Typy záznamů a skupiny

Levý seznam „Typy záznamů“ ukazuje typy záznamů pacienta s počtem (sloupec „Počet“).

- Záložky nad seznamem: „Vše“, „Ambul.“, „Hospit.“, „Lékař“ (jen typy, kde máte vlastní záznam), „Výběr“ (typy zaškrtnuté ve sloupci MV).
- Pod seznamem „filtrování typů záznamů“: „Všechny“, „Využité“ (jen typy se záznamem), „Na oddělení“ (jen typy se záznamem z vašeho oddělení).
- Barevná tlačítka kategorií: Události, Hodnocení, Stav, Instrukce, Evidence, Žádanky, RT, RDG.

## Kde najdu ambulantní zprávu z radioterapie

Ambulantní zprávy z radioterapie jsou samostatný typ záznamu **Ambulantní zpráva RT** v kategorii **RT**.

1. Nad seznamem typů zvolte záložku „Vše“ nebo „Ambul.“.
2. Ve filtrování typů zvolte „Všechny“ nebo „Využité“, **ne** „Na oddělení“.
3. Klikněte na barevné tlačítko kategorie „RT“.
4. V seznamu „Typy záznamů“ klikněte na „Ambulantní zpráva RT“.
5. Uprostřed vyberte zprávu, její text se zobrazí v náhledu. Celý záznam otevřete tlačítkem „F6-Zobrazit“.

==Filtr „Na oddělení“ skryje zprávy z jiných oddělení, např. z radioterapie.==

## Záznam není vidět: kontrola filtrů

Pokud záznam v seznamu chybí, zkontrolujte postupně:

| Kde                         | Nastavení, které záznam skryje                    |
| --------------------------- | ------------------------------------------------- |
| Záložky nad typy            | „Lékař“ nebo „Výběr“ (jen vlastní / vybrané typy) |
| Filtrování typů záznamů     | „Na oddělení“                                     |
| Kategorie                   | zvolená jiná kategorie než „Vše“                  |
| Stav záznamů (nad seznamem) | „Podepsané“, „Rozepsané“ apod. místo „Všechny“    |

Nejrychlejší kontrola: záložka „Vše“, filtr „Všechny“, kategorie „Vše“, stav „Všechny“ a v typech řádek „Vše“.

## Stavy záznamů

Nad seznamem záznamů jsou záložky stavu:

- **Rozepsané** – uložené průběžně, nepodepsané, lze dál upravovat,
- **Nepodepsané** – dokončené, ale čekají na podpis,
- **Podepsané** – uzamčené podpisem,
- **Vlastní** – záznamy, které jste zapsal(a) vy.

Rozepsanou zprávu najdete pod „Rozepsané“, ne pod „Podepsané“. Podepsaný záznam nejde opravit tlačítkem F3-Opravit.

## Uložená zpráva se neobjevila

1. Klikněte na „Aktualizovat“ v pravém panelu.
2. Nastavte filtry podle kapitoly „Záznam není vidět: kontrola filtrů“.
3. Seřaďte seznam podle sloupce „Datum“, nové záznamy jsou nahoře.
4. Pokud zpráva po „Uložit a podepsat“ ani tak v dokumentaci není, jde o chybu systému. Nahlaste ji tlačítkem „Nahlásit problém“ a uveďte čas uložení.
