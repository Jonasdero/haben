---
title: "Entscheidung: Abrechnung über einen Zeitraum bucht die Differenz"
description: >-
  Entscheidung zu #3005: Bei einer Abrechnung über einen Zeitraum bleiben die Positionen die Aufstellung der Kosten des
  Zeitraums; gebucht wird die Differenz aus Aufwand und Zahlungen, und die EÜR sieht nur sie.
---

# Entscheidung: Abrechnung über einen Zeitraum bucht die Differenz

**Status:** umgesetzt (#3005).
**Bezug:** [Belege aus Positionen](belege-positionen.md), [Belege: Abrechnung über einen Zeitraum](../belege.md#abrechnung-über-einen-zeitraum), [Datenmodell](../architektur-datenmodell.md), [#3005](https://github.com/Speicherstadt/haben/issues/3005).
**Fortsetzung von:** [Belege aus Positionen](belege-positionen.md). Dort bleibt „gebucht wird die Summe der Positionen“ für den gewöhnlichen Beleg stehen; hier steht die Ausnahme für die Abrechnung.
**Fortsetzung:** [Privatanteil einer Abrechnung gilt für die Differenz](abrechnung-privatanteil.md) (14.12.2026) schließt den offenen Punkt zum Privatanteil; die Sperre für mehrere Kategorien bleibt hier.

**Anlass:** Eine Neben-, Betriebs- oder Abschlagsabrechnung stellt die Kosten eines Zeitraums den geleisteten Vorauszahlungen gegenüber. Die Vorauszahlungen sind mit ihren eigenen Belegen schon Aufwand. Nach [Belege aus Positionen](belege-positionen.md) ist jede Kontierung eine Position, und gebucht wird die Summe der Positionen; trüge eine Abrechnung die Kostenzeilen als Positionen und buchte sie, stünde der Zeitraum doppelt in den Büchern. Der Betrag, den eine Abrechnung ausweist, ist der Saldo und nicht die Kostensumme.

**Entscheidung:**

- **Eine Abrechnung ist eine Rechnung aus mehreren Dokumenten** ([§ 31 Abs. 1 UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__31.html), UStAE 14.1 Abs. 1 Satz 1 i. V. m. § 31 Abs. 1 UStDV). Gebucht wird die Differenz aus Aufwand und Zahlungen: ein Guthaben als Gutschrift über den negativen Betrag, eine Nachzahlung über den positiven.
- **Die Positionen bleiben die Aufstellung der Kosten des Zeitraums.** Sie tragen Kategorie, Beschreibung, Satz und Privatanteil wie jede andere Position, aber keine Beträge des Belegs; `document_splits` und sein Siegel ändern sich dafür nicht.
- **Die Beträge je Satz tragen die Differenz.** `abrechnungAmounts` (`belege/beleg-eingabe.ts`) teilt sie im Verhältnis der Nettokosten auf und schreibt sie nach `document_amounts`; gebucht wird von dort. Nennt der Beleg nur eine Kostensumme ohne einzelne Positionen, kommt die Differenz aus den Betragszeilen (der Auslesung oder den gespeicherten); ohne Positionen und ohne Beträge bleibt sie offen und der Entwurf speicherbar. Lässt sie sich nicht aufteilen, hält der Beleg an, statt eine Aufteilung zu raten.
- **Minus-Positionen mindern ihren Satz** (Nachtrag, 21.12.2026). Geteilt wird erst, wenn die Kosten je Satz mit Vorzeichen zusammengezählt sind; ein Satz, der sich ganz aufhebt, trägt nichts. Gehen Vorauszahlungen ab und ist ein Satz zusammen im Minus, ein anderer im Plus, hält der Beleg ebenfalls an: Bei Kosten von 100,00 € und −90,00 € trüge der eine Satz das Zehnfache der Differenz. Nach der Auslesung trägt ein solcher Beleg nur die Differenz als Gesamt, ohne Beträge je Satz: Mit den Kosten als Betrag zählten die Vorauszahlungen doppelt.
- **Ohne Vorauszahlung wird nicht geteilt** (Nachtrag, 22.12.2026). Jeder Satz behält sein Netto mit der Steuer darauf, auch einer im Minus. Belege runden die Steuer oft je Zeile; ein Rest bis 50 Cent gilt deshalb als Rundung und bleibt beim größten Satz mit Steuer, erst ein größerer wird nach den Nettokosten verteilt.
- **Der Rest erhöht die Vorsteuer nur um die Rundung.** Er mindert die Steuer ganz, erhöht sie aber nur um das, was Haben selbst gerundet haben kann (ein halber Cent je Position und je Satz); das Übrige zählt zum Netto. Es kann auch eine fehlende Kostenposition sein, und abziehbar ist nur die geschuldete Steuer (§ 15 Abs. 1 Satz 1 Nr. 1 UStG).
- **Eine kleine Summe macht keinen Storno.** Heben sich Sätze im Plus und im Minus bis auf 50 Cent auf, behält jeder sein Vorzeichen: Das der Summe kann von der Rundung kommen.
- **Bei § 13b und Erwerb ist die Differenz netto** (Nachtrag, 22.12.2026). Der Beleg weist keine Steuer aus (bei § 13b Abs. 2 nach § 14a Abs. 5 UStG, bei einem Unternehmer aus dem EU-Ausland nach den Regeln seines Landes, § 14 Abs. 7 UStG), also sind Kosten, Zahlungen und Saldo netto; Bemessungsgrundlage ist der ausgewiesene Betrag (§ 13b: UStAE 13b.13 Abs. 1, Erwerb: § 10 Abs. 1 UStG). Haben teilt die Differenz ebenso im Verhältnis der Nettokosten und rechnet die geschuldete Steuer darauf, statt sie herauszurechnen. Beim Aufteilen gelten die 50 Cent hier nicht, denn netto rundet der Beleg nichts. Ergeben die Positionen erst mit der Steuer die Kostensumme oder, ohne Aufstellung im Beleg, die Differenz, hält **Buchen** an: Die Abrechnung weist Umsatzsteuer aus, oder Haben hat sie herausgerechnet, bevor § 13b gewählt war. Ebenso, wenn der gespeicherte Betrag nicht die Differenz ist, auch ohne Saldo im Beleg.
- **Jede Position trägt die Steuer ihres eigenen Netto.** Die Beträge des Belegs sind die Differenz; aus ihnen ist keine Steuer auf die Aufstellung zu verteilen. `positionenDerAbrechnung` rechnet sie deshalb je Position (`taxOf`), eine Entnahme behält die angegebene, wenn sie zu ihrem Netto passt. Die Auslesung schreibt sie ebenso (`positionenAusZeilen`). Den privaten Teil der Vorsteuer regelt [Privatanteil einer Abrechnung gilt für die Differenz](abrechnung-privatanteil.md).
- **Geprüft wird zweimal, jede Probe gegen ihre eigene Zahl.** Die Positionen gegen die **Kosten des Zeitraums** (`kostensumme`), der Betrag gegen den **Saldo**; beide Proben halten **Buchen** an und nennen beide Zahlen, die Betragsprobe prüft auch der Server (`bookingIssueList`, #3212). Die Betragsprobe gibt es nur, wenn der Beleg einen Saldo nennt; ohne Saldo im Beleg prüft Haben nur die Kosten gegen die Kostensumme. Der Betrag gehört nie auf die Kostensumme.
- **Die gelesenen Zeilen halten gegen den Aufwand**, nicht gegen die Beträge je Satz (`belegzeilen` in `belege/extraction-positionen.ts`): Die Beträge sind hier die Differenz, die Zeilen die Kosten.
- **Das Vorzeichen kommt aus dem Rechenweg** (Aufwand minus Zahlungen), bei einem Storno umgekehrt (`abrechnungsRichtung`). Es entscheidet auch über den Belegkopf, wenn sich die Betragszeilen zu null summieren (#3062).
- **Gespeichert wird sie in `documents.abrechnung`** mit `aufwand`, `zahlungen`, `saldo`, `kostensumme` und `betrag` (Migration `0497_abrechnung.sql`: jsonb, nullable, ohne Standardwert, damit ältere Siegel gültig bleiben; die Spalte brachte das neue Siegel-Format `haben_doc_documents_2` mit, das Format 1 liest sie nicht). Der `saldo` trägt das Vorzeichen des Rechenwegs (Guthaben negativ), damit die Richtung das Speichern übersteht, auch wenn der eingetragene `betrag` das Vorzeichen nicht trifft (#3212).
- **Nur in Euro.** In einer Fremdwährung verteilte sich die Differenz auf Sätze, deren Beträge laut Beleg in einer anderen Währung stehen; ein solcher Beleg wird abgewiesen.
- **Die EÜR sieht die Differenz, nicht die Aufstellung.** Ihre Beträge je Satz kommen aus `document_amounts` (`auswertungen/euer-belege.ts`, `euer-journal-nebenbuch.ts`), gebucht wird aus dem Journal. `document_splits` liest die EÜR nur für die Kontierung (Kategorie und Aufteilung, `euer-journal-nebenbuch.ts`, `euer-belegzahlungen.ts`); die Beträge der Kostenpositionen gehen nicht in die EÜR ein. Ein Privatanteil der Aufstellung mindert den Aufwand als Entnahme im Journal.
- **Ein Privatanteil der Aufstellung gilt für die Differenz.** Einzelheiten, Quellen, Gegenrechnung und die Einordnung der Fundstellen stehen in [Privatanteil einer Abrechnung gilt für die Differenz](abrechnung-privatanteil.md).

**Noch nicht umgesetzt — Buchen hält an** (`abrechnungKontierung` in `belege/abrechnung-buchungsreife.ts`):

- **Mehrere Kontierungen in einer Abrechnung.** Die Differenz bucht auf eine Kontierung (Kategorie, eigenes Konto, Kostenstelle); mehrere sind ein Beleg je Kontierung. Dafür ist keine andere Lösung entschieden.
- **Verschiedene Privatanteile in einer Abrechnung.** Die Entnahme gilt für die Differenz der jeweiligen Position; verschiedene Anteile sind ein Beleg je Anteil.

**Verworfener Weg:** den Betrag auf die Kostensumme setzen und die Kostenzeilen buchen. Dann stünden die Vorauszahlungen ein zweites Mal in den Büchern, und der gebuchte Betrag wäre nicht die Rechnung.

**Folgen:**

- Ein gewöhnlicher Beleg ändert sich nicht; für ihn gilt [Belege aus Positionen](belege-positionen.md) unverändert.
- Die Belegseite zeigt zwei Proben in zwei Blöcken („Kosten des Zeitraums“ und „Betrag laut Abrechnung“); der bekannte Abgleich gegen das Gesamt laut Beleg entfällt bei einer Abrechnung, weil der Betrag aus dem Rechenweg kommt.
- Die Vorauszahlungen bleiben eigene Belege. Wer eine Abrechnung storniert, storniert die Differenz, nicht die Kosten des Zeitraums.
