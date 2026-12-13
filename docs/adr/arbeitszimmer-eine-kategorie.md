---
title: "Entscheidung: eine Kategorie für das häusliche Arbeitszimmer, keine Unterkonten je Steuersatz"
description: >-
  Entscheidung zu #2391: Das häusliche Arbeitszimmer bekommt eine Ausgabenkategorie auf 4288 (SKR04 6348).
  Die drei Steuersätze bleiben an den Buchungen, nicht am Konto; Unterkonten 4288/0, /7, /19 werden nicht gebaut.
---

# Entscheidung: eine Kategorie für das häusliche Arbeitszimmer, keine Unterkonten je Steuersatz

**Status:** angenommen, Umsetzung in [#2810](https://github.com/Speicherstadt/haben/pull/2810) (Stufe 1).
**Bezug:** [#2391](https://github.com/Speicherstadt/haben/issues/2391), [#2015](https://github.com/Speicherstadt/haben/issues/2015),
[#1926](https://github.com/Speicherstadt/haben/issues/1926), [Kontenrahmen je Jahr und frühere Konten](kontenrahmen-ausgaben.md).

## Ausgangslage

Die Kosten eines häuslichen Arbeitszimmers laufen über mehrere Buchungen mit unterschiedlichen Steuersätzen. Im typischen Fall sind das Kaltmiete und Betriebskosten steuerfrei, Strom mit 19 Prozent und Wasser mit 7 Prozent, dazu eine Gutschrift aus der Nebenkostenabrechnung, die im Folgejahr zufließt. Ein Jahr hat damit schnell acht Buchungen und drei Steuersätze.

Der Vorschlag im Issue-Thread war, das Konto nach Steuersatz zu trennen: 4288/0, 4288/7, 4288/19. Damit wäre die Vorsteuer aus dem Kontensaldo ableitbar.

## Entscheidung

Eine Kategorie „Häusliches Arbeitszimmer (abziehbarer Anteil)" auf SKR03 4288 und SKR04 6348. Keine Unterkonten. Die Steuersätze bleiben dort, wo sie schon sind: an der Belegposition und an der Buchung.

## Begründung

**Die Steuer hängt nicht am Konto.** `schema.ts:2974-2977` beschreibt die Belegposition mit Kategorie, Steuersatz, Netto und dem Anteil an der Steuer des Satzes. `schema.ts:2831` hält `vorsteuer_abzug` je Buchung fest. Die Umsatzsteuer-Voranmeldung wird aus den Buchungen gerechnet, nie aus Kontensalden. Aus dem Konto 4288 ist die Vorsteuer nicht ableitbar, aus den Buchungen darauf ist sie es vollständig.

**Der Kontenrahmen kennt das Konto als eines.** SKR03 führt 4288, SKR04 führt 6348. Unterkonten sind im DATEV-Standard nicht vorgesehen. Der Wechsel zwischen den Rahmen müsste sie mitnehmen, und ein Steuerberater, der 4288 liest, erwartet eine Summe.

**Die EÜR-Zeile summiert unabhängig vom Satz.** `E6003101` (Aufwendungen für ein häusliches Arbeitszimmer, abziehbar) fasst alle Beträge zusammen. Für die Zuordnung dorthin spielt die Aufteilung nach Steuersatz keine Rolle.

**Die E-Bilanz ordnet die Kategorie den sonstigen betrieblichen Aufwendungen zu.** `is.netIncome.regular.operatingTC.otherCost.otherOrdinary`, nicht `leaseFix.other`. Der Miete-Pfad steht für „Miete für unbewegliche Wirtschaftsgüter an Dritte"; die Jahrespauschale hat keinen Vermieter, und bei Eigentum sind die ersetzten Aufwendungen AfA und Schuldzinsen. `otherOrdinary` ist Blatt in 6.9 und 6.10, Pflichtgrad R, und liegt im Teilbaum `sonstigeAufwendungen`; `zuordnung.test.ts` prüft Blatt, Summenkette bis zur Wurzel und Teilbaum für beide Kontenrahmen und beide Taxonomiefassungen. Die Zuordnung der Nachbarkonten 4287 und 4280 folgt der öffentlich einsehbaren Kontenrahmen-Übersicht (buchungssatz.de, Spiegel des DATEV-Kontenrahmens); DATEV selbst veröffentlicht die Taxonomiezuordnung nicht frei zugänglich. Die Pauschale ist Aufwand, kein Bilanzposten; eine falsche Zuordnung fällt bei ERiC nicht auf, sondern erst in der Aufwandsgliederung.

**Eine Kategorie statt drei.** Wer bucht, wählt eine Kategorie. Drei Konten würden von ihm verlangen, den Steuersatz der Buchung noch einmal am Konto zu wiederholen, und zwar richtig. Das ist eine Fehlerquelle ohne Gegenwert.

## Verworfene Alternativen

**Unterkonten 4288/0, /7, /19.** Verworfen: nicht im Kontenrahmen, bricht den Rahmenwechsel, wiederholt den Steuersatz an zwei Stellen, und der Nutzen, Vorsteuer aus dem Saldo zu lesen, entfällt, weil Haben sie ohnehin je Buchung führt.

**Bestehende Aufteilung behalten, 4210 für steuerfreie und 4240 für steuerbehaftete Anteile, 4288 nur als Klammer.** Verworfen: Dann steht das Arbeitszimmer in der Auswertung unter „Miete für Geschäftsräume", und die EÜR-Zeile `E6003101` lässt sich nicht mehr aus einer Kategorie bilden, sondern müsste über die Konten 4210 und 4240 zusammengesucht werden. Das ist genau der Zustand, den #2391 beheben soll.

## Folgen

- Die Kategorie bringt das sächliche Konto mit; ein eigenes Konto je Kategorie (`eigenesKonto`, #270) ist für sie nicht nötig und wird ausgeschlossen.
- Wohnungsmiete und Arbeitszimmer bleiben zwei Kategorien. Wer den Anteil eines **Arbeitszimmers** bucht, wählt für die
  betriebliche Position die Kategorie des Arbeitszimmers; der Editor weist bei `miete` am Anteil (Prozent oder Fläche) darauf
  hin (#2391). Automatisch umgestellt wird nichts: Betriebsmiete bleibt `miete`, der betriebliche Anteil eines Arbeitszimmers
  mit dieser Kategorie steht in `E6003101`; als `miete` gebucht bleibt er in `E6003201`. Ein Lager oder eine Werkstatt in
  der Wohnung ist kein häusliches Arbeitszimmer und bleibt in der Zeile der Miete.
- Die Buchung ohne Beleg (`direkt`) wird ausgeschlossen, weil der Arbeitszimmer-Anteil aus einem Beleg über den Gesamtbetrag entsteht. Die Jahrespauschale ist die benannte Ausnahme: Sie läuft als fünfte `PauschaleArt` mit dem Konto der Kategorie (4288/6348) und der Herkunft `pauschaleArbeitszimmer`.
- In der EÜR braucht es dafür keine eigene Verzweigung. 4288 ist das Konto der Kategorie, die Schleife in `journal-euer.ts:149-152` liefert `ausgabe:arbeitszimmer`, und `EUER_CATEGORY_FIELDS` bildet das auf die Figur `arbeitszimmer` und damit auf `E6003101` ab. Das gilt für Belegbuchungen und für die Pauschale gleich.
- Eine Buchung auf 4288 mit der Herkunft `pauschale` bleibt der Tagespauschale vorbehalten. Sie wird beim Auswerten zu 4287 umgebogen und landet in `E6006405`. Deshalb trägt die neue Art die eigene Herkunft, im Journal und im Storno.
- Der Steuersatz hängt an der Buchung, nicht am Konto. Die Zeile `E6003101` summiert satzunabhängig, die Vorsteuer wird je Buchung geführt.
- Der Ausschluss nach § 4 Abs. 5 Satz 1 Nr. 6c Satz 3 gilt monatsgenau. Abgezogen wird für jeden Monat, für den die Jahrespauschale gilt: Die Tagespauschale dieses Monats fällt aus der Summe. Nr. 6b Satz 4 kürzt die Pauschale je vollem Kalendermonat, also ist das Zeitraster der Monat und nicht das Jahr. Im Regelfall ist die Schnittmenge das ganze Jahr, weil die Pauschale fürs Jahr gilt; zieht jemand unterjährig ein, bleiben die Monate davor stehen. Die Jahresauswertung nennt beide Beträge und die Monate, in denen beides gebucht ist.
