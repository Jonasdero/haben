---
title: "Umzug aus sevDesk mit Abgleich je Jahr"
description: >-
  Von sevDesk zu Haben wechseln: über die REST-API oder nur über den Export, mit Belegarten,
  Steuerarten, Zahlungen, Anfangsbestand der Bankkonten, Anlagen und wiederkehrenden Rechnungen.
---

# Umzug aus sevDesk

Haben übernimmt deinen Bestand aus sevDesk über die REST-API oder, ohne API, aus dem Export. Den Ablauf, der für jeden Umzug gilt (Stichtag, offene Posten, Exporte, Abgleich je Jahr, Checkliste), beschreibt [Umzug nach Haben](umzug.md); hier steht, was bei sevDesk anders ist. Unter **Archiv › Umzug** wählst du unter **Bisherige Buchhaltung** „sevDesk“. Mit API kommt nach den offenen Posten [Schritt 4](#schritt-4-anlagen-übernehmen) für die Anlagen dazu.

> [!WARNING]
> Der Abruf ist gegen die öffentliche OpenAPI-Beschreibung von sevDesk gebaut, mit nachgestellten Antworten getestet und in Teilen an echten Konten der Buchhaltungsversionen 1.0 und 2.0 geprüft; ein vollständiger Umzug wurde noch nicht getestet. Prüfe nach dem Abruf den Punkt „Jeder Beleg hat eine Datei“ und kündige erst, wenn der Abgleich für jedes Jahr aufgeht.

## Voraussetzungen

- Einen **API-Token** von sevDesk: unter **Erweiterungen › Integrationen** im Bereich „API-Token für Integrationen“ (je nach Tarif unter **Erweiterungen › API**) **Einblenden** und mit deinem Passwort bestätigen ([sevDesk-Hilfe](https://hilfe.sevdesk.de/de/articles/9374740-wo-finde-ich-meinen-api-token-in-sevdesk)). Die REST-API gehört laut sevDesk erst ab dem Tarif **Buchhaltung Pro** dazu ([Preisseite](https://sevdesk.de/preise/), [sevDesk-Hilfe zur API](https://hilfe.sevdesk.de/de/articles/9374668-sevdesk-api), Stand November 2026).
- Der Server braucht Zugriff auf `https://my.sevdesk.de`, für den DATEV-Export über die API auch auf den Dateispeicher von sevDesk bei AWS S3 (`*.s3.amazonaws.com` bzw. `*.s3.<region>.amazonaws.com`).

> [!IMPORTANT]
> Mit dem API-Token lassen sich die Daten deines sevDesk-Kontos lesen und ändern. Entferne ihn nach dem Umzug mit **Token entfernen**; das löscht ihn nur in Haben, nicht in sevDesk.

### Ohne REST-API

<a id="export-übernehmen"></a><a id="abgleich-für-jahre-aus-dem-export"></a><a id="was-der-export-anders-enthält-als-die-api"></a>Ist die REST-API nicht Teil deines Tarifs, kannst du **vorübergehend auf Buchhaltung Pro wechseln**, für die Dauer des Abrufs (Laufzeit und Kündigungsfrist vorher bei sevDesk prüfen), oder nur über den Export umziehen:

1. In sevDesk unter **Steuern › Mein Steuerberater** je Geschäftsjahr den Datei-Export **Buchungsdaten & Belegbilder** erstellen, mit Belegbildern und mit den Häkchen für festgeschriebene Daten und für offene Rechnungen und Belege ([sevDesk-Hilfe: Export](https://hilfe.sevdesk.de/de/articles/9373838-export)).
2. In Haben bei **DATEV-Export übernehmen** unter „Oder Export-ZIP hochladen“ die ZIP wählen (höchstens 100 MB, sonst kürzere Zeiträume exportieren), **Hochladen und prüfen**, dann **Übernehmen**.
3. Die Stammdaten aus der ZIP (`EXTF_GP_Stamm_….csv`) mit Debitor und Kreditor über den [CSV-Import der Kontakte](csv-import.md#kontakte-aus-datev) übernehmen.
4. Den GoBD-Export, die ELSTER-Protokolle und die Kontoauszüge [ablegen](umzug.md#schritt-4-exporte-ablegen); offene Posten trägst du von Hand ein.

Haben legt die ZIP als **Sonstiges** ab, den Buchungsstapel daraus als **DATEV-Buchungsstapel** und je Beleg einen Beleg mit Belegbild (Quelle „sevDesk-Export“). Einnahme oder Ausgabe richtet sich nach der Buchung; Zweifelsfälle nennt der Hinweis „Richtung prüfen“. Einen Beleg in Fremdwährung ohne Euro-Betrag legt Haben nicht an und nennt ihn.

Ein zweiter Upload legt nichts doppelt an; in Jahren mit Belegen aus der API ergänzt der Export nur fehlende Belegbilder, wenn Nummer, Datum und Richtung genau einen Beleg ergeben. Einnahmen, Ausgaben und Umsatzsteuer eines Jahres aus dem Export rechnet der Abgleich aus dem Buchungsstapel nach Kontenbereich, nicht aus diesen Belegen ([Abgleich je Jahr](umzug.md#schritt-5-abgleich-je-jahr)); ein Darlehen zählt dort weder als Einnahme noch als Ausgabe.

Statt „Belege und Rechnungen per API abgerufen“ zeigt der Abgleich „Belege aus dem sevDesk-Export übernommen“ mit drei Zahlen:

- **mit Datei:** Belegbild im Export;
- **Datei fehlt im Export:** genannt, aber nicht in der ZIP; hält „Jeder Beleg hat eine Datei“ offen;
- **ohne Belegbild im Export:** kein Bild genannt.

Nur die API liefert Positionen, Steuerregel, Zahlungsstand, Angebote und Aufträge. Bei **Ist-Versteuerung** bleibt „Zahlungshistorie vollständig“ deshalb offen, denn die Umsatzsteuer je Monat lässt sich aus dem Export nicht ableiten; vergleiche sie mit den Voranmeldungen in sevDesk.

## Schritt 1 und 2

<a id="schritt-1-verbindung-zu-sevdesk"></a><a id="schritt-2-kontakte-rechnungen-und-belege-abrufen"></a><a id="andere-api-adresse"></a><a id="grenzen-des-aktuellen-imports"></a>Füge den Token ein und klicke **Prüfen und speichern**. **Alles abrufen** holt dann:

1. **Kontakte:** Organisationen und Personen mit Name, Rolle, erster Adresse, Haupt-E-Mail und USt-IdNr., Kunden mit Kundennummer; Ansprechpartner werden keine eigenen Kontakte. Siehe [Kontaktrollen und Nummern](#kontaktrollen-und-nummern-prüfen).
2. **[Artikel](#artikel).**
3. **Rechnungen, Gutschriften und Belege** mit Positionen, dem PDF bzw. der hochgeladenen Datei und bei E-Rechnungen dem XML. Der Abruf markiert keine Rechnung als versendet. Belege aus einer Vorlage für wiederkehrende Belege bekommen deren Datei, wenn sie nach dem Hochladen entstanden sind; spätere Dateien holt jeder neue Abruf nach.
4. **[Mahnungen](#mahnungen)** und **[übermittelte Voranmeldungen](#übermittelte-voranmeldungen)**.
5. **[Bankumsätze](#bankumsätze)** und **[Tags, Kontaktfelder und Verlauf](#tags-kontaktfelder-und-verlauf)**, nur ins Archiv.
6. **Vorlagen** für [wiederkehrende Belege](#vorlagen-für-wiederkehrende-belege) und [Rechnungen](#wiederkehrende-rechnungen), angehalten bzw. pausiert.
7. **[Auftragsdokumente](#angebote-auftragsbestätigungen-und-lieferscheine).**

Bricht der Abruf mit „Liste … unvollständig“ ab, hat sevDesk beim Blättern Einträge verschoben; **Erneut abrufen**.

### Artikel

Haben legt jeden Artikel einmal an; ein weiterer Abruf überspringt ihn, auch wenn du ihn geändert hast. Einen Artikel mit derselben Nummer (ohne Nummer: derselben Bezeichnung) verknüpft Haben und lässt ihn, wie er ist. Inaktive kommen archiviert an.

- **Preis:** der Nettopreis; ist nur ein Bruttopreis gesetzt, ein Artikel mit Endpreis.
- **Einheit** wie beim [CSV-Import](csv-import.md#artikel). Fehlt sie in Haben, etwa „%“ oder „kg“, bleibt der Artikel draußen: unter **Einstellungen › Rechnungen › Einheiten** anlegen und erneut abrufen.
- **Steuersatz:** 19, 7 oder 0 %; andere übernimmt Haben nicht.
- **Nicht übernommen:** Einkaufspreis, Lagerbestand, Bild und Kategorie. Die offenen Punkte des Abrufs nennen jeden Artikel, der draußen blieb, mit Grund.

### Kontaktrollen und Nummern prüfen

Lieferanten kommen als Lieferanten, Kunden als Kunden. Partner, Interessenten und Kontakte ohne Kategorie kommen als Kunde an, mit Hinweis: Prüfe sie unter **Kontakte**. Ein erneuter Abruf ergänzt eine eindeutige Rolle, entfernt aber keine. Die Kundennummer aus sevDesk wird Kundennummer, die eigene Nummer eines Lieferanten nicht.

**Debitor und Kreditor** (DATEV-Personenkonten) übernimmt Haben, damit der [DATEV-Export](exporte.md#personenkonten) dieselben Nummern nennt wie der alte Stand bei der Steuerberatung. Haben setzt eine Nummer nur, wenn der Kontakt noch keine hat, sie im [Bereich](kontakte.md) liegt und kein anderer Kontakt sie trägt, trug oder mit ihr exportiert wurde; sonst nennt der Abruf Kontakt und Grund, und du entscheidest unter **Kontakte**, mit der Steuerberatung. Nummern gelöschter Kontakte hält Haben frei, weil bei der Steuerberatung noch Buchungen darunter stehen.

## Wie sevDesk-Belege abgebildet werden

<a id="belege-aus-sevdesk"></a>

| sevDesk | Haben-Archiv |
| --- | --- |
| Rechnung, Abschlagsrechnung | Rechnung bzw. Abschlagsrechnung |
| Stornorechnung | Gutschrift, negativ; hebt die Rechnung auf ([Stornierte Rechnungen](#stornierte-rechnungen)) |
| Gutschrift | Gutschrift, negativ; Honorar, Provision und Gutschriften auf ein Aufwandskonto als Ausgabe-Gutschrift (siehe unten) |
| Beleg „Einnahme“ | Einnahmebeleg, bei negativer Summe Einnahme-Gutschrift |
| Beleg „Ausgabe“ | Ausgabebeleg, bei negativer Summe Ausgabe-Gutschrift |

**Gutschriften für Honorar und Provision** bucht sevDesk auf ein Aufwandskonto mit Vorsteuer: Sie stehen als Ausgabe-Gutschrift auf der Ausgabenseite und in Kz 66, offene übernimmt Haben als Eingangsbeleg (Gutschriftverfahren, [§ 14 Abs. 2 Satz 5 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14.html)). Steuerlich ist diese Zuordnung nicht geprüft. Eine Gutschrift auf ein Buchungskonto ordnet Haben nach dem Konto ein: Erlöskonto mindert die Einnahmen, Aufwandskonto ist eine Ausgabe-Gutschrift.

**Unklare Gutschrift:** Erkennt Haben das Konto nicht, nennt die Belegansicht „Buchungskonto nicht erkannt“, und der Abgleich sperrt die Umsatzsteuer je Monat für das Jahr der Gutschrift, bei Ist-Versteuerung auch für das Jahr ihrer Zahlung. Ruf zuerst noch einmal ab. Klärt das nichts oder ist sevDesk schon gekündigt, sieh in sevDesk oder im DATEV-Export nach und wähle in der Belegansicht **Als Erlöskonto festlegen** oder **Als Aufwandskonto festlegen**. Die Entscheidung steht im Änderungsprotokoll; eine spätere ersetzt sie.

<a id="kategorien"></a>**Kategorien** folgen dem Buchungskonto je Position, nach SKR03 bzw. SKR04:

| Konto | Kategorie in Haben |
| --- | --- |
| Konto einer Ausgabenkategorie, etwa SKR03 4930 / SKR04 6815 | diese Kategorie, hier Bürobedarf; Konten ohne eigene Kategorie, etwa Zinsen, als „Sonstiger Aufwand“ mit dem Namen des Kontos |
| Privat, Geldtransit, Darlehen, Umsatzsteuer, bei GmbH und UG Gesellschafter, Kapital und Steuern vom Einkommen; Anlagekonten | Name des Kontos; [weder Einnahme noch Ausgabe](#weder-einnahme-noch-ausgabe) bzw. Anlage ([Schritt 4](#schritt-4-anlagen-übernehmen)) |
| Erlöskonto | Erlöse |
| anderes Konto, Konto ohne Nummer | „Sonstiges“, in der Belegansicht mit dem Konto; ändere übernommene Belege bei Bedarf in Haben. Im Abgleich zählen sie als Einnahme bzw. Ausgabe: Privates, Darlehen und Umsatzsteuer an das Finanzamt darunter ziehst du selbst ab |

Ein übernommener offener Ausgabebeleg bekommt die Kategorie der Position mit dem größten Nettobetrag.

### Weder Einnahme noch Ausgabe

sevDesk kennzeichnet Privates nicht. Der Abgleich lässt deshalb Belege ohne Umsatzsteuer weg, deren Positionen alle auf Privat- ([§ 4 Abs. 1](https://www.gesetze-im-internet.de/estg/__4.html), [§ 12 EStG](https://www.gesetze-im-internet.de/estg/__12.html)), Geldtransit-, Darlehens- oder Umsatzsteuerkonten wie SKR03 1780 bzw. SKR04 3820 stehen, bei GmbH und UG auch die Konten für Gesellschafter, Kapital und Steuern vom Einkommen. Steht bei einem offenen Posten nur ein Teil auf einem solchen Konto, heißt der Grund „teils Privates, Darlehen oder Steuern vom Einkommen“: in sevDesk prüfen und von Hand erfassen.

### Steuerarten im Abgleich

**Einnahmen:**

| Steuerregel in sevDesk | Abgleich |
| --- | --- |
| Umsatzsteuerpflichtige Umsätze | Kz 81, Kz 86 |
| Ausfuhren | Kz 43 |
| Innergemeinschaftliche Lieferungen | Kz 41 |
| Steuerfreie Umsätze § 4 UStG, § 19 UStG | Steuerfrei |
| Reverse Charge gem. § 13b UStG | Kz 60 |
| Nicht im Inland steuerbare Leistung | Kz 45 |
| One Stop Shop | OSS, nicht in der Voranmeldung |
| Reverse Charge gem. § 18b UStG | Kz 21 |
| eigene Steuerart | Kennzahlen der Steuerart |
| alles andere | Andere Sätze |

„Nicht im Inland steuerbare Leistung“ kann in sevDesk auch eine Ausfuhrlieferung sein, die in Kz 43 gehört: Vergleiche solche Rechnungen mit der übermittelten Voranmeldung. Im [Gesamtumsatz nach § 19 UStG](auswertungen.md#gesamtumsatz-nach--19-ustg) zählt Reverse Charge nach § 13b als Inlandsumsatz; „Nicht im Inland steuerbare Leistung“, § 18b und One Stop Shop bleiben ungeklärt, weil der Leistungsort im Ausland nicht bestätigt ist.

**Ausgaben:** Vorsteuer Kz 66 wie im Beleg. Reverse Charge nach § 13b Abs. 2 UStG mit Vorsteuerabzug zählt in Kz 84, 85 und 67 (auch Umsätze nach § 13b Abs. 2 Nr. 3, die eigentlich in Kz 73/74 gehören), Reverse Charge nach § 13b Abs. 1 für EU-Umsätze in Kz 46, 47 und 67. Innergemeinschaftliche Erwerbe und Reverse Charge ohne Vorsteuerabzug haben noch keine eigenen Kennzahlen.

> [!WARNING]
> **Eigene Steuerarten:** Haben übernimmt die Kennzahlen einer eigenen Steuerart aus sevDesk ungeprüft. Stimmt der Abgleich mit der Voranmeldung, heißt das nur, dass beide dieselbe Steuerart verwendet haben. Vergleiche die Kennzahlen mit der [Anleitung zur Umsatzsteuer-Voranmeldung 2026](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/2025-12-29-vordruckmuster-USt-voranmeldung-2026.html), vor allem bei [§ 13b UStG](https://www.gesetze-im-internet.de/ustg_1980/__13b.html): Kz 46/47 nur für sonstige Leistungen von Unternehmern aus dem übrigen EU-Gebiet (§ 13b Abs. 1), Leistungen aus dem Drittland in Kz 84/85. Ob Voranmeldungen zu berichtigen sind, klärst du mit der Steuerberatung.

### Zahlungen

Haben übernimmt den Zahlungsstand und die Einzelzahlungen, die sevDesk einem Bankumsatz zugeordnet hat. Ergeben sie den Zahlungsstand, zählt die Steuer bei Ist-Versteuerung im Monat der Zahlung, und die Belegansicht zeigt jede Zahlung. Ergeben sie ihn nicht (etwa bei Skonto, Verrechnung oder Barzahlung ohne Umsatz), ist der Stand **unklar**: Die Übernahme als offener Posten ist gesperrt, wenn der Vorgang nicht schon vor dem Stichtag voll bezahlt war, und bei Ist-Versteuerung auch der Monatsabgleich der betroffenen Jahre.

### Stornierte Rechnungen

Rechnung und Stornorechnung heben sich auf; nichts ist offen. Liegt das Storno nach dem Stichtag, war die Rechnung am Stichtag offen und steht gesperrt mit dem Grund „Storno nach dem Stichtag“. Bei mehreren Stornorechnungen zu einer Rechnung oder einem Zahlungstag an der stornierten Rechnung bleibt der Stand unklar.

### Bankumsätze

Haben archiviert alle Bankumsätze aller Zahlungskonten, auch nicht zugeordnete, private und Umbuchungen. So lassen sich offene Zahlungen am Stichtag prüfen. Gebucht werden sie nicht, und in den Bankabgleich kommen sie nicht. Im Jahresexport stehen sie unter `lexoffice/bankumsaetze.csv`, ohne die Tage, die Haben für dasselbe Konto selbst führt.

### Anfangsbestand der Bankkonten

Zu jedem Bankkonto in Haben, das zu einem Zahlungskonto in sevDesk passt (gleiche IBAN, bei PayPal das PayPal-Konto), zeigt der Abgleich unter **Anfangsbestand der Bankkonten** den Stand in sevDesk am [Stichtag](umzug.md#stichtag) neben dem Stand, mit dem Haben das Konto führt. Den Stand in sevDesk rechnet Haben aus den Umsätzen; ein Kontostand der Bank ist das nur, wenn sevDesk alle Umsätze seit der Eröffnung des Kontos kennt.

| Ergebnis | Was du tust |
| --- | --- |
| **Passt** | Nichts |
| **Weicht ab** | Den Kontoauszug zum Stichtag prüfen |
| **Unsicher**, mit Grund (frühe Umsätze fehlen, Fremdwährung, kein Anfangssaldo in Haben …) | Den Kontoauszug zum Stichtag prüfen |

**Bestätigen** übernimmt den Stand aus sevDesk, **Betrag festlegen** den vom Kontoauszug (bei Fremdwährung in Euro zum Stichtag). Gebucht wird nichts. Ohne Kontoauszug mit Salden rechnet Haben den Saldo des Kontos aus diesem Stand und den Umsätzen danach, außer bei einem Privatkonto ([Anfangsbestand](bank-von-hand.md#anfangsbestand)). Bei GmbH und UG schlägt Haben den Bestand in der [Eröffnungsbuchung](gmbh-abschluss.md#saldenvortrag-und-eröffnung-gmbh-und-ug) vor, private Konten nicht; **In die Buchung übernehmen** ergänzt das Formular, gebucht wird erst mit **Buchen**. Steht schon eine Eröffnung aus dem DATEV-Stapel, entfällt der Vorschlag.

### Tags, Kontaktfelder und Verlauf

Tags, eigene Kontaktfelder und der Verlauf (Notizen und Einträge von sevDesk) kommen nur ins Archiv und in den Jahresexport (`sevdesk/kontaktfelder.csv`, `sevdesk/verlauf.csv`, Spalte „Tags“ in `belege.csv`), ohne Wirkung auf Buchung und Steuer.

<a id="dateistand"></a>Fehlt einem Beleg die Datei, gilt der [Dateistand](umzug.md#dateistand); als „ohne Datei“ bestätigst du nur, was du in sevDesk geprüft hast. Die API nennt je Beleg nur eine Datei; weitere Anhänge eines Belegs in sevDesk sieht Haben nicht, sichere sie bei Bedarf selbst.

## Vorlagen und Aufträge

### Vorlagen für wiederkehrende Belege

Eine Vorlage für wiederkehrende Belege wird ein [Dauerbeleg](belege.md#dauerbelege), **angehalten**: Haben legt daraus nichts an, bis du ihn geprüft und fortgesetzt hast. Übernommen werden Lieferant, Nummer, Beträge je Steuersatz, Datei, Intervall und nächster Termin. Kategorie und Bezahlung kennt die Vorlage nicht: Haben setzt „Sonstiger Aufwand“ und das Geschäftskonto; ändere beides und lade bei einer Vorlage ohne Datei den Vertrag hoch, bevor du fortsetzt ([Ändern, pausieren, beenden](belege.md#ändern-pausieren-beenden)). Vorlagen für Einnahmen, in Fremdwährung, mit negativer Summe, anderem Intervall oder Steuersatz nennt der Abruf; lege sie selbst an.

### Wiederkehrende Rechnungen

Jede Vorlage kommt als [wiederkehrende Rechnung](rechnungen.md#wiederkehrende-rechnungen), **pausiert**, mit „Als Entwurf anlegen“, ohne E-Mail und mit Zahlungsart Überweisung, gleich welchen Status sie in sevDesk hatte. Vor dem Aktivieren:

1. **Platzhalter** wie `[%KONTAKTPERSON%]` ersetzen: Haben übernimmt sie als Text und listet sie auf der Seite der Vorlage; nimm die [Platzhalter von Haben](rechnungen.md#wiederkehrende-rechnungen) oder festen Text.
2. **Leistungszeitraum** prüfen: Haben liest an den erzeugten Rechnungen ab, ob vorschüssig oder nachfällig. Ist es unklar, setze ihn selbst.
3. **Nächste Rechnung am** prüfen: Ein Termin in der Vergangenheit holt die verpassten Termine nach.
4. Die Vorlage in sevDesk deaktivieren, dann in Haben unter **Am Termin** **Vorlage aktiv** anhaken.

Nicht übernommen und als offener Punkt genannt werden Vorlagen mit anderem Intervall, in Fremdwährung, mit anderem Steuersatz, Rabatt an einer Position, ohne Positionen, mit anderer Steuerart oder ohne übernommenen Kunden; Skonto nennt Haben. Ein neuer Abruf überspringt übernommene Vorlagen, auch gelöschte.

### Angebote, Auftragsbestätigungen und Lieferscheine

Haben archiviert sie unter **Archiv › Auftragsdokumente**, auch Entwürfe und teilweise berechnete, mit Positionen, Folgebeziehungen und PDF, durchsuchbar nach Nummer, Kontakt und [Text im PDF](suche.md#was-sie-findet). Sie buchen nichts, erzeugen keine Forderung und zählen in keiner Summe. Das PDF holt Haben automatisch nur in den Buchhaltungsversionen 1.0 und 2.0 und nur, wenn sich das Dokument seit der Archivkopie nicht geändert hat; ein fehlendes PDF hängst du auf der Detailseite an (bis 20 MB, „manuell nachgereicht“). Im Jahresexport stehen sie unter `sevdesk/auftraege/`.

### Mahnungen

Haben archiviert jede gespeicherte Mahnstufe mit Datum, Frist, gemahntem Betrag und PDF; die gemahnte Rechnung zeigt sie unter **Mahnungen**. Mahnungen sind keine Forderung und zählen in keiner Summe. Bei einer übernommenen offenen Rechnung zählt die höchste Stufe im [Mahnwesen](rechnungen-zahlung.md#mahnwesen): Stufe 1 als Zahlungserinnerung, jede höhere als 1. Mahnung; danach schlägt Haben die letzte Mahnung vor. Mahngebühren und Zinsen übernimmt Haben nicht.

### Übermittelte Voranmeldungen

Haben archiviert jede Voranmeldung, die sevDesk an ELSTER übermittelt hat, mit Kennzahlen und Protokoll, unter **Archiv › Voranmeldungen**; Testübermittlungen nicht. Sie sind nur ein Nachweis: Haben rechnet sie nicht neu, sendet sie nicht und zählt sie nicht als [Voranmeldung in Haben](umsatzsteuer.md). Ihre Protokolle zählen bei „ELSTER-Protokolle archiviert“ mit; du musst sie nicht noch einmal ablegen.

#### Versteuerung wie in sevDesk

Ob sevDesk nach Ist oder Soll versteuert hat, steht in den Voranmeldungen. Weicht das von Haben ab, nennt der Abgleich die Zeiträume; prüfe die [Versteuerung](einrichtung.md#versteuerung-ist-oder-soll) mit **Zur Einrichtung**.

## Schritt 4: Anlagen übernehmen

Mit verbundenem Token schlägt Haben jede Anlage aus sevDesk zur [Übernahme mit Restbuchwert](anlagen.md#übernahme-aus-lexoffice) vor. Gebucht wird nichts, bis du die AfA des Jahres buchst.

1. **Ersten Tag in Haben** wählen: ein 1. Januar, beim Wechsel unter dem Jahr der 1. Januar des Wechseljahrs. Der Restbuchwert gilt zum Vortag.
2. **Anlagen abrufen.** Die Liste zeigt Anschaffung, Kosten, Restbuchwert und die Art in Haben.
3. Restbuchwerte mit dem Anlagenverzeichnis in sevDesk vergleichen, fehlende Arten wählen, die gewünschten anhaken und **Anlagen übernehmen**.

sevDesk schreibt linear ab oder, bei Nutzungsdauer 0, sofort als GWG ([sevDesk: Abschreibungen](https://sevdesk.de/funktion-abschreibungen/)). Haben rechnet den Restbuchwert linear und monatsgenau nach ([§ 7 Abs. 1 EStG](https://www.gesetze-im-internet.de/estg/__7.html)).

| In sevDesk | Vorschlag in Haben |
| --- | --- |
| Nutzungsdauer über 0, Restbuchwert über 0 | Übernehmen, linear über die restliche Nutzungsdauer |
| GWG, voll abgeschrieben oder vor dem 1. Januar verkauft | Nicht nötig |
| Im Wechseljahr bis zum [Stichtag der offenen Posten](umzug.md#stichtag) angeschafft | Übernehmen zum Anschaffungstag ohne Beleg (Vorsteuer steht schon in sevDesk), AfA ab dem Anschaffungsmonat ([§ 7 Abs. 1 Satz 4 EStG](https://www.gesetze-im-internet.de/estg/__7.html)), GWG ganz im Anschaffungsjahr ([§ 6 Abs. 2 EStG](https://www.gesetze-im-internet.de/estg/__6.html)) |
| Am Tag nach dem Stichtag der offenen Posten oder danach angeschafft | Von Hand: als Beleg mit der Kategorie Anlagegut |
| Gebäude, unbekannter Status, GWG über 800 €, Kaufpreis und gebuchter Betrag verschieden | Von Hand mit **Anlage übernehmen** |

Die Art folgt aus dem Buchungskonto (Pkw wird **Fahrzeug**); wo Haben sie nicht erkennt, wählst du sie, das Anlagekonto in SKR03 oder SKR04 ergibt sich daraus ([Art und Abschreibung](anlagen.md#art-und-abschreibung)). Hat sevDesk einen Computer voll im Anschaffungsjahr abgeschrieben, übernimm ihn von Hand. Einen Verkauf am 1. Januar oder danach trägst du auf der Seite der Anlage ein. Beim Wechsel unter dem Jahr bucht Haben die AfA des ganzen Wechseljahrs; in der zusammengeführten EÜR zählt sie nur aus Haben. Ist für das Jahr schon AfA gebucht oder das Jahr abgeschlossen, sperrt Haben die Übernahme ([CSV-Import](csv-import.md#was-der-import-ablehnt)).

## Schritt 3, 5 und 6

Offene Posten, Exporte und Abgleich laufen wie unter [Umzug nach Haben](umzug.md#schritt-3-offene-posten-übernehmen). Bei sevDesk:

- **DATEV-Export über die API:** Mit Token holt Haben den Export eines Geschäftsjahres direkt in der Karte **DATEV-Export übernehmen** („Aus sevDesk holen und prüfen“). Dafür legt Haben in sevDesk einen Exportauftrag an, das Einzige, was es dort anlegt; festgeschrieben wird nichts. Lehnt sevDesk ab, etwa weil der Beginn des Wirtschaftsjahres fehlt, lade den Export von Hand hoch.
- **GoBD-Export:** den Export für die Betriebsprüfung aus sevDesk legst du als „IDEA-Export“ ab.
- **Stapel der Kanzlei:** Hat die Steuerberatung deine Buchungen in DATEV festgeschrieben, kannst du für ein Jahr ihre Stapel statt des Exports aus sevDesk ablegen ([Ein Jahr aus der Kanzlei](umzug.md#datev-buchungsstapel)). Lege für ein Jahr nur eines von beiden ab.
- **Belegnummern:** sevDesk kürzt sie im DATEV-Export und schreibt in Zahlungszeilen oft eine interne Kennung; der Abgleich berücksichtigt beides.

## Vor der Kündigung

Zur [gemeinsamen Checkliste](umzug.md#vor-der-kündigung):

- [ ] Kein Buchungskonto einer Gutschrift ist unklar (sonst erneut abrufen oder die Kontoart festlegen)
- [ ] Alle Auftragsdokumente vorhanden, fehlende Original-PDFs ergänzt
- [ ] Wiederkehrende Rechnungen und Dauerbelege geprüft und aktiviert bzw. fortgesetzt, in sevDesk deaktiviert
- [ ] Anfangsbestand der Bankkonten bestätigt oder festgelegt
- [ ] ELSTER-Protokolle nur für Zeiträume ohne [übermittelte Voranmeldung](#übermittelte-voranmeldungen) abgelegt
- [ ] API-Token in Haben entfernt
