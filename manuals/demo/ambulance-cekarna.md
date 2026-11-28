# Ambulance

Návod pro sestry ambulancí: práce s Čekárnou, změna stavu pacienta, poznámky k pacientovi a obnovení seznamu.

Vypracovalo: ONIS, platí pro verzi programu 25-11-26.

## Otevření Čekárny

Čekárna je úvodní obrazovka po přihlášení. Jinak ji otevřete přes „01 Moduly“ → „Čekárna“ nebo „04 Ambulance“ → „Čekárna“.

1. V malém kalendáři vlevo klikněte na den (dnešek je předvybraný).
2. V části „Rozsah čekárny“ zvolte „Moje čekárna“, „Oddělení“ nebo „Pracoviště“.
3. Do pole „Hledat pacienta“ můžete napsat jméno a seznam se zúží.

## Sloupce tabulky Čekárna

| Sloupec         | Obsah                                        |
| --------------- | -------------------------------------------- |
| Příchod, Odchod | Čas objednání / příchodu a odchodu           |
| Pacient, RČ     | Jméno a rodné číslo                          |
| Lékař           | Ošetřující lékař                             |
| Pokoj           | Pokoj nebo ambulance                         |
| Vyvolávací ID   | Číslo pro vyvolávací systém                  |
| Akutní          | Akutní pacient mimo pořadí                   |
| Poznámka        | Krátká poznámka sestry (např. odběry hotové) |

Poznámky skryjete nebo zobrazíte tlačítkem „Skrýt poznámku“ / „Zobrazit poznámku“.

## Změna stavu pacienta

1. Klikněte na řádek pacienta v tabulce „Čekárna“.
2. V pravém panelu pod nadpisem „Změnit stav plán na ...“ klikněte na nový stav.

Dostupné stavy: „objednán“, „přišel“, „ošetření“, „čeká“, „odbavení“, „ukončeno“, „tel. konzultace“ a „storno“.

==Stav „přišel“ dejte hned při příchodu pacienta, lékař podle něj vidí, kdo čeká.==

## Oprava poznámky, pokoje nebo příznaku Akutní

1. Klikněte na řádek pacienta.
2. V pravém panelu klikněte na „F3-Opravit“. Otevře se okno „Zápis v čekárně“.
3. Upravte pole „Poznámka“, „Pokoj“ nebo zaškrtněte „Akutní“.
4. Klikněte na „OK“.
5. Zkontrolujte, že se změna objevila ve sloupci „Poznámka“ tabulky.

## Poznámka se neuloží

Pokud se poznámka po „OK“ v tabulce neobjeví:

1. Klikněte na „Aktualizovat“ v pravém panelu.
2. Zkontrolujte, že je vybrán správný den v kalendáři a správný pacient.
3. Když poznámka chybí i potom, uložení se nepovedlo, přestože se neobjevila žádná chyba. Neopakujte zápis stále dokola a nahlaste problém tlačítkem „Nahlásit problém“.

## Obnovení seznamu a pomalé načítání

Tlačítko „Aktualizovat“ v pravém panelu znovu načte seznam pacientů.

- Ráno mezi 7. a 8. hodinou je provoz nejvyšší, načtení může trvat několik sekund. Klikněte jen jednou a počkejte.
- Opakované klikání načítání neurychlí, naopak ho zdrží.
- Pokud načtení trvá déle než 10 sekund opakovaně, nebo se po „Aktualizovat“ obrazovka zasekne, nahlaste problém.

## Časté hlášky v Čekárně

| Situace                                                              | Co dělat                                                                 |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Varování „Chyba serveru při zpracování požadavku. Kontaktujte ONIS.“ | Chyba systému. Nechte okno otevřené a klikněte na „Nahlásit problém“.    |
| Tlačítko stavu nic neudělá, stav se nezmění                          | Zkuste „Aktualizovat“ a stav znovu; pokud nejde, nahlaste problém.       |
| Pacient v seznamu chybí                                              | Zkontrolujte den v kalendáři, „Rozsah čekárny“ a pole „Hledat pacienta“. |
