---
title: "Umsatzsteuer und Buchung von Rechnungen"
description: >-
  Umsatzsteuer auf Ausgangsrechnungen in Haben: Reverse Charge, Bauleistung, innergemeinschaftliche
  Lieferung, Ausfuhr, steuerfrei, Kleinunternehmer, § 35a EStG, Aufbewahrungshinweis und Buchungen.
---

# Umsatzsteuer und Buchung von Rechnungen

Wie du eine Rechnung schreibst, steht unter [Rechnungen und E-Rechnung](rechnungen.md). Hier steht, welche Umsatzsteuer du wählst, was dann auf der Rechnung steht und wie Haben bucht.

## Umsatzsteuer auf der Rechnung

Das Feld **Umsatzsteuer** im Editor legt fest, wie die Rechnung umsatzsteuerlich behandelt wird. Daraus folgen Erlöskonto, Kennzahl der [Voranmeldung](umsatzsteuer.md), Angaben in der E-Rechnung und der Pflichthinweis. Die Liste ordnet die Behandlungen nach Inland, EU und außerhalb der EU; der Ort steht in der Gruppe, nicht im Namen. Unter der Auswahl steht die Vorschrift. Das geschlossene Feld, die Angaben der Rechnung und die Übernahme fremder Rechnungen zeigen die kurze Form mit dem Ort vorn (in der Tabelle). Was nicht zu deinem Stand als Kleinunternehmer passt (bei einer Rechnung im Jahr der Leistung), steht ausgegraut am Ende seiner Gruppe, mit einem Satz, was stattdessen gilt.

