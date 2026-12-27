---
title: "Angebote schreiben und mit einem Klick zur Rechnung machen"
description: >-
  Angebote im selben Editor wie Rechnungen schreiben, als PDF versenden und nach der Annahme mit
  einem Klick in eine E-Rechnung umwandeln; Auftragsbestätigungen und Lieferscheine.
---

# Angebote

Unter **Angebote** schreibst du Angebote mit demselben Editor wie Rechnungen. Nimmt der Kunde an, machst du daraus mit einem Klick eine Rechnung. Das Suchfeld über der Liste filtert nach Nummer, Kunde und Bruttobetrag, ab drei Zeichen auch nach [Positionen und Texten](suche.md#was-sie-findet). Die Suche bleibt beim Neuladen und Teilen der Adresse erhalten.

Rechts in jeder Zeile eines eigenen Angebots stehen dieselben Schnellaktionen wie in der [Rechnungsliste](rechnungen.md#rechnungsliste-und-status), **Entwurf löschen** nur bei Entwürfen. [Importierte Angebote](#importierte-angebote) haben keine.

## Angebot schreiben

**Neues Angebot** öffnet den Editor. Die Felder sind dieselben wie bei der [Rechnung](rechnungen.md#so-gehst-du-vor): Kunde und [Ansprechpartner](kontakte.md#ansprechpartner), Leistungszeitraum, [Bestellnummer](rechnungen.md#bestellnummer-auftrag-und-lieferschein), [Lieferanschrift](rechnungen.md#lieferanschrift), [Umsatzsteuer](rechnungen-umsatzsteuer.md#umsatzsteuer-auf-der-rechnung), Sprache, [Zahlungskonto](rechnungen-zahlung.md#zahlungskonto), [Netto- oder Bruttopreise](rechnungen.md#nettopreise-oder-bruttopreise), [Positionen](rechnungen.md#positionen) mit Beschreibung, Artikelnummer und [Rabatten](rechnungen.md#rabatte), [Gliederung](rechnungen.md#überschriften-textzeilen-zwischensummen-und-paketpreise), [§ 35a EStG](rechnungen-umsatzsteuer.md#arbeits--maschinen--und-fahrtkosten--35a-estg) sowie Kopf- und Fußtext aus [Textbausteinen](rechnungen-texte.md#textbausteine) mit [Platzhaltern](rechnungen-texte.md#platzhalter) wie `{gueltig}`. Zusätzlich hat ein Angebot:

- **Gültig bis**, vorbelegt mit 30 Tagen,
- **optionale** und **alternative** Positionen, die nicht zur Summe zählen (unten),
- einen **Zahlungsplan** (unten),
- **Anhänge** wie AGB oder eine Leistungsbeschreibung (unten).

Die Angebotssumme muss positiv sein. Was du hier einträgst, übernimmt die Rechnung aus dem Angebot (siehe [Antwort und Rechnung](#antwort-und-rechnung)).

Unter den Positionen stehen die Summen. Darunter stehen eingeklappt **Zahlung** (Zahlungskonto, nur mit mehreren Konten), **Zahlungsplan**, **Steuer und Währung**, **Bestellung und Lieferung**, **Sprache** und **Anhänge**, jeweils mit dem Gesetzten oder der Zahl der Teile und Dateien in der Überschrift. Ein gespeicherter Plan ist beim Öffnen aufgeklappt; ein Fehler an einem Feld in einem zugeklappten Abschnitt klappt ihn auf.

- **Vorschau** und **Entwurf als PDF** funktionieren [wie bei der Rechnung](rechnungen.md#vorschau).
- **Kopieren** im Menü **⋯** legt aus einem gespeicherten Entwurf einen neuen an; so hebst du einen Entwurf als Vorlage für ähnliche Angebote auf.
- Bei [ungespeicherten Änderungen](rechnungen.md#ungespeicherte-änderungen) fragt Haben vor dem Verlassen nach, wie bei der Rechnung.

### Angebote in Fremdwährung

Für Kunden im Ausland trägst du bei **Währung** den Code ein, z. B. `CHF`, und die Preise in dieser Währung, wie bei der [Rechnung in Fremdwährung](rechnungen.md#rechnungen-in-fremdwährung). PDF, Vorschau und Auftragsbestätigung zeigen die Beträge in dieser Währung; der Lieferschein trägt keine Preise.

- Ein Angebot trägt **keinen Kurs**: Es wird nicht gebucht. Den Kurs nimmt die Rechnung daraus nach dem Monat der Leistung, wie jede Rechnung in Fremdwährung.
- **Zahlungsplan nur ohne deutsche Umsatzsteuer:** Aus jeder Zeile entsteht eine Abschlagsrechnung, und eine Anzahlung vor Leistung mit deutscher Umsatzsteuer gibt es in Fremdwährung nicht ([Abschläge in Fremdwährung](rechnungen.md#abschläge-in-fremdwährung)). Mit deutscher Steuer rechnest du über alles ab oder teilst die Leistung als Teilleistung ab.
- Bei **Ist-Versteuerung** geht ein Angebot in Fremdwährung nur ohne deutsche Umsatzsteuer, also an Unternehmen im Ausland. Mit deutscher Umsatzsteuer lehnt Haben es beim Festschreiben ab, mit demselben Grund wie die Rechnung daraus.
- Liste und Seite des Angebots zeigen den Betrag in seiner Währung; die Zeile über der Liste summiert je Währung, ohne Umrechnung.

### Optionale und alternative Positionen

Wie in Lexware Office bietest du Wahlmöglichkeiten an:

- **Optional** ist eine Zusatzleistung, die der Kunde dazu bestellen kann, etwa eine Schulung.
- Eine **Alternative** ist eine andere Variante der Position darüber, ihrer Hauptposition, etwa „Website mit Shop“ statt „Website“. Der Kunde nimmt genau eine Variante.

So legst du sie an:

- **Alternative hinzufügen** unter einer Position legt eine Alternative an; sie trägt die Nummer der Hauptposition mit Buchstaben, etwa 1a. Eingerückt und mit einer Linie davor steht sie unter ihrer Hauptposition. Sie wandert mit ihrer Hauptposition. Mehrere Alternativen tauschst du untereinander am Griff vor ihrer Nummer.
- **Optionale Position hinzufügen** daneben legt eine optionale Position an; ebenso **Optionale Position** am Pfeil von **Position hinzufügen**.
- Im Menü `⋯` der Position stellst du um: **Als optional anbieten** und zurück mit **Als feste Position anbieten**, auch bei einer Alternative. Folgen ihr weitere Alternativen, wählst du: Sie rückt als feste Position hinter die Hauptposition und deren Alternativen, oder sie bleibt an ihrer Stelle und die folgenden Alternativen gehören dann zu ihr. Mindestens eine Position muss zur Summe zählen.

Beide zählen nicht zur Angebotssumme, auch nicht für Gesamtrabatt und Zahlungsplan. Im PDF steht darüber „Optional“ bzw. „Alternative zu Pos. 1“ und unter dem Betrag „nicht in der Angebotssumme“.

Auf dem festgeschriebenen Angebot hältst du unter **Auswahl des Kunden** fest, was er nimmt: optionale Positionen per Haken, je Hauptposition eine Variante. Rechnung, Abschläge, Auftragsbestätigung und Lieferschein übernehmen nur die gewählten Positionen, ohne Auswahl die Hauptpositionen. Überschrift und Zwischensumme einer Hauptposition gehen auf die gewählte Alternative über, ihre [Textzeile](rechnungen.md#überschriften-textzeilen-zwischensummen-und-paketpreise) nicht: Gilt der Text für beide, trage ihn auch an der Alternative ein. Sobald eine Rechnung zum Angebot festgeschrieben ist, ist die Auswahl fest; nach dem Storno dieser Rechnung lässt sie sich wieder ändern.

### Zahlungsplan

Bei größeren Aufträgen legst du im Abschnitt **Zahlungsplan** fest, in welchen Teilen abgerechnet wird, z. B.:

| Nr. | Bezeichnung | Anteil | Fällig bei |
| --- | --- | --- | --- |
| 1 | Anzahlung | 30 % | Auftragserteilung |
| 2 | Abschlag | 40 % | Lieferung |
| 3 | Schlussrechnung | Rest | Abnahme |

- Je Zahlung ein **Prozentsatz** des Angebotsbetrags oder ein **fester Betrag** im Preismodus des Angebots.
- Die letzte Zahlung ist immer der **Rest**; ihn rechnet die Schlussrechnung ab. Höchstens 12 Zahlungen.
- Die **Fälligkeit** ist Text, etwa „Lieferung“.
- **Vorlage übernehmen** setzt einen Plan aus den [Vorlagen](einrichtung.md#vorlagen-für-den-zahlungsplan) ein, ab Werk 30/40/30 und 50/50.
- Der Plan steht im Angebots-PDF unter den Summen; mit **Zahlungsplan auch in der Auftragsbestätigung** auch dort. Auf einer [Bestätigung über eine Teilmenge](#positionen-und-teilmengen-bestätigen) fehlt er, wenn er feste Beträge hat.

Bei mehreren Steuersätzen teilt sich jede Zahlung anteilig auf: Bei 7.000 € zu 19 % und 3.000 € zu 7 % ergeben 30 % also 2.100 € und 900 €.

Ist das Angebot angenommen, rechnet die [Liquiditätsvorschau](liquiditaet.md#abschläge-aus-zahlungsplänen) mit den noch nicht festgeschriebenen Abschlägen.

### Anhänge

PDF-Dateien wie AGB, Widerrufsbelehrung oder eine Leistungsbeschreibung hängst du im Entwurf an, genau wie [an einer Rechnung](rechnungen.md#zusätzliche-anhänge), höchstens zehn je Angebot. Beim Versand wählst du, welche mitgehen.

- Was mit fast jedem Angebot mitgeht, hinterlegst du einmal als [Standardanhang](einrichtung.md#standardanhänge-für-angebote). Neue Angebote haben ihn dann schon; bestehende Entwürfe bekommen ihn nicht.
- Mit dem Festschreiben sind die Anhänge gesperrt.
- In die Rechnung aus dem Angebot gehen sie nicht über.

### Festschreiben

**Festschreiben** vergibt die Nummer und erzeugt das PDF:

- Angebote haben einen eigenen Nummernkreis, ab Werk `AN-2026-001` ([Nummernformat](einrichtung.md#nummernformat)).
- Das PDF hat dasselbe Layout wie die Rechnung, mit dem Satz „Dieses Angebot gilt bis zum …“ oder deinem eigenen aus den [Firmendaten](einrichtung.md#firmendaten). Eine E-Rechnung gibt es für Angebote nicht.
- Gebucht wird nichts: Ein Angebot ist kein Geschäftsvorfall.
- Steuernummer und USt-IdNr. dürfen noch fehlen, siehe [Angebot ohne eigene USt-IdNr.](#angebot-ohne-eigene-ust-idnr).

Ein festgeschriebenes Angebot ändert sich nicht mehr. Für eine geänderte Fassung desselben Angebots gibt es [Revisionen](#neue-revision). **Kopieren** legt dagegen einen neuen Entwurf ohne Bezug zum Original an, der beim Festschreiben eine neue Nummer bekommt. Er übernimmt alles außer Datum, „Gültig bis“ und Leistungszeitraum: Das Datum ist heute, „Gültig bis“ hat dieselbe Laufzeit wie bisher.

### Angebot ohne eigene USt-IdNr.

Hast du gerade gegründet und wartest noch auf Steuernummer oder USt-IdNr., kannst du Angebote trotzdem festschreiben. Das gilt auch bei Reverse Charge, innergemeinschaftlicher Lieferung und Ausfuhr. Im Entwurf steht dann oben ein Hinweis; im Fuß des PDF fehlt die Nummer.

- Ist die Nummer beantragt, schreib das in den Fußtext, etwa „USt-IdNr. ist beantragt und wird nachgereicht“. Für mehrere Angebote lohnt sich ein [Textbaustein](rechnungen-texte.md#textbausteine).
- Die **Rechnung** aus dem Angebot braucht Steuernummer oder USt-IdNr. in den [Firmendaten](einrichtung.md#firmendaten), bei Reverse Charge, innergemeinschaftlicher Lieferung und Ausfuhr die USt-IdNr. Auch die Auftragsbestätigung braucht Steuernummer oder USt-IdNr.; sie nennt dann die inzwischen eingetragenen Nummern, übernimmt aber den Fußtext des Angebots.
- Die USt-IdNr. des Kunden bleibt bei Reverse Charge und innergemeinschaftlicher Lieferung auch im Angebot Pflicht.

### Neue Revision

Ändert sich nach dem Versand etwas, etwa ein Preis oder die Gültigkeit, legt **Neue Revision** am festgeschriebenen Angebot einen Entwurf mit dessen Inhalt an. Datum und „Gültig bis“ sind neu wie beim Kopieren, der Leistungszeitraum bleibt.

- Beim Festschreiben trägt die Revision die Nummer des Angebots mit Zusatz: `AN-2026-004 Rev. 2`, danach `Rev. 3`. Der Nummernkreis zählt dafür nicht weiter. Rechnung und Auftragsbestätigung aus der Revision nennen diese Nummer.
- Die bisherige Fassung bekommt den Status **Ersetzt**. Sie bleibt unverändert samt PDF abrufbar. Eine Antwort des Kunden lässt sich an ihr nicht mehr festhalten oder zurücknehmen, abrechnen oder per E-Mail senden lässt sie sich auch nicht. Beide Seiten verweisen aufeinander.
- Eine Revision geht an denselben Kunden.
- Auch nach Ablauf oder Ablehnung gibt es eine neue Revision, nicht aber, solange das Angebot angenommen ist oder es dazu eine Rechnung (auch einen Entwurf oder Abschlag) oder eine Auftragsbestätigung gibt: Diese Belege beziehen sich auf genau diese Fassung, auch wenn die Annahme danach zurückgenommen wurde. Eine stornierte Rechnung zählt nicht.
- Je Fassung gibt es höchstens eine Revision. Liegt ihr Entwurf schon vor, öffnet ihn der Knopf **Revision … bearbeiten** (etwa „Revision 2 bearbeiten“); gelöscht, lässt sich die Revision neu anlegen.

## Per E-Mail senden

**Angebot senden** schickt das PDF über deinen [E-Mail-Zugang](einrichtung-email.md), mit Betreff und Text aus der Vorlage Angebot und den angehakten [Anhängen](#anhänge), [wie bei der Rechnung](rechnungen.md#per-e-mail-versenden). Jeder Versand steht beim Angebot; ✉ in der Liste markiert versendete Angebote. Für Kunden mit Sprache Englisch sind Angebot und E-Mail englisch ([Rechnungen auf Englisch](rechnungen.md#rechnungen-auf-englisch)).

Wo der Browser es kann, gibst du ein festgeschriebenes Angebot mit [**Teilen**](rechnungen.md#teilen) direkt an eine andere App, etwa an einen Messenger.

### Nachfassen

Ab sieben Tagen vor „Gültig bis“ ([einstellbar](einrichtung.md#ablaufende-angebote)) steht ein offenes Angebot auf der [Übersicht](einrichtung.md#die-übersicht) unter **Zu erledigen**, mehrere als ein Eintrag. **Nachfassen** am Angebot öffnet das Versandformular mit der Vorlage **Angebot nachfassen** ([ändern](rechnungen.md#per-e-mail-versenden)); das PDF und die angehakten [Anhänge](#anhänge) gehen noch einmal mit. Haben sendet nichts von selbst.

- Der Eintrag verschwindet, sobald du nachgefasst hast, der Kunde angenommen oder abgelehnt hat, eine Rechnung oder Auftragsbestätigung dazu besteht, eine [neue Revision](#neue-revision) das Angebot ersetzt oder es abgelaufen ist. **Erneut senden** zählt nicht als Nachfassen.
- Unter **Per E-Mail** steht der Versand als **Nachgefasst**. Nachfassen geht auch früher und mehrmals, aber nur, solange das Angebot offen ist.

## Antwort und Rechnung

Auf der Seite des Angebots hältst du die Antwort des Kunden fest:

| Status | Bedeutung | Darunter in der Liste |
| --- | --- | --- |
| Entwurf | noch nicht festgeschrieben | – |
| Offen | festgeschrieben, Gültigkeit läuft | wie viele Tage es noch gilt |
| Abgelaufen | keine Antwort und „Gültig bis“ ist vorbei | seit wie vielen Tagen |
| Angenommen | als angenommen markiert; die Rechnung steht an | noch nicht abgerechnet |
| Abgelehnt | als abgelehnt markiert | – |
| Abgerechnet | aus dem Angebot ist eine Rechnung entstanden | Nummer der Rechnung, sobald sie festgeschrieben ist |
| Ersetzt | eine [neue Revision](#neue-revision) ist festgeschrieben | Nummer der Revision |

Bei eingeschaltetem **Rechnungen schreiben** unter [Einstellungen › Bereiche](einrichtung.md#bereiche-ausblenden) legt **Rechnung erstellen** einen Rechnungsentwurf an und markiert das Angebot als angenommen. Der Entwurf übernimmt:

- Kunde, Ansprechpartner, Kopftext, Positionen, Leistungszeitraum, Umsatzsteuer, Währung, Preismodus, Rabatte, Lieferanschrift und Zahlungskonto,
- Bestell- und Lieferscheinnummer, als eigene Auftragsnummer die des Angebots, sonst die Angebotsnummer,
- Datum heute, [Zahlungsziel](rechnungen-zahlung.md#zahlungsziel-vom-kunden) und Skonto des Kunden wie bei einer neuen Rechnung, das E-Rechnungsformat des Kunden,
- den Hinweis „Gemäß unserem Angebot AN-2026-001 vom …“.

Vor dem Festschreiben passt du den Entwurf an, etwa die tatsächlich geleisteten Stunden. Jedes Angebot lässt sich nur einmal abrechnen; löschst du den Rechnungsentwurf, wieder. Gibt es schon eine [Rechnung zu einer Auftragsbestätigung](#rechnungen-zur-auftragsbestätigung) des Angebots, fehlen hier die Knöpfe für Rechnungen; du rechnest an der Bestätigung weiter ab. Ein abgelehntes Angebot rechnet Haben nicht ab; mit **Antwort zurücknehmen** setzt du es wieder auf offen.

Eigene Werkzeuge lesen Angebote und legen Entwürfe über die [REST-API](api.md#angebote) an; welche Rechte das Token dafür braucht, steht dort. Auch ein [KI-Assistent](ki-assistenten.md#entwürfe-für-rechnungen-und-angebote) kann mit eigenem Recht Entwürfe anlegen.

### In Abschlägen abrechnen

Bei größeren Aufträgen rechnest du das Angebot in Teilen ab ([Abschlags- und Schlussrechnung](rechnungen.md#abschlags--und-schlussrechnung)):

1. **Mit Zahlungsplan:** Die Übersicht **Zahlungsplan** am Angebot zeigt je Zahlung Plan, Rechnung und Status. **Abschlagsrechnung erstellen** legt zu einer Zahlung den Entwurf an, den Betrag anteilig je Steuersatz aus dem Auftrag; im Entwurf kannst du ihn ändern. Je Zahlung gibt es eine Abschlagsrechnung.
2. **Ohne Zahlungsplan:** **Abschlagsrechnung erstellen** legt einen Entwurf mit einer Position zu 0,00 € an; den Betrag trägst du ein. Sie hat den Steuersatz mit dem größten Nettoanteil am Auftrag. Enthält der Auftrag mehrere Sätze, teile den Betrag auf eine Position je Satz auf ([§ 14 Abs. 4 Satz 1 Nr. 7 und Abs. 5 Satz 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14.html)).
3. **Schlussrechnung erstellen** erscheint, sobald ein Abschlag festgeschrieben ist, und verschwindet wieder, wenn du den einzigen stornierst. Die Schlussrechnung übernimmt alle Positionen des Angebots und zieht die Abschläge **dieses** Angebots ab. Erst sie rechnet das Angebot ab.

Unter **Rechnungen zu diesem Angebot** stehen alle Abschläge und die Schlussrechnung mit Status, darunter wie viel schon abgerechnet ist.

## Importierte Angebote

Angebote aus dem [lokalen JSON-Import](belegimport.md) stehen unter **Verkauf › Angebote**. Öffne eine als **Importiert** gekennzeichnete Zeile für das Original-PDF. Bei offenen Angeboten erfassen **Annehmen** und **Ablehnen** die Kundenantwort für die Liste. Im Archiv steht der ursprüngliche Status.

**Auftragsbestätigung erstellen** steht bei offenen oder angenommenen Angeboten mit eindeutig übernehmbaren Positionen zur Verfügung. Wähle die beauftragten Optionen aus und ordne bei Bedarf einen Kunden zu. Angebote mit Alternativpositionen oder verknüpfter Rechnung sind von der Aktion ausgenommen. Haben schreibt die Bestätigung mit Bezug zur ursprünglichen Angebotsnummer fest und erfasst bei einem offenen Angebot die Annahme. Den [Rechnungsentwurf erstellst du an der Auftragsbestätigung](#rechnungen-zur-auftragsbestätigung).

Mit **Als Entwurf übernehmen** legst du ein neues Angebot auf Basis des Originals an. Es ersetzt die importierte Zeile in der Angebotsliste. Das Original bleibt im Archiv. Setze den Vorgang am Entwurf oder an der bereits erstellten Auftragsbestätigung fort. Sind die Positionen nicht eindeutig übernehmbar, beginnt der Entwurf ohne Positionen.

## Auftragsbestätigung und Lieferschein

In den Listen haben Auftragsbestätigungen und festgeschriebene Lieferscheine **PDF herunterladen**, **Drucken** und, wo der Browser es kann, [**Teilen**](rechnungen.md#teilen), Lieferschein-Entwürfe **Entwurf löschen** im Menü `⋯`.

Eine **festgeschriebene Auftragsbestätigung** hat eine eigene Nummer, ab Werk `AB-2026-001` ([Nummernformat](einrichtung.md#nummernformat)), und ein gespeichertes PDF. Sie bucht nichts und erzeugt keine Rechnung. Du legst sie an:

- **direkt** unter **Verkauf › Auftragsbestätigungen** mit Kunde, Belegdatum und Positionen wie im Rechnungseditor. Wähle Artikel aus dem Katalog oder gib sie von Hand ein. [Rabatte je Kunde](rechnungen-texte.md#rabatte-je-kunde) gelten auch hier. Bringt ein Artikel Kosten für [§ 35a EStG](rechnungen-umsatzsteuer.md#arbeits--maschinen--und-fahrtkosten--35a-estg) mit, erscheint die Auswahl an jeder Position. Die Bestellnummer des Kunden steht eingeklappt unter **Bestellung**.
- **aus einem angenommenen Angebot** mit **Bestätigung festschreiben** unter **Antwort des Kunden**: mit der Auswahl des Kunden, Preisen, Rabatten und Lieferanschrift, auf Wunsch mit Zahlungsplan; das Belegdatum liegt frühestens am Tag der Annahme. Zu einem Angebot kann es mehrere geben, auch über [einzelne Positionen und Teilmengen](#positionen-und-teilmengen-bestätigen).
- über die [REST-API](api.md#auftragsbestätigungen).

Außerdem gibt es bei einem angenommenen Angebot die **Auftragsbestätigung (PDF)** auf Abruf, mit den Positionen nach der Auswahl des Kunden, datiert auf den Tag der Annahme. Sie entsteht bei jedem Abruf neu, bucht nichts und nimmt Firma und Kunde aus dem aktuellen Stand ([Pflichtangaben](rechnungen.md#pflichtangaben-einer-gmbh-oder-ug)).

### Positionen und Teilmengen bestätigen

Bestellt der Kunde in mehreren Schritten, etwa erst 5 und später 15 von 20 Lizenzen, legst du je Bestellung eine Bestätigung an. Im Formular steht je angenommener Position die angebotene Menge, die schon bestätigte und **Diese Bestätigung**:

- Vorgeschlagen ist, was noch nicht bestätigt ist. Ist alles bestätigt, stehen dort wieder die Mengen des Angebots, für eine neue Fassung.
- Mit Menge 0 kommt eine Position nicht auf die Bestätigung. Ihre Überschrift geht auf die nächste Position desselben Abschnitts über, ihre Zwischensumme auf die vorige seit der letzten Zwischensumme, auch über eine Überschrift hinweg. Gibt es dort keine, entfallen sie.
- Der Einzelpreis bleibt, der Betrag folgt der Menge; ein prozentualer Rabatt auch.
- Mehr als angeboten geht, mit einem Hinweis.
- Eine Position mit festem Rabattbetrag lässt sich nur mit der ganzen Menge bestätigen, ein Angebot mit festem Gesamtrabatt nur mit allen Positionen und Mengen.
- Die Bestellnummer unter **Bestellung** ist mit der des Angebots vorbelegt; je Bestätigung änderst du sie.

Lieferschein und Rechnung zur Bestätigung rechnen mit ihren Mengen.

Eine festgeschriebene Bestätigung lässt sich nicht ändern. Ersetzt eine neue eine frühere, etwa 8 statt 5 Lizenzen, rechne nur die neue ab: Haben erkennt das nicht, solange beide zusammen im Angebot bleiben.

### Lieferscheine

Lieferscheine legst du an einer festgeschriebenen Auftragsbestätigung an, beliebig viele, etwa für Teillieferungen, an einer festgeschriebenen Rechnung oder ohne beides (unten). Entwürfe legt auch eine Integration über die [REST-API](api.md#lieferscheine) an; die zu einer Rechnung schreibt sie mit eigenem Recht auch [fest](api.md#lieferschein-zur-rechnung):

- **Entwurf:** Er übernimmt die Positionen mit der noch offenen Menge und als Fußtext den [Standard-Textbaustein](rechnungen-texte.md#standard-je-belegart). Überschriften und Textzeilen der Bestätigung kommen mit; du siehst sie in der Vorschau und änderst sie hier nicht. Datum, Lieferdatum, Lieferanschrift (ab Werk die der Bestätigung), Mengen, je Position mit **Beschreibung ergänzen** etwa Seriennummern und den Fußtext änderst du bis zum Festschreiben; eine Position mit Menge 0 steht nicht darauf. Mehr als offen geht, mit einem Hinweis.
- **Entwurf speichern** und **Festschreiben** stehen im Seitenkopf, am Handy in der Leiste unten, **Entwurf löschen** im Menü **⋯** daneben. **Vorschau** zeigt den Lieferschein, wie du ihn gerade eingibst, angeheftet oder als Überblendung wie bei der [Rechnung](rechnungen.md#vorschau), ohne Gestaltung. **Entwurf speichern** geht erst mit Änderungen. Bei [ungespeicherten Änderungen](rechnungen.md#ungespeicherte-änderungen) fragt Haben vor dem Verlassen nach.
- **Festschreiben** gibt die nächste Nummer, ab Werk `LS-2026-001` ([Nummernformat](einrichtung.md#nummernformat)), und speichert das PDF.
- **Stornieren** hebt die Lieferung auf: Der Lieferschein bleibt mit seinem PDF erhalten, ist als storniert erkennbar und zählt nicht mehr als geliefert. **Korrigieren** legt einen neuen Lieferschein mit denselben Mengen an, den du vor dem Festschreiben änderst; festgeschrieben verweist er auf den alten und zählt statt seiner. Wird eine Korrektur storniert, bleibt auch der ersetzte Lieferschein unwirksam; die Mengen sind offen und für eine neue Lieferung legst du einen neuen Lieferschein an.
- Als **geliefert** zählt nur, was auf festgeschriebenen Lieferscheinen steht, die weder storniert noch ersetzt sind. Ist zu einem Angebot ein solcher Lieferschein festgeschrieben, lässt sich „angenommen“ nicht mehr zurücknehmen.
- **Lieferstand:** Die Bestätigung zeigt je Position die bestätigte, gelieferte und offene Menge. Im Seitenkopf und in der Liste steht **Nicht geliefert**, **Teilgeliefert** oder, sobald an keiner Position mehr etwas offen ist, **Geliefert**.

**Ohne Auftragsbestätigung**, etwa für ein Leih- oder Vorführgerät, legst du einen Lieferschein mit **Neuer Lieferschein** unter **Verkauf › Lieferscheine** an. Er geht an einen **Kunden aus den Kontakten**, mit seiner Lieferanschrift, oder an einen **Empfänger ohne Kontakt**, den du nur für diesen Lieferschein eintippst. Bei einem Kunden gilt die Sprache aus dem Kontakt, für einen Empfänger ohne Kontakt ist der Lieferschein auf Deutsch.

- Die Positionen trägst du frei ein oder wählst einen Artikel, jede mit einer Menge über 0.
- Wie in der Rechnung verschiebst du sie am Griff vorn, auch mit der Tastatur, und gliederst sie mit **Überschrift** und **Textzeile**.
- Eine Rückgabe vermerkst du in der Beschreibung der Position oder im Fußtext.

Nummer, Vorschau, Entwurf löschen, Festschreiben, Stornieren und Korrigieren sind beim Lieferschein ohne Auftragsbestätigung wie oben, nur zählt keine Menge als geliefert. Enthält das Nummernformat der Lieferscheine `{KUNDENNR}`, geht er nur an einen Kunden aus den Kontakten: Ohne Kundennummer bekäme er keine Nummer.

**Aus einer Rechnung** legt **Lieferschein anlegen** im Abschnitt **Lieferscheine** der festgeschriebenen Rechnung einen solchen Entwurf an, mit ihren Positionen ohne Preise und ihrer Gliederung, ihrem Kunden und ihrer Lieferanschrift; Lieferdatum ist das Leistungsdatum der Rechnung.

- Die Positionen änderst du wie beim Lieferschein ohne Bestätigung, auch hier zählt keine Menge als geliefert.
- Liegt das Lieferdatum in einem anderen Monat als die Leistung auf der Rechnung, weist Haben am Feld und vor dem Festschreiben darauf hin, sperrt aber nicht. Die Rechnung muss den Zeitpunkt der Lieferung nennen, der Kalendermonat genügt ([§ 14 Abs. 4 Satz 1 Nr. 6 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14.html), [§ 31 Abs. 4 UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__31.html)). Der Hinweis entfällt bei einer Anzahlung und bei einer übernommenen Rechnung ohne Leistungszeitraum.
- Ist das Datum auf der Rechnung falsch, stornierst du sie und schreibst eine neue. **Ersatzrechnung erstellen** passt dafür nicht, sie behält den [Leistungszeitraum](rechnungen-korrigieren.md#rechnung-für-dieselbe-leistung-austauschen). Für Schlussrechnungen gelten [eigene Regeln](rechnungen.md#abschlags--und-schlussrechnung).
- Zu einer Rechnung kann es mehrere geben; die Karte zeigt sie alle mit Status, Storno und Ersatz.

Alle Lieferscheine stehen unter **Verkauf › Lieferscheine**: Entwürfe zuerst, dann die festgeschriebenen, die neuesten zuerst, jeder mit Kunde, Lieferdatum, Bezug (Auftragsbestätigung oder Rechnung) und Status. Die Suche nimmt Nummer, Kunde oder Nummer des Bezugs.

Das PDF zeigt Positionen mit Menge und Text, ohne Preise, mit Bezug auf die Auftragsbestätigung oder Rechnung, Bestell- und Auftragsnummer (beim Lieferschein ohne Bezug entfallen diese drei), der [Lieferanschrift](rechnungen.md#lieferanschrift) und einem Feld für die Empfangsbestätigung; eine Korrektur nennt dort zusätzlich den ersetzten Lieferschein. Lieferscheine buchen nichts. An eine Rechnung an denselben Kunden hängst du sein PDF im Entwurf mit [Lieferschein anhängen](rechnungen.md#zusätzliche-anhänge).

#### Rechnung aus Lieferscheinen

**Rechnung aus Lieferscheinen** unter **Verkauf › Lieferscheine** fasst mehrere Lieferscheine eines Kunden in einer Rechnung zusammen, etwa alle eines Monats, auch zu verschiedenen Auftragsbestätigungen oder ohne:

1. Wähle den **Kunden** und hake die Lieferscheine an, höchstens 50. An einem Lieferschein öffnet **Rechnung erstellen** denselben Dialog, mit ihm als Auswahl.
2. **Rechnungsentwurf anlegen** übernimmt Mengen und Texte aus den Lieferscheinen und Preis, Rabatt und Steuersatz aus der Auftragsbestätigung. Ohne Bestätigung kommen Preis, Steuersatz und Kundenrabatt aus dem Artikel mit derselben Nummer und Einheit. Passt keiner eindeutig oder lautet die Rechnung nicht auf Euro, stehen 0,00 € und, bei regulärer Umsatzsteuer, 19 % da; prüfe beides.
3. Prüfe den Entwurf und schreib ihn fest. Zahlungskonto und Ansprechpartner kommen aus dem Angebot, wenn sie für alle gewählten Lieferscheine gelten, sonst vom Kunden. Der Leistungszeitraum reicht vom ersten bis zum letzten Lieferdatum.

- **Auf der Rechnung** steht unter jeder Position ihr Lieferschein mit Nummer und Lieferdatum, im PDF und in der E-Rechnung (Beschreibung der Position, BT-154). Das Feld [Lieferscheinnummer](rechnungen.md#bestellnummer-auftrag-und-lieferschein) nimmt nur eine Nummer auf und bleibt bei mehreren leer; Bestell- und Auftragsnummer stehen nur da, wenn sie für alle gelten.
- **Zur Wahl** stehen festgeschriebene Lieferscheine an Kunden aus den Kontakten, die weder storniert noch ersetzt sind und noch auf keiner Rechnung stehen, auch auf keinem Entwurf. Einer aus einer Rechnung gehört schon zu ihr. Er fehlt auch, wenn die Menge schon über die Auftragsbestätigung berechnet oder das Angebot am Angebot abgerechnet ist (Rechnung aus dem Angebot, Abschlag oder Schlussrechnung).
- **Einmal abgerechnet** lässt sich ein Lieferschein weder noch einmal berechnen noch stornieren oder korrigieren. Er ist wieder frei, wenn du den Entwurf löschst, alle seine Positionen herausnimmst (passe dann auch Fußtext und Leistungszeitraum an) oder die Rechnung stornierst.
- **Lieferschein falsch, Rechnung schon festgeschrieben:** Storniere die Rechnung, korrigiere den Lieferschein und rechne den neuen ab. **Ersatzrechnung erstellen** geht dann nicht, weil der alte Lieferschein nicht mehr gilt. Es geht auch nicht, wenn du die Lieferung nach dem Storno schon über die Auftragsbestätigung neu berechnet hast. Einen offenen Rest rechnest du an der Auftragsbestätigung ab. Wann sich eine Rechnung zur Auftragsbestätigung nicht mehr ersetzen lässt, steht [dort](#ersatzrechnung-zur-auftragsbestätigung).
- Nennt eine Rechnung an denselben Kunden die Nummer nur im Feld Lieferscheinnummer, von Hand oder über die API, fehlt der Lieferschein in der Auswahl; stornieren und korrigieren lässt er sich weiter. Ob eine dort eingetragene Nummer stimmt oder schon abgerechnet ist, prüft Haben nicht.
- Bei festem Gesamtrabatt, oder wenn ein Lieferschein eine Position mit festem Rabattbetrag nicht mit der ganzen Menge enthält, geht es nur [an der Bestätigung](#rechnungen-zur-auftragsbestätigung).
- Die Lieferscheine selbst bleiben unverändert.

**Getrennt abrechnen** musst du Lieferscheine

- deren Bestätigungen sich in Währung, Preisart, Umsatzsteuer, Art der Leistung an [Privatkunden in anderen EU-Ländern](rechnungen-umsatzsteuer.md#privatkunden-in-anderen-eu-ländern), Sprache oder Gesamtrabatt unterscheiden;
- ohne Bestätigung neben einer mit Gesamtrabatt oder mit einer anderen Umsatzsteuer, als eine neue Rechnung an den Kunden [vorschlägt](rechnungen-umsatzsteuer.md#umsatzsteuer-vom-kunden);
- mit verschiedenen [Markenprofilen](beleggestaltung.md#markenprofile);
- bei [Soll-Versteuerung](umsatzsteuer.md#leistungstag-bei-soll-versteuerung) aus verschiedenen [Voranmeldungszeiträumen](umsatzsteuer.md#voranmeldungszeitraum), ohne Voranmeldung aus verschiedenen Jahren: Die Steuer entsteht mit Ablauf des Zeitraums, in dem du lieferst ([§ 13 Abs. 1 Nr. 1 Buchst. a UStG](https://www.gesetze-im-internet.de/ustg_1980/__13.html)). Als Kleinunternehmer entfällt das;
- aus einem Jahr als Kleinunternehmer und einem mit Regelbesteuerung.

Überschneiden sich zwei Bestätigungen als [Fassungen derselben Bestellung](#rechnungen-zur-auftragsbestätigung), rechnest du nur eine davon ab.

### Rechnungen zur Auftragsbestätigung

Unter **Rechnungen** an der festgeschriebenen Auftragsbestätigung legt **Rechnung erstellen** einen Rechnungsentwurf über alles an, was noch auf keiner Rechnung steht; **Nur Geliefertes berechnen** im Menü daneben nimmt je Position nur, was festgeschriebene Lieferscheine geliefert haben. Eine Integration legt solche Entwürfe über die [REST-API](api.md#rechnung-zur-auftragsbestätigung) an.

- Der Entwurf übernimmt Kunde, Positionen mit Einzelpreis, Rabatt und Steuersatz, Gesamtrabatt, Umsatzsteuer, Leistungszeitraum, Lieferanschrift, Währung (eine Rechnung in Fremdwährung ohne Skonto) und Bestellnummer der Bestätigung, als eigene Auftragsnummer die der Bestätigung oder, wenn sie keine hat, ihre Nummer, und den Hinweis „Gemäß unserer Auftragsbestätigung AB-2026-001 vom …“. [Zahlungsziel](rechnungen-zahlung.md#zahlungsziel-vom-kunden) und Skonto kommen vom Kunden, sonst aus den Firmendaten. Mit Überschrift und Zwischensumme einer Position, die nicht auf den Entwurf kommt, verfährt Haben wie bei [Teilmengen](#positionen-und-teilmengen-bestätigen). Die Mengen änderst du im Entwurf.
- Bei **Nur Geliefertes berechnen** ist der Leistungszeitraum das erste bis letzte Lieferdatum der Lieferungen, die noch auf keiner Rechnung stehen. Bei [Soll-Versteuerung](umsatzsteuer.md#leistungstag-bei-soll-versteuerung) zählt die ganze Rechnung im Monat des letzten Tags: Reichen die Lieferungen über mehrere Monate, kürze im Entwurf Mengen und Zeitraum auf einen Monat und wähle die Funktion für den Rest noch einmal.
- Prüfe den Zeitraum im Entwurf, wenn eine andere Rechnung storniert oder über eine Menge korrigiert ist oder vor ihrem Lieferschein entstand: Welche Lieferung zu welcher Rechnung gehört, schließt Haben aus Datum, Menge und Reihenfolge.
- Als **berechnet** zählt je Position, was auf Rechnungen zur Bestätigung oder [aus ihren Lieferscheinen](#rechnung-aus-lieferscheinen) steht, auch auf Entwürfen; stornierte zählen nicht, ihre Ersatzrechnung wieder. Mehr als bestätigt geht, mit einem Hinweis an der Bestätigung und im Entwurf unter der Position.
- <a id="ersatzrechnung-zur-auftragsbestätigung"></a>Nach dem Storno einer Rechnung zur Bestätigung rechnest du ihre Leistung entweder hier neu ab oder mit **Ersatzrechnung erstellen**. Ist sie über die Bestätigung schon neu berechnet, auch nur zum Teil oder im Entwurf, lehnt Haben den Ersatz ab und nennt die Rechnung. Neben einer Rechnung aus einem Lieferschein geht der Ersatz nur, wenn dieselbe Lieferung damit nicht doppelt berechnet ist.
- Als Neuberechnung gilt jede Rechnung zur Bestätigung, die du nach dem Storno über dieselbe Position anlegst. Willst du nur den Rest berechnen, schreibe deshalb zuerst die Ersatzrechnung fest. Ausgenommen ist eine Rechnung über einen anderen Leistungszeitraum, etwa den nächsten Monat: Beide Rechnungen nennen ihren, sie überschneiden sich nicht, und für den neuen gab es nie einen Lieferschein, auch keinen inzwischen ersetzten oder stornierten.
- Steht nach dem Storno eine neue Rechnung oder ein älterer Entwurf zur Bestätigung da, auch erst danach festgeschrieben, darf mit dem Ersatz zusammen höchstens die bestätigte Menge berechnet sein, oder die gelieferte, wenn sie höher ist.
- Eine festgeschriebene [Rechnungskorrektur](rechnungen-korrigieren.md#storno-und-rechnungskorrektur) mindert das Berechnete um die Menge ihrer übernommenen Position, wenn diese je Einheit denselben Betrag nach Positions- und Gesamtrabatt zurücknimmt, den die Rechnung berechnet hat. Jeder andere Betrag ist eine Preiskorrektur und nimmt keine Menge zurück. Nimmst du eine Position zurück und legst sie in derselben Korrektur mit gleicher Bezeichnung und Einheit neu an, zählt nur die nicht neu berechnete Menge als zurückgenommen. Korrigierst du eine Teilmenge, passe auch einen festen Rabattbetrag an. Korrekturen, die mit einer älteren Version von Haben angelegt wurden, zählen nicht.
- Beim Anlegen nimmt Haben eine Position mit festem Rabattbetrag nur mit der ganzen Menge, eine Bestätigung mit festem Gesamtrabatt nur auf einmal über alles. Änderst du danach im Entwurf die Menge, passe den Rabatt mit an.
- Ist das Angebot der Bestätigung schon am Angebot abgerechnet (Rechnung aus dem Angebot, Abschlag oder Schlussrechnung), fehlt der Knopf, und die Karte nennt den Grund. Umgekehrt fehlen am Angebot die Knöpfe zur Rechnung, sobald es eine Rechnung zur Bestätigung oder aus ihren Lieferscheinen gibt. Beim Festschreiben prüft Haben das noch einmal, auch für eine Ersatzrechnung nach Storno und einen Abschlag von Hand: Ist das Angebot auf dem anderen Weg schon festgeschrieben abgerechnet, lässt sich die Rechnung nicht festschreiben.
- Mehrere Bestätigungen zu einem Angebot rechnest du einzeln ab, solange die schon abgerechneten, auch als Entwurf, zusammen mit der nächsten an keiner Position mehr umfassen als das Angebot, wie bei [Teilaufträgen](#positionen-und-teilmengen-bestätigen). Je Position zählt die bestätigte Menge, die berechnete, wenn sie höher ist; eine Alternative zählt wie ihre Hauptposition. Was darüber hinausginge, gilt als neue Fassung derselben Bestellung: An den überschneidenden Bestätigungen fehlt der Knopf, und die Karte nennt die Bestätigung, an der du weiter abrechnest. Nach dem Storno ihrer Rechnungen geht es über eine andere. Eine ältere Bestätigung, die sich wegen gleichlautender Positionen nicht eindeutig zuordnen lässt, gilt als überschneidend.

## Aufbewahrung

Angebote sind Handelsbriefe (§ 257 HGB, § 147 AO) und werden sechs Jahre aufbewahrt.

- Nach dem Festschreiben sind sie unveränderlich und samt Positionen, Anhängen und PDF [versiegelt](buchhaltung.md#manipulationserkennung-hash-kette-und-siegel); nur Antwort des Kunden, Auswahl und Rechnungsbezug ändern sich noch, mit Änderungsprotokoll.
- Im [Jahresarchiv](exporte.md#jahresexport) liegen sie unter `angebote/`, mit `angebote.csv` und den Anhängen.
- Festgeschriebene Auftragsbestätigungen und Lieferscheine lassen sich weder ändern noch löschen; einen Lieferschein stornierst oder korrigierst du wie oben, das Original bleibt.
