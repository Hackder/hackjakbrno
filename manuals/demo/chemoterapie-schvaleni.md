# Chemoterapie – schválení

Návod popisuje, jak lékař schválí plán chemoterapie v modulu Chemoterapie a jak poznat, že je plán schválený. Bez schválení nelze verifikovat podání ani objednat léky z lékárny.

Vypracovalo: ONIS (Oddělení nemocničních informačních systémů), platí pro verzi programu 25-11-26.

## Stavy plánu chemoterapie

Každý plán má stav, který vidíte v textu plánu dole v okně (řádek „stav plánu:“).

| Stav      | Význam                                                         |
| --------- | -------------------------------------------------------------- |
| návrh     | Plán je založený nebo opravený, ale zatím ho nikdo neschválil. |
| schválený | Plán schválil lékař, podání lze verifikovat.                   |
| ukončený  | Plán byl ukončen tlačítkem „Ukončit plán“.                     |
| zrušený   | Plán byl zrušen, dále se s ním nepracuje.                      |

==Každá oprava plánu (F3-Opravit a uložení) vrací plán do stavu návrh.== Po úpravě dávek, dnů nebo hlavičky je proto nutné plán schválit znovu.

## Jak schválit plán

1. Otevřete kartu pacienta a v pravém sloupci karty klikněte na „Chemoterapie“.
2. V tabulce „Seznam chemoterapií“ klikněte na řádek plánu (sloupce „Datum od“ a „Název režimu“).
3. V pravém panelu klikněte na „F3-Opravit“. Otevře se okno „Oprava instrukce Chemo plán“.
4. Zkontrolujte léky a dávky v záložce „Plánované léky“.
5. V pravém panelu klikněte na „Schválit“.
6. Uložte tlačítkem „OK (uložit)“ vpravo dole.

==Schválení platí až po uložení „OK (uložit)“.== Tlačítko „Schválit“ plán označí jen v otevřeném okně: tlačítko zešedne a v textu plánu se ukáže „stav plánu: schválený“, ale uložený plán zůstává ve stavu návrh. Když okno zavřete jinak („Zavřít bez změn“, křížek) nebo verifikujete bez uložení, schválení se neuloží a verifikace skončí hláškou „Plán není schválen“.

Pokud je tlačítko „Schválit“ šedé (neaktivní), plán je už schválený, nebo jste ho v tomto okně schválili a zatím neuložili.

## Jak ověřit, že je plán schválený

1. V modulu Chemoterapie klikněte v tabulce „Seznam chemoterapií“ na plán.
2. Dole v textu plánu najděte řádek „stav plánu:“. Musí tam být **schválený**.
3. Ve stejném textu je uveden „schvalující lékař“.

Tip: Schválení z minulého týdne nemusí platit, pokud někdo plán mezitím opravil a uložil. Rozhoduje vždy aktuální „stav plánu:“ v textu plánu.

## Hláška „Plán není schválen“ při verifikaci

Hláška v okně Varování:

> Nepodařilo se provést verifikaci podání! Plán není schválen.

Nejde o chybu systému. Uložený plán je ve stavu návrh: buď byl po schválení znovu opraven a uložen, nebo někdo klikl na „Schválit“, ale schválení neuložil tlačítkem „OK (uložit)“.

Pokud jste v okně opravy už klikli na „Schválit“ (tlačítko je šedé), stačí kliknout na „OK (uložit)“, plán znovu otevřít přes „F3-Opravit“ a verifikovat.

Postup, když plán schválený nebyl:

1. Klikněte na „OK“ v okně Varování.
2. Klikněte na „Zavřít bez změn“.
3. Plán schvalte podle kapitoly „Jak schválit plán“ (F3-Opravit → Schválit → OK (uložit)).
4. Znovu otevřete plán přes „F3-Opravit“, vlevo ve sloupci „Plánovaná podání“ vyberte den a klikněte na „Verifikovat“.

Pokud plán schvalovat nesmíte (např. sestra), požádejte o schválení ošetřujícího lékaře.

## Časté chyby a jejich význam

| Hláška                             | Co znamená                                   | Co dělat                                               |
| ---------------------------------- | -------------------------------------------- | ------------------------------------------------------ |
| Plán není schválen                 | Plán je ve stavu návrh.                      | Schválit plán a verifikaci zopakovat.                  |
| Plán není schválen po „Schválit“   | Schválení nebylo uloženo „OK (uložit)“.      | Kliknout na „OK (uložit)“, pak znovu verifikovat.      |
| bylo možné objednat pouze do 14:30 | Objednávka do lékárny je po uzávěrce režimu. | Viz návod Elektronické objednávání do Ústavní lékárny. |
| Chyba skriptu: Illegal record …    | Chyba systému při uložení plánu.             | Neopakujte uložení, nahlaste problém ONIS.             |

Problém nahlásíte tlačítkem „Nahlásit problém“ vlevo dole v Chameleonu.