| Behandlung | Wann | Hinweis auf der Rechnung (Standard) |
| --- | --- | --- |
| Inland: Regulär (19 %, 7 % oder 0 %) | Normalfall; 0 % nur für Solarmodule, für den Betrieb wesentliche Komponenten und Speicher samt Installation an den Betreiber einer Photovoltaikanlage auf oder nahe einer Wohnung oder einem Gebäude für dem Gemeinwohl dienende Tätigkeiten; bis 30 kW (peak) im Marktstammdatenregister gilt das als erfüllt ([§ 12 Abs. 3 UStG](https://www.gesetze-im-internet.de/ustg_1980/__12.html), [UStAE 12.18](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/Umsatzsteuer-Anwendungserlass-aktuell.pdf?__blob=publicationFile&v=44#page=494)); Kz 87 | – |
| EU: Dienstleistung, Kunde schuldet die Steuer (Reverse Charge) | Dienstleistung oder Nutzungsrecht (sonstige Leistung, § 3 Abs. 9 UStG) an ein Unternehmen mit USt-IdNr. in einem anderen EU-Land (§ 3a Abs. 2 UStG) | Steuerschuldnerschaft des Leistungsempfängers (Reverse Charge, Art. 196 MwStSystRL). |
| Inland: Bauleistung, Kunde schuldet die Steuer (Reverse Charge) | Bauleistung ([§ 13b Abs. 2 Nr. 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__13b.html)) an einen Unternehmer, der selbst nachhaltig Bauleistungen erbringt; Nachweis ist die Bescheinigung USt 1 TG seines Finanzamts (§ 13b Abs. 5 Satz 2 UStG; Hinweis nach § 14a Abs. 5 UStG) | Steuerschuldnerschaft des Leistungsempfängers. |
| Nicht-EU-Ausland: Dienstleistung, ohne deutsche Umsatzsteuer | Sonstige Leistung (§ 3 Abs. 9 UStG) mit Leistungsort im Drittland (§ 3a UStG), im Inland nicht steuerbar | Im Inland nicht steuerbare Leistung (Leistungsort im Drittland). |
| EU: Dienstleistung ohne Reverse Charge | Ohne Reverse Charge: tatsächlicher Leistungsort und ausländische Behandlung sind geprüft; keine ausländische Umsatzsteuer auszuweisen | Im Inland nicht steuerbare sonstige Leistung (Leistungsort im EU-Ausland). |
| Inland: Schadensersatz oder Mahnkosten, nicht steuerbar | Echter Schadensersatz ohne Leistungsaustausch oder belegte, nach den Mahnbedingungen erhobene Kosten des Zahlungsverzugs (Abschn. 1.3 UStAE) | Kein Leistungsaustausch, etwa echter Schadensersatz oder nachgewiesene Mahnkosten (Abschn. 1.3 UStAE). |
| EU: Ware, steuerfrei (innergemeinschaftliche Lieferung) | Steuerfrei: Ware, die zu einem Kunden mit USt-IdNr. in einem anderen EU-Land gelangt (§ 4 Nr. 1 Buchst. b, § 6a UStG) | Steuerfreie innergemeinschaftliche Lieferung (§ 4 Nr. 1 Buchst. b, § 6a UStG). |
| Nicht-EU-Ausland: Ware, steuerfrei (Ausfuhrlieferung) | Steuerfrei: Ware, die ins Drittland gelangt, etwa in die Schweiz oder die USA (§ 4 Nr. 1 Buchst. a, § 6 UStG) | Steuerfreie Ausfuhrlieferung (§ 4 Nr. 1 Buchst. a, § 6 UStG). |
| Inland: Steuerfreie Leistung, z. B. Heilbehandlung oder Unterricht | Steuerbefreiung nach § 4 UStG, etwa nach Nr. 14 | die Befreiungsvorschrift, die du einträgst |
| Inland: Steuerfrei mit Vorsteuerabzug, z. B. für die Luftfahrt | Steuerbefreiung nach § 4 Nr. 2 bis 7 UStG, etwa Lieferungen zur Ausrüstung oder Versorgung von Flugzeugen einer Fluggesellschaft, die überwiegend international fliegt ([§ 8 Abs. 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__8.html)); der Vorsteuerabzug bleibt ([§ 15 Abs. 3 Nr. 1 Buchst. a UStG](https://www.gesetze-im-internet.de/ustg_1980/__15.html)) | die Befreiungsvorschrift, die du auswählst oder einträgst |
| Inland: Kleinunternehmer, ohne Umsatzsteuer | Kleinunternehmerregelung (§ 19 UStG); nur wählbar, wenn du im Jahr der Leistung Kleinunternehmer bist oder warst, nach dem Stand am Jahresende; ohne Leistungsangabe zählt das Rechnungsdatum | Gemäß § 19 UStG wird keine Umsatzsteuer berechnet. |

Bei 0 % auf „Regulär“ [fragt Haben vor dem Festschreiben nach](rechnungen.md#was-vor-dem-festschreiben-geprüft-wird). Steuerfreie Umsätze gehören auf eine eigene Rechnung mit Befreiung. Durchlaufende Posten ([§ 10 Abs. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__10.html)) bildet Haben noch nicht ab.

Außer bei „Regulär“ gilt:

- Alle Positionen stehen auf 0 %; in PDF und Vorschau steht in der Spalte für den Steuersatz „–“.
- Der Hinweis steht fett über dem Satz zur Zahlung. Im Feld **Hinweis zur Umsatzsteuer** (bei den steuerfreien Behandlungen **Hinweis zur Steuerbefreiung**) ersetzt du ihn durch einen eigenen Text, außer eine gewählte Befreiungsvorschrift setzt ihn.
- Bei „Steuerfreie Leistung“ ordnest du **Heilbehandlung** (§ 4 Nr. 14 Buchst. a UStG) oder **Unterricht und Bildung** (§ 4 Nr. 21 UStG) zu, ohne Kleinunternehmerregelung auch eine andere Vorschrift als freien Hinweis. Ob die Leistung die Voraussetzungen erfüllt, prüfst du. Einen Hilfsumsatz kennzeichnest du unter **Angaben zum Gesamtumsatz** ([Gesamtumsatz](auswertungen.md#gesamtumsatz-nach--19-ustg)).
- Bei „Steuerfrei mit Vorsteuerabzug“ wählst du unter **Befreiungsvorschrift** die **Luftfahrt** oder **Seeschifffahrt** (§ 4 Nr. 2 i. V. m. § 8 Abs. 2 bzw. 1 UStG); Haben setzt den Hinweis. Für § 4 Nr. 3 bis 7 wählst du **Andere Vorschrift** und trägst den Hinweis selbst ein. Die Behandlung gilt für die ganze Rechnung: Steuerfreie und steuerpflichtige Leistungen an denselben Kunden gehen auf zwei Rechnungen.

**Lieferung oder Leistung?** Dienstleistungen und Nutzungsrechte mit Leistungsort im Drittland sind in Deutschland nicht steuerbar (Kz 45). Ware, die ins Drittland gelangt, ist eine steuerfreie **Ausfuhrlieferung** (Kz 43); die Vorsteuer aus dem Einkauf bleibt abziehbar. Ware an ein Unternehmen im EU-Ausland ist keine Reverse-Charge-Leistung, sondern eine **innergemeinschaftliche Lieferung** (Kz 41).

### Umsatzsteuer vom Kunden

Schreibst du einem Kunden immer mit derselben Behandlung, etwa Bauleistungen nach § 13b an einen Bauträger, trägst du sie am [Kontakt](kontakte.md) unter **Weitere Angaben › Umsatzsteuer** ein. Wählst du den Kunden in einer neuen Rechnung, einem Angebot oder einer wiederkehrenden Rechnung, übernimmt der Beleg die Behandlung, bei „Steuerfreie Leistung“ auch die Befreiungsvorschrift samt Hinweis, und setzt alle Positionen auf 0 %, wenn die Behandlung keinen anderen Satz zulässt. Dasselbe gilt für **Rechnung schreiben** auf der Seite des Kontakts, für das [Abrechnen von Zeiteinträgen](leistungen.md) und für Entwürfe über die [REST-API](api.md#umsatzsteuer-und-gesamtumsatz), die keine eigene Behandlung nennen.

- Es ist nur eine Vorgabe. Ob die Voraussetzungen beim Kunden noch gelten, etwa seine Bescheinigung USt 1 TG, prüfst du am Beleg; beim Festschreiben gelten dieselben Prüfungen wie sonst.
- Hast du im Beleg die Umsatzsteuer, die Befreiungsvorschrift oder den Hinweis selbst gewählt, bleibt die Umsatzsteuer, wenn du danach den Kunden wechselst. Ein gespeicherter Entwurf, eine gespeicherte Vorlage und eine Schlussrechnung behalten ihre Behandlung. Wechselst du sonst zu einem Kunden ohne Vorgabe, gilt wieder die aus den Einstellungen; Positionen, die eine Behandlung auf 0 % gesetzt hatte, stehen dann wieder auf 19 %, mit Kleinunternehmerregelung bleiben sie bei 0 %.
- Passt die Vorgabe nicht zu deiner Einstellung zur Kleinunternehmerregelung, etwa die Bauleistung nach § 13b nach dem Wechsel zum Kleinunternehmer, gilt die aus den Einstellungen. Am Kontakt steht vor der Vorgabe dann „(gilt nicht)“, und in einer neuen Rechnung, einem Angebot oder einer wiederkehrenden Rechnung nennt ein Hinweis unter **Kunde** den Grund, solange du die Umsatzsteuer nicht selbst gewählt und den Beleg nicht gespeichert hast. Am Kontakt bleibt die Vorgabe erhalten: Wechselst du zurück, gilt sie wieder.

### Sonderfälle: was du prüfst und wo es gemeldet wird

| Behandlung | Was du prüfen oder aufbewahren musst | Meldung |
| --- | --- | --- |
| EU: Dienstleistung, Kunde schuldet die Steuer (Reverse Charge) | Deine USt-IdNr. und eine gültige USt-IdNr. des Kunden aus einem anderen EU-Land; Bestätigung beim BZSt (unten) | Kz 21 und [Zusammenfassende Meldung](umsatzsteuer.md#zusammenfassende-meldung) |
| Inland: Bauleistung, Kunde schuldet die Steuer (Reverse Charge) | USt-IdNr. des Kunden am Kontakt (die E-Rechnung verlangt sie), Kunde in Deutschland; die Bescheinigung USt 1 TG des Kunden bewahrst du auf, Haben prüft sie nicht. Deine eigene USt-IdNr. braucht es nicht. | [Kz 60](umsatzsteuer.md#umsätze-ohne-steuer-kz-21-41-43-45-und-48) und Zeile 76 (Kz 209) der Jahreserklärung, nicht in der ZM |
| Innergemeinschaftliche Lieferung | Deine und die USt-IdNr. des Kunden aus einem anderen EU-Land (§ 14a Abs. 3 UStG); Nachweis, dass die Ware ins andere EU-Land gelangt ist (§ 6a Abs. 3 UStG, § 17a UStDV), etwa Gelangensbestätigung oder Versandbeleg, zum Beispiel als [Anhang](rechnungen.md#zusätzliche-anhänge) | [Kz 41 und ZM mit Umsatzart L](umsatzsteuer.md#umsätze-ohne-steuer-kz-21-41-43-45-und-48) |
| Ausfuhrlieferung | Deine USt-IdNr.; Kundenanschrift im umsatzsteuerlichen Drittland; Ausfuhrnachweis (§ 6 Abs. 4 UStG, §§ 8 bis 11 UStDV), meist der Ausgangsvermerk aus ATLAS | Kz 43 im Monat der Leistung, auch bei Ist |
| Steuerfrei mit Vorsteuerabzug | Die Voraussetzungen der Befreiung, bei § 8 UStG der Nachweis nach [§ 18 UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__18.html); Haben prüft sie nicht. | Kz 43 im Monat der Leistung, auch bei Ist |
| EU: Dienstleistung ohne Reverse Charge | Land des tatsächlichen Leistungsorts, dass keine ausländische Umsatzsteuer auszuweisen ist und ob der Kunde [Privatkunde](#privatkunden-in-anderen-eu-ländern) ist; die Kundenanschrift allein bestimmt den Leistungsort nicht ([§ 3a UStG](https://www.gesetze-im-internet.de/ustg_1980/__3a.html)) | Kz 45 |
| Inland: Schadensersatz oder Mahnkosten, nicht steuerbar | Die Zahlung ist keine Gegenleistung; Mahnkosten sind in deinen Bedingungen oder Mahnschreiben belegt ([UStAE 1.3 Abs. 1 und 6](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/Umsatzsteuer-Anwendungserlass-aktuell.pdf?__blob=publicationFile&v=87)). Nicht mit anderen Behandlungen auf einer Rechnung mischen (EN 16931, Regeln BR-O-11 bis BR-O-14: [UBL](https://github.com/ConnectingEurope/eInvoicing-EN16931/blob/validation-1.3.17/ubl/schematron/UBL/EN16931-UBL-model.sch), [CII](https://github.com/ConnectingEurope/eInvoicing-EN16931/blob/validation-1.3.17/cii/schematron/CII/EN16931-CII-model.sch)). | keine; zählt nicht zum Gesamtumsatz nach [§ 19 Abs. 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__19.html) |

- Die USt-IdNr. des Kunden prüft Haben vor dem Festschreiben wie bei der [Vorprüfung der ZM](umsatzsteuer.md#vorprüfung-der-zm), samt Aufbau je Land; nordirische Nummern (XI) gehen nur bei Lieferungen, Monaco zählt zu Frankreich.
- Für die Steuerbehandlung und die Angabe am Kontakt oder Leistungsort siehe [Umsatzsteuerliche Sondergebiete](umsatzsteuer-sondergebiete.md).
- Bauleistung mit Abschlags- und Schlussrechnung geht noch nicht, siehe [Grenzen](rechnungen.md#grenzen).

**Bestätigung beim BZSt.** Bei Reverse Charge und innergemeinschaftlicher Lieferung fragt Haben vor dem Festschreiben das BZSt, wenn die letzte Antwort zur USt-IdNr. des Kunden älter als 30 Tage oder nicht gültig ist; ein negatives Ergebnis ist nur ein Hinweis. Bestätige neue Kunden vor der Leistung am [Kontakt](kontakte.md#ust-idnr-beim-bzst-bestätigen): Eine Bestätigung erst nach dem Umsatz genügt nicht für den Vertrauensschutz (UStAE 6a.8 Abs. 6, [§ 18e UStG](https://www.gesetze-im-internet.de/ustg_1980/__18e.html)).

**Kleinunternehmer.** Neue Rechnungen bekommen „Kleinunternehmer, ohne Umsatzsteuer“, wenn der Kunde keine passende [Vorgabe](#umsatzsteuer-vom-kunden) hat. Stattdessen gehen die eigene Befreiung nach § 4 Nr. 14 Buchst. a oder Nr. 21 UStG und ein geklärter ausländischer Leistungsort, nicht die innergemeinschaftliche Lieferung ([§ 19 Abs. 1 Satz 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__19.html)) und nicht die Bauleistung (§ 13b erfasst nur steuerpflichtige Umsätze), auch keine Befreiung mit Vorsteuerabzug ([§ 15 Abs. 3 Satz 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__15.html)). Angebote, Serienvorlagen und die API folgen denselben Regeln.

**Kleinunternehmer mit Privatkunden in anderen EU-Ländern** unterstützt Haben nicht: Es fragt nicht nach ihnen und zählt keine Schwelle. § 19 UStG befreit nur Umsätze mit Ort in Deutschland. Die [Schwelle von 10.000 €](#privatkunden-in-anderen-eu-ländern) macht für Kleinunternehmer keine Ausnahme: Darüber und bei Live-Angeboten liegt der Ort im Land des Kunden, dort hilft § 19 nicht. Möglich sind die dortige Umsatzsteuer, auch über den One-Stop-Shop (Abschn. 18j.1 Abs. 1 Satz 2 UStAE), oder das EU-Kleinunternehmerverfahren nach [§ 19a UStG](https://www.gesetze-im-internet.de/ustg_1980/__19a.html). Zu Kleinunternehmern unter der Schwelle sagt die Verwaltung nichts ausdrücklich; stimme es mit deiner Steuerberatung ab.

**Nach dem [Wechsel zur Regelbesteuerung](einrichtung.md#wechsel-zur-regelbesteuerung)** bleibt § 19 für eine Rechnung wählbar, wenn du am Ende des Jahres der Leistung Kleinunternehmer warst ([Abschn. 19.7 Abs. 1 UStAE](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2025-03-18-sonderregelung-kleinunternehmer.pdf?__blob=publicationFile&v=3)); nach einem Wechsel mitten im Jahr also nur für Leistungen aus den Vorjahren ([Abschn. 19.7 Abs. 1 Satz 2 und 3 UStAE](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2025-03-18-sonderregelung-kleinunternehmer.pdf?__blob=publicationFile&v=3)). Es zählt der [Leistungstag](umsatzsteuer.md#leistungstag-bei-soll-versteuerung), auch bei Ist; ein Zeitraum über den Wechsel hinweg fällt also unter die Regelbesteuerung.

Storno und Korrektur folgen nach dem Wechsel der Rechnung, die Korrektur einer Rechnung nach § 19 bleibt also steuerfrei ([§ 19 Abs. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__19.html), [Abschn. 19.7 Abs. 3 UStAE](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2025-03-18-sonderregelung-kleinunternehmer.pdf?__blob=publicationFile&v=3)); Angebote und Serienvorlagen folgen dem Stand heute.

**Nach dem [Wechsel zum Kleinunternehmer](einrichtung.md#wechsel-zum-kleinunternehmer)** unterliegt eine Leistung aus einem Jahr davor weiter der Regelbesteuerung, auch wenn du die Rechnung erst danach schreibst ([Abschn. 19.7 Abs. 5 UStAE](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2025-03-18-sonderregelung-kleinunternehmer.pdf?__blob=publicationFile&v=3)). Wähle dann eine Behandlung wie ohne Kleinunternehmerregelung, meist „Regulär“; § 19 lässt Haben dafür nicht zu.

Die Korrektur einer Rechnung mit Umsatzsteuer mindert nach dem Wechsel weiter die Umsatzsteuer: Berichtigt wird die Steuer, die für den ursprünglichen Umsatz geschuldet war ([§ 17 Abs. 1 Satz 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__17.html), [Abschn. 19.7 Abs. 8 UStAE](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2025-03-18-sonderregelung-kleinunternehmer.pdf?__blob=publicationFile&v=3)). Das gilt in beiden Richtungen auch für Storno und Korrektur aus dem [Fremdsystem](rechnungen.md#storno-und-korrektur-aus-dem-fremdsystem).

Die Steuer meldet Haben bei Soll im Zeitraum der [Leistung](umsatzsteuer.md#leistungstag-bei-soll-versteuerung), bei Ist in dem der Zahlung ([Abschn. 19.7 Abs. 5 Satz 2 UStAE](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2025-03-18-sonderregelung-kleinunternehmer.pdf?__blob=publicationFile&v=3)), die Minderung einer Korrektur in ihrem Zeitraum; das gilt auch, wenn du dann schon Kleinunternehmer bist. Für Zeiträume als Kleinunternehmer nennt Haben keine Frist; bei Ist ist die Voranmeldung des Zahlungsmonats trotzdem nötig. Wie eine Minderung zum Finanzamt kommt, klärst du mit der Steuerberatung.

Eine Anzahlung mit Umsatzsteuer vor dem Wechsel für eine Leistung danach bildet Haben noch nicht ab: Die Leistung fällt unter § 19, die Steuer der Anzahlung wird erstattet, und die Steuer auf der Anzahlungsrechnung schuldest du, bis du sie berichtigst ([Abschn. 19.7 Abs. 6 UStAE](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2025-03-18-sonderregelung-kleinunternehmer.pdf?__blob=publicationFile&v=3), [§ 14c Abs. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14c.html)). Die Schlussrechnung lässt Haben dann weder mit Umsatzsteuer noch nach § 19 festschreiben; kläre den Fall mit der Steuerberatung.

### Privatkunden in anderen EU-Ländern

Verkaufst du Digitales oder Ware an Privatkunden in anderen EU-Ländern, gilt bis 10.000 € netto im Jahr die deutsche Umsatzsteuer, darüber die im Land des Kunden. Damit Haben mitzählt, fragt der Editor bei einem Kunden in einem anderen EU-Land unter **Umsatzsteuer**, ob er Privatkunde ist, und wenn ja, nach der **Art der Leistung**. Die Frage kommt bei den Behandlungen „Regulär“, „Steuerfreie Leistung“ und „EU: Dienstleistung ohne Reverse Charge“, auch in wiederkehrenden Rechnungen und beim Übernehmen fremder Rechnungen. Bei „EU: Dienstleistung ohne Reverse Charge“ zählt das Land des Leistungsorts, nicht das der Anschrift.

| Art der Leistung | Was dazugehört | Wo die Umsatzsteuer anfällt |
| --- | --- | --- |
| Digital oder Versand | Downloads, Software, Abos, aufgezeichnete Kurse, Telekommunikation; Ware, die du in ein anderes EU-Land schickst | Bis zur Schwelle in Deutschland, darüber im Land des Kunden ([§ 3a Abs. 5 UStG](https://www.gesetze-im-internet.de/ustg_1980/__3a.html), [§ 3c Abs. 1 und 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__3c.html)) |
| Live online | Kurs, Vortrag oder Konzert, an dem der Kunde live über das Internet teilnimmt | Ohne Schwelle im Land des Kunden, für Leistungen ab 2025 ([§ 3a Abs. 3 Nr. 3 Satz 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__3a.html); [BMF-Schreiben vom 08.08.2025](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2025-08-08-online-veranstaltungsdienstleistungen.html), Rn. 6 und 17) |
| Andere Leistung | Etwa Beratung, Gestaltung oder Reparatur; Ware, die der Kunde bei dir abholt, die du montierst oder mit [Differenzbesteuerung](https://www.gesetze-im-internet.de/ustg_1980/__25a.html) verkaufst, und neue Fahrzeuge (§ 3c Abs. 5 UStG) | Zählt nicht mit; den Ort bestimmen die übrigen Regeln, meist ist es Deutschland |

So zählt die Schwelle ([Abschn. 3a.9a Abs. 1 UStAE](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/Umsatzsteuer-Anwendungserlass-aktuell.pdf?__blob=publicationFile&v=87)):

- Alle EU-Länder zählen zusammen, netto. Genau 10.000,00 € überschreiten die Schwelle nicht. Die Rechnung, die darüber führt, gehört schon ins Land des Kunden, ebenso alle danach und das ganze folgende Jahr.
- Zum Jahr gehört, was darin geleistet wurde, bei Ist und Soll gleich. Es zählt der [Leistungstag](umsatzsteuer.md#leistungstag-bei-soll-versteuerung), nicht die Zahlung.
- Annahmen von Haben, siehe unten: Eine Anzahlungsrechnung ohne Leistungszeitraum zählt im Jahr ihres Datums. Storno und Korrektur mindern das Jahr der ursprünglichen Leistung, Skonto und Forderungsausfälle mindern nichts.
- Nennt dir der Kunde bei Digitalem keine USt-IdNr., darfst du ihn in der Regel als Privatkunden behandeln. Auch Vereine und Behörden ohne USt-IdNr. zählen dazu, bei Ware ebenso Kleinunternehmer und Betriebe mit nur steuerfreien Umsätzen, die unter der Erwerbsschwelle ihres Landes bleiben ([§ 3c Abs. 1 Satz 3 UStG](https://www.gesetze-im-internet.de/ustg_1980/__3c.html), Abschn. 3c.1 Abs. 2 UStAE). Kauft ein anderes Unternehmen Ware ohne USt-IdNr., wähle **Unternehmen**: Es bleibt bei deutscher Umsatzsteuer und zählt nicht mit.

Die Antwort steht nicht auf der Rechnung und ist mit dem Festschreiben gesperrt. Sie ist freiwillig: Ohne sie bleibt die Rechnung **ungeklärt**, Haben nennt ihren Betrag, zählt ihn aber nicht mit. Das gilt auch für Rechnungen aus der Zeit vor dieser Frage. Wechselst du im Entwurf den Kunden, fragt Haben neu.

Nachholen lässt sich die Antwort nur mit einer [Ersatzrechnung](rechnungen-korrigieren.md#rechnung-für-dieselbe-leistung-austauschen). In diesen Fällen hilft sie nicht, storniere die Rechnung dafür also nicht:

- Rechnungen aus deiner Zeit als Kleinunternehmer: Die Ersatzrechnung bleibt bei § 19 UStG und damit ungeklärt.
- Rechnungen mit festgeschriebener Rechnungskorrektur: Haben lehnt die Ersatzrechnung ab.
- Abschlags- und Schlussrechnungen: **Ersatzrechnung erstellen** gibt es dort nicht.
- Übernommene Rechnungen an einem [Sammelkontakt](rechnungen.md#sammelkontakt-für-privatkunden): Die Ersatzrechnung nennt den Sammelkontakt statt des Käufers.

Rechne Digitales und Ware an Privatkunden aus diesen Rechnungen selbst dazu.

**Über der Schwelle** fragt Haben [vor dem Festschreiben nach](rechnungen.md#was-vor-dem-festschreiben-geprüft-wird). Ausländische Steuersätze rechnet Haben noch nicht aus. Die Steuer meldest du in jedem Land einzeln oder gesammelt über den One-Stop-Shop ([§ 18j UStG](https://www.gesetze-im-internet.de/ustg_1980/__18j.html)). Damit er schon ab der ersten Rechnung über der Schwelle oder dem ersten Live-Angebot gilt, meldest du dich [beim BZSt](https://www.bzst.de/DE/Unternehmen/Umsatzsteuer/One-Stop-Shop_EU/one_stop_shop_eu_node.html) bis zum 10. des Monats nach dieser Leistung an; sonst gilt er ab dem nächsten Quartal. Summen und Rechnungen zeigt die Seite [Umsatzsteuer](umsatzsteuer.md#privatkunden-in-anderen-eu-ländern).

Mit der Steuerberatung abstimmen:

- Angebote aus Live-Teilnahme und Aufzeichnung: Ob eine oder zwei Leistungen vorliegen, entscheidet über den Ort.
- Einzelunterricht oder Coaching per Video: Ob das eine Veranstaltung oder eine Beratung ist, hängt vom Angebot ab.
- Unterricht und Kultur live online: Liegt der Ort im Ausland, gilt eine deutsche Befreiung wie § 4 Nr. 20 oder 21 UStG dort nicht.
- Live online bis Ende 2025: Das Finanzamt beanstandet nicht, wenn du dich noch auf das BMF-Schreiben vom 29.04.2024 berufst ([BMF-Schreiben vom 08.08.2025](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2025-08-08-online-veranstaltungsdienstleistungen.html), Rn. 18).
- Verzicht auf die Schwelle ([§ 3a Abs. 5 Satz 4 und 5 UStG](https://www.gesetze-im-internet.de/ustg_1980/__3a.html)): Dann gilt für mindestens zwei Jahre von Anfang an die Umsatzsteuer im Land des Kunden. Das BZSt wertet schon die [Anmeldung zum One-Stop-Shop](https://www.bzst.de/DE/Unternehmen/Umsatzsteuer/One-Stop-Shop_EU/one_stop_shop_eu_node.html) als Verzicht. Haben kennt weder den Verzicht noch die Anmeldung und zeigt weiter „Deutsche Umsatzsteuer gilt“.
- Sitz oder Betriebsstätte in mehr als einem EU-Land: Dann gibt es keine Schwelle.
- Anzahlung, Storno, Korrektur, Skonto und Forderungsausfall: In welchem Jahr sie zählen und ob sie den gezählten Umsatz mindern, ist eine Annahme; uns ist keine Aussage der Verwaltung dazu bekannt.
- Nordirland: Nach Kunden dort fragt Haben nicht und zählt sie nicht mit. Bei Lieferungen gehört Nordirland zum Gemeinschaftsgebiet ([§ 30 Abs. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__30.html)); für Ware dorthin könnte die Schwelle deshalb gelten.

### Verkauf aus dem Anlagevermögen

Verkaufst du etwas aus deinem Anlagevermögen, etwa einen gebrauchten Laptop, stellst du **Verkauf aus dem Anlagevermögen** unter dem Feld **Umsatzsteuer** auf **Ja**. Die Umsatzsteuer wählst du wie für jede Lieferung. Haben bucht den Erlös auf „Erlöse aus Verkäufen Sachanlagevermögen“ ([Konten](anlagen.md#verkauf)); in der EÜR steht er in Zeile 19, im [Gesamtumsatz](auswertungen.md#gesamtumsatz-nach--19-ustg) nicht. Den Abgang trägst du zusätzlich an der [Anlage](anlagen.md#abgang) ein.

## Aufbewahrungshinweis bei Grundstücksleistungen

Bei steuerpflichtigen Werklieferungen oder sonstigen Leistungen im Zusammenhang mit einem Grundstück für den privaten Bereich, etwa Gartenpflege oder Handwerk, ist der Hinweis auf die Aufbewahrungspflicht eine Pflichtangabe ([§ 14 Abs. 4 Satz 1 Nr. 9 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14.html)). Der Empfänger muss die Rechnung oder einen anderen Nachweis zwei Jahre ab Schluss des Ausstellungsjahres aufbewahren ([§ 14b Abs. 1 Satz 5 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14b.html)).

- Im Editor **Leistung an einem Grundstück für einen Privatkunden (§ 14 Abs. 4 Nr. 9 UStG)** anhaken. Haben erkennt den privaten Leistungsbezug nicht selbst.
- Der feste Hinweis steht unter den Summen im PDF und in der E-Rechnung, auf englischen Rechnungen englisch.
- Wiederkehrende Rechnungen, Storno und Rechnungskorrektur übernehmen den Haken.
- Für Kleinunternehmer ist er freiwillig; [§ 34a UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__34a.html) verlangt ihn dort nicht.

## Arbeits-, Maschinen- und Fahrtkosten (§ 35a EStG)

Privatkunden können für Handwerkerleistungen und haushaltsnahe Dienstleistungen einen Teil der Arbeitskosten von ihrer Einkommensteuer abziehen ([§ 35a Abs. 5 Satz 2 EStG](https://www.gesetze-im-internet.de/estg/__35a.html)). Dazu zählen in Rechnung gestellte Maschinen- und Fahrtkosten und Verbrauchsmittel, Material nicht; Arbeit außerhalb des Haushalts ist nicht begünstigt (BMF-Schreiben vom 09.11.2016, geändert am 01.09.2021, Rz. 39 und 40). Beispiel: 3 Rauchwarnmelder je 31,00 €, Montage 3 × 8,00 € und Anfahrt 35,00 € ergeben 59,00 € Arbeits- und Fahrtkosten.

- Im Editor von Rechnung, Angebot und wiederkehrender Rechnung **Anteil der Arbeits-, Maschinen- und Fahrtkosten ausweisen (§ 35a EStG)** anhaken. Hinter jeder Position wählst du dann **Material und Sonstiges**, **Arbeit, Maschinen, Fahrt** oder, wenn beides in einem Preis steckt, **Teils Arbeit**. In einer direkten Auftragsbestätigung erscheint die Auswahl, sobald ein Artikel das Kennzeichen mitbringt. Arbeit außerhalb des Haushalts kennzeichnest du als Material und nennst das in der Bezeichnung.
- Bei **Teils Arbeit** trägst du den Anteil ein: „60 %“ ist ein Prozentsatz, „8,00“ ein Betrag je Einheit, netto oder brutto wie der Einzelpreis und höchstens so hoch. Bei 3 Meldern zählen dann 24,00 €, bei Nettopreisen zuzüglich Umsatzsteuer. Ein Rabatt mindert den Anteil im selben Verhältnis wie die Position. Eine prozentuale Aufteilung durch den Rechnungsaussteller ist zulässig (Rz. 40 des BMF-Schreibens); den Anteil ermittelst du selbst.
- Minderst du in einer [Korrektur](rechnungen-korrigieren.md#storno-und-rechnungskorrektur) nur den Preis, bleibt ein Anteil als Betrag stehen: Aus −100 € mit 60 € Arbeit werden bei −80 € weiter 60 € Arbeit zurückgenommen, bei −20 € lehnt Haben ab. Passe den Betrag dann selbst an; ein Anteil in Prozent rechnet richtig mit.
- Unter den Summen steht dann „Darin sind Arbeits-, Maschinen- und Fahrtkosten von 59,00 € enthalten (§ 35a EStG).“, nach Rabatten und vor Skonto, bei regulärer Besteuerung inklusive Umsatzsteuer.
- Eine Abschlagsrechnung aus dem [Zahlungsplan](angebote.md#zahlungsplan) teilt ihren Betrag im Verhältnis des Auftrags auf, denn der Kunde setzt seine Aufwendungen im Jahr der Zahlung an ([§ 11 Abs. 2 EStG](https://www.gesetze-im-internet.de/estg/__11.html)).
- Die Schlussrechnung nennt den Anteil der ganzen Leistung und, wenn jede Abschlagsrechnung einen Anteil nennt, wie viel davon auf diese Rechnung entfällt.
- Im [Artikelkatalog](rechnungen-texte.md#artikelkatalog) legt **Kosten für § 35a EStG** die Vorgabe fest, bei **Teils Arbeit** mit dem Anteil. Einen Betrag rechnet Haben wie den Preis um, wenn der Beleg die andere Preisart hat.
- Haben prüft nicht, ob die Leistung im Haushalt des Kunden erbracht wurde und ob er unbar zahlt; beides ist Voraussetzung für den Abzug (§ 35a Abs. 4 und Abs. 5 Satz 3 EStG).

## Buchungen

Beispiel: bereits erbrachte Leistung, Rechnung über 1.000,00 € netto zu 19 %.

**Soll-Versteuerung** (nach vereinbarten Entgelten):

| Konto SKR03 | Konto SKR04 | Soll | Haben |
| --- | --- | ---: | ---: |
| 1400 Forderungen | 1200 Forderungen | 1.190,00 | |
| 8400 Erlöse 19 % | 4400 Erlöse 19 % | | 1.000,00 |
| 1776 Umsatzsteuer 19 % | 3806 Umsatzsteuer 19 % | | 190,00 |

**Ist-Versteuerung** (nach vereinnahmten Entgelten): Die Steuer landet zunächst auf „Umsatzsteuer nicht fällig“ und wird erst mit dem Zahlungseingang fällig (siehe [Bank](bank.md)).

| Konto SKR03 | Konto SKR04 | Soll | Haben |
| --- | --- | ---: | ---: |
| 1400 Forderungen | 1200 Forderungen | 1.190,00 | |
| 8400 Erlöse 19 % | 4400 Erlöse 19 % | | 1.000,00 |
| 1766 USt nicht fällig 19 % | 3816 USt nicht fällig 19 % | | 190,00 |

Für 7 % gelten die Konten 8300/1771/1761 (SKR03) bzw. 4300/3801/3811 (SKR04), für regulär besteuerte Umsätze zu 0 % das Erlöskonto 8290 bzw. 4290 „Erlöse 0 % USt“ ohne Steuerzeile, mit dem Steuerschlüssel `USt0` (Kz 87). Rechnungen zu 0 %, die schon auf 8200 bzw. 4200 mit `frei` stehen, bleiben so; ihr Storno und ihre Korrektur buchen auf 8290 bzw. 4290 mit `USt0`. Storno und Rechnungskorrektur haben negative Beträge; dabei tauschen Soll und Haben die Seiten.

Rechnungen ohne Steuerausweis gehen ohne Steuerzeile auf eigene Erlöskonten:

| Umsatzsteuer | Konto SKR03 | Konto SKR04 | Steuerschlüssel |
| --- | --- | --- | --- |
| EU: Dienstleistung, Kunde schuldet die Steuer (Reverse Charge) | 8336 | 4336 | `RC` (Kz 21) |
| Inland: Bauleistung, Kunde schuldet die Steuer (Reverse Charge) | 8337 | 4337 | `RC13bBau` (Kz 60) |
| Nicht-EU-Ausland: Dienstleistung, ohne deutsche Umsatzsteuer | 8338 | 4338 | `Drittland` (Kz 45) |
| EU: Dienstleistung ohne Reverse Charge | 8339 | 4339 | `NichtSteuerbar` (Kz 45) |
| EU: Ware, steuerfrei (innergemeinschaftliche Lieferung) | 8125 | 4125 | `IGL` (Kz 41) |
| Nicht-EU-Ausland: Ware, steuerfrei (Ausfuhrlieferung) | 8120 | 4120 | `Ausfuhr` (Kz 43) |
| Inland: Steuerfreie Leistung, z. B. Heilbehandlung oder Unterricht | 8100 | 4100 | `Steuerfrei` (Kz 48) |
| Inland: Steuerfrei mit Vorsteuerabzug, z. B. für die Luftfahrt | 8150 | 4150 | `SteuerfreiVSt` (Kz 43) |
| Inland: Kleinunternehmer, ohne Umsatzsteuer | 8192 | 4184 | `KU` (Kz 48 nach dem [Leistungstag](umsatzsteuer.md#umsätze-ohne-steuer-kz-21-41-43-45-und-48)) |
| Inland: Schadensersatz oder Mahnkosten, nicht steuerbar | 2742 | 4970 | ohne |

Für Buchungsjahre bis 2024 steht statt 8192 bzw. 4184 das Konto 8195 bzw. 4185 ([Neue Ausgabe des Kontenrahmens](buchhaltung.md#neue-ausgabe-des-kontenrahmens)). Schadensersatz und Mahnkosten nach den DATEV-Kontenrahmen 2026 ([SKR03](https://www.datev.de/dnlexom/v2/content/files/st63581358731_de.pdf), S. 17; [SKR04](https://www.datev.de/dnlexom/v2/content/files/st63581360395_de.pdf), S. 18).

Mit [Verkauf aus dem Anlagevermögen](#verkauf-aus-dem-anlagevermögen) geht der Erlös zu 19 %, bei Ausfuhr, innergemeinschaftlicher Lieferung und als Kleinunternehmer auf die Verkaufskonten 8820, 8827, 8828 und 8829 bzw. 4845, 4844, 4848 und 4849 ([Anlagen](anlagen.md#verkauf)), sonst auf das Erlöskonto oben; Steuerschlüssel und Umsatzsteuerkonto bleiben dieselben.

> [!IMPORTANT]
> Gleiche die Kontenzuordnung vor dem Echtbetrieb mit deiner Steuerberatung ab.

Zahlungen vor dem Leistungstag: [Vorauszahlung auf normale Rechnungen](rechnungen.md#vorauszahlung-auf-normale-rechnungen) und [Abschlags- und Schlussrechnung](rechnungen.md#abschlags--und-schlussrechnung).
