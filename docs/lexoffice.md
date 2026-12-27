---
title: "Umzug aus Lexoffice / Lexware Office mit Abgleich je Jahr"
description: >-
  Von Lexware Office (Lexoffice) zu Haben wechseln: über die Public API, ein Skript über die
  Web-Oberfläche oder nur über die Exporte, mit Buchungen ohne Beleg und Steuerarten im Abgleich.
---

# Umzug aus Lexoffice / Lexware Office

Haben übernimmt deinen Bestand aus Lexware Office (früher Lexoffice), je nach Tarif auf einem von [drei Wegen](#drei-wege). Den Ablauf, der für jeden Umzug gilt (Stichtag, offene Posten, Exporte, Abgleich je Jahr, Checkliste), beschreibt [Umzug nach Haben](umzug.md); hier steht, was bei Lexware Office anders ist. Unter **Einstellungen › Import** wählst du unter **Bisherige Buchhaltung** „Lexware Office“ und klickst **Import starten**.

> [!WARNING]
> Der Abruf über die API ist gegen die öffentliche Dokumentation von Lexware Office gebaut und mit nachgestellten Antworten getestet; ein Lauf gegen ein echtes Konto steht noch aus. Rechne beim ersten echten Abruf mit Fehlern und kündige erst, wenn der Abgleich für jedes Jahr aufgeht.

## Drei Wege

Buchungen, Bankumsätze und ELSTER-Protokolle liefert keiner der Wege; die legst du immer als [Exporte](umzug.md#schritt-4-exporte-ablegen) ab.

| | [Public API](#schritt-1-und-2-über-die-public-api) | [Sicherung aus der Web-Oberfläche](#sicherung-aus-der-web-oberfläche) | [Nur über die Exporte](#nur-über-die-exporte) |
| --- | --- | --- | --- |
| Tarif | XL | jeder, auch S, M und L | jeder |
| So geht es | API-Schlüssel in Haben eintragen, **Alles abrufen** | Skript aus Haben in der Browser-Konsole von `app.lexware.de` starten, die ZIP-Dateien in Haben hochladen | DATEV-Buchungsstapel und Belegexport aus Lexware Office hochladen |
| Schritte | 1 bis 5 | 2 bis 5 | 4 und 5 |
| Kontakte | ✓ | ✓ | – |
| Artikel | ✓ | ✓ | per [CSV-Import](csv-import.md#artikel) |
| Rechnungen und Belege mit Positionen, Zahlungen und Steuerart | ✓ | ✓, Steuer je Position nachgerechnet | – |
| Original-PDF und E-Rechnungs-XML je Beleg | ✓ | ✓ | nur als ZIP im Archiv, ohne Suche nach Nummer |
| [Buchungen ohne Beleg](#buchungen-ohne-beleg) | – | ✓ | nur im DATEV-Stapel |
| Offene Posten übernehmen | ✓ | ✓ | von Hand anlegen |
| Umsatzsteuer je Monat im Abgleich | ✓ | ✓ | – (Summen je Jahr näherungsweise aus dem DATEV-Stapel) |
| Jahr im Abgleich „vollständig“ | ✓ | ✓ | nie |
| Wie verlässlich | dokumentierte Schnittstelle; gegen ein echtes Konto noch nicht gelaufen | nicht dokumentierte Adressen der Web-Oberfläche, Stand November 2026; ändert Lexware sie, kann das Skript scheitern | Standardformat (DATEV EXTF) |

Im Umzug fragt Haben zuerst, ob du die Public API hast, und zeigt dann die Schritte dieses Wegs; „Nein oder weiß ich nicht“ führt zur Sicherung aus der Web-Oberfläche. Hast du Tarif XL, nimm die Public API. Sonst ist die Sicherung aus der Web-Oberfläche der Weg, der dieselben Daten bringt. Nur über die Exporte bleibt, wenn das Skript scheitert.

Bei jedem Weg gilt: Anlagen trägst du mit dem Restbuchwert ein, einzeln oder als CSV-Liste ([Anlagen](anlagen.md#übernahme-aus-lexoffice), [CSV-Import](csv-import.md#anlagen)). Angebote, Aufträge, Lieferscheine und Mahnungen übernimmt Haben nicht.

Unter **Archiv › Belege** öffnest du die PDFs und Bilder übernommener Belege in der [Seitenansicht](belege.md#seitenansicht-im-archiv).

## Voraussetzungen

- Für die Public API brauchst du den **Tarif XL**. Den API-Schlüssel erzeugst du in Lexware Office unter **Erweiterungen › Public API** (`app.lexware.de/addons/public-api`).
- Die Versteuerungsart in Haben sollte dieselbe sein wie in Lexware Office ([Voraussetzungen](umzug.md#voraussetzungen)).
- Für die Public API braucht der Server Zugriff auf `https://api.lexware.io`.

## Umzug ohne Public API (Tarife S, M und L)

Ein Skript läuft in deinem angemeldeten Lexware Office, liest Kontakte, Artikel, Rechnungen, Gutschriften und Belege mit Zahlungen, Original-PDF und E-Rechnungs-XML sowie die [Buchungen ohne Beleg](#buchungen-ohne-beleg) und lädt sie als ZIP-Dateien herunter. Haben übernimmt diese Sicherung wie einen Abruf über die API; Schritt 2 bis 5 laufen danach unverändert. Was für Skripte im Browser gilt und warum wir sie für zulässig halten, steht unter [Skripte im Browser](umzug.md#skripte-im-browser).

### Sicherung aus der Web-Oberfläche

1. In Haben unter **Einstellungen › Import** nach **Import starten** im Kasten „Ohne Public API: Sicherung aus der Web-Oberfläche“ auf **Skript kopieren** klicken. „Skript ansehen“ zeigt es vorher; es liegt auch unter `/lexware-sicherung.js` deiner Haben-Instanz.
2. In `app.lexware.de` anmelden, die Entwicklerwerkzeuge öffnen (F12) und dort die **Konsole**. Skript einfügen und mit Enter starten. Chrome, Edge und Brave verlangen beim ersten Einfügen, dass du „allow pasting“ eintippst.
3. Warten, bis die Konsole „Fertig“ meldet: bei tausend Belegen etwa eine Viertelstunde bis zwanzig Minuten. Den Tab offen lassen und darin nicht weiterklicken.
4. Die Dateien `lexware-sicherung-<Datum>-teil-01.zip`, `…-teil-02.zip` usw. im selben Kasten auswählen und **Hochladen und übernehmen**. Den Fortschritt zeigt Schritt 2.

> [!WARNING]
> Füge in die Konsole nur dieses Skript aus deiner eigenen Haben-Instanz ein, nie Code, den dir jemand schickt. Kein Support fragt dich danach.

Schritt 2 nennt unter „Die Sicherung lässt … aus“, wie viele Entwürfe, Angebote, Auftragsbestätigungen, Lieferscheine und sonstige Vorgänge das Skript ausgelassen hat. Belege, die es nicht laden konnte, stehen unter den offenen Punkten beim Abruf. Lässt du das Skript später noch einmal laufen und lädst die neue Sicherung hoch, überspringt Haben, was schon da ist, und holt fehlende Belege und Dateien nach.

<a id="was-die-web-oberfläche-anders-liefert"></a>Die Adressen der Web-Oberfläche sind nicht dokumentiert. Sie nennen je Position nur Betrag und Steuersatz; Haben rechnet die Steuer daraus, bei mehreren Positionen kann sie im Cent von Lexware Office abweichen, maßgeblich bleibt der Bruttobetrag des Belegs. Ändert Lexware die Web-Oberfläche, kann das Skript scheitern oder Felder nicht mehr finden. Prüfe den Abgleich je Jahr deshalb besonders gründlich.

### Buchungen ohne Beleg

In Lexware Office kannst du einen Bankumsatz direkt einer Kategorie zuordnen, ohne Beleg, etwa Kontoführungsgebühren, Privatentnahmen oder eine Zahlung, deren Rechnung fehlt. Solche Buchungen gehen mit ihrer Vorsteuer in die Voranmeldung ein, stehen aber nicht in der Belegliste, und die Public API liefert sie nicht. Fehlen sie, weicht die Umsatzsteuer je Monat in Haben von der übermittelten Voranmeldung ab. Das Skript findet sie über die Bankumsätze, nicht im Kassenbuch. Haben übernimmt sie so:

- Als Einnahme- bzw. Ausgabebeleg ohne Nummer und ohne Datei, mit dem Namen aus dem Bankumsatz als Kontakt und dem Verwendungszweck in der Notiz „Buchung ohne Beleg“. Bezahlt ist er am Buchungstag des Bankumsatzes.
- Eine Ausgabe bestätigst du in der Belegansicht mit **Buchung ohne Beleg bestätigen** ([Dateistand](umzug.md#dateistand)). Die Bestätigung ersetzt keinen Eigenbeleg; für den Vorsteuerabzug braucht es die Rechnung.
- Die Steuer rechnet Haben aus Betrag und Satz wie Lexware Office aus dem Bruttobetrag heraus (250,00 € zu 19 % → 39,92 €), außer bei [§ 13b und innergemeinschaftlichem Erwerb](#eingangsbelege-nach-13b).
- **Privat und Geldtransit:** Buchungen, deren Kategorien alle „privat“, „Geldtransit“, „Einkommensteuer“, „Kirchensteuer“ oder „Solidaritätszuschlag“ im Namen tragen, sind archiviert, zählen aber weder in Einnahmen und Ausgaben noch in der Umsatzsteuer; der Abgleich weist sie getrennt aus. Bei GmbH und UG gilt die [Einordnung bei GmbH und UG](#einordnung-bei-gmbh-und-ug).

Hast du per API umgezogen, fehlen diese Buchungen. Entferne dann den API-Schlüssel mit **Schlüssel entfernen**, damit Haben den Kasten für die Sicherung zeigt, lass das Skript laufen und lade die Sicherung hoch: Haben überspringt, was schon da ist, und übernimmt, was fehlt, etwa die Buchungen ohne Beleg.

### Nur über die Exporte

Ohne Skript und ohne API:

1. In Lexware Office unter **Einstellungen › Export** je Geschäftsjahr die DATEV-konformen Dateien exportieren und den Buchungsstapel (`EXTF_Buchungsstapel_….csv`) als **DATEV-Buchungsstapel** ablegen.
2. Den IDEA-Export, die ELSTER-Protokolle und die Kontoauszüge ablegen ([Schritt 4](umzug.md#schritt-4-exporte-ablegen)).
3. Die Belegdateien sichern: Der DATEV-Export „ohne Belegbilder“ enthält keine PDFs. Laut Lexware-Hilfe gibt es unter **Einstellungen › Export** auch einen Belegexport als ZIP mit je einem PDF und XML pro Beleg; ob dein Tarif ihn anbietet, siehst du dort. Lege die ZIP je Jahr als **Sonstiges** ab.
4. Kontakte mit dem Kontakt-Export von Lexware Office per [CSV-Import](csv-import.md#kontakte) anlegen, offene Posten von Hand.

Die Prüfungen „Belege und Rechnungen per API abgerufen“ und „Jeder Beleg hat eine Datei“ bleiben dann offen; ob alles da ist, entscheidest du selbst.

## Schritt 1 und 2 über die Public API

<a id="schritt-1-verbindung-zu-lexware-office"></a><a id="schritt-2-kontakte-rechnungen-und-belege-abrufen"></a><a id="kontakte-verknüpfen"></a><a id="rate-limit-abbruch-und-fortsetzen"></a>

Füge den API-Schlüssel ein und klicke **Prüfen und speichern**; klappt das, steht der Firmenname aus Lexware Office da. Nach dem Umzug löschst du ihn mit **Schlüssel entfernen** und widerrufst ihn in Lexware Office. **Alles abrufen** holt dann:

1. **Kontakte** mit Rolle (ohne Rolle als Kunde), Kunden- und Lieferantennummer, Rechnungsadresse, erster E-Mail-Adresse und USt-IdNr.; weitere Lieferadressen als [Lieferanschriften](kontakte.md#lieferanschriften). Archivierte Kontakte kommen archiviert an. Einen gleichnamigen Kontakt verknüpft Haben, ohne Lieferadressen dazuzunehmen.
2. **Artikel** in den Artikelkatalog, archivierte archiviert. Einen Artikel mit gleicher Artikelnummer (ohne Nummer: gleicher Bezeichnung) verknüpft Haben, statt ihn zu ändern. Artikel mit unbekannter [Einheit](csv-import.md#artikel) oder anderem Steuersatz als 19, 7 und 0 % stehen bei den offenen Punkten.
3. **Belegliste:** Ausgangsrechnungen, Gutschriften und Abschlagsrechnungen aus dem Rechnungsmodul sowie Einnahme- und Ausgabebelege samt Gutschriften aus der Buchhaltung, archiviert und nicht archiviert.
4. **Belege und Dateien:** Details, Zahlungen, Original-PDF, bei E-Rechnungen das XML und bei Buchhaltungsbelegen alle Anhänge, dazu die Namen der Kategorien.

Bei Schlussrechnungen rechnet Haben die verrechneten Abschläge je Steuersatz heraus; die Abschlagsrechnungen sind eigene Belege und zählen nicht doppelt. Bei ungeprüften Belegen ohne Belegdatum nimmt Haben das Anlagedatum.

### Was die API nicht liefert

- **Keine Buchungen** (Kontierung, Umbuchungen, Salden): nur im DATEV-Export.
- **Keine Bankumsätze:** Kontoauszüge holst du bei der Bank.
- **Keine [Buchungen ohne Beleg](#buchungen-ohne-beleg):** nur über das Skript.
- **Keine übermittelten Voranmeldungen** und keine ELSTER-Protokolle.
- **Kein Anlagenverzeichnis:** Anlagen trägst du unter **Anlagen › Anlage übernehmen** ein ([Anlagen und AfA](anlagen.md#übernahme-aus-lexoffice)).

## Schritt 3 bis 5

<a id="schritt-3-offene-posten-übernehmen"></a><a id="stichtag"></a><a id="wie-gebucht-wird"></a><a id="was-nicht-übernommen-wird"></a><a id="schritt-4-exporte-ablegen"></a><a id="datev-buchungsstapel"></a><a id="abschluss-aus-dem-datev-stapel-gmbh-und-ug"></a><a id="eröffnung-aus-dem-datev-stapel-gmbh-und-ug"></a><a id="schritt-5-abgleich-je-jahr"></a><a id="rechnungsnummern-weiterzählen"></a><a id="unveränderlich-archiviert"></a><a id="umzug-einer-gmbh-oder-ug"></a><a id="darf-ich-das"></a><a id="worum-es-geht"></a><a id="wann-umziehen-am-besten-zum-jahreswechsel"></a><a id="umsatzsteuer-je-monat"></a><a id="andere-api-adresse"></a>Offene Posten, Exporte und Abgleich je Jahr stehen unter [Umzug nach Haben](umzug.md): [Stichtag](umzug.md#stichtag), [offene Posten](umzug.md#schritt-3-offene-posten-übernehmen), [DATEV-Buchungsstapel](umzug.md#datev-buchungsstapel), [Abgleich je Jahr](umzug.md#schritt-5-abgleich-je-jahr), [Eröffnung aus dem DATEV-Stapel (GmbH und UG)](umzug.md#eröffnung-aus-dem-datev-stapel-gmbh-und-ug) und [Vor der Kündigung](umzug.md#vor-der-kündigung). Bei Lexware Office kommt dazu:

- **Zahllast der Voranmeldung:** Lexware Office führt sie als Ausgabebeleg des Finanzamts mit einer Nummer wie „UStVA-2026-10“. Haben erkennt sie daran oder am Finanzamt als Kontakt mit Umsatzsteuer in Kategorie oder Nummer und übernimmt sie nicht als Beleg ([Schritt 3](umzug.md#schritt-3-offene-posten-übernehmen)).
- **Kategorie** eines übernommenen Ausgabebelegs leitet Haben je Position grob aus dem Kategorienamen ab.
- **Privates, Darlehen, Gewerbesteuer, Einkommensteuer und Anlagegüter** erkennt Haben am Namen der Kategorie und übernimmt solche Belege nicht, Anlagegüter nur bei EÜR ([Gründe](umzug.md#was-nicht-übernommen-wird)).
- **Exporte:** den IDEA-Export für die Betriebsprüfung und den DATEV-Export findest du unter **Einstellungen › Export**.

### Einordnung bei GmbH und UG

Eine GmbH oder UG hat keine Privatsphäre: Was im Einzelunternehmen Privatentnahme hieße, läuft über das Gesellschafter-Verrechnungskonto. Körperschaftsteuer, Solidaritätszuschlag und Gewerbesteuer samt Zinsen und Säumniszuschlägen mindern das Einkommen nicht ([§ 10 Nr. 2 KStG](https://www.gesetze-im-internet.de/kstg_1977/__10.html), [§ 4 Abs. 5b EStG](https://www.gesetze-im-internet.de/estg/__4.html)). Haben ordnet deshalb bei GmbH und UG nach dem Namen der Kategorie ein:

| Art | Kategorien mit … im Namen |
| --- | --- |
| Gesellschafter (Verrechnungskonto, Einlagen, Entnahmen, Ausschüttungen) | „Gesellschafter“, „Verrechnungskonto“, „privat“, „Einlage“, „Entnahme“, „Ausschüttung“, „Kapitalertragsteuer“, „Einkommensteuer“, „Kirchensteuer“ |
| Stammkapital und Darlehen | „Stammkapital“, „Grundkapital“, „Gezeichnetes Kapital“, „Kapitalerhöhung“, „Kapitalrücklage“, „Kapitaleinlage“, „Darlehen“, „Tilgung“ |
| Körperschaft- und Gewerbesteuer | „Körperschaftsteuer“, „Gewerbesteuer“, „Solidaritätszuschlag“ |
| Geldtransit | „Geldtransit“ |
| bleibt Einnahme bzw. Ausgabe | Kategorien, die außer Gesellschafter oder Darlehen auch Zinsen, Gehalt, Lohn, Geschäftsführer, Vergütung, Miete, Pacht, Gebühr, Provision oder Beratung nennen; Lohnsteuer; jeder Beleg mit Umsatzsteuer |

Neutral ist ein Beleg nur, wenn jede seiner Kategorien es ist. Beim Übernehmen offener Posten sperrt schon eine davon den Beleg, ebenso ein Kredit oder „Tilgung und Zinsen“ in einem Betrag ([Gründe](umzug.md#was-nicht-übernommen-wird)). Haben ordnet beim Anzeigen ein; ändert sich die Rechtsform in den Firmendaten, ändert sich die Einordnung mit.

### Steuerarten im Abgleich

<a id="grenzen"></a>Die Steuerart einer Rechnung kommt aus Lexware Office, auch für schon abgerufene Belege:

| Steuerart in Lexware Office | Kennzahl |
| --- | --- |
| Netto, Brutto | Kz 81 (19 %), Kz 86 (7 %), sonst „Andere Sätze“ |
| Innergemeinschaftliche Lieferung | Kz 41 |
| Fremdleistung § 13b EU | Kz 21 |
| Bauleistung § 13b | Kz 60 |
| Dienstleistung Drittland | Kz 45 |
| Ausfuhrlieferung Drittland | Kz 43 |
| Photovoltaik 0 % | Kz 87 |
| Steuerfrei | Steuerfrei |
| mit Unterart Fernverkauf oder elektronische Dienstleistung | OSS |

Kz 45 meldet Haben [mit der Rechnung](umsatzsteuer.md#umsätze-ohne-steuer-kz-21-41-43-45-und-48); hat Lexware Office sie mit der Zahlung gemeldet, weicht Kz 45 zwischen dem Monat der Rechnung und dem der Zahlung ab. Berichtigungen nach § 17 und von Hand geänderte Voranmeldungen rechnet Haben nicht nach. Fehlen [Buchungen ohne Beleg](#buchungen-ohne-beleg), weicht Kz 66 ab. Mit einem [KI-Assistenten](ki-assistenten.md#voranmeldungen-aus-lexware-office-vergleichen) vergleichst du die Voranmeldungen auch im Gespräch.

<a id="eingangsbelege-nach-13b"></a>**Eingangsbelege nach [§ 13b UStG](https://www.gesetze-im-internet.de/ustg_1980/__13b.html) und innergemeinschaftliche Erwerbe ([§ 1a UStG](https://www.gesetze-im-internet.de/ustg_1980/__1a.html))** erkennt Haben am Namen der Kategorie:

| Kategorie in Lexware Office | Bemessungsgrundlage | Steuer und Vorsteuer |
| --- | --- | --- |
| [Leistung aus der EU](https://help.lexware.de/de-form/articles/548215): „Fremdleistungen §13b“, „Beratung §13b“, „Fortbildung §13b“, „Lizenzen und Konzessionen §13b“, „Werbung §13b“ | Kz 46 | Kz 47 und 67 |
| [Leistung aus dem Drittland](https://help.lexware.de/de-form/articles/548216): dieselben Namen mit „Drittland“ | Kz 84 | Kz 85 und 67 |
| [„Bauleistungen §13b“](https://help.lexware.de/de-form/articles/548214) | Kz 84 | Kz 85 und 67 |
| [„Innergemeinschaftlicher Erwerb“](https://help.lexware.de/de-form/articles/548213) zu 19 % | Kz 89 | Kz 61 (nur Vorsteuer) |
| „Innergemeinschaftlicher Erwerb“ zu 7 % | Kz 93 | Kz 61 (nur Vorsteuer) |
| „Innergemeinschaftlicher Erwerb“ zu einem anderen Satz, etwa 16 % im zweiten Halbjahr 2020 | „Andere Bezüge“ | keine |
| jede andere mit „13b“ im Namen | „Andere Bezüge“ | keine |

Der Betrag der Position zählt als Netto, die Steuer rechnet Haben je Beleg dazu. In Kz 66 geht sie nicht ein. Kennt Haben die Kennzahlen nicht, nennt der Abgleich die Kategorie, beim Erwerb mit dem Satz, und das Jahr bleibt unvollständig: Vergleiche diese Belege mit deiner Voranmeldung. Dasselbe gilt für Kategorien, die nicht in der Tabelle stehen, die eine Sicherung aus der Web-Oberfläche aber als Reverse Charge führt. Erwerbe zu 5 und 16 % meldet Lexware Office in [Kz 95 und 61](https://help.lexware.de/de-form/articles/548036), zu 0 % in [Kz 90](https://help.lexware.de/de-form/articles/548213).

Haben ordnet beim Anzeigen ein; schon hochgeladene oder abgerufene Belege brauchst du nicht neu zu holen. Hast du einen solchen Beleg bis Version 0.19.1 als [offenen Posten](umzug.md#schritt-3-offene-posten-übernehmen) übernommen, bleibt er in Haben falsch in Netto und Vorsteuer aufgeteilt; der Zahlbetrag stimmt.

## Vor der Kündigung

Zur [gemeinsamen Checkliste](umzug.md#vor-der-kündigung):

- [ ] Bei Umzug per API: Buchungen ohne Beleg mit dem Skript nachgeholt
- [ ] API-Schlüssel in Haben entfernt und in Lexware Office widerrufen
