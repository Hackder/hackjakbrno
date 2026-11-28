# Chemoterapie – základy

Návod popisuje založení nového plánu chemoterapie: výběr režimu, kontrolu měření pacienta a uložení plánu.

Vypracovalo: ONIS, platí pro verzi programu 25-11-26.

## Otevření modulu Chemoterapie

1. Vyberte pacienta přes menu „02 Pacient“ → „Výběr pacienta…“.
2. V pravém sloupci karty klikněte na „Chemoterapie“ (nebo menu „03 Funkce“ → „Chemoterapie“).
3. V tabulce „Seznam chemoterapií“ vidíte plány pacienta. Přepínačem „Druh chemoterapie“ (Vše / Chemo / Nechemo) seznam zúžíte.

## Nový plán: výběr režimu

1. V pravém panelu klikněte na „Nové chemo“. Otevře se okno „Výběr režimu chemoterapie“.
2. Do pole „Diagnóza“ napište kód diagnózy (např. C509).
3. V tabulce „Režimy“ klikněte na požadovaný režim. Hledat můžete v poli „Hledat režim“.
4. Zkontrolujte pole „Zahájení“, „Opakování“ a měření (viz další kapitola).
5. Klikněte na „OK“ vpravo dole.

Tip: Volba „Minulé chemo“ v části „Rozsah režimů“ zobrazí jen režimy, které pacient už dostal. Tak rychle najdete režim z minulého cyklu.

## Tlačítko OK nic neudělá: chybí diagnóza

Pokud po kliknutí na „OK“ okno zůstane otevřené, podívejte se pod název režimu. Červený text ukazuje, co chybí:

| Červený text                             | Co doplnit                                     |
| ---------------------------------------- | ---------------------------------------------- |
| Chyba! Chybí diagnóza.                   | Vyplňte pole „Diagnóza“ (kód MKN, např. C509). |
| Chyba! Neplatné datum zahájení.          | Opravte pole „Zahájení“ (tlačítko „Dnes“).     |
| Chyba! Neplatné údaje měření nebo cyklu. | Zkontrolujte výšku, hmotnost a opakování.      |

==Bez diagnózy nelze režim převzít.== Nejde o chybu systému, stačí pole doplnit a kliknout znovu na „OK“.

## Kontrola výšky, hmotnosti a povrchu těla

Dávky se počítají z povrchu těla. Před převzetím režimu vždy zkontrolujte pole:

- „Výška [cm]“,
- „Hmotnost [kg]“,
- „Povrch [m2]“ (dopočítá se z výšky a hmotnosti).

Pokud hodnoty neodpovídají pacientovi:

1. Plán neukládejte.
2. Zkontrolujte poslední měření přes „Přehled měření“ v modulu Chemoterapie.
3. Je-li poslední měření špatně zapsané, založte nové tlačítkem „Nový záznam Měření“.
4. Pokud je měření v pořádku, ale okno výběru ukazuje jiné hodnoty, jde o chybu systému. Nahlaste ji tlačítkem „Nahlásit problém“.

## Uložení nového plánu

1. Po „OK“ ve výběru režimu se otevře okno „Nová instrukce Chemo/nechemo - plán“.
2. Zkontrolujte záložku „Plánované léky“ (dávky, dny, časy).
3. Klikněte na „OK (uložit)“ vpravo dole. Plán se uloží ve stavu návrh.
4. Plán je nutné ještě schválit (návod Chemoterapie – schválení).

Pokud uložení odmítne hláška „Celková dávka … překračuje maximální jednotlivou dávku“ u standardní dávky spočítané systémem, plán neupravujte ručně a nahlaste problém ONIS.
