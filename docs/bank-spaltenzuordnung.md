---
title: "Kontoauszug einer anderen Bank: Spalten zuordnen"
description: >-
  CSV-Kontoauszüge von Banken ohne eigenes Format in Haben importieren: Spalten einmal zuordnen, Vorschau, gespeichert je Konto.
---

# Andere Banken: Spalten zuordnen

Erkennt Haben eine CSV nicht, meldet es „Haben kennt diese Bank nicht“ mit dem Knopf **Spalten zuordnen**. Im Dialog wählst du das **Konto**; die Datei nennt keine eigene IBAN, Konten von Zahlungsdienstleistern stehen nicht zur Wahl. Kopfzeile, Spalten und Zahlenformat schlägt Haben vor:

- **Buchungstag und Betrag** sind Pflicht. Der Betrag steht in einer Spalte mit Vorzeichen, in einer Spalte ohne Vorzeichen mit der [Richtung](#richtung-und-vorzeichen) daneben oder in zwei Spalten für [Soll und Haben](#richtung-und-vorzeichen).
- **Gegenseite:** Name, IBAN und Verwendungszweck. Eine IBAN übernimmt Haben nur mit gültiger Prüfziffer.
- **Weitere Spalten** (Wertstellung, Währung, Buchungsart, Referenz), **Kopfzeile** und **Zahlenformat** (`1.234,56` oder `1,234.56`) sind eingeklappt. Als Kopfzeile schlägt Haben die erste Zeile ohne Datum mit den meisten gefüllten Zellen vor, auch hinter einem Kopfblock wie „Umsätze Girokonto“ oder „Zeitraum …“.

Jede Auswahl zeigt neben dem Spaltennamen einen Wert aus der Datei, die Vorschau darüber rechnet nach jeder Änderung neu. Zeilen mit Fehlern übernimmt Haben nicht; sie stehen in der Vorschau oben und nach dem Import als Hinweis. Das sind etwa ein Kontostand am Ende der Datei, eine Zeile mit Soll und Haben zugleich, ein Minus unter „Haben“, eine fehlende oder unbekannte Richtung, ein Betrag von 0,00 € und eine andere Währung als Euro: Bankkonten führt Haben nur in Euro.

## Richtung und Vorzeichen

Manche Banken und Kreditkarten schreiben Ausgänge nicht mit einem Minus:

- **Soll und Haben:** Jeder Betrag unter „Soll“ ist ein Ausgang, mit und ohne Minus, ein Betrag unter „Haben“ ein Eingang. Trägt er dort ein Minus, könnte er ein Storno sein, etwa eine zurückgebuchte Gutschrift; Haben übernimmt die Zeile dann nicht.

    Zeigt der Kontoauszug einen Ausgang, importierst du zuerst die übrigen Umsätze und holst die Zeile danach aus derselben Datei nach: **Zuordnung ändern**, „Soll“ und „Haben“ auf **nicht übernehmen**, **Betrag** auf die Spalte „Haben“. Schon vorhandene Umsätze überspringt Haben hier, auch wenn der Dialog vor Dubletten warnt. Stell die Zuordnung danach auf demselben Weg zurück, sonst fehlen im nächsten Export alle Ausgänge.

- **Richtung:** Steht neben einem Betrag ohne Vorzeichen eine Spalte, die Ausgang oder Eingang nennt, ordnest du sie als **Richtung** zu. Heißt sie etwa `CdtDbtInd` oder „S/H“, schlägt Haben sie vor, bei „Soll/Haben“ und „Richtung“ nur, wenn darin eine der Angaben unten steht. Tragen Beträge schon ein Plus oder Minus und widerspricht ihnen keine Angabe, schlägt Haben die Richtung nicht vor: Dann zählt das Vorzeichen. Groß- und Kleinschreibung ist egal:

    | Ausgang | Eingang |
    | --- | --- |
    | `DBIT`, `D`, `Debit`, `DR` | `CRDT`, `C`, `Credit`, `CR` |
    | `S`, `Soll` | `H`, `Haben` |
    | `Ausgang` | `Eingang` |

    Fehlt die Angabe oder kennt Haben sie nicht, übernimmt es die Zeile nicht. Dasselbe gilt für einen Betrag, der neben der Richtung ein Plus oder Minus trägt: Er könnte ein Storno sein.

    Heißt die Spalte „Soll/Haben-Kennzeichen“ und sagt das Vorzeichen am Betrag nicht schon dasselbe, ordnest du sie selbst zu; der Dialog weist darauf hin. Was `S` heißt, hängt von der Datei ab:

    - **Kontoauszug:** `S` steht üblicherweise für einen Ausgang, und so liest Haben es. Prüfe danach die Vorschau: An der Zahl der Ausgänge und Eingänge siehst du, ob die Datei es auch so meint.
    - **DATEV-Buchungsstapel:** Das Kennzeichen bezieht sich auf das Feld „Konto“ ([DATEV-Format, Buchungsstapel](https://developer.datev.de/de/file-formats/details/datev-format/format-description/booking-batch), Feld 2). Steht dort das Bankkonto, ist `S` ein Eingang, steht es im Gegenkonto, ein Ausgang. Importiere stattdessen den Kontoauszug der Bank.

    Gilt das Vorzeichen in der ganzen Datei, stelle **Richtung** auf **nicht übernehmen**. Tragen alle Ausgänge ein Minus, genügt das. Tragen stattdessen die Eingänge eins, etwa Erstattungen, setzt du zusätzlich **Vorzeichen umkehren**.

- **Vorzeichen umkehren:** Stehen Ausgänge ohne Minus in der Datei und Eingänge mit, wie bei manchen Kreditkarten, setzt du diesen Haken. Mit einer Richtung oder mit Soll und Haben gibt es ihn nicht, dort steht schon fest, was ein Ausgang ist.

Prüfe in der Vorschau vor dem Import, ob Ausgänge ein Minus tragen; darüber steht, wie viele Ausgänge und Eingänge es sind. Importierte Umsätze lassen sich nicht löschen.

Bei einer Kreditkarte nimmst du als **Buchungstag** schon beim ersten Import am besten die Spalte mit dem Tag des Einkaufs ([warum](bank.md#kreditkarte)). Wechselst du sie später, kommen schon importierte Umsätze mit dem anderen Tag ein zweites Mal.

## ING Business

Die Umsatzübersicht von ING Business erkennt Haben an der Kopfzeile und füllt die Zuordnung vor; das Konto wählst du selbst. Nimm den Export **für DATEV**:

- **Betrag** aus „Umsatz“. Die **Gegenseite** belegt Haben nicht vor: Bei Abbuchungen steht in „Auftraggebername 1“ offenbar die eigene Seite.
- **Verwendungszweck** aus „Verwendungszweck 1“ bis „14“ in der Reihenfolge der Nummern. Die Bank bricht den Zweck nach fester Länge um, auch mitten im Wort; Haben setzt die Felder ohne Trenner zusammen.
- **Fremde Währung:** Haben liest „Umsatz“ und „Währung“, nicht „Ursprungsbetrag“. Eine Zeile mit einer anderen Währung als Euro übernimmt es nicht.

Den Export **für sevDesk/Lexware** erkennt Haben auch. Den Verwendungszweck liest es dort aus einer Spalte; die Gegenseite steht je nach Richtung in einer anderen Spalte, eine IBAN fehlt.

## Nach dem Import

- **Gespeichert am Konto:** Der nächste Export mit genau derselben Kopfzeile geht ohne Dialog durch, wenn du ihn direkt in dieses Konto importierst ([So gehst du vor](bank.md#so-gehst-du-vor)); [Dubletten](bank.md#dubletten) erkennt Haben wie bei jeder anderen Datei.
- **Zuordnung ändern** in der Meldung eines solchen Imports öffnet den Dialog mit der gespeicherten Zuordnung; eine geänderte gilt ab diesem Import. Lädt die Kontenliste dabei noch, trägt Haben die gespeicherte Zuordnung nach und wählt das Konto, falls das Feld leer blieb. Änderst du vorher selbst Konto, Kopfzeile, eine Spalte, das Vorzeichen oder das Zahlenformat, lädt Haben die gespeicherte Zuordnung nicht mehr nach; beim Import ersetzt das, was im Dialog steht, die gespeicherte.
- **Anderes Konto wählen:** Hat es eine Zuordnung für diese Kopfzeile, gilt sie. Sonst beginnt der Dialog wieder mit dem Vorschlag; ändert sich dadurch etwas, steht das unter **Konto**. Vom vorigen Konto bleibt nur, was du selbst geändert hast, und was dazugehört:
    - Hast du Betrag, Richtung, Soll, Haben, **Vorzeichen umkehren** oder das Zahlenformat geändert, bleibt all das wie vor dem Wechsel.
    - Würde Haben für ein anderes Feld eine schon vergebene Spalte vorschlagen, bleibt auch dieses, wie es war; gehört es zum Betrag, dann mit allem aus dem ersten Punkt.
    - **Vorzeichen umkehren** aus der Zuordnung des vorigen Kontos bleibt also nur zusammen mit dem Betrag; dann steht am Haken, woher er kommt.
- **Dubletten nach einer Änderung:** Änderst du Buchungstag, Betrag, Richtung, Vorzeichen, IBAN, Verwendungszweck oder Zahlenformat, erkennt Haben schon importierte Umsätze nicht mehr als Dubletten; der Dialog weist darauf hin, bei Richtung und Vorzeichen mit einer eigenen Warnung.
- **Richtung oder Vorzeichen nachträglich geändert:** siehe [Mit falschem Vorzeichen importiert](#mit-falschem-vorzeichen-importiert).
- **Neue Spalten der Bank:** Haben meldet wieder „Haben kennt diese Bank nicht“, und du ordnest neu zu.
- **Keine Salden:** Die [Saldenprüfung](bank.md#saldenprüfung) entfällt.

## Mit falschem Vorzeichen importiert

Hast du Ausgänge schon als Eingänge importiert und stellst Richtung oder Vorzeichen erst danach richtig ein, bleiben die falschen Umsätze stehen: Löschen lassen sie sich nicht. Enthält eine Datei sie noch einmal, stehen sie danach doppelt da, als Eingang und als Ausgang.

Der Dialog warnt, wenn Richtung oder Vorzeichen anders sind als in der Zuordnung, die am Konto gespeichert ist. Das Konto merkt sich nur eine: Nach einer Datei mit anderer Kopfzeile warnt er nicht. Auch eine alte Datei, die nach der Änderung ohne Dialog durchgeht, bringt ihre Umsätze ohne Hinweis ein zweites Mal.

> [!WARNING]
> Verrechne einen falschen Eingang nicht mit dem richtigen Ausgang. Beide heben sich dann auf, und die Ausgabe fehlt in der EÜR.

Richtig wird es mit einer neu angelegten **Kreditkarte**:

1. Hebe an den Umsätzen der alten Karte alle [Zuordnungen](bank.md#zuordnung-aufheben), [Verrechnungen](bank.md#gegenläufige-umsätze-verrechnen) und [Ausbuchungen](bank.md#rest-ausbuchen-skonto-und-forderungsausfall) auf.
2. Bucht sie auf die Kreditkartenabrechnung (SKR03 1730, SKR04 3610), stelle das **Sachkonto** unter [Name und Zweck](bank.md#name-und-zweck) auf **Verrechnungskonto**, damit die neue Karte die Kreditkartenabrechnung nehmen kann. Hatte die alte schon einen zugeordneten Umsatz, auch einen aufgehobenen, oder einen Anfangsbestand, ist das Feld gesperrt; die neue Karte bekommt dann ein Verrechnungskonto.
3. [Schließe die alte Karte aus](bank.md#fremdes-konto-ausschließen). Ihr Verrechnungskonto behält sie; davon gibt es neun, gemeinsam mit den Zahlungsdienstleistern.
4. Lege die Karte neu an und gib einen Anfangsbestand wieder an. Hatte die alte eine IBAN, lässt du sie bei der neuen weg: Dieselbe IBAN nimmt Haben kein zweites Mal an.
5. Importiere die Dateien mit der richtigen Zuordnung, die älteste zuerst. Umsätze von Hand trägst du dazwischen wieder ein, jeden vor der nächsten späteren Datei: Danach nimmt Haben ihn nicht mehr an ([Quellenwechsel](bank-von-hand.md#quellenwechsel)), und ein Import lässt sich nicht zurücknehmen.
6. Ordne die Umsätze neu zu.

Lässt sich die alte Karte nicht ausschließen, etwa wegen eines festgeschriebenen Kontoauszugs oder eines stornierten Umsatzes von Hand, geht dieser Weg nicht.

Ein **Bankkonto** lässt sich so nicht ersetzen, weil es seine IBAN braucht. Dort bleiben die falschen Umsätze offen in der Liste. Ordne sie nicht zu, verrechne sie nicht und hebe vorhandene Zuordnungen auf: Ohne Zuordnung bucht Haben nichts, ein aus den Umsätzen berechneter Kontostand stimmt aber nicht. Prüfe deshalb die Vorschau vor dem ersten Import besonders genau.
