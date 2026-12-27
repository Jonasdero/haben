---
title: "Kontakte: Kunden und Lieferanten"
description: >-
  Ein Verzeichnis für Kunden und Lieferanten in Haben: Felder, Ansprechpartner, Notizen, Unterlagen, Lieferanschriften,
  USt-IdNr. beim BZSt bestätigen, Rechnungen und Belege am Kontakt, SEPA-Lastschriftmandate.
---

# Kontakte

Kontakte erreichst du in der Navigation unter **Verkauf › Kontakte**. Es gibt ein gemeinsames Verzeichnis für Kunden und Lieferanten: Eine Firma, bei der du einkaufst und der du auch Rechnungen schreibst, steht nur einmal drin. **Alle**, **Kunden** und **Lieferanten** über der Liste filtern nach Rolle. Das Suchfeld filtert nach Name, Kunden- und Lieferantennummer, E-Mail, Telefon, PLZ und Ort. **Archivierte zeigen** blendet archivierte Kontakte ein, **Alle Tags** filtert nach [Tags](#tags). Die Adresse behält Suche, Rolle, Tags und Archivwahl. Kontakte findest du auch von jeder Seite aus mit der [Schnellsuche](suche.md).

| Feld | Hinweis |
| --- | --- |
| Name oder Firma | Pflicht |
| Rolle | **Kunde**, **Lieferant** oder beides; mindestens eine. Kunden stehen bei Rechnungen, Angeboten, Serienrechnungen und Textbausteinen zur Auswahl, Lieferanten bei den [Belegen](belege.md) und Dauerbelegen. |
| Sammelkontakt | Nur für Kunden: ein Kontakt für viele Privatkunden, etwa „Webshop-Kunden“. Rechnungen eines Webshops an Käufer ohne USt-IdNr. lassen sich ihm zuordnen, ohne für jede Person einen Kontakt anzulegen ([Sammelkontakt für Privatkunden](rechnungen.md#sammelkontakt-für-privatkunden)). Wer die Rolle Kunde abwählt, verliert das Kennzeichen. |
| Tags | Zum Ordnen und Filtern, siehe [Tags](#tags). |
| Lieferantennummer | Frei, z. B. deine Kundennummer beim Lieferanten. Die Nummer, unter der ein Kunde dich führt, gehört in **Unsere Lieferantennummer bei diesem Kunden**. |
| Kundennummer | Erscheint auf der Rechnung und in der E-Rechnung. Mit einem Format unter **Einstellungen › Rechnungen › Kundennummern** vergibt Haben sie beim Anlegen selbst, wenn du das Feld leer lässt (siehe unten). |
| DATEV-Debitor, DATEV-Kreditor | Personenkonten für die Steuerberatung, eigene Felder neben Kunden- und Lieferantennummer: beim Kunden der Debitor, beim Lieferanten der Kreditor. Fünfstellig wie bei DATEV: Debitoren 10000 bis 69999, Kreditoren 70000 bis 99999 ([DATEV-Kontenrahmen SKR 03](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11174%20SKR03%20BilrUg.pdf) und [SKR 04](https://www.datev.de/content/dam/markenassets/themen-und-produktgruppen/zielgruppen/mandant/unternehmer/branche/bau/11175%20SKR04%20BilrUg.pdf)). Jede Nummer gehört genau einem Kontakt ([Nummer vergeben](#datev-nummer-vergeben)). Mit [Personenkonten im DATEV-Export](exporte.md#personenkonten) ist sie ab dem ersten Export fest; leer vergibt sie der Export. Die Nummer, die der [Sammelkreditor](exporte.md#personenkonten) des Exports ist oder war, nimmt das Feld nicht an. |
| E-Mail | Je Zeile eine Adresse mit Zweck: **Allgemein**, **Angebote**, **Buchhaltung**, **Mahnungen** oder **E-Rechnung**. Der Versand nimmt die spezifischste Stufe mit Adressen, die allgemeineren bekommen dann keine Kopie: Rechnung an E-Rechnung, sonst Buchhaltung, sonst Allgemein; Mahnung an Mahnungen, sonst Buchhaltung, sonst Allgemein; Angebot an den Ansprechpartner am Beleg, sonst Angebote, sonst Allgemein. Steht auf dem Beleg eine Adresse, die der Kontakt nicht mehr führt, geht sie mit; führt er sie, hat aber keine Stufe mit Adressen, geht sie bei Rechnung und Mahnung mit, bei einem Angebot nie. Für die E-Rechnung gilt die erste E-Rechnungs-Adresse als elektronische Adresse des Käufers (BT-49), ohne eine solche die erste Adresse; die Buchhaltung als Kontakt-E-Mail (BT-58), sonst Allgemein. |
| Telefon | Je Zeile eine Nummer mit Zweck **Arbeit**, **Mobil**, **Privat** oder **Fax**, frei mit Ziffern, Leerzeichen und `+ ( ) / - .`, z. B. `+49 941 123456`. Die erste Nummer steht in der Kontaktliste unter der E-Mail und lässt sich suchen, aber nicht auf Rechnungen; für eine Person bei der Firma gibt es die [Ansprechpartner](#ansprechpartner). |
| Webseite | Je Zeile eine Adresse ohne Leerzeichen, z. B. `www.kunde.de`. Ohne Zweck. |
| Adresszusatz | Optional, etwa c/o oder Gebäude; die Abteilung einer Person trägst du am [Ansprechpartner](#ansprechpartner) ein. Steht im PDF als eigene Zeile vor der Straße und in der E-Rechnung. Hätte die Anschrift damit mehr als sechs Zeilen, steht er im PDF hinter der Straße, etwa `Hafenweg 3 // Hinterhaus`; ein c/o behält seine Zeile. |
| Straße und Hausnummer, PLZ, Ort | Für das Festschreiben vollständig nötig. Eine deutsche PLZ hat fünf Ziffern, im Ausland ist sie frei, etwa `SW1A 1AA`. Nach einer deutschen PLZ schlägt das Ortsfeld die Orte dazu vor (siehe unten). |
| Land | Auswahl mit Suche nach dem Namen oder dem Code aus zwei Buchstaben (ISO 3166-1), Vorgabe Deutschland. Andere Länder erscheinen ausgeschrieben in der Anschrift. |
| USt-IdNr. | Form `DE123456789`, steht dann auf der Rechnung. Leerzeichen, Punkte und Bindestriche nimmt Haben beim Tippen heraus, vor neun Ziffern allein setzt es `DE`. Beim Speichern prüft Haben den Aufbau: eine deutsche hat neun Ziffern nach `DE`, die erste keine 0, die letzte ist die Prüfziffer ([Konstruktionsregeln der UID](https://www.bmf.gv.at/dam/jcr:d6794f8f-d321-43df-9840-1a841f9bf5dc/BMF_UID_Konstruktionsregeln_Stand_November%202020.pdf), DE; beides prüfen das Formular und der [CSV-Import](csv-import.md#kontakte), nicht die [REST-API](api.md)), eine aus einem anderen EU-Mitgliedstaat den Aufbau laut BZSt (Nordirland `XI` zählt zu den Mitgliedstaaten); Nummern von Ländern außerhalb der Tabelle nimmt Haben ungeprüft. Eine gespeicherte, die nicht passt, hält das Speichern anderer Felder nicht auf; erst wer die Nummer ändert, braucht eine passende. Gibt es sie schon bei einem anderen Kontakt, weist Haben mit Link darauf hin; gespeichert wird trotzdem. Die Nummer eines anderen EU-Mitgliedstaats oder Nordirlands (`XI`) [bestätigt das BZSt](#ust-idnr-beim-bzst-bestätigen). |
| IBAN | Hilft beim Bankabgleich. Wird beim ersten zugeordneten Zahlungseingang automatisch gemerkt, wenn das Feld leer ist. Deutsche IBANen stehen beim Tippen gleich in Vierergruppen (`DE00 XXXX XXXX …`), und das Feld nimmt nach dem Ländercode nur Ziffern und nicht mehr als die zweiundzwanzig Zeichen einer deutschen IBAN an; beim Speichern prüft Haben Form und Prüfziffer (ISO 13616) wie beim Überweisen. Eine gespeicherte IBAN, die nicht passt, hält das Speichern anderer Felder nicht auf. |
| Leitweg-ID | Nur bei Rechnungen an Behörden und andere öffentliche Auftraggeber nötig. Steht auf der Rechnung und in der E-Rechnung. |
| Unsere Lieferantennummer bei diesem Kunden | Die Nummer, unter der dich der Kunde als Lieferanten führt; größere Kunden ordnen Rechnungen damit zu. Steht im Kopf der Rechnung als „Lieferantennummer“ und in der E-Rechnung. |
| Standardformat für Rechnungen | ZUGFeRD, XRechnung (CII), XRechnung (UBL) oder „wie in den Einstellungen“. |
| Sprache von Rechnungen und Angeboten | Deutsch oder Englisch, siehe [Rechnungen auf Englisch](rechnungen.md#rechnungen-auf-englisch). |
| Anrede | Freitext, etwa „Sehr geehrte Frau Muster“, praktisch bei Einzelunternehmen ohne eigenen [Ansprechpartner](#ansprechpartner). Der [Platzhalter](rechnungen-texte.md#platzhalter) `{anrede}` setzt sie ein, wenn am Beleg keine Person gewählt ist. Sonst steht sie weder im PDF noch in der E-Rechnung. |
| Zahlungsziel in Tagen | Ganze Tage von 0 bis 120, leer gilt das Ziel aus den Einstellungen. Neue Rechnungen und neue wiederkehrende Rechnungen an diesen Kunden beginnen damit (siehe [Zahlungsziel vom Kunden](rechnungen-zahlung.md#zahlungsziel-vom-kunden)). |
| Skonto | „wie in den Einstellungen“ oder „eigenes für diesen Kunden“ mit bis zu drei Stufen; ohne Stufe bekommt der Kunde kein Skonto (siehe [Skonto](rechnungen-zahlung.md#skonto)). |
| Umsatzsteuer | „wie in den Einstellungen“ oder eine Behandlung wie im [Editor](rechnungen-umsatzsteuer.md#umsatzsteuer-auf-der-rechnung), etwa „Bauleistung, Kunde schuldet die Steuer“ für einen Bauträger; bei „Steuerfreie Leistung“ dazu die Befreiungsvorschrift. „Schadensersatz oder Mahnkosten“ betrifft einen einzelnen Vorgang und steht hier gesperrt, den Grund bei „Steuerfrei mit Vorsteuerabzug“ wählst du im Beleg. Neue Rechnungen, Angebote und wiederkehrende Rechnungen an diesen Kunden beginnen damit (siehe [Umsatzsteuer vom Kunden](rechnungen-umsatzsteuer.md#umsatzsteuer-vom-kunden)). |
| Bevorzugtes Zahlungskonto | Nur mit weiteren Zahlungskonten: dein Konto, das neue Rechnungen und Angebote an diesen Kunden vorschlagen, im Beleg änderbar (siehe [Zahlungskonto](rechnungen-zahlung.md#zahlungskonto)). |
| Markenprofil | Nur mit mehreren Markenprofilen: das Profil, das neue Rechnungen, Angebote und Serienrechnungen an diesen Kunden vorschlagen, im Beleg änderbar (siehe [Markenprofile](beleggestaltung.md#markenprofile)). |

Je Art sind höchstens fünf Einträge möglich, bei E-Mails also insgesamt fünf Adressen.

**Ort zur PLZ vorgeschlagen.** Nach einer vollständigen deutschen PLZ listet das Ortsfeld die Orte dazu auf; gewählt wird per Maus oder Tastatur. Der Vorschlag liest nur eine Liste, die mit Haben kommt, und fragt nichts nach außen; ein getippter Ort bleibt stehen, auch wenn die Liste ihn nicht kennt. Die Liste ist nicht vollständig.

Sie beruht auf dem Postal-Codes-Export von [GeoNames](https://www.geonames.org/) ([DE.zip](https://download.geonames.org/export/zip/)) unter [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Haben hat ihn bearbeitet: Firmen und Behörden mit eigener PLZ sind herausgefiltert, die Schreibweise ist vereinheitlicht. Sie kommt mit jedem Release neu aus GeoNames ([Veröffentlichen](entwicklung.md#veröffentlichen)); Datenstand und SHA-256 der Quelle stehen in `scripts/plz-orte/quelle.json`.

**Weitere Angaben.** Das Seltene steht im Formular eingeklappt unter **Weitere Angaben**: DATEV-Debitor und -Kreditor, Stundensatz, Leitweg-ID, Unsere Lieferantennummer bei diesem Kunden, Umsatzsteuer, Standardformat, Zahlungsziel, Skonto, mit weiteren Zahlungskonten das bevorzugte Zahlungskonto, mit mehreren Markenprofilen das Markenprofil und bei Lieferanten der [Vermerk zur E-Rechnung](belege.md#rechnungen-ohne-e-rechnung-ab-2027). Die Überschrift nennt, was dort gesetzt ist. Die Umsatzsteuer steht nur auf der Seite des Kontakts, nicht in den Dialogen „Neuen Kunden anlegen“ und „Kontakt bearbeiten“ eines Belegs; dort bleibt sie, wie sie ist. Verlässt du das Formular mit ungespeicherten Änderungen, [fragt Haben nach](rechnungen.md#ungespeicherte-änderungen).

**Kundennummern automatisch.** Unter **Einstellungen › Rechnungen › Kundennummern** trägst du ein Format wie `K-{NNNN}` und die nächste laufende Nummer ein. Legst du dann einen Kontakt ohne Kundennummer an, vergibt Haben die nächste (`K-0001`, `K-0002` …); das Formular zeigt sie vorab an. Welche Platzhalter gehen, steht unter [Kundennummern](einrichtung.md#kundennummern). Eine eingetragene Nummer bleibt, wie sie ist; einem reinen Lieferanten vergibt Haben keine. Leeres Format schaltet die automatische Vergabe ab.

<a id="datev-nummer-vergeben"></a>**DATEV-Nummer vergeben.** Hat der Kontakt noch keine Nummer, nennt das leere Feld **DATEV-Debitor** bzw. **DATEV-Kreditor** die Nummer, die auch der [Export](exporte.md#personenkonten) nähme: die nächste freie oder, mit dem dort beschriebenen Schalter, die Kunden- bzw. Lieferantennummer. **Nummer vergeben** trägt sie ein, vergeben ist sie mit dem Speichern: Hat sie bis dahin ein anderer Kontakt, nimmt Haben die nächste freie. Trägst du selbst eine Nummer ein, die schon ein Kontakt hat, nennt ihn die Meldung am Feld mit Link. Wählst du eine Rolle ab, verschwindet ihr Feld, die gespeicherte Nummer bleibt.

Ist der Bereich **Artikel** eingeblendet, zeigt die Karte **Artikel mit Rabatt** die [Rabatte dieses Kunden](rechnungen-texte.md#rabatte-je-kunde). Ein Klick auf den Artikel öffnet ihn zum Bearbeiten.

## Tags

Tags ordnen deine Kontakte nach dem, was dir wichtig ist, etwa „Stammkunde“, „Agentur“ oder „Messe 2026“. Sie wirken nur in Haben: Auf Rechnungen, in der E-Rechnung und in der Buchhaltung kommen sie nicht vor.

- **Vergeben:** Im Feld **Tags** des Kontakts einen Namen tippen und einen vorhandenen Tag wählen oder mit Enter einen neuen anlegen. Ein Tag hat höchstens 40 Zeichen und kein Komma. „hamburg“ und „Hamburg“ sind derselbe Tag. Das × an einem Tag oder die Rücktaste im leeren Feld nimmt ihn wieder ab.
- **Filtern:** **Alle Tags** über der Liste bietet die Tags, die Kontakte tragen. Mit mehreren gewählten zeigt die Liste jeden Kontakt, der einen davon trägt.
- **Verwalten:** Unter **Einstellungen › Stammdaten › Tags** benennst du Tags um, führst zwei zusammen, die dasselbe meinen, oder löschst einen. Die Rückfrage nennt, wie vielen Kontakten er zugeordnet ist.
- **Mitbringen:** Beim Umzug aus [sevDesk](sevdesk.md#tags-kontaktfelder-und-verlauf) und [FastBill](fastbill.md#kunden) kommen die Tags der Kontakte mit, im [CSV-Import](csv-import.md#kontakte) aus der Spalte „Tags“.

Tags gehören nicht zu den Versionen des Kontakts (siehe Versionen unter [Lieferanschriften](#lieferanschriften)): Eine alte Version zeigt nicht, welche Tags damals galten. Speicherst du nur geänderte Tags, entsteht trotzdem eine neue Version, die sich nicht von der vorigen unterscheidet. Jede Änderung an Tags steht im Änderungsprotokoll. Beim [Umzug in eine neue Instanz](einrichtung-echtbetrieb.md) gehen sie mit, ein Tag ohne Kontakt nicht. Im [Jahresarchiv](exporte.md#jahresexport) stehen sie in `stammdaten/kontakte.csv`, über die [REST-API](api.md#tags-am-kontakt) liest und setzt ein Programm sie mit.

## Die Liste sortieren

Die Liste steht nach Name; ein Klick auf einen Spaltenkopf sortiert nach ihm, ein zweiter dreht die Richtung.

## Ansprechpartner

Auf der Detailseite eines Kontakts steht die Karte **Ansprechpartner**: eine oder mehrere Personen mit Name, Anrede, E-Mail, Telefon, Funktion (etwa „Einkaufsleitung“) und Abteilung (etwa „Einkauf“). Im Entwurf von Rechnung und Angebot und in der Vorlage einer [wiederkehrenden Rechnung](rechnungen.md#wiederkehrende-rechnungen) wählst du unter **Kunde** den **Ansprechpartner**; das Feld erscheint nur, wenn der Kunde Personen hat. Gleich ausgewählt ist der Standard, ohne Standard der einzige aktive Ansprechpartner; mit **Keiner** wählst du ihn ab.

- **Anrede:** Freitext, etwa „Sehr geehrte Frau Muster“. Der [Platzhalter](rechnungen-texte.md#platzhalter) `{anrede}` setzt sie in Rechnung und Angebot ein.
- **Standard:** Der Haken **Standard für neue Belege** im Formular der Person gilt für höchstens eine je Kontakt; setzt du ihn bei einer anderen, wechselt er dorthin. Bestehende Entwürfe und Vorlagen behalten ihre Auswahl. Eine Schlussrechnung, die du aus der Abschlagsrechnung vorbereitest, beginnt mit **Keiner**.
- **PDF:** Unter dem Firmennamen stehen die Abteilung, falls eingetragen, und der Name, englisch **FAO <Name>**, auf Rechnung, Angebot, Auftragsbestätigung, Lieferschein und Mahnung.
- **E-Rechnung:** Der Name steht als Ansprechpartner des Käufers darin. Die Abteilung steht nur im PDF; E-Mail, Telefon und Funktion der Person stehen weder in der E-Rechnung noch im PDF, die Anrede nur in den Texten, in die du `{anrede}` setzt.
- **Festschreiben:** Mit der Rechnung oder dem Angebot wird der **Stand der Person** festgehalten. Ändert sich später ihr Name oder ihre Abteilung, bleibt der Beleg unverändert; Storno, Korrektur, Mahnung und Lieferschein nennen dieselbe Person wie die Rechnung.
- **Deaktivieren:** nimmt eine Person aus der Auswahl; ein Entwurf, der sie schon gewählt hat, behält sie. War sie der Standard, hat der Kontakt danach keinen, auch nicht, wenn du sie wieder aktivierst. In der Vorlage einer wiederkehrenden Rechnung bleibt sie stehen, neue Rechnungen daraus entstehen aber ohne Ansprechpartner, bis du eine andere Person wählst oder sie wieder aktivierst.
- **Löschen:** geht nach einer Rückfrage, solange die Person auf keinem Angebot und keiner Rechnung steht, auch nicht im Entwurf, und in keiner Vorlage einer wiederkehrenden Rechnung gewählt ist. Sonst fehlt der Knopf, und du deaktivierst sie. Im [Änderungsprotokoll](buchhaltung.md#änderungsprotokoll) bleibt ihr letzter Stand mit Name, E-Mail und Telefon stehen.
- **Umzug:** Aus [FastBill](fastbill.md), [MOCO](moco.md) und [Papierkram](papierkram.md) kommen Ansprechpartner mit, ohne Standard.
- **Nicht dabei:** die REST-API.

## Notizen

Unter den Karten eines Kontakts steht eingeklappt der Abschnitt **Notizen und Verlauf**, in der Überschrift die Zahl der Notizen und der Tag der neuesten. Hier hältst du fest, was in kein Feld passt, etwa eine Absprache am Telefon.

- **Schreiben:** Text eintragen und **Notiz speichern**. Haben merkt sich Zeit und Autor; die neueste Notiz steht oben. Höchstens 10.000 Zeichen je Notiz.
- **Ändern und Löschen:** Eine geänderte Notiz nennt, wann und von wem. Löschen fragt nach. Frühere Fassungen und gelöschte Notizen bleiben im [Änderungsprotokoll](buchhaltung.md#änderungsprotokoll) in der Datenbank, Haben zeigt sie nicht an. Schreib deshalb nichts hinein, was du später ganz entfernen können musst.
- **Suchen:** Die [Schnellsuche](suche.md) und die Kontaktliste finden einen Kontakt ab drei Zeichen auch über den Text seiner Notizen. Der Treffer der Schnellsuche nennt die Stelle und öffnet den Abschnitt.
- **Wer sie sieht:** in Haben nur der Inhaber, nicht die [Steuerberatung](steuerberatung.md). Im Änderungsprotokoll des [Jahresarchivs](exporte.md#jahresexport) steht, dass sich eine Notiz geändert hat, nicht ihr Text. Notizen stehen auf keinem Beleg.
- **Ausnahme sevDesk:** Der Verlauf aus sevDesk liegt im Wortlaut im Jahresarchiv (`sevdesk/verlauf.csv`, `sevdesk/kontaktnotizen.txt`, `protokoll/audit.csv`), also auch die Notizen von dort. Das Archiv kann die Steuerberatung herunterladen.
- **Umzug:** Aus [sevDesk](sevdesk.md#tags-kontaktfelder-und-verlauf) kommen die Notizen der Kontakte mit. Beim [Umzug in eine neue Instanz](einrichtung-echtbetrieb.md) gehen sie mit ihrer Zeit mit, als Autor steht dort, wer sie übernommen hat.
- **Nicht dabei:** eine Erinnerung zu einem Datum, die REST-API und der KI-Assistent.

## Unterlagen

In der Karte **Unterlagen** neben dem Formular legst du ab, was zu keinem Beleg gehört, etwa Vertrag, Vollmacht oder Vertrag zur Auftragsverarbeitung (AVV).

- **Hinzufügen:** **Unterlage hinzufügen**, Datei wählen, Bezeichnung und Datum eintragen. Es gehen PDF und Bilder (JPEG, PNG, WebP, HEIC) bis 20 MB. Als Bezeichnung schlägt Haben den Dateinamen vor, als Datum heute; die Liste zeigt das jüngste Datum zuerst. Dieselbe Datei nimmt ein Kontakt nur einmal.
- **Ansehen und Herunterladen:** Die Bezeichnung öffnet die Datei in einem neuen Tab, **Herunterladen** speichert sie.
- **Ändern:** Bezeichnung und Datum. Die Datei selbst tauschst du nicht aus, eine neue Fassung legst du daneben ab.
- **Löschen** fragt nach, eine Sperre gibt es nicht. Haben entfernt die Datei, außer sie liegt noch an anderer Stelle, etwa als Beleg oder an einem zweiten Kontakt. In älteren [Backups](installation-backup.md) bleibt sie, bis diese ablaufen.
- **Aufbewahrung:** Für Verträge und Geschäftsbriefe gelten mindestens sechs Jahre ab Jahresende, für Buchungsbelege acht, und länger, solange sie für eine offene Steuer zählen ([§ 147 AO](https://www.gesetze-im-internet.de/ao_1977/__147.html), [Fristen](exporte.md#aufbewahrung)). Haben prüft das hier nicht.
- **Wer sie sieht:** in Haben nur Inhaber, nicht die [Steuerberatung](steuerberatung.md) und nicht Zugänge für Angebote und Rechnungen. Unterlagen gehen mit keiner E-Mail hinaus.
- **Änderungsprotokoll:** Hochladen, Ändern und Löschen stehen im [Änderungsprotokoll](buchhaltung.md#änderungsprotokoll), auch Bezeichnung und Dateiname einer gelöschten Unterlage. Schreib deshalb nichts hinein, was du später ganz entfernen können musst. Im [Jahresarchiv](exporte.md#jahresexport) stehen dazu Zeitpunkt, Benutzer, Kontakt, Datum und Dateityp, aber weder Bezeichnung noch Dateiname; die Dateien liegen nicht darin.
- **Nicht dabei:** Suche, REST-API, KI-Assistent und der [Umzug in eine neue Instanz](einrichtung-echtbetrieb.md). Lade Unterlagen vor dem Umzug herunter und in der neuen Instanz wieder hoch. Im [Backup](installation-backup.md) sind sie enthalten.

## Lieferanschriften

Geht Ware oder Leistung an ein Lager, eine Filiale oder eine Baustelle, legst du auf der Detailseite eines Kunden in der Karte **Lieferanschriften** eine oder mehrere an, höchstens 50: Empfänger, Adresszusatz, Straße, PLZ, Ort und Land. Höchstens eine ist **Vorgabe für neue Belege**; die erste ist es gleich, den Haken nimmst du bei Bedarf heraus.

- **Im Entwurf** von Rechnung und Angebot wählst du sie unter **Lieferanschrift** › **Gespeicherte Anschrift**; der Beleg speichert eine Kopie, Ändern oder Löschen hier berührt ihn nicht ([Lieferanschrift](rechnungen.md#lieferanschrift)).
- **Löschen** fragt nach.
- **Umzug und API:** Aus Lexware Office kommen die Lieferadressen eines Kontakts als gespeicherte Lieferanschriften, ohne Vorgabe ([Lexoffice](lexoffice.md#schritt-2-kontakte-rechnungen-und-belege-abrufen)). Über die [REST-API](api.md) lassen sie sich lesen und setzen.

**Versionen.** Jede Änderung erhöht die Versionsnummer, der vorige Stand bleibt als Version erhalten. Die Detailseite listet alle Versionen mit Zeitpunkt.

**Externe Referenz.** Legt ein Dienst Kontakte über die [REST-API](api.md#externe-referenz-am-kontakt) an, kann er an jedem eine eigene Kennung hinterlegen und den Kontakt darüber wiederfinden. In Haben selbst ist sie nicht zu sehen.

**Aus einer Liste übernehmen.** **Einstellungen › Import** übernimmt mit **CSV importieren** Kunden und Lieferanten aus einer CSV-Datei, etwa dem Kontakt-Export von Lexware Office, mit Vorschau und ohne Dubletten ([CSV-Import](csv-import.md#kontakte)), auch Debitoren und Kreditoren aus einem DATEV-Export ([Kontakte aus DATEV](csv-import.md#kontakte-aus-datev)).

**Archivieren.** Mit **Archivieren** blendest du einen Kontakt aus, mit **Wiederherstellen** holst du ihn zurück. Archivierte Kontakte stehen nicht in der Kundenauswahl des Editors; in der Liste zeigst du sie mit **Archivierte zeigen**.

**Löschen.** Einen Kontakt, an dem noch nichts hängt, etwa einen doppelt angelegten, löschst du auf seiner Seite mit **Löschen**, nach einer Rückfrage.

- **Der Knopf fehlt**, sobald etwas auf den Kontakt verweist: Rechnung, Angebot oder Beleg, auch als Entwurf, Auftragsbestätigung, Lieferschein, wiederkehrende Rechnung, Dauerbeleg, [Mandat](#sepa-lastschriftmandate), [Unterlage](#unterlagen), Zeiteintrag, Rabatt an einem Artikel, eigener Textbaustein, Beleg, Auftrag oder Mahnung aus einem Umzug, eine Ausgangsrechnung, die noch zum Übernehmen wartet, die App-Store-Anbindung oder ein Personenkonto, das schon in einem DATEV-Export stand. Dann archivierst du ihn.
- **Ansprechpartner und Notizen** löscht Haben mit, die Tags selbst bleiben.
- **Nach einem Umzug** legt ein erneuter Abruf oder Upload einen gelöschten Kontakt wieder an. Soll er wegbleiben, archivierst du ihn.
- **Stehen bleiben** der letzte Stand im [Änderungsprotokoll](buchhaltung.md#änderungsprotokoll), die früheren Stände des Kontakts und Antworten des BZSt zu seiner USt-IdNr. Beides steht weiter im [Jahresarchiv](exporte.md#jahresexport). Seine Debitoren- und Kreditorennummer vergibt Haben nicht von selbst neu, du kannst sie aber beim richtigen Kontakt eintragen.

## Adressbuch am Handy

Haben gibt Kontakte und Ansprechpartner als Adressbuch heraus (CardDAV, nur zum Lesen). Im Handy steht es neben den eigenen Kontakten: Ruft ein Kunde oder Lieferant an, zeigt das Telefon seinen Namen, und ein neuer Kontakt in Haben kommt beim nächsten Abgleich an.

1. Unter **Einstellungen › KI-Assistenten und API** den Zugang einschalten und ein Token anlegen: **KI-Assistent (MCP)** auf **Aus** stellen, unter **Weitere Rechte** nur **Adressbuch (CardDAV)** anhaken, Gültigkeit **1 Jahr**.
2. Das Konto im Handy anlegen, überall mit beliebigem Benutzernamen und dem Token als Passwort:
    - iPhone: **Einstellungen › Apps › Kontakte › Kontakteaccounts › Account hinzufügen › Anderen Account hinzufügen › CardDAV-Account hinzufügen** (unter iOS 18 heißt der vorletzte Punkt **Andere**). Server ist die Adresse von Haben ohne `https://`, etwa `haben.example.de`.
    - Android: eine App für CardDAV wie DAVx⁵, Anmeldung mit URL und Benutzername, URL `https://haben.example.de`.
    - Thunderbird: neues CardDAV-Adressbuch mit der Adresse `https://haben.example.de/api/carddav/`.

Jeder aktive Kontakt wird eine Karte mit seinem Namen als Firma, Telefonnummern, E-Mail-Adressen, Webseite, Anschrift und Kundennummer; jeder aktive Ansprechpartner eine eigene Karte mit Firma, Funktion, Telefon und E-Mail, sein Name für die Sortierung geteilt in Nach- und Vorname („Muster, Erika“ am Komma, sonst am letzten Leerzeichen). Sammelkontakte stehen nie darin. Ein archivierter oder gelöschter Kontakt verschwindet beim nächsten Abgleich samt seinen Ansprechpartnern, ein deaktivierter oder gelöschter Ansprechpartner ebenso.

- Bankverbindung, USt-IdNr. und alles andere aus Haben stehen nicht darin.
- Geändert wird nur in Haben; Änderungen am Handy übernimmt Haben nicht. Das iPhone lässt eine Karte trotzdem bearbeiten, die Änderung bleibt aber nur dort, bis sich in Haben etwas ändert, das auf der Karte steht.
- Im Handy sehen alle Apps mit Zugriff auf die Kontakte auch diese Karten, etwa Messenger.
- Das Handy gleicht nur ab, wenn es Haben erreicht, unterwegs also nur, wenn Haben aus dem Internet oder per VPN erreichbar ist.
- Ein API-Token gilt höchstens ein Jahr; danach legst du ein neues an und trägst es am Handy als Passwort ein.

| Am Handy | Was du tust |
| --- | --- |
| iPhone, beim Anlegen: keine Verbindung per SSL möglich | Prüfen, ob Safari die Adresse öffnet, ob sie ohne `https://` und bei einem anderen Port mit `:Port` eingetragen ist und ob das Token das Recht **Adressbuch (CardDAV)** hat. Ohne SSL weiterzumachen ablehnen, sonst geht das Token unverschlüsselt. Danach das Formular abbrechen und neu beginnen. |
| iPhone, beim Sichern: der Account könne Kontakte möglicherweise nicht synchronisieren | Das Formular hat vorher einen Fehler gemeldet: abbrechen und neu beginnen. |
| Fragt nach dem Passwort | Das Token ist abgelaufen oder widerrufen, oder der Zugang ist ausgeschaltet: den Zugang einschalten oder ein neues Token anlegen und eintragen. |

## USt-IdNr. beim BZSt bestätigen

Für innergemeinschaftliche Lieferungen muss die USt-IdNr. des Kunden gültig sein ([§ 6a Abs. 1 Satz 1 Nr. 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__6a.html)); bei Reverse Charge gilt der Kunde mit ihr als Unternehmer, wenn du sie samt Name und Anschrift hast bestätigen lassen (UStAE 3a.2 Abs. 9 Sätze 4 und 5). Das tut das Bundeszentralamt für Steuern (BZSt) im Bestätigungsverfahren ([§ 18e UStG](https://www.gesetze-im-internet.de/ustg_1980/__18e.html)); Haben fragt es über dessen [eVatR-Schnittstelle](https://api.evatr.vies.bzst.de/api-docs).

Die Karte **Bestätigung beim BZSt** auf der Detailseite zeigt:

- die letzte Antwort zur Nummer,
- bei gültiger Nummer den Vergleich von Name, Straße, PLZ und Ort (**Stimmt**, **Stimmt nicht**, **Nicht angefragt** oder **Nicht mitgeteilt**),
- darunter alle Abfragen, jede mit einem **PDF** für Ablage oder Außenprüfung.

**Wann Haben fragt:**

- nach dem Speichern unter **Kontakte**, wenn die Nummer noch nie angefragt wurde oder sich Name oder Anschrift seit der letzten Bestätigung geändert haben,
- jederzeit mit **Beim BZSt bestätigen**,
- [vor dem Festschreiben](rechnungen-umsatzsteuer.md#umsatzsteuer-auf-der-rechnung) einer Rechnung mit Reverse Charge oder innergemeinschaftlicher Lieferung,
- [vor dem Buchen](belege-ausland.md#ust-idnr-des-lieferanten-bestätigen) eines Belegs mit § 1a oder § 13b für eine EU-Leistung,
- in der [Zusammenfassenden Meldung](umsatzsteuer.md#vorprüfung-der-zm).

Erst fragt Haben einfach, ob die Nummer gültig ist, dann mit Name und Anschrift (qualifiziert), wie es die [FAQ des BZSt](https://www.bzst.de/DE/Unternehmen/Identifikationsnummern/Umsatzsteuer-Identifikationsnummer/FAQ/faq_ust_node.html) verlangen. Ans BZSt gehen deine USt-IdNr., die des Kontakts und bei der qualifizierten Abfrage Name, Straße, PLZ und Ort.

**Jeden Monat neu:** Eine Nummer kann nach der Bestätigung ungültig werden, und eine Bestätigung erst nach dem Umsatz genügt nicht (UStAE 6a.8 Abs. 6). Haben fragt deshalb jede USt-IdNr. aus Rechnungen mit Reverse Charge oder innergemeinschaftlicher Lieferung der letzten 12 Monate erneut, wenn die letzte Antwort älter als 30 Tage ist. Ist eine Nummer nicht mehr gültig, steht das unter **Zu erledigen** und in der nächsten [Erinnerung per E-Mail](fristen.md#erinnerungen-per-e-mail).

**Nachweis:** Jede Antwort speichert Haben unverändert mit Zeitpunkt, gesendeten Angaben und dem empfangenen Datensatz; dieser ist der Nachweis der qualifizierten Abfrage (UStAE 18e.1 Abs. 2 Sätze 3 bis 5). Eine schriftliche Bestätigung verschickt das BZSt nicht, rückwirkend bestätigt es nichts. Die Antworten lassen sich nicht ändern oder löschen und stehen im [Jahresarchiv](exporte.md#jahresexport). Das PDF in der Karte ist keine Bestätigung des BZSt.

**Wenn etwas schiefgeht:**

| Status | was du tust |
| --- | --- |
| Dienst nicht erreichbar oder Fehler beim BZSt | später erneut **Beim BZSt bestätigen**; Haben speichert nichts |
| Höchstzahl qualifizierter Abfragen erreicht | es bleibt bei der einfachen Bestätigung; später erneut fragen |
| Nummer syntaktisch falsch oder ungültig | Nummer beim Kunden erfragen und korrigieren |
| Karte sagt, deine USt-IdNr. fehlt | in den [Firmendaten](einrichtung.md#firmendaten) eintragen |
| Kontakt in einem Dialog, Import oder per API angelegt | auf der Detailseite **Beim BZSt bestätigen** |

Deutsche Nummern bestätigt das BZSt nicht. Mit `HABEN_EVATR=off` ([Umgebungsvariablen](installation-konfiguration.md#umgebungsvariablen)) fragt Haben nie.

## Rechnungen und Belege am Kontakt

**Vom Kontakt aus abrechnen.** Bei eingeschaltetem **Rechnungen schreiben** unter [Einstellungen › Bereiche](einrichtung.md#bereiche-ausblenden) kannst du Rechnungen am Kontakt schreiben und Zeiteinträge abrechnen. Oben auf der Detailseite eines Kunden öffnet **Rechnung schreiben** einen Entwurf, in dem der Kunde mit seinen Vorgaben (Format, Sprache, Zahlungsziel, Skonto, [Umsatzsteuer](rechnungen-umsatzsteuer.md#umsatzsteuer-vom-kunden), der vorausgewählte [Ansprechpartner](#ansprechpartner), die [Lieferanschrift](#lieferanschriften) aus der Vorgabe) schon gewählt ist; bei einem archivierten Kontakt bleibt die Auswahl leer. **Zeiteinträge** führt zu seinen [Zeiteinträgen](leistungen.md), wenn der Bereich [eingeschaltet](einrichtung.md#bereiche-ausblenden) ist. Liegen offene Einträge vor, nennt der Knopf ihre Dauer, etwa „Zeiteinträge · 3:30 offen“; dort legst du Einträge an oder rechnest ab.

Unter dem Formular zeigt die Detailseite, was mit dem Kontakt gelaufen ist:

- **Umsatz und Rechnungen** (Kunde): festgeschriebene Rechnungen aus Haben und die Einnahmen aus dem Archiv des Umzugs. Entwürfe zählen nicht. Storno, Korrektur und Gutschriften an den Kunden mindern im Jahr ihres eigenen Datums; eine [erhaltene Gutschrift](rechnungen.md#erhaltene-gutschrift) zählt wie eine Rechnung.
- **Restguthaben:** nur mit Aufladungen, siehe [unten](#restguthaben-beim-anbieter).
- **Ausgaben und Belege** (Lieferant): gebuchte [Belege](belege.md), mit Kategorie und Konto, und die Ausgaben aus dem Archiv. Stornierte und ungebuchte Belege zählen nicht.

Bei Umsatz und Ausgaben stehen oben die Summen je Jahr, netto und brutto; ein Klick auf ein Jahr zeigt seine Einträge.

- **Zugeordnet werden Rechnungen und Belege nur über den Kontakt**, nie über den Namen: Ein zweiter Kontakt mit gleichem Namen zählt nicht mit, ebenso wenig eine Rechnung, ein Beleg oder ein archivierter Beleg ohne Kontakt.
- **Das Jahr ist das Rechnungs- bzw. Belegdatum.** Die Seite ist eine Übersicht, keine EÜR: Zahlungsdatum, Ist- und Soll-Versteuerung spielen keine Rolle.
- Ein [übernommener offener Posten](umzug.md#schritt-3-offene-posten-übernehmen) steht nur einmal da, als Rechnung bzw. Beleg in Haben.

### Restguthaben beim Anbieter

Hast du bei einem Anbieter [Guthaben aufgeladen](bank.md#aufladung-eines-guthabens), zeigt sein Kontakt unter **Restguthaben**, was davon übrig ist: jede Aufladung mit den Rechnungen, die du [damit verrechnet](belege-bezahlen.md#mit-einer-aufladung-verrechnen) hast, und ihrem Rest. Verbrauchte Aufladungen stehen eingeklappt darunter. Aufgehobene Aufladungen und Verrechnungen zählen nicht, ebenso wenig ein Guthaben aus der Zeit vor Haben. Zahlt dir der Anbieter Guthaben zurück, zieht Haben das hier nicht ab.

Am Bankumsatz steht kein Kontakt. Haben ordnet eine Aufladung deshalb so zu:

1. Ist sie schon mit einer Rechnung verrechnet, gehört sie zu deren Kontakt, auch wenn du über einen Zahlungsdienst gezahlt hast. Sind Rechnungen mehrerer Kontakte mit ihr verrechnet, steht sie bei jedem davon mit demselben Rest.
2. Sonst zählt die IBAN der Gegenseite, danach ihr Name, wenn er genauso am Kontakt steht (Groß- und Kleinschreibung egal). Tragen mehrere Kontakte dieselbe Angabe, zählt der einzige aktive Lieferant darunter.

Fehlt eine Aufladung, verrechne sie mit einer Rechnung, in der dieser Kontakt als Lieferant gewählt ist. Hast du direkt an den Anbieter gezahlt, kannst du stattdessen seine IBAN am Kontakt eintragen. Die IBAN eines Zahlungsdienstes gehört dort nicht hin: Haben überweist an sie, wenn du Rechnungen des Anbieters bezahlst.

## SEPA-Lastschriftmandate

Ziehst du Rechnungen per Lastschrift ein, hinterlegst du das Mandat des Kunden, seine Einzugsermächtigung, auf seiner Detailseite unter **SEPA-Lastschriftmandate**. Dafür braucht es zuerst die Gläubiger-ID in den [Firmendaten](einrichtung.md#firmendaten). Mandate gibt es nur von Kunden.

| Feld | Hinweis |
| --- | --- |
| Mandatsreferenz | Wie auf dem Mandat; bis 35 Zeichen, jede nur einmal. Haben lehnt Zeichen ab, die eine Lastschriftdatei nicht erlaubt ([DFÜ-Abkommen](https://www.ebics.de/de/datenformate/gueltige-version)). |
| Unterschrieben am | Datum der Unterschrift; nicht in der Zukunft. |
| Verfahren | Basislastschrift (CORE) oder Firmenlastschrift (B2B). Eine Firmenlastschrift setzt voraus, dass der Kunde kein Verbraucher ist und das Mandat auch seiner Bank vorliegt. |
| Kontoinhaber, IBAN, BIC | Das Konto, von dem eingezogen wird; vorbelegt mit Name und IBAN des Kontakts. Die IBAN muss aus dem EWR sein. Die BIC ist optional. |
| Schon eingezogen | Für ein Mandat, auf das vor Haben schon Lastschriften liefen: Der nächste Einzug ist dann eine Folgelastschrift. Mit dem Tag des letzten Einzugs rechnet Haben den Verfall richtig. |

**Verfall nach 36 Monaten.** Ein Mandat, auf das 36 Monate lang keine Lastschrift eingereicht wurde, darf nicht mehr genutzt werden, gezählt ab dem letzten Einzug, auch wenn er zurückgegeben wurde ([SDD Core Rulebook](https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2026-09/EPC016-06%202025%20SDD%20Core%20Rulebook%20version%201.2.pdf), [SDD B2B Rulebook](https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2026-09/EPC222-07%202025%20SDD%20B2B%20Rulebook%20version%201.2.pdf)). Als Einzug zählt der letzte Einzug vor Haben und jede nicht stornierte Rechnung per [Lastschrift](rechnungen-zahlung.md#lastschrift) mit ihrem Fälligkeitstag; ohne Einzug zählt Haben ab der Unterschrift. Der Status neben jedem Mandat zeigt, bis wann es gilt oder seit wann es abgelaufen ist; für einen neuen Einzug braucht es dann ein neues Mandat.

**Nichts wird überschrieben.** Mandate, ihre PDFs und Widerrufe lassen sich nur anlegen, nicht ändern oder löschen; jede Änderung steht im Änderungsprotokoll. Ändert sich etwas am Mandat, etwa die Bankverbindung, legst du ein neues an. **PDF hinterlegen** speichert das unterschriebene Mandat; ein späteres PDF ersetzt es in der Anzeige, das frühere bleibt gespeichert. **Widerrufen** beendet ein Mandat ab heute, nach einer Rückfrage. Ein eigenes System, etwa eine Abo-Plattform, legt Mandate über die [REST-API](api.md#lastschriftmandate) an, liest sie mit Status und widerruft sie.
