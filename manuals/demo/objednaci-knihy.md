# Objednací knihy

Návod popisuje objednání pacienta na termín v modulu Objednávání, přeobjednání a uvolnění termínu.

Vypracovalo: ONIS, platí pro verzi programu 25-11-26.

## Otevření modulu Objednávání

1. V zelené liště klikněte na „01 Moduly“ → „Objednávání“.
2. Datum zvolíte tlačítky „- Den“ a „+ Den“ vedle pole data, nebo tlačítkem „Vybrat datum z kalendáře“.
3. „Rozsah dnů“ přepíná zobrazení na „1 Den“, „7 dní“, „14 dní“ nebo „4 týdny“.

Tabulka „Termíny knihy“ ukazuje sloty dne: „Čas od“, „Čas do“, „Pacient“, „Vyšetření“, „Poznámka“, „Kontakt“.

## Výběr aktuálního pacienta

Termín se vždy zapisuje **aktuálnímu pacientovi** (část „Aktuální pacient“ v pravé části okna).

1. Klikněte na „Vybrat“.
2. V okně „Výběr pacienta“ napište začátek příjmení nebo rodného čísla.
3. Dvakrát klikněte na řádek pacienta v tabulce „Pacienti“.

Tlačítko „Zvolit“ udělá aktuálním pacientem toho, kdo je zapsán na vybraném termínu.

## Objednání na volný termín

1. V tabulce „Termíny knihy“ klikněte na volný řádek (prázdný sloupec „Pacient“).
2. Klikněte na tlačítko „Nová“ (ukazuje datum a čas, např. „Nová 30.11. 06:00“). Stejně funguje dvojklik na volný řádek. Pokud není vybrán aktuální pacient, nejdříve se otevře „Výběr pacienta“.
3. V okně „Termín …“ vyplňte „Vyšetření“, případně „Poznámka“ a „Kontakt“.
4. Klikněte na „OK“. Pacient se objeví v řádku termínu.

## Hledání volného termínu

V části „Automatické vyhledání termínu“ použijte tlačítka „Předchozí volno“ a „Další volno“ nebo posun o týden či měsíc („+ Týden“, „+ Měsíc“, „+ 3 Měs.“).

Tlačítko „Přehled“ zobrazí „Nabídku volných termínů“ pro aktuálního pacienta, termín vyberete kliknutím.

## Oprava, přeobjednání a uvolnění

| Tlačítko       | Funkce                                             |
| -------------- | -------------------------------------------------- |
| Opravit        | Úprava vyšetření, poznámky nebo kontaktu u termínu |
| Přeobj.        | Přesun pacienta na jiný termín                     |
| Přeobj. den    | Přesun všech pacientů dne                          |
| Smazat         | Zrušení termínu pacienta                           |
| Blok, Blok dne | Zablokování slotu nebo celého dne pro objednávání  |
| Uvolnit        | Zrušení blokace                                    |

==Před smazáním termínu pacienta informujte, termín se uvolní pro další objednání.==

## Termín nejde uložit

| Hláška / situace                     | Co dělat                                                                                                                                             |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tlačítko „Nová“ je neaktivní         | Není vybrán volný řádek (bez pacienta).                                                                                                              |
| Termín je obsazený                   | Vyberte jiný volný řádek nebo použijte „Další volno“.                                                                                                |
| „Termín se nepodařilo uložit: ORA-…“ | Chyba databáze. Zkuste jednou znovu za minutu. Pokud se opakuje, nahlaste problém tlačítkem „Nahlásit problém“ a pacientovi termín potvrďte později. |
