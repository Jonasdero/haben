---
title: "Rechnung stornieren, korrigieren, ausbuchen"
description: >-
  Festgeschriebene Rechnungen in Haben korrigieren: Storno, Rechnungskorrektur, Ersatzrechnung,
  Umsatzsteuer bei schon bezahlten Rechnungen, Rest ausbuchen und Verrechnen ohne Zahlung.
---

# Rechnung stornieren, korrigieren, ausbuchen

Eine festgeschriebene [Rechnung](rechnungen.md) änderst du nicht, du stellst einen neuen Beleg aus oder buchst den Rest aus. Das geht auf der Detailseite der Rechnung.

## Storno und Rechnungskorrektur

Im Abschnitt **Korrigieren**:

| | Stornieren | Rechnungskorrektur anlegen |
| --- | --- | --- |
| Zweck | Hebt die Rechnung vollständig auf. | Mindert den Betrag. |
| Ergebnis | Stornorechnung mit umgekehrten Vorzeichen, sofort festgeschrieben und gebucht. Festgeschriebene Korrekturen der Rechnung bekommen je ein eigenes Storno. Das Storno einer Schlussrechnung oder Anzahlungsanforderung bei GmbH und UG bucht nichts ([Abschlags- und Schlussrechnung](rechnungen.md#abschlags--und-schlussrechnung)). | Entwurf mit umgekehrten Vorzeichen, den du auf die Minderung kürzt. Die Abzüge einer Schlussrechnung bleiben auf der ursprünglichen Rechnung. |
| Bestätigung | Im Dialog **Stornieren**. | Festschreiben wie bei einer Rechnung. |
| Bedingung | – | Der Betrag bleibt negativ. Die Korrekturen zusammen dürfen eine unbezahlte Rechnung nicht ganz aufheben, dafür nimmst du das Storno. Bei einer Schlussrechnung darfst du eine Korrektur über den gesamten Rest festschreiben. Ist ein Teil [ausgebucht](#ausbuchen), mindern Korrekturen die Rechnung höchstens bis auf diesen Teil. Für mehr hebst du zuerst die Ausbuchung auf. |

**Rechnungskorrektur anlegen** übernimmt alle Leistungen mit umgekehrten Vorzeichen. Möchtest du nur einzelne Leistungen mindern, öffne den Pfeil daneben und wähle **Positionen auswählen**. Markiere die betroffenen Leistungen und klicke auf **Entwurf anlegen**. Menge und Preis kannst du im Entwurf ändern.

Der Prozentsatz eines Gesamtrabatts bleibt gleich. Einen festen Gesamtrabatt übernimmt Haben anteilig. Würde beim Runden ein Cent den Steuersatz wechseln, fasst Haben den Anteil mit dem bisherigen Positionsrabatt als festen Betrag zusammen. Änderst du danach Menge oder Preis, prüfe auch diesen Betrag.

Bei einer **Schlussrechnung** findest du unter dem Pfeil auch **Gesamten Restbetrag korrigieren**. Für jeden Steuersatz mit einem Restbetrag bekommst du eine bearbeitbare Position. Rabatte, Abschläge und bisherige festgeschriebene Korrekturen sind schon abgezogen. Von 1.000 € brutto bleiben nach 300 € Abschlag und 100 € Korrektur noch 600 €. Der Entwurf lautet auf −600 €, auch wenn der Kunde schon bezahlt hat.

Für den gesonderten Ausweis von Arbeitskosten wähle einzelne Positionen. Bei der Restkorrektur trennst und markierst du die Arbeitskosten selbst im Entwurf.

Bei Kostenstellen auf der Schlussrechnung oder einer festgeschriebenen Korrektur wähle **Positionen auswählen**. Der Entwurf übernimmt die Zuordnungen der ausgewählten Leistungen. Prüfe die Restbeträge und Kostenstellen im Entwurf.

Unter den Summen siehst du, wie viel nach diesem Entwurf brutto bleibt. Weder netto noch brutto darf der Rechnungsbetrag unter null fallen. Ist der Rest bereits null, ein Teil ausgebucht oder sind Kostenstellen zugeordnet, zeigt Haben am Pfeil, warum du den gesamten Rest nicht übernehmen kannst.

Weist Haben auf einen älteren Entwurf mit übernommenen Abschlägen hin, bleiben diese beim Speichern erhalten. Für eine Teilkorrektur legst du am besten von der Schlussrechnung aus eine neue Korrektur an.

Für beide gilt:

- Sie bekommen eine eigene Nummer aus demselben Nummernkreis und das heutige Datum.
- Sie gehen an Anschrift und Ansprechpartner der ursprünglichen Rechnung, auch wenn sich der Kontakt seither geändert hat, und übernehmen Umsatzsteuer-Behandlung, USt-IdNr. des Kunden, Hinweis, Preismodus, Kurs, Sprache und [Bestell-, Auftrags- und Lieferscheinnummer](rechnungen.md#bestellnummer-auftrag-und-lieferschein).
- PDF und E-Rechnung verweisen auf die ursprüngliche Rechnung („zur Rechnung 2026-034 vom …“); in der E-Rechnung sind sie eine Gutschrift.
- Eine stornierte Rechnung lässt sich nicht noch einmal stornieren oder korrigieren, Storno und Korrektur selbst nicht weiter korrigieren.
- Ausgebuchte oder verrechnete Rechnungen stornierst du erst, wenn du [Ausbuchung](#ausbuchen) bzw. [Verrechnung](#verrechnen-ohne-zahlung) aufgehoben hast.
- Die Korrektur übernimmt die [Anhänge](rechnungen.md#zusätzliche-anhänge) der Rechnung; Storno, Kopie und Ersatzrechnung übernehmen keine.

Auf dem Storno steht „Die ursprüngliche Rechnung wird storniert.“, ohne Kundensaldo und ohne Zusage einer Auszahlung. Die ursprüngliche Rechnung zeigt unter **Korrekturen** alle Stornos und Korrekturen, eine stornierte Rechnung zusätzlich einen roten Hinweis.

Im Bankabgleich ist eine stornierte Rechnung nicht mehr offen. Eine Korrektur, oder ein Storno einer schon bezahlten Rechnung, steht dort als offener Posten mit negativem Betrag, dem du die Rückzahlung an den Kunden zuordnest.

**Umsatzsteuer der Korrektur:** Haben rechnet sie aus dem Gesamtstand je Steuersatz, nicht aus dem Netto der Korrektur allein, damit nach jeder Korrektur genau die Steuer auf dem geminderten Entgelt steht ([§ 17 Abs. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__17.html), [Abschn. 14.5 Abs. 20 UStAE](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/Umsatzsteuer-Anwendungserlass-aktuell.pdf?__blob=publicationFile&v=57)). Die Steuer einer Korrektur kann deshalb um einen Cent von ihrem Netto × Satz abweichen, beim Festschreiben auch vom Entwurf:

| | Netto | USt 19 % | Stand danach (Netto / USt) |
| --- | --- | --- | --- |
| Rechnung | 100,00 | 19,00 | 100,00 / 19,00 |
| Korrektur A | −0,50 | −0,09 | 99,50 / 18,91 |
| Korrektur B | −99,50 | −18,91 | 0,00 / 0,00 |

Ein Storno nimmt jeden Beleg genau mit den Beträgen zurück, die auf ihm stehen.

### Rechnung für dieselbe Leistung austauschen

Ändert sich nur der Beleg, nicht die Leistung oder das Entgelt, stornierst du die Rechnung und wählst auf ihrer Seite **Ersatzrechnung erstellen**. Kunde, Leistungszeitraum, Währung, Steuerbehandlung und Beträge je Steuersatz müssen gleich bleiben, bei einer Rechnung zur Auftragsbestätigung oder aus Lieferscheinen auch deren Positionen und Mengen. Bei zugeordneten Positionen prüft Haben die Erlöse auch je Steuersatz und Kombination aus KOST1 und KOST2. Eine Entgeltänderung ist eine Rechnungskorrektur.

Ist auf dem Storno schon etwas erstattet oder verrechnet, lehnt Haben den Austausch ab, ebenso wenn die Leistung seit dem Storno über die [Auftragsbestätigung](angebote.md#ersatzrechnung-zur-auftragsbestätigung) oder aus einem [Lieferschein](angebote.md#rechnung-aus-lieferscheinen) neu berechnet ist oder ihr Lieferschein nicht mehr gilt.

Ob der Kunde [Privatkunde in einem anderen EU-Land](rechnungen-umsatzsteuer.md#privatkunden-in-anderen-eu-ländern) ist, darfst du an der Ersatzrechnung nachholen, außer bei Rechnungen nach § 19 UStG. Nach einer festgeschriebenen Rechnungskorrektur lehnt Haben den Austausch ab.

Der neue Beleg verweist auf den Vorgänger; die Umsatzsteuer wird einmal erfasst, und bisherige Zahlungen zählen auf den offenen Betrag der Ersatzrechnung. Das Storno begründet dann keine Erstattung. Den Austausch eines Stornos aus einem abgeschlossenen Jahr klärst du im Abschluss dieses Jahres.

### Bereits bezahlte Rechnung

Storno und Rechnungskorrektur mindern die Umsatzsteuer auf schon vereinnahmtes Entgelt erst mit der Rückzahlung an den Kunden, bei Soll wie bei Ist ([UStAE 17.1 Abs. 2 Satz 3 und Abs. 8 Satz 5](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/Umsatzsteuer-Anwendungserlass-aktuell.pdf), [§ 17 UStG](https://www.gesetze-im-internet.de/ustg_1980/__17.html)). Bei steuerfreien Umsätzen und Ausfuhrlieferungen gilt das ebenso für Kz 48 und 43; Anzahlungsrechnungen laufen über den [Anzahlungsweg](rechnungen.md#abschlags--und-schlussrechnung).

- Zurückgehalten wird nur die Überzahlung, also was mehr bezahlt ist als das geminderte Entgelt. Den unbezahlten Teil mindert die Korrektur bei Soll in ihrem eigenen Monat.
- Ordne die Rückzahlung im Bankabgleich dem Storno oder der Korrektur zu; bei Raten zählt jede im Monat ihrer Zahlung. Eine [Verrechnung](#verrechnen-ohne-zahlung) ist keine Rückzahlung.
- Bei Soll bucht Haben die Minderung auf die Überzahlung am Tag der Korrektur auf „Umsatzsteuer nicht fällig“ und erst mit der Rückzahlung auf „Umsatzsteuer“.

Beispiel (Soll): Rechnung 1.190 €, bezahlt 1.100 €, im Juni Korrektur über 119 €. Im Juni mindern sich 75,63 € netto und 14,37 € Steuer; die 29 € Überzahlung bleiben besteuert, bis du sie im Juli zurückzahlst (24,37 € und 4,63 €).

## Ausbuchen

Ist eine festgeschriebene Rechnung noch offen, steht auf ihrer Seite **Rest ausbuchen** mit dem offenen Betrag. Dort buchst du einen Rest aus, den du nicht mehr bekommst: **Forderungsausfall** (uneinbringlich, etwa bei Insolvenz) oder **Skonto gewährt**, mit Datum und Betrag. Haben mindert Erlöse und Umsatzsteuer anteilig je Steuersatz (§ 17 UStG) und bucht

| Konto SKR03 | Konto SKR04 | Soll | Haben |
| --- | --- | ---: | ---: |
| 8730 Gewährte Skonti bzw. 2400 Forderungsverluste | 4730 bzw. 6930 | netto | |
| Umsatzsteuer (bei Ist: nicht fällig) | | Steuer | |
| 1400 Forderungen | 1200 Forderungen | | brutto |

- Bei Soll mindert die Ausbuchung die Voranmeldung des Monats, in dem du ausbuchst; bei Ist zählt ohnehin nur, was bezahlt wurde.
- Ausbuchungen stehen unter **Ausbuchungen** und lassen sich dort aufheben. Eine Ausbuchung zusammen mit einer Zahlung im Bankabgleich hebst du dort mit der Zuordnung auf, eine mit einer Bareinnahme mit deren Storno im Kassenbuch.
- Zahlt der Kunde später doch, hebst du die Ausbuchung auf und ordnest die Zahlung zu. Haben bucht die Aufhebung am Tag, an dem du sie vornimmst; bei Soll ist die Steuer im Monat des Zahlungseingangs zu berichtigen (§ 17 Abs. 2 Nr. 1 Satz 2 UStG). Hebe die Ausbuchung deshalb im Monat der Zahlung auf.
- Stornorechnungen lassen sich nicht ausbuchen.
- Hat sich der ausbuchbare Betrag inzwischen geändert, etwa in einem zweiten Tab, lehnt Haben **Ausbuchen** ab und nennt den neuen.

**Offene Korrektur:** Steht eine festgeschriebene Korrektur noch offen (nicht erstattet, nicht verrechnet), lässt sich höchstens der offene Betrag abzüglich der Korrektur ausbuchen, denn die Korrektur hat das Entgelt schon gemindert (§ 17 Abs. 1 und Abs. 2 Nr. 1 UStG). Beispiel: Rechnung 119,00 €, offene Korrektur −11,90 €, ausbuchbar 107,10 €; **Rest ausbuchen** zeigt dann „Nach Korrekturen“. Danach verrechnest du Rechnung und Korrektur. Gleicht die Korrektur den Rest ganz aus, verrechnest du nur. Den Fall im Bankabgleich beschreibt [Rest ausbuchen im Bankabgleich](bank.md#rest-ausbuchen-skonto-und-forderungsausfall).

Bei mehreren Steuersätzen verteilt sich die Ausbuchung nach den Entgelten, die nach der Korrektur übrig sind, ob sie offen, verrechnet oder erstattet ist. Beispiel: Rechnung über 1.000,00 € zu 19 % und 100,00 € zu 7 % netto, 595,00 € bezahlt, danach eine Korrektur von −50,00 € netto zu 7 %. 2 % Skonto auf 1.243,50 € sind 24,87 €: 20,00 € und 3,80 € Umsatzsteuer zu 19 %, 1,00 € und 0,07 € Umsatzsteuer zu 7 %.

Eine erstattete Korrektur zählt dabei nicht mit, wenn sie einen Steuersatz hat, den die Rechnung nicht hat. Ebenso, wenn du mehr erstattet hast, als der Kunde bezahlt hat, und insgesamt mehr ausbuchst, als die Rechnung nach der Korrektur beträgt.

Bei Ist steht die Teilzahlung in der Voranmeldung noch nach der vollen Rechnung aufgeteilt. Das gleicht erst die nächste Zahlung nach der Verrechnung aus: Verrechne die Korrektur also, bevor du die Restzahlung zuordnest. Buchst du den ganzen Rest aus, bleibt es bei der alten Aufteilung.

**Korrektur erstattet, bei Ist:** Buche Skonto oder Forderungsausfall vor der Restzahlung oder zusammen mit ihr, im Bankabgleich mit **Rest … als Skonto** oder **Rest … als Forderungsausfall**. Eine einzeln gebuchte Zahlung verteilt Haben nach der vollen Rechnung auf Steuersätze und [Kostenstellen](buchhaltung.md#kostenstellen). Eine Ausbuchung danach berichtigt das nicht, und der Abgleich im Journal nennt es nicht. Ist es schon passiert, hebst du beide auf und buchst sie zusammen neu ([So hebst du auf und buchst neu](#verrechnen-ohne-zahlung)).

Ältere Versionen haben eine Ausbuchung nach einer Korrektur oft falsch auf die Steuersätze verteilt, vor allem nach einer Teilzahlung, einer Erstattung oder mit einem neuen Steuersatz der Korrektur. Haben ändert sie nicht von selbst. Der [Abgleich im Journal](buchhaltung.md#abgleich-im-journal) nennt sie als „(Ausbuchung nach der Korrektur): Entgelt zu …“. Bei Ist meldet erst die nächste Zahlung die Umsatzsteuer falsch; danach nennt er stattdessen die Zahlungen des Jahres als „(Zahlung nach der Ausbuchung): Entgelt zu …“. Zum Berichtigen hebst du die Ausbuchung und alle Zahlungen danach auf und buchst sie in derselben Reihenfolge neu ([So hebst du auf und buchst neu](#verrechnen-ohne-zahlung)).

Ältere Versionen haben Skonto und Forderungsausfall nach einer erstatteten Korrektur, bei Ist auch die Zahlung dazu, falsch auf die [Kostenstellen](buchhaltung.md#kostenstellen) verteilt, wenn die Korrektur die Position einer Kostenstelle ganz oder teilweise zurückgenommen oder umgehängt hat. Der Abgleich nennt das nicht. Zum Berichtigen hebst du die Ausbuchung auf, bei Ist auch die Zahlung, und buchst neu, bei Ist beides in einem Schritt ([So hebst du auf und buchst neu](#verrechnen-ohne-zahlung)).

## Verrechnen ohne Zahlung

Eine offene Rechnung und eine offene Korrektur zu ihr gleichst du ohne Geldfluss gegeneinander aus: im Abschnitt **Verrechnung** mit **Mit der Korrektur verrechnen**, mit Korrektur, Datum, Betrag und Grund. Offen ist danach nur der Rest der Rechnung, die Korrektur ist erledigt.

- Verrechnet wird höchstens bis zum offenen Rest der Rechnung. Eine einzelne Korrektur über den vollen Betrag einer noch unbezahlten Rechnung kannst du nicht verrechnen. Das gilt auch bei einer Schlussrechnung. Willst du die Rechnung ganz aufheben, nimmst du das Storno.
- Das Datum ist der Tag der Aufrechnung: nicht vor dem jüngeren der beiden Belege und nicht in der Zukunft.
- Beide Belege müssen festgeschrieben sein; Rechnungen in Fremdwährung verrechnet Haben nicht.

Gebucht wird je Seite eine Buchung über das Verrechnungskonto, das danach auf null steht:

| Seite | Soll | Haben |
| --- | --- | --- |
| Rechnung | 1590 Verrechnungskonto (SKR04 1370) | 1400 Forderungen (SKR04 1200) |
| Korrektur | 1400 Forderungen (SKR04 1200) | 1590 Verrechnungskonto (SKR04 1370) |

Die Verrechnung trägt keine eigene Umsatzsteuer: Die Minderung hängt an der Korrektur (§ 17 Abs. 1 UStG). Hast du bei Soll vorher Skonto oder einen Forderungsausfall ausgebucht, verteilt Haben dessen Umsatzsteuer mit der Verrechnung neu auf die verbliebenen Steuersätze: am Tag der Ausbuchung, in einem abgeschlossenen Jahr am Tag der Verrechnung. Das alte Jahr nennt der Abgleich dann weiter (siehe unten); verrechne deshalb möglichst vor dem Jahresabschluss.

In der EÜR ist die Verrechnung kein Zufluss (§ 11 EStG), bei Soll kann sie dort aber [Netto und Umsatzsteuer berichtigen](auswertungen.md#korrektur-und-skonto-zu-einer-rechnung); in offenen Posten und Mahnwesen zählt sie wie eine Zahlung. Ändert die Korrektur die Kostenstelle eines Umsatzes, wechselt er in der EÜR mit der Verrechnung [die Kostenstelle](buchhaltung.md#kostenstellen). Aufgehoben wird im selben Abschnitt mit Datum und Grund, gebucht am Tag der Aufhebung.

**Zahlung nach der Verrechnung:** Haben teilt sie nach den Steuersätzen auf, die nach der Korrektur gelten, auch nach einem Satz, den erst die Korrektur einführt. Beispiel bei Ist: Rechnung über 1.000,00 € und 100,00 € netto zu 19 %, die Korrektur stellt die zweite Position auf 7 % um. Die Restzahlung von 1.297,00 € meldet 1.000,00 € zu 19 % und 100,00 € zu 7 % (§ 13 Abs. 1 Nr. 1 Buchst. b, § 14c Abs. 1 Satz 2 mit § 17 Abs. 1 UStG, UStAE 14c.1 Abs. 5).

**Ältere Zahlungen und Ausbuchungen nach einer Verrechnung:** Frühere Versionen verteilten sie auch auf einen Steuersatz, den die Korrektur schon ganz zurückgenommen hatte, und ließen einen Satz weg, den erst die Korrektur einführt. Der [Abgleich im Journal](buchhaltung.md#abgleich-im-journal) nennt solche Rechnungen mit dem gebuchten und dem richtigen Betrag. Von selbst bucht Haben nichts um. Ist das genannte Jahr abgeschlossen, lies zuerst „Alte Zahlung oder Ausbuchung in einem abgeschlossenen Jahr“ weiter unten. Nennt der Abgleich für eine Rechnung beide Einträge, gilt der zweite:

- **„Umsatzsteuer … aus der Steuerumbuchung“:** Die nächste Änderung an der Rechnung berichtigt die Umsatzsteuer am Tag der alten Zahlung oder Ausbuchung mit, etwa eine Zahlung, eine Ausbuchung, eine Korrektur oder die Schlussrechnung. Steht keine an, hebst du die alte Zahlung oder Ausbuchung auf und buchst sie neu. War die Voranmeldung für den alten Monat schon gesendet, gibst du sie [berichtigt](umsatzsteuer.md#berichtigte-anmeldung) ab.
- **„(Zahlung nach der Verrechnung): Entgelt zu …“**, bei Soll „(Ausbuchung nach der Korrektur)“: Die Beträge gelten für alle Zahlungen bzw. Ausbuchungen der Rechnung in diesem Jahr, der Monat für die letzte falsche. Du hebst alle seit der Verrechnung auf, bei Soll die erste Ausbuchung nach der Korrektur und alle Zahlungen und Ausbuchungen danach, und buchst sie in derselben Reihenfolge neu. Eine weitere Zahlung, bei Soll eine weitere Ausbuchung, gleicht den Fehler nur in der Summe aus, der alte Monat bleibt falsch.

So hebst du auf und buchst neu:

- **Zahlung über die Bank:** [Zuordnung aufheben](bank.md#zuordnung-aufheben) mit dem Tag der Zahlung und neu zuordnen. Ändert sich dadurch eine schon gesendete Voranmeldung, gibst du sie berichtigt ab.
- **Bareinnahme oder einzelne Ausbuchung:** im [Kassenbuch](kasse.md) stornieren bzw. unter **Ausbuchungen** aufheben und mit dem heutigen Datum neu buchen. Haben bucht die Rücknahme heute, der alte Monat ändert sich nicht; mit dem alten Datum stünde der Betrag dort doppelt.

**Alte Zahlung oder Ausbuchung in einem abgeschlossenen Jahr:** Eine Zahlung über die Bank lässt sich dort nicht mehr aufheben. Was den Fehler sonst berichtigt oder ausgleicht, bucht Haben ins offene Jahr, auch eine Bareinnahme oder Ausbuchung, die du heute zurücknimmst und neu buchst. Der Abgleich nennt die Rechnung im alten Jahr trotzdem weiter: Die Umsatzsteuer gehört ins Jahr der Zahlung ([§ 16 Abs. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__16.html)), bei Soll ins Jahr der Ausbuchung ([§ 17 Abs. 1 Satz 8 UStG](https://www.gesetze-im-internet.de/ustg_1980/__17.html)). Die Umsatzsteuererklärung des alten Jahres bleibt also falsch.

Steht dabei der Hinweis, dass Haben die Umsatzsteuer „erst in einem späteren Jahr berichtigt“ hat, buchst du nichts mehr neu. Ob du die Erklärung des alten Jahres berichtigst ([§ 153 Abs. 1 AO](https://www.gesetze-im-internet.de/ao_1977/__153.html)), klärst du vor der Änderung mit deiner Steuerberatung. Berichtigst du sie, darf der Betrag nicht zusätzlich in der neuen Voranmeldung bleiben.

**Storno nach einer Verrechnung oder nach Korrektur und Ausbuchung:** Hebst du Verrechnung und Ausbuchung auf, stornierst die Rechnung und erstattest das Geld, nimmt die Erstattung dieselben Sätze zurück, die die Zahlungen hatten (§ 17 Abs. 2 Nr. 3 UStG).
