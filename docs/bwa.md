---
title: "BWA: betriebswirtschaftliche Auswertung mit Vergleich"
description: >-
  Einnahmen-Ausgaben-BWA nach DATEV-Form 43, Kurzfristige Erfolgsrechnung für bilanzierende Unternehmen, Kennzahlen,
  Vorjahres- und Periodenvergleich, Drilldown mit „Warum?“, anteilige AfA, Export als CSV und PDF.
---

# BWA

„BWA“ im Kopf der Auswertungen öffnet die betriebswirtschaftliche Auswertung: wie der Betrieb in einem Monat, einem Quartal, einem Jahr oder einem freien Zeitraum (von–bis) dasteht. Sie bucht nichts. In EÜR-Jahren rechnet sie aus denselben Zahlungen wie die EÜR; über ein ganzes Jahr ist ihre Zeile „Gewinn laut EÜR“ der Gewinn der EÜR. Bilanzierende Unternehmen bekommen die [Kurzfristige Erfolgsrechnung](#bwa-für-gmbh-und-ug) periodengerecht wie die GuV. Zeitraum und Jahr wählst du rechts im Kopf; ein Link auf die Seite zeigt dieselbe Auswertung.

Es ist eine eigene Auswertung von Haben, in EÜR-Jahren gegliedert wie die Einnahmen-Ausgaben-BWA von DATEV (BWA-Form 43, DATEV-Musterauswertung BWA, 2016), darunter das vorläufige Ergebnis. Welche Kostenart ein Konto hat, folgt den Kontengruppen des DATEV-Kontenrahmens 2026 ([SKR 03](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11174%20SKR03%20BilrUg.pdf), [SKR 04](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11175%20SKR04%20BilrUg.pdf)); ein [eigenes Konto](buchhaltung.md#eigene-konten) zählt wie seine Kategorie.

| Spalte | Bedeutung |
| --- | --- |
| Zeitraum | Zahlungen in EÜR-Jahren, Buchungen in Bilanzjahren im gewählten Zeitraum, beide Tage eingeschlossen; von–bis über höchstens drei Kalenderjahre |
| Anteil | Erlöse in % der Summe der Erlöse, Kosten in % der Summe der Kosten (bei Bilanzierung [siehe unten](#bwa-für-gmbh-und-ug)), die übrigen Zeilen ohne Anteil, ebenso, wenn die Summe 0 oder negativ ist. |
| Vergleich | **Vorjahreszeitraum**: dieselben Kalendertage ein Jahr früher, ganze Monate als ganze Monate (Februar mit Februar, auch im Schaltjahr); **Vorperiode**: gleich viele ganze Monate direkt davor (der Monat, das Quartal, das Jahr davor); bei einem freien Zeitraum, der nicht aus ganzen Monaten besteht, gleich viele Tage direkt davor |
| Abweichung, in % | Zeitraum minus Vergleich, in Prozent des Vergleichs; ohne Prozent, wenn der Vergleich 0 ist oder das Vorzeichen wechselt |
| Kumuliert | Vom Beginn des Wirtschaftsjahres (meist 1. Januar) bis zum Ende des Zeitraums; beim Vorjahresvergleich daneben dasselbe im Vorjahr |

Zeilen, die in allen Spalten 0 sind, fehlen, Summen und Ergebnisse ausgenommen; mit **Leere Zeilen anzeigen** steht jede Zeile der Form, etwa um die BWA Zeile für Zeile neben die der Steuerberatung zu legen.

Über der Tabelle stehen **Kennzahlen** für den Zeitraum, mit Vergleich darunter der Wert im Vergleichszeitraum. Die Formeln folgen der DATEV-Musterauswertung BWA:

| Kennzahl | EÜR-Jahre (Form 43) | Bilanzjahre (Form 01) |
| --- | --- | --- |
| Rohertragsquote | (Summe der Erlöse − Material − Fremdleistungen) / Summe der Erlöse | Rohertrag / Gesamtleistung |
| Personalkostenquote | Personalkosten / Summe der Erlöse | Personalkosten / Gesamtleistung |
| Kostenquote | Summe der Kosten / Summe der Erlöse | Gesamtkosten / Gesamtleistung |
| Umsatzrendite | (Summe der Erlöse − Summe der Kosten − Buchwert der Anlagenabgänge − Zinsen und sonstige Aufwendungen) / Summe der Erlöse | Vorläufiges Ergebnis / Gesamtleistung |
| Aufschlag | – | Rohertrag / Material- und Wareneinkauf, nur wenn Material gebucht ist |

Die Umsatzrendite in EÜR-Jahren rechnet ohne Umsatzsteuer und Vorsteuer, denn die schwanken mit den Zahlungen an das Finanzamt. Ist der Nenner 0 oder negativ, steht „–“.

Darüber weist die BWA auf **Unvollständiges** im Zeitraum hin, mit einem Knopf dorthin, wo es sich beheben lässt:

- offene Ausgaben und Zahlungseingänge auf dem Konto, ungebuchte Belege ohne Vorlagegrundlage (nicht abgelegt, nicht in eine Vorlage übernommen) und, nur in Bilanzjahren, Rechnungsentwürfe, gezählt wie in der [Vorprüfung der Voranmeldung](umsatzsteuer.md#vorprüfung);
- „Umsätze vom Konto … nur bis TT.MM.“, wenn die Umsätze eines Kontos vor dem Ende des Zeitraums aufhören.

Der Knopf **Zu den Belegen** zeigt genau die offenen Belege, die der Hinweis zählt: mit Belegdatum im Zeitraum und ohne Datum, ohne Vorlagegrundlagen.

Jeder Hinweis sagt, was dadurch fehlen kann; ein offener Umsatz kann auch eine Einlage, Entnahme, ein Geldtransit oder eine Tilgung sein. Die Hinweise gelten für den Zeitraum, nicht für die kumulierte Spalte und den Vergleich.

Anders als die EÜR zählt die BWA nicht abziehbare Ausgaben (30 % der Bewirtung, Geschenke über 50 €, Gewerbesteuer, nicht abziehbare Nebenleistungen) als Kosten, denn bezahlt sind sie trotzdem. Die Zeile „nicht abziehbare Ausgaben“ darunter führt zum Gewinn laut EÜR. Eine Umsatzsteuer-Vorauszahlung, die die EÜR dem Vorjahr zurechnet ([Vorauszahlung um den Jahreswechsel](auswertungen.md#umsatzsteuer-vorauszahlung-um-den-jahreswechsel)), steht in der BWA am 31. Dezember des Vorjahres.

Ein Klick auf eine Zeile mit Beträgen zeigt darunter, was darin steht: die Zahlungen mit Datum, Betrag und Link zur Rechnung oder zum Beleg, die Abschreibungen je Anlage. Die Kontonummer führt zum Kontenblatt; das zeigt die Buchungen nach Buchungsdatum, nicht nach Zahlung.

Mit einem Vergleich steht darüber „Warum?“: die Abweichung der Zeile nach Kontakt (Kunde der Rechnung bzw. Lieferant des Belegs), bei Abschreibungen und Privatnutzung nach Anlage bzw. Fahrzeug, die fünf größten einzeln, der Rest als „übrige“. Zusammen ergeben sie genau die Abweichung der Zeile. **neu** heißt: im Vergleich keine Zahlung mit dem Kontakt, **weggefallen**: jetzt keine, sonst **gestiegen** oder **gesunken**. Die Spalte „Vorgänge“ zeigt Anzahl und Betrag je Zahlung („3 × 240,00 € statt 1 × 90,00 €“). Vorgänge ohne Kontakt stehen beim Kontakt mit gleichem Namen oder gleicher USt-IdNr., sonst unter „Ohne Kontakt“.

Ein KI-Assistent liest dieselbe Auswertung samt „Warum?“ über das Werkzeug `bwa` ([KI-Assistenten](ki-assistenten.md#werkzeuge)).

Grenzen:

- Ein Konto ohne Import meldet die BWA nicht, ebenso wenig Lücken mitten im Zeitraum, ein [stillgelegtes Konto](bank.md#konto-stilllegen) oder ein Konto, das mehr als 3 Monate vor dem Zeitraum endet.
- In EÜR-Jahren stehen Zinserträge und andere steuerfreie Einnahmen bei den Erlösen, weil die EÜR sie in einer Zeile mit den steuerfreien Umsätzen führt.

## Export

**CSV** und **PDF** (A4 quer) im Kopf laden genau die gezeigte Auswertung herunter, auch für die Steuerberatung: Kopf mit Firma, Versteuerung (oder „Kleinunternehmer“), Zeitraum, Vergleich und Stand, Kennzahlen und Tabelle, den Kontennachweis je Zeile mit Konten und Beträgen (vereinnahmte Umsatzsteuer aus Rechnungen von Haben auf „Umsatzsteuer“ statt auf „Umsatzsteuer nicht fällig“; was aus dem Anlagenverzeichnis kommt, je Anlage) und am Ende die Hinweise. Die Zahlen sind vorläufig; was später gebucht wird, ändert sie.

Die CSV hat das [CSV-Format der Exporte](exporte.md#csv-format), Prozente stehen als Zahl mit zwei Nachkommastellen. Die Datei heißt nach Zeitraum und Betrieb, etwa `BWA-2026-Q1-Muster-GmbH.csv`.

## Abschreibungen

Die Abschreibungen aus dem [Anlagenverzeichnis](anlagen.md) verteilt die BWA auf die Monate, vor und nach dem Buchen gleich, auch im Vergleich und in Bilanzjahren. Hat eine Anlage in einer Spalte, auch der kumulierten, einen Monatsanteil, steht darüber „Abschreibungen anteilig aus dem Anlagenverzeichnis; gebucht wird zum Jahresende.“

- Linear und degressiv: je Monat ein Zwölftel ab dem Monat der Anschaffung, bis zum Ende der Nutzungsdauer, im Jahr des Abgangs bis zum Abgangsmonat.
- GWG, Computer und Software und Elektrofahrzeuge im ersten Jahr: alles im Monat der Anschaffung. Elektrofahrzeuge ab dem zweiten Jahr: gleichmäßig auf die Monate, im Jahr des Abgangs bis zum Abgangsmonat.
- Sammelposten: das Fünftel des Jahres gleichmäßig auf die Monate, im ersten Jahr ab dem Monat der Anschaffung.
- Sonder-AfA und die Minderung durch einen Investitionsabzugsbetrag (§ 7g EStG) stehen dort, wo sie gebucht werden: im Dezember bzw. am Tag des Abgangs.
- Restbuchwert und Entnahme einer Anlage stehen am Tag des Abgangs, die Privatnutzung eines Fahrzeugs in jedem Monat. In EÜR-Jahren gilt das auch für [gemietete und geleaste Fahrzeuge](anlagen.md#gemietete-und-geleaste-fahrzeuge) vor dem Buchen; bis dahin führt der Drilldown zum Fahrzeug, danach zur Buchung.

Ist das Jahr gebucht, verteilt die BWA die gebuchte AfA ebenso; weicht sie vom Plan ab, steht der Unterschied am Tag der Buchung. AfA, die ohne Anlage von Hand gebucht ist, bleibt an ihrem Tag.

## Planung

„Planung“ im Kopf der Auswertungen hält fest, was du für ein Wirtschaftsjahr erwartest, in den Zeilen der BWA, ohne Umsatzsteuer und je Monat. Einen Plan gibt es je Jahr einmal, für das letzte, das laufende und das nächste. Er bucht nichts; die Steuerberatung sieht einen angelegten Plan und kann ihn nicht ändern.

Solange es keinen gibt, zeigt die Seite ab dem ersten vollen gebuchten Monat einen Vorschlag, den **Plan anlegen** so speichert, wie er dasteht:

- **Was schon feststeht**, zählt auf den Cent: aktive [Dauerbelege](belege.md#dauerbelege), [wiederkehrende Rechnungen](rechnungen.md#wiederkehrende-rechnungen), Abschreibungen aus dem [Anlagenverzeichnis](anlagen.md) (GWG, Computer und Software gehören zum Rest) und Zinsen laufender Darlehen. Schon angelegte Belege und Rechnungen zählen mit ihrem eigenen Betrag, ein neuer Preis erst danach.
- **Der Rest** kommt aus den Buchungen des Vorjahres. Ist es nicht vorbei oder nicht voll gebucht, nimmt Haben die letzten vollen Monate, höchstens zwölf; fehlende Monate bekommen den Durchschnitt.
- **Veränderung in %** gilt für diesen Rest und für alles, was du im Vorschlag übernimmst, nicht für das, was feststeht.
- **Verteilung** des Rests: wie bisher gebucht oder gleichmäßig auf die Monate.

Ein Klick auf eine Position zeigt, woraus sie besteht, bei mehreren Kostenarten je Kostenart, und die Monate auf den Cent.

Unter **Nicht eingeplant** steht mit Grund, was nicht zählt: ein Partner mit Buchungen in nur einem Monat und mehr als einem Viertel der Kostenart, Erstattungen, der Buchwert verkaufter Anlagen, Betriebs- und Periodenfremdes, beendete Verträge, Darlehen und Anlagen sowie Vorlagen, die pausiert sind oder im Jahr keinen Termin haben. **Übernehmen** nimmt den Posten in den Plan, auch später noch; **Nicht einplanen** in der geöffneten Zeile nimmt ihn wieder heraus. Im Vorschlag stehen Vorgaben und bis zu 50 übernommene Posten in der Adresse der Seite und bleiben beim Neuladen erhalten.

Grenzen:

- Hast du einen Vertrag bisher direkt vom Bankkonto ohne Beleg gebucht, erkennt Haben ihn am Namen im Kontoauszug oder an der IBAN des Kontakts. Weicht beides vom Dauerbeleg ab, ist die Kostenart eine andere oder der Betrag um mehr als ein Viertel anders, zählt der Vertrag doppelt.
- Ein stornierter Beleg eines Dauerbelegs und eine stornierte wiederkehrende Rechnung zählen ohne Ersatz weiter mit.
- Kommen für ein Darlehen keine Raten mehr, obwohl noch etwas offen ist, bleibt es bei den Zinsen des Vorjahres.
- Bei mehreren [Betrieben](buchhaltung.md#mehrere-betriebe) mit unterschiedlichem Vorsteuerabzug gilt für künftige Belege der Abzug aus den Firmendaten.
- Nach einer Umstellung des Wirtschaftsjahres passen die Monate nicht mehr. Haben weist darauf hin; lösche den Plan und leg ihn neu an, solange sich das Jahr noch planen lässt. Danach ist ein gelöschter Plan endgültig weg.

<a id="bwa-für-gmbh-und-ug"></a>

## BWA für bilanzierende Unternehmen

GmbH und UG sowie Einzelunternehmen in Bilanzjahren erhalten eine BWA, gegliedert wie die Kurzfristige Erfolgsrechnung von DATEV (BWA-Form 01, Musterauswertung BWA, 2016): von den Umsatzerlösen über Gesamtleistung, Rohertrag und Kostenarten bis zum Betriebsergebnis, dann neutraler Aufwand und Ertrag, das Ergebnis vor Steuern, die Steuern vom Einkommen und Ertrag und das vorläufige Ergebnis. Der **Anteil** steht für Leistung, Material und sonstige Erlöse in % der Gesamtleistung, für die Kostenarten in % der Gesamtkosten.

Sie rechnet aus den Salden der Erfolgskonten im Journal nach Buchungsdatum, mit manuellen Buchungen, ohne Eröffnungsbuchungen. **Neutral** sind:

- die übrigen Abgrenzungskonten der Klasse 2 im SKR03 und die gleich benannten im SKR04, etwa Forderungsverluste (SKR03 2400, SKR04 6930), nicht abziehbare Vorsteuer (SKR03 2170 bis 2176, 3600 und 4300, SKR04 6860 bis 6871 und 5600), Kursdifferenzen (SKR03 2150 und 2660, SKR04 6880 und 4840; [§ 277 Abs. 5 HGB](https://www.gesetze-im-internet.de/hgb/__277.html)), Spenden und periodenfremde Posten,
- Anlagenabgänge mit Erlös und Restbuchwert (Erlöse SKR03 8800 bis 8839, SKR04 4844 bis 4852 und 6884 bis 6892),
- Abschreibungen auf Finanzanlagen und Wertpapiere des Umlaufvermögens (SKR03 4866 bis 4878, SKR04 7200 bis 7255), denn sie gehören zum Finanzergebnis ([§ 275 Abs. 2 Nr. 12 HGB](https://www.gesetze-im-internet.de/hgb/__275.html)).

Konten der Ergebnisverwendung fehlen wie in der GuV. Ein Erfolgskonto, das im Kontenrahmen in einer Lücke liegt, steht unter „Kontenklasse unbesetzt“.

Über ein ganzes Jahr ist das vorläufige Ergebnis der Jahresüberschuss bzw. Jahresfehlbetrag der [GuV im Jahresabschluss](gmbh-abschluss.md), solange nichts unter „Kontenklasse unbesetzt“ steht (die GuV führt solche Konten als nicht zugeordnet). Vorläufig ist es, weil Abschlussbuchungen (Rückstellungen, Abgrenzungen) erst gebucht zählen; was davon noch fehlt, fehlt auch hier. Die [Abschreibungen](#abschreibungen) stehen schon vor dem Buchen anteilig darin.

Ein Klick auf eine Zeile zeigt ihre Konten mit Betrag und die Anlagen mit ihrem Betrag darin, ohne „Warum?“; die Kontonummer öffnet das Kontenblatt für den Zeitraum der BWA.

Beim [Wechsel von EÜR zur Bilanz](einrichtung.md#gewinnermittlung-eür-oder-bilanz) darf ein Zeitraum nicht beide Verfahren umfassen. Ein Vergleich mit einem anders ermittelten Vorjahr entfällt mit Hinweis; die Jahre bleiben einzeln auswertbar.
