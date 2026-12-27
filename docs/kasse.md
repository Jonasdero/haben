---
title: "Kassenbuch für Bargeld führen"
description: >-
  Ein Kassenbuch, für die GoBD gebaut: jede Bargeldbewegung mit fortlaufender Nummer, Datum, Betrag und
  Bestand, gebucht nach SKR03 oder SKR04.
---

# Kassenbuch

Unter **Kasse** führst du das Kassenbuch für Bargeld: jede Bewegung mit fortlaufender Nummer, Datum, Text, Betrag und dem Bestand danach. Wer nur selten bar bezahlt, braucht es meist nicht; privat ausgelegte Belege laufen über **Privat bezahlt** (siehe [Belege](belege-bezahlen.md#bezahlung)).

## Was ins Kassenbuch kommt

| Art | Buchung (SKR03, SKR04 in Klammern) | Wann |
| --- | --- | --- |
| Beleg | Aufwand und Vorsteuer an 1000 Kasse (1600); bei § 13b oder Erwerb mit früherem Tag der Entstehung 1600 Verbindlichkeiten an 1000 Kasse (3300 an 1600) zum Belegdatum, siehe [Zahlung zum Beleg](buchhaltung-buchungssaetze.md#zahlung-zum-beleg) | automatisch beim Buchen eines Belegs mit **Bar aus der Kasse** |
| Rechnung bar bezahlt | 1000 Kasse an 1400 Forderungen (1600 an 1200) | ein Kunde bezahlt eine Ausgangsrechnung bar, siehe [unten](#rechnung-bar-bezahlt) |
| Bareinnahme ohne Rechnung | 1000 Kasse an Erlöse und Umsatzsteuer (1600 an Erlöse und Umsatzsteuer); Spende und Zuschuss an 8603 Sonstige betriebliche Erträge (4830), siehe [unten](#bareinnahme-ohne-rechnung) | Barverkauf an Privatkunden ohne Rechnung, auch als Tagessumme; mit Sphären auch Spende und Zuschuss |
| Einlage | 1000 Kasse an 1890 Privateinlagen (1600 an 2180) | privates Geld in die Kasse, z. B. Wechselgeld |
| Entnahme | 1800 Privatentnahmen an 1000 Kasse (2100 an 1600) | Geld aus der Kasse für private Zwecke |
| Abhebung von der Bank | 1000 Kasse an 1360 Geldtransit (1600 an 1460) | Geld vom Geschäftskonto in die Kasse |
| Einzahlung auf die Bank | 1360 Geldtransit an 1000 Kasse (1460 an 1600) | Geld aus der Kasse auf das Geschäftskonto |

In einer GmbH oder UG heißen Einlage und Entnahme „Vom Gesellschafter“ und „An den Gesellschafter“ und buchen gegen das Gesellschafter-Verrechnungskonto (SKR03 0730, SKR04 3510), siehe [Rechtsform](einrichtung.md#rechtsform-einzelunternehmen-gmbh-oder-ug). In einer GbR wählst du bei Einlage und Entnahme den Gesellschafter; die [Feststellung](jahreserklaerung.md#feststellung-für-die-gbr) weist sie je Gesellschafter aus.

Bei Abhebung und Einzahlung ordnest du den Umsatz auf dem Bankkonto im [Bankabgleich](bank.md) als **Geldtransit** zu; dann ist das Geldtransitkonto wieder ausgeglichen.

## Belege zu Einlage, Entnahme und Geldtransit

Auch diese vier Arten brauchen einen Beleg. Gibt es keinen fremden wie den Zettel des Geldautomaten, erstellst du einen Eigenbeleg ([GoBD](https://www.lfst.bayern.de/fileadmin/RESSOURCEN/INFORMATIONEN/Steuerinfos/Weitere_Themen/Aussenpruefung/2019-11-28-GoBD-1.pdf), Rz. 61):

- **Beleg** wählst du gleich beim Eintragen oder später über **⋯** und **Beleg anhängen** an der Zeile: PDF, JPG oder PNG bis 20 MB, auch mehrere. Die gebuchte Zeile ändert sich dabei nicht. Ein angehängter Beleg lässt sich nicht ersetzen oder löschen; war es der falsche, hängst du den richtigen dazu.
- **Eigenbeleg herunterladen (PDF)** unter **⋯** erstellt ein Blatt mit Nummer im Kassenbuch, Datum, Betrag, Art, Anlass und Platz für Ort, Name und Unterschrift. Haben speichert es nicht: Unterschreibe es und hänge es als Scan oder Foto an die Zeile. Ob du das Papier danach aufhebst, regelst du in der [Verfahrensdokumentation](verfahrensdokumentation.md#angaben-zum-betrieb).
- **Anlass** fragt Haben bei Einlage und Entnahme, etwa „Wechselgeld“. Er ist freiwillig, lässt sich nach dem Buchen aber nicht nachtragen; ohne ihn bleibt auf dem Eigenbeleg Platz zum Ausfüllen. Bei Abhebung und Einzahlung steht dort, was du unter **Text** einträgst.

An einer stornierten Zeile und ihrer Gegenzeile geht beides nicht; schon angehängte Dateien bleiben sichtbar.

## Rechnung bar bezahlt

Bezahlt ein Kunde eine Rechnung bar, wählst du unter **Eintragen** die Art **Rechnung bar bezahlt**, dann die Rechnung, das Datum und den Betrag. Zur Auswahl stehen festgeschriebene Rechnungen in Euro mit offenem Betrag; der Betrag ist mit dem offenen vorbelegt. Auf der Seite einer offenen Rechnung führt **Barzahlung in der Kasse erfassen** unter **Zahlungen** direkt hierher, mit der Rechnung schon gewählt, solange die Kasse [eingeblendet](einrichtung.md#bereiche-ausblenden) ist.

- **Gebucht wie eine Zahlung im Bankabgleich**, nur Kasse statt Bank: Kasse an Forderungen. Bei **Ist-Versteuerung** wird die Umsatzsteuer mit der Bareinnahme fällig und steht in der Voranmeldung des Monats, in dem du das Geld bekommen hast (§ 13 Abs. 1 Nr. 1 Buchst. b UStG); bei einer Teilzahlung anteilig je Steuersatz wie im [Bankabgleich](bank.md). Bei **Soll-Versteuerung** ist die Steuer schon mit der Rechnung angemeldet. In der [Anlage EÜR](jahreserklaerung.md) zählt die Bareinnahme am Tag der Bareinnahme.
- **Teilzahlung:** Ein kleinerer Betrag lässt den Rest offen; die Rechnung ist dann teilbezahlt und bleibt in den [offenen Posten](auswertungen.md), im [Mahnwesen](rechnungen-zahlung.md#mahnwesen) und im Bankabgleich mit dem Rest. Gibt der Kunde mehr als offen, teilt Haben auf (siehe **Aufteilen**).
- **Vor dem Rechnungsdatum:** Hat der Kunde schon bar bezahlt, bevor du die Rechnung schreibst, trägst du die Bareinnahme mit ihrem tatsächlichen Datum ein, sobald die Rechnung festgeschrieben ist; es gelten dieselben Regeln wie oben (EÜR: § 11 Abs. 1 EStG). Ist die Voranmeldung dieses Monats schon gesendet, weist die Seite des Monats bei Ist-Versteuerung darauf hin (siehe [Umsatzsteuer](umsatzsteuer.md)).
- **Aufteilen, etwa mit Trinkgeld:** Gibt der Kunde mehr als offen, etwa 50,00 € für 45,00 €, trägst du den ganzen Betrag ein. Der Rest wird eine **weitere Einnahme** mit eigener Zeile, gebucht wie eine [Bareinnahme ohne Rechnung](#bareinnahme-ohne-rechnung); unter **Umsatzsteuer** (mit Sphären **Einnahme und Umsatzsteuer**) wählst du ihre Behandlung, dazu eine Notiz wie „Trinkgeld“ und wie dort KOST1 und KOST2. Trinkgeld an den Unternehmer selbst gehört zum Entgelt und wird wie die Leistung besteuert (§ 10 Abs. 1 Satz 2 UStG). Nicht zusammen mit Skonto.
- **Skonto:** Ist der Rest Skonto, buchst du ihn mit **Rest als Skonto ausbuchen** aus, am Datum der Bareinnahme und gebucht wie [Ausbuchen](rechnungen-korrigieren.md#ausbuchen). Zahlt der Kunde in der Frist genau den Betrag mit Skonto, ist das Häkchen schon gesetzt; die Fristen der Rechnung stehen mit **Betrag mit Skonto übernehmen** unter dem Betrag. Hat sich der Rest inzwischen geändert, etwa weil jemand eine andere Zahlung aufgehoben hat, bucht Haben nichts und nennt den neuen.
- **Skonto bei offener Korrektur:** Steht eine Korrektur der Rechnung offen, fehlt das Häkchen. [Verrechne](rechnungen-korrigieren.md#verrechnen-ohne-zahlung) dann zuerst an der Rechnung die Korrektur und trage danach die Bareinnahme ein; das Häkchen ist dann wieder da, du setzt es selbst. Andersherum kann bei mehreren Steuersätzen die Umsatzsteuer falsch sein.
- **Auf der Rechnung** steht die Zahlung unter **Zahlungen** als „bar“ mit der Nummer im Kassenbuch; die Rechnung ist bezahlt, sobald nichts mehr offen ist.
- **Storno:** **Stornieren** in der Liste schreibt eine Gegenzeile mit neuer Nummer und heutigem Datum und bucht gegen (Forderungen an Kasse, bei Ist die Umsatzsteuer zurück auf „nicht fällig“). Die Rechnung ist danach wieder offen, ein mit der Bareinnahme ausgebuchtes Skonto wird mit aufgehoben. Auch hier darf der Kassenbestand nicht negativ werden.

Eine Bareinnahme gehört zu genau einer Rechnung. Bezahlt ein Kunde mehrere Rechnungen auf einmal bar, trägst du je Rechnung eine Zeile ein.

## Bareinnahme ohne Rechnung

Verkaufst du bar an Privatkunden, etwa am Marktstand, brauchst du keine Rechnung (§ 14 Abs. 2 Satz 1 Nr. 2 UStG regelt die Pflicht nur gegenüber Unternehmern und juristischen Personen). Solche Einnahmen trägst du unter **Eintragen** mit der Art **Bareinnahme ohne Rechnung** ein, einzeln oder als Tagessumme:

1. **Datum** der Bareinnahme und **Betrag** (brutto, wie kassiert).
2. **Umsatzsteuer** wählen (siehe unten). Mit eingeschalteten Sphären heißt das Feld **Einnahme und Umsatzsteuer**.
3. **KOST1** und **KOST2**, wenn du [Kostenstellen](buchhaltung.md#kostenstellen) angelegt hast. Mit eingeschalteten [Sphären](buchhaltung.md#sphären) ist eine KOST1 mit Sphäre Pflicht, KOST2 bleibt freiwillig.
4. **Notiz**, etwa „Weihnachtsmarkt 28.11., Tagessumme“. Sie ist Pflicht: Ohne Rechnung ist sie der Nachweis, wofür das Geld kam. Die Einzelaufzeichnungen (Kassenzettel, Strichliste) bewahrst du dazu auf.

| Auswahl | Buchung SKR03 (SKR04) | Voranmeldung | EÜR |
| --- | --- | --- | --- |
| Regulär 19 % | 1000 Kasse (1600) an 8400 Erlöse 19 % (4400) und 1776 Umsatzsteuer 19 % (3806) | Kz 81 | steuerpflichtige Einnahme netto, vereinnahmte Umsatzsteuer |
| Regulär 7 % | 1000 (1600) an 8300 Erlöse 7 % (4300) und 1771 Umsatzsteuer 7 % (3801) | Kz 86 | ebenso |
| Kleinunternehmer (§ 19 UStG) | 1000 (1600) an 8192 Erlöse Kleinunternehmer (4184) | keine | Einnahme als Kleinunternehmer |
| steuerfrei (§ 4 Nr. 8 bis 29 UStG) | 1000 (1600) an 8100 steuerfreie Umsätze (4100) | Kz 48 | umsatzsteuerfreie Einnahme |
| Spende (erhalten), Zuschuss (ohne Gegenleistung) | 1000 (1600) an 8603 Sonstige betriebliche Erträge (4830) | keine | entfällt (GmbH und UG) |

- **Zeitpunkt:** gebucht am Tag der Bareinnahme, bei Ist- wie bei Soll-Versteuerung; beim Barverkauf fallen Leistung und Zahlung zusammen (§ 13 Abs. 1 Nr. 1 UStG). Die Umsatzsteuer ist sofort fällig, nicht erst „nicht fällig“ wie bei einer Rechnung mit Ist-Versteuerung. So bucht auch [Direkt buchen](bank.md#auf-eine-kategorie-buchen) im Bankabgleich eine Zahlung ohne Rechnung.
- **Konto der Kleinunternehmererlöse:** Für Buchungsjahre bis 2024 steht statt 8192 bzw. 4184 das Konto 8195 bzw. 4185 ([Neue Ausgabe des Kontenrahmens](buchhaltung.md#neue-ausgabe-des-kontenrahmens)).
- **Kleinunternehmer** wählen „Kleinunternehmer“; wer es im Monat der Bareinnahme nicht ist, bekommt diese Wahl nicht und Haben lehnt sie ab, ebenso 19 % oder 7 % als Kleinunternehmer.
- **Steuerfrei** gilt nur für Umsätze nach § 4 Nr. 8 bis 29 UStG, etwa Heilbehandlung oder Unterricht, ohne Vorsteuerabzug. Innergemeinschaftliche Lieferungen und Ausfuhren brauchen Rechnung und Nachweise und bleiben bei den [Rechnungen](rechnungen.md).
- **Spende und Zuschuss** gibt es nur mit eingeschalteten [Sphären](buchhaltung.md#sphären). Was dazugehört, was nicht und warum die Konten mit der Steuerberatung abzustimmen sind, steht unter [Spende und Zuschuss](bank.md#spende-und-zuschuss).
    - Spende: Bei der Sammlung am Sommerfest kommen 180,00 € in die Büchse.
    - Zuschuss: Der Förderverein gibt 100,00 € bar für die laufende Jugendarbeit.
- **Storno** wie bei jeder Zeile: Gegenzeile mit neuer Nummer und heutigem Datum, Gegenbuchung mit derselben Behandlung und denselben Kostenstellen, auch wenn sie inzwischen archiviert sind; die Umsatzsteuer geht im Monat des Stornos zurück.

## Regeln

- Jede Zeile wird sofort gebucht und festgeschrieben. Ändern oder Löschen geht nicht (GoBD), auch nicht in der Datenbank.
- Eine falsche Zeile hebst du mit **Stornieren** auf: Haben schreibt eine Gegenzeile mit neuer Nummer und heutigem Datum und bucht auf denselben Konten gegen (nach einem Wechsel des Kontenrahmens auf den entsprechenden). Danach trägst du sie richtig neu ein. Bar bezahlte Belege sind gebucht und lassen sich hier nicht stornieren; das geht am Beleg selbst mit **Beleg stornieren**, dann schreibt Haben die Gegenzeile ins Kassenbuch (siehe [Belege](belege.md#stornieren-und-neu-erfassen)).
- Der Kassenbestand darf an keinem Tag negativ sein. Würde eine Zeile ihn ins Minus bringen, auch an einem späteren Tag, lehnt Haben sie mit dem Datum ab. Dann fehlt eine frühere Bewegung, etwa eine Einlage oder Abhebung. Trage sie zuerst ein.
- Datum in der Zukunft ist nicht möglich.
- „Übernommene Kassenbewegungen“ aus dem [JSON-Eingang für Umzüge](belegimport.md) lassen sich hier nicht einzeln stornieren; eine Korrektur stimmst du mit dem übernommenen Originaljournal ab.

Bucht die [Eröffnung aus dem DATEV-Stapel](umzug.md#eröffnung-aus-dem-datev-stapel-gmbh-und-ug) (GmbH, UG) einen Kassenbestand, ist er der Anfangsbestand im Kassenbuch; erfasse ihn nicht zusätzlich als Einlage.

## Kasse zählen

Zähle die Kasse regelmäßig, am besten nach dem letzten Eintrag des Tages:

1. Buche zuerst die bar bezahlten Belege, auf die Haben unter **Bestand heute** hinweist. Erst mit dem Buchen stehen sie im Kassenbuch. Ein Beleg in Fremdwährung kommt dazu, sobald der Umrechnungskurs da ist.
2. Öffne **Kasse zählen** und trage je Schein und Münze die Anzahl ein; `Enter` geht ins nächste Feld. Haben rechnet die Summe und zeigt die Differenz zum Bestand laut Kassenbuch: Fehlbetrag oder Überschuss.
3. Weicht etwas ab, suche die Ursache und trage eine fehlende Bewegung mit ihrem tatsächlichen Datum nach. Bleibt eine Differenz, nenne unter „Bemerkung“, was du darüber weißt.
4. **Zählung speichern** hält Zeitpunkt, dein Benutzerkonto, die Anzahlen, die Summe, den Bestand laut Kassenbuch und die Differenz fest. Das Protokoll zeigt den aktuellen Namen des Kontos; frühere Namen stehen im Audit-Log. Hat sich der Bestand seit dem Öffnen der Seite geändert, lehnt Haben ab und zeigt den neuen Bestand.

- **Unveränderbar:** Eine gespeicherte Zählung lässt sich nicht ändern oder löschen, auch nicht in der Datenbank. Hast du dich verzählt, zähle noch einmal; beide Zählungen bleiben stehen.
- **Zeitpunkt:** Es gilt immer der Moment des Speicherns, eine Zählung von gestern lässt sich nicht nachtragen.
- **Differenz:** Haben bucht sie nicht. Kläre mit der Steuerberatung, wie sie gebucht wird. Buche sie nicht als Einlage oder Entnahme, das verdeckt den Fehlbetrag oder Überschuss.
- **Zählprotokoll:** Unter dem Kassenbuch stehen die Zählungen des gewählten Zeitraums, jede mit ihrem Protokoll als **PDF**. Alle Protokolle eines Jahres liegen als `kasse/zaehlprotokolle.pdf` im [Jahresarchiv](exporte.md#jahresexport).

Wer die Kasse führt, wie oft du zählst und was bei einer Differenz geschieht, gehört in die [Verfahrensdokumentation](verfahrensdokumentation.md#angaben-zum-betrieb), Feld „Kasse“.

## Auswertungen

- In der [Anlage EÜR](jahreserklaerung.md) zählt ein bar bezahlter Beleg am Belegdatum, eine bar bezahlte Rechnung und eine Bareinnahme ohne Rechnung am Tag der Bareinnahme. Einlagen, Entnahmen und Geldtransit sind keine Einnahmen oder Ausgaben.
- **Zeitraum:** Oben auf der Seite wählst du das ganze Jahr, ein Quartal oder einen Monat. Liste, Summen und Downloads gelten für diesen Zeitraum. Der Endbestand eines Monats ist der Anfangsbestand des nächsten. Nur eine Eröffnung zum 1. Januar kann den Bestand zum Jahreswechsel ändern.
- **PDF** ist der Bericht zum Ablegen oder für die Steuerberatung: Anfangsbestand, Summe der Einnahmen und Ausgaben, Endbestand, alle Zeilen und die Summen je Art. Vor dem Ende des Zeitraums trägt er den Vermerk „Vorläufig“.
- **CSV** enthält dieselben Zeilen für eine Tabelle. Beide Dateien heißen nach Zeitraum und Betrieb, etwa `Kassenbuch-2026-Q1-Muster-GmbH.pdf`.
- **Erfasst am** (in der CSV „Erfasst“) nennt den Tag, an dem die Zeile eingetragen und festgeschrieben wurde, bei übernommenen Kassenbewegungen den Tag der Übernahme. PDF und CSV zeigen ihn immer, die Liste nur, wenn er vom Datum abweicht. Kasseneinnahmen und Kassenausgaben sind täglich festzuhalten (§ 146 Abs. 1 Satz 2 AO), ein späterer Eintrag bleibt so erkennbar ([GoBD](https://www.lfst.bayern.de/fileadmin/RESSOURCEN/INFORMATIONEN/Steuerinfos/Weitere_Themen/Aussenpruefung/2019-11-28-GoBD-1.pdf), Rz. 85).
- **Umsatzsteuer** steht in beiden Dateien so, wie sie im Betrag der Zeile enthalten ist, im PDF je Steuersatz. Bei einem Beleg sagt sie nicht, ob du sie als Vorsteuer abziehen kannst. Steuer nach § 13b UStG oder aus einem Erwerb ist nicht enthalten, weil du sie nicht an den Lieferanten zahlst.
- **Gegenkonto** steht in beiden Dateien so, wie es im Journal gebucht ist. Steuerkonten fehlen dort, ihr Betrag steht unter Umsatzsteuer. Bei übernommenen Kassenbewegungen und beim Bescheid über Einfuhrumsatzsteuer ist es umgekehrt: Das Steuerkonto steht beim Gegenkonto, und Umsatzsteuer bleibt leer. Bareinnahmen auf Rechnungen nennen das Sammelkonto der Forderungen, auch wenn der DATEV-Export [Personenkonten](exporte.md#personenkonten) einsetzt. Das Konto der Kasse steht im Kopf des PDF.
- **Beleg in Haben** in der CSV:
    - „ja“: Beleg oder Rechnung in Haben oder eine angehängte Datei.
    - „nein“: An der Einlage, Entnahme, Abhebung oder Einzahlung hängt keine Datei; ein Beleg auf Papier kann trotzdem vorliegen.
    - leer: Bareinnahme ohne Rechnung und übernommene Kassenbewegung, dazu ohne Datei jede stornierte Einlage, Entnahme, Abhebung und Einzahlung samt Gegenzeile.
- **Beleg oder Rechnung** im PDF nennt dasselbe, bei Belegen und Rechnungen deren Nummer.
- Im [Jahresarchiv](exporte.md#jahresexport) liegen `kasse/kassenbuch.csv` und `kasse/kassenbuch.pdf`, die [angehängten Belege](#belege-zu-einlage-entnahme-und-geldtransit) unter `kasse/belege/` je Nummer im Kassenbuch.
- Im DATEV-Export trägt die Buchung einer Bareinnahme die Rechnungsnummer als Belegfeld.

## Grenzen

- Bareinnahmen auf Rechnungen nur auf Ausgangsrechnungen in Euro, nicht auf Stornorechnungen und nicht in Fremdwährung. Erstattest du einem Kunden nach einem Storno Geld, geht das über die Bank (Zuordnung zur Stornorechnung im [Bankabgleich](bank.md)). Bareinnahmen ohne Rechnung nur in Euro und nur positiv; eine Barauszahlung an Kunden erfasst Haben nicht.
- Eine Kassendifferenz kann Haben nicht als eigene Art buchen, und manuelle Buchungen auf das Kassenkonto sind gesperrt.
- Keine Registrierkasse und keine Kassensicherungsverordnung (TSE); Haben ist kein Kassensystem für den Ladenverkauf.
- Eine Kasse je Unternehmen.
