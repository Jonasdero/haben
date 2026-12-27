---
title: "Entscheidung: Privatanteil einer Abrechnung gilt für die Differenz"
description: >-
  Entscheidung zu #3005: Der Betrag einer Abrechnung bleibt der Saldo, die Entnahme ist der gemeinsame Anteil an der
  Differenz, je Steuersatz einmal gerundet (#3035), und die Vorsteuer trägt nur der betriebliche Teil. Weg C (Anteil von
  der Kostensumme) ist verworfen.
---

# Entscheidung: Privatanteil einer Abrechnung gilt für die Differenz

**Status:** umgesetzt (#3005); Fassung nach der Entscheidung des Maintainers vom 14.12.2026 (Punkt 6 in [#3005](https://github.com/Speicherstadt/haben/issues/3005)).
**Bezug:** [Abrechnung über einen Zeitraum bucht die Differenz](abrechnung-zeitraum.md), [Rundung des Privatanteils](privatanteil-rundung.md), [Fläche an der Entnahme](positionen-allocation.md), [Belege: Abrechnung über einen Zeitraum](../belege.md#abrechnung-über-einen-zeitraum), [#3005](https://github.com/Speicherstadt/haben/issues/3005), [#2875](https://github.com/Speicherstadt/haben/issues/2875).
**Schließt:** den offenen Punkt „Privatanteil einer Abrechnung“ in [Abrechnung über einen Zeitraum bucht die Differenz](abrechnung-zeitraum.md).

**Anlass:** Die Aufstellung einer Abrechnung über einen Zeitraum kann einen Privatanteil tragen, nach Prozent oder nach Fläche. Gebucht wird nach [Abrechnung über einen Zeitraum bucht die Differenz](abrechnung-zeitraum.md) die Differenz aus Aufwand und Zahlungen, der Betrag ist der Saldo. Blieb der Privatanteil dort stehen, zählte der private Teil der Kosten als Betriebsausgabe und zog Vorsteuer; ihn von der Differenz abzuziehen buchte einen Betrag, den der Beleg nicht ausweist und der nicht vom Konto kommt. Bis dahin hielt das Buchen mit einem Sperrgrund an.

**Entscheidung:** **Die Differenz wird unverändert gebucht — der Betrag des Belegs bleibt der Saldo —, die Entnahme ist der gemeinsame Anteil an der Differenz, je Steuersatz einmal gerundet, und die Vorsteuer trägt nur der betriebliche Teil.** Bei einem Guthaben wird die Entnahme negativ.

- **Der Betrag bleibt der Saldo.** Ein Guthaben bucht negativ, eine Nachzahlung positiv; um den Privatanteil wird er nicht gekürzt. Eine Abrechnung ist eine Rechnung aus mehreren Dokumenten ([§ 31 Abs. 1 UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__31.html), UStAE 14.1 Abs. 1 Satz 1 i. V. m. § 31 Abs. 1 UStDV), und der Saldo ist ihr Entgelt. Die Buchung bleibt nachvollziehbar ([§ 145 Abs. 1 AO](https://www.gesetze-im-internet.de/ao_1977/__145.html), [§ 239 Abs. 2 HGB](https://www.gesetze-im-internet.de/hgb/__239.html)); das Konto bewegt den Saldo.
- **Die Entnahme gilt für die Differenz, nicht für die Kostensumme.** Der gemeinsame Anteil der Positionen — nach Prozent oder Fläche — wird einmal auf die ganze Differenz angewandt, je Steuersatz gerundet wie in [Rundung des Privatanteils](privatanteil-rundung.md) (#3035). Die Vorauszahlungen tragen ihren privaten Teil schon auf ihren eigenen Belegen, bei Miete und Nebenkosten über den Dauerbeleg mit Fläche ([#2875](https://github.com/Speicherstadt/haben/issues/2875)); ihn noch einmal von der Kostensumme zu nehmen zöge ihn ein zweites Mal ab. Gebucht wird die Entnahme über `abrechnungPrivatteil(amounts, positionen)` in `packages/core/src/abrechnung-privatanteil.ts`.
- **Vorsteuer nur auf den betrieblichen Teil.** Abziehbar ist die Vorsteuer für Leistungen für das Unternehmen ([§ 15 Abs. 1 Satz 1 Nr. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__15.html)); für die Aufteilung gilt [§ 15 Abs. 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__15.html) mit sachgerechter Schätzung nach UStAE 15.2c Abs. 2 und 8, sinngemäß wie UStAE 15.16 Abs. 4. Der private Teil der Steuer geht in die Entnahme.
- **Je Steuersatz.** Die Entnahme steht als eine Zeile auf den Privatentnahmen; die Beträge je Satz mindern Aufwand und Vorsteuer nach demselben Verhältnis. Die Regel der Entnahme bleibt [Rundung des Privatanteils](privatanteil-rundung.md): Der private Anteil wird vom Brutto der Differenz je Steuersatz gerundet, ebenso aus ihrer Steuer, das Netto ist der Rest; die Fläche bleibt [Fläche an der Entnahme](positionen-allocation.md).
- **Ein Guthaben dreht die Entnahme mit.** Die Entnahme wird negativ und steht dann im Haben der Privatentnahmen; Aufwand und Vorsteuer kehren sich wie beim Beleg.
- **Verschiedene Anteile halten an.** Tragen die Positionen einer Abrechnung verschiedene Privatanteile, hält Buchen an wie bei mehreren Kategorien; gebucht wird dann gar nicht, denn verschiedene Anteile ließen sich nicht in einer Entnahme je Satz zusammenfassen. Die Meldung in `abrechnungKontierung` (`belege/abrechnung-buchungsreife.ts`) nennt den Grund.
- **Rundungscents machen keinen anderen Anteil** (Nachtrag vom 26.12.2026, Festlegung von Haben). Gespeichert sind an einer Position nur Netto und Steuer, kein Prozentsatz. Nach [Rundung des Privatanteils](privatanteil-rundung.md) rundet eine Gruppe gemeinsam, und der Rest fällt auf einzelne Positionen. 428,81 € und 714,98 € netto zu 20 % ergeben deshalb einzeln zurückgerechnet zwei verschiedene Sätze. Die Anteile gelten als gleich, wenn es einen Prozentsatz mit höchstens zwei Nachkommastellen gibt, aus dem Brutto und Steuer jeder Entnahme gerundet sein können:
    - Eine Entnahme liegt weniger als einen Cent neben ihrem genauen Anteil. Die ganze Position kann um einen weiteren Cent anders sein, weil ihr betrieblicher Teil beim Speichern die Steuer seines eigenen Netto bekommt.
    - Passen mehrere Sätze, zählt auch die Summe je Steuersatz: Drei Positionen zu 18,75 % um 2,60 € lassen einzeln auch 19 % zu, zusammen nicht. Die Summe darf einen halben Cent je Position neben dem Anteil liegen, denn Plus neben Minus und einzeln geänderte Positionen runden je für sich. Danach gilt der ganze Prozentsatz, sonst der mit zwei Stellen, der dem Anteil an der Summe am nächsten liegt. Eine Fläche gibt ihren Satz vor.
    - Ergeben alle Positionen für sich genau denselben Anteil, gilt dieser. So bleiben gebuchte Abrechnungen, wie sie sind.
    - **Grenze:** Bei wenigen Cent ergeben verschiedene Sätze dieselben Beträge. 20 % und 30 % unterscheidet Haben ab etwa 0,30 € netto je Position, 20 % und 21 % ab etwa 3,30 €, 18,75 % und 19 % ab etwa 13 €. Darunter kann Buchen verschiedene Sätze für gleich halten. Der gefundene Satz kann vom eingegebenen abweichen, um etwa ein bis zwei Cent je Position, gemessen an den Kosten.
- **Privat bezahlt ändert nichts.** Die Vorauszahlungen stehen als Aufwand in den Büchern, gleich ob von der Bank oder als Einlage. Die Entnahme bleibt dieselbe, nur die Gegenbuchung wechselt: statt Verbindlichkeiten das Privatkonto, bei einem Guthaben mit umgekehrtem Vorzeichen.
- **In GmbH und UG hält das Buchen weiter an.** Privat Genutztes ist dort Arbeitslohn oder verdeckte Gewinnausschüttung, keine Entnahme. Auch mehrere Kategorien in einer Abrechnung halten weiter an; das regelt [Abrechnung über einen Zeitraum bucht die Differenz](abrechnung-zeitraum.md).

**Was die Quellen nicht hergeben:** Keine der Fundstellen entscheidet, ob eine Abrechnung ihren Saldo um den Privatanteil kürzt. § 31 Abs. 1 UStDV regelt den Inhalt der Rechnung, § 11 EStG den Zeitpunkt der Ausgabe, § 15 UStG die Vorsteuer — nicht den Aufwand einer Abrechnung. Die GoBD (BMF-Schreiben vom 28.11.2019) sagen zur Frage nichts. Die Zuordnung ist eine Festlegung Habens, keine gesetzlich entschiedene.

**Gegenrechnung** (erfundene Beträge): Kostensumme 1.190,00 € brutto (1.000,00 € und 190,00 € USt zu 19 %), Privatanteil 20 %; Vorauszahlungen 833,00 € (700,00 € und 133,00 €) sind als eigener Beleg mit ihrem privaten Teil gebucht: 140,00 € und 26,60 € privat, 560,00 € Aufwand und 106,40 € Vorsteuer betrieblich. Die Differenz der Abrechnung beträgt 357,00 € (300,00 € und 57,00 €). Die Entnahme ist 20 % dieser Differenz: 71,40 € (60,00 € und 11,40 €).

| Weg | Journal der Abrechnung | Aufwand EÜR zusammen | Vorsteuer zusammen | Entnahme zusammen |
| --- | --- | --- | --- | --- |
| A: Differenz unverändert, Privatanteil nur auf der Aufstellung | Aufwand 300,00 / Vorsteuer 57,00 an Bank 357,00 | 860,00 (richtig 800,00) | 163,40 (richtig 152,00) | 166,60 (richtig 238,00) |
| C: Differenz unverändert, Entnahme von der Kostensumme (verworfen) | Aufwand 100,00 / Vorsteuer 19,00 / Privatentnahmen 238,00 an Bank 357,00 | 660,00 (140,00 zu wenig) | 125,40 (26,60 zu wenig) | 404,60 (166,60 zu viel, doppelt) |
| Diese Entscheidung: Entnahme ist der Anteil an der Differenz | Aufwand 240,00 / Vorsteuer 45,60 / Privatentnahmen 71,40 an Bank 357,00 | 800,00 | 152,00 | 238,00 |

A lässt den privaten Teil als Betriebsausgabe stehen. Weg C nimmt den Anteil von der ganzen Kostensumme und zieht ihn für die Vorauszahlungen ein zweites Mal ab: Deren privater Teil von 166,60 € steht schon auf ihrem eigenen Beleg. Die Entnahme aus der Differenz ergänzt genau die fehlenden 71,40 € auf die 238,00 € der Kosten.

**Verworfene Wege:**

- **Weg C — die Entnahme von der Kostensumme nehmen.** Er trifft Aufwand und Vorsteuer nur, solange die Vorauszahlungen ohne privaten Teil gebucht sind; tragen sie ihn auf ihren eigenen Belegen, zählt er doppelt und der Aufwand wird zu klein.
- **Die Differenz um den privaten Anteil kürzen.** Sie träfe Aufwand und Vorsteuer, buchte aber einen Betrag, den weder der Beleg ausweist noch das Konto bewegt; der Abgleich ginge nicht auf.
- **Die Sperre behalten und den Fall über zwei Belege lösen.** Der zweite Beleg hätte keinen eigenen Zahlungsvorgang, und der Nutzer müsste den Saldo von Hand kürzen.

**Folgen:**

- Keine Migration: `documents.abrechnung` (0497) trägt Saldo und Kostensumme, `document_amounts` trägt weiter die Differenz, die Entnahme steht im Journal.
- Die Sperre in `abrechnungKontierung` (`belege/abrechnung-buchungsreife.ts`) fällt für einen einheitlichen Privatanteil; sie bleibt für verschiedene Anteile, mehrere Kategorien und für GmbH und UG.
- Die Differenz der Abrechnung wird nach Nettokosten auf die Steuersätze verteilt (`abrechnungBetraege` in `belege/extraction-abrechnung.ts`).
- `positionenDerAbrechnung` gibt den Positionen einer Abrechnung die Steuer ihres eigenen Netto: Ohne sie ließ sich eine Entnahme nach Fläche zu 19 % nicht speichern, und die Buchung könnte den privaten Teil der Vorsteuer nicht abziehen. Das gilt schon nach der Auslesung. Bis v0.19.1 trugen die Positionen dort die Steuer der Differenz, und nach dem Speichern behielt sie die Entnahme. Passt nur noch die Steuer der Entnahme nicht zu ihrem Netto, hält Buchen an. Das Speichern teilt Positionen und Entnahmen dann neu (`entnahmenNeuTeilen`), ohne gemeinsamen Prozentsatz berichtigt es nur die Steuer. Nie gespeicherte Auslesungen buchen meist weiter richtig, dort stimmt das Verhältnis.
- „So wird gebucht“ zeigt die Entnahme als Zeile. Eine Summenzeile „davon betrieblich/privat“ gibt es nicht.
- Für gewöhnliche Belege ändert sich nichts; dort gilt [Belege aus Positionen](belege-positionen.md).
