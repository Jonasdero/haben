---
title: "Umzug aus FastBill mit Abgleich je Jahr"
description: >-
  Von FastBill zu Haben wechseln: Rechnungen, Gutschriften, Ausgaben, Einnahmen, Angebote, Kunden samt Ansprechpartnern, Artikel und offene Zeiten über die API übernehmen,
  Belege und Buchungsstapel per Skript holen.
---

# Umzug aus FastBill

Haben übernimmt deinen Bestand aus FastBill über die API. Den Ablauf, der für jeden Umzug gilt (Stichtag, offene Posten, Exporte, Abgleich je Jahr, Checkliste), beschreibt [Umzug nach Haben](umzug.md); hier steht, was bei FastBill anders ist. Unter **Archiv › Umzug** wählst du unter **Bisherige Buchhaltung** „FastBill“.

> [!WARNING]
> Der Abruf ist gegen die [API-Dokumentation von FastBill](https://apidocs.fastbill.com/) gebaut, mit nachgestellten Antworten getestet und einmal vollständig gegen ein echtes Konto gelaufen (November 2026). Kündige erst, wenn der Abgleich für jedes Jahr aufgeht.

## Voraussetzungen

- Die **Login-E-Mail** deines FastBill-Kontos und den **API-Schlüssel** aus den Einstellungen deines Kontos in FastBill.
- Deinen **Tarif**: FastBill erlaubt je Konto und Stunde nur eine bestimmte Zahl von Anfragen, Solo 50, Solo-Plus 100, Pro 500 und Premium 1000 ([Grundlagen der API](https://apidocs.fastbill.com/fastbill/en/fundamentals.html)).
- Der Server braucht Zugriff auf `https://my.fastbill.com`.

> [!IMPORTANT]
> Mit E-Mail und API-Schlüssel lassen sich die Daten deines FastBill-Kontos lesen und ändern. Entferne den Zugang nach dem Umzug in Haben; das löscht ihn nur in Haben, nicht in FastBill.

## Schritt 1 und 2

<a id="schritt-1-verbindung-zu-fastbill"></a><a id="schritt-2-kontakte-rechnungen-und-belege-abrufen"></a><a id="andere-api-adresse"></a>Trag Login-E-Mail, Tarif und API-Schlüssel ein und klicke **Prüfen und speichern**. Stimmt der Tarif nicht, wartet der Abruf zu kurz oder unnötig lange. **Alles abrufen** holt dann:

1. **Kunden** als Kontakte mit der Rolle Kunde, siehe [Kunden](#kunden). Lieferanten führt FastBill nicht als Kontakte; sie stehen in den Ausgaben nur als Name.
2. **Rechnungen, Gutschriften und stornierte Rechnungen**, dazu die **Ausgaben** und die **Einnahmen**, die du in FastBill unter „Einnahmen“ erfasst hast, etwa die Gutschrift einer Plattform. Gibt der Tarif die Einnahmen nicht frei, läuft der Abruf mit den übrigen weiter und nennt den Fehler.
3. **Dateien:** je Rechnung und Gutschrift das PDF, je Ausgabe und Einnahme den hochgeladenen Beleg. Manche gibt FastBill nur im Browser heraus, siehe [unten](#belege-die-fastbill-nur-im-browser-herausgibt).
4. **[Wiederkehrende Rechnungen](#wiederkehrende-rechnungen)** und **[Angebote](#angebote)**.

<a id="dauer-und-stundengrenze"></a>**Stundengrenze:** Ist die Grenze deines Tarifs erreicht, wartet der Abruf und zeigt, bis wann. Unter „Verbindung zu FastBill“ steht, wie viele Anfragen in der letzten Stunde frei sind. Andere Programme mit demselben Schlüssel zählen bei FastBill mit, in Haben aber nicht. Artikel und offene Zeiten zählen auf dieselbe Grenze.

### Kunden

| Übernommen | Nicht übernommen |
| --- | --- |
| Name, Adresse, Land, E-Mail, USt-IdNr., Kundennummer, Telefon, Leitweg-ID und DATEV-Debitor; die [Ansprechpartner](kontakte.md#ansprechpartner) mit Name, E-Mail, Telefon und Position als Funktion | Zahlungsziel je Kunde, Bankverbindung, Mandatsreferenz (FastBill nennt kein Datum der Unterschrift, ohne das kein gültiges SEPA-Mandat entsteht) |

Diese Angaben füllen nur leere Felder. Einen Debitor übernimmt Haben nur, wenn er frei ist und im Bereich liegt, wie [beim sevDesk-Umzug](sevdesk.md#kontaktrollen-und-nummern-prüfen); sonst nennt der Abruf den Kunden in der Liste der fehlgeschlagenen Belege, angelegt ist er trotzdem.

### Belege, die FastBill nur im Browser herausgibt

Bei einem Teil der Ausgaben und Einnahmen gibt FastBill die Datei nur an einen angemeldeten Browser heraus. Damit solche Einträge nicht ohne Beleg im unveränderlichen Archiv landen, archiviert Haben sie erst mit Beleg und zeigt unter Schritt 2 den Kasten „Belege, die FastBill nur im Browser herausgibt“:

1. In my.fastbill.com anmelden und die Konsole der Entwicklerwerkzeuge öffnen (F12).
2. In Haben **Skript kopieren**, in der Konsole einfügen und mit Enter starten. Das Skript lädt genau die wartenden Belege und gibt sie als ZIP-Dateien zurück.
3. Die ZIP-Dateien in Haben hochladen.
4. In Schritt 2 **Erneut abrufen**: Haben übernimmt die Einträge jetzt mit ihrem Beleg.

> [!WARNING]
> Füge in die Konsole nur dieses Skript aus deiner eigenen Haben-Instanz ein, nie Code, den dir jemand schickt. Kein Support fragt dich danach ([Skripte im Browser](umzug.md#skripte-im-browser)).

Solange Einträge warten, zeigt der Abgleich den offenen Punkt „Kein Beleg aus FastBill wartet auf seine Datei“. Gibt es zu einem Eintrag wirklich keinen Beleg, übernimmt **Rest ohne Beleg übernehmen** die übrigen beim nächsten Abruf ohne Datei; „Jeder Beleg hat eine Datei“ bleibt dann für das Jahr offen, und an einen archivierten Beleg lässt sich später keine Datei mehr hängen. Ohne Skript lädst du die Belege in FastBill selbst herunter (bei Ausgaben über den Sammeldownload unter **Finanzen › Ausgaben**) und legst sie je Jahr als „Sonstiges“ ab.

### Wie FastBill-Belege abgebildet werden

| In FastBill | In Haben |
| --- | --- |
| Rechnung, Abschlagsrechnung | Rechnung bzw. Abschlagsrechnung |
| Gutschrift | Gutschrift, immer negativ |
| Stornierte Rechnung und ihre Stornogutschrift | beide storniert und ausgeglichen; sie heben sich im Umsatz auf |
| Ausgabe | Eingangsrechnung; mit negativem Betrag Gutschrift des Lieferanten |
| Einnahme | Einnahmebeleg; mit negativem Betrag Einnahme-Gutschrift. Eine stornierte Einnahme übernimmt Haben nicht, weil FastBill keine Gegenbuchung liefert: mit FastBill abgleichen und den Beleg als „Sonstiges“ ablegen |

Eine Gutschrift gilt nur als Storno, wenn sie eine stornierte Rechnung voll aufhebt. Ist eine Rechnung storniert, aber hebt keine Gutschrift sie voll auf, übernimmt Haben sie mit vollem Betrag als „teilstorniert“, und der Abgleich zeigt „Keine Rechnung mit Teilstorno zu prüfen“: Gleiche sie mit FastBill ab.

<a id="zahlungen"></a>**Zahlungen:** Die Einzelzahlungen einer Rechnung kommen mit. Ausgaben nennen nur ein Zahlungsdatum und gelten an diesem Tag als voll bezahlt. Wie Zahlungen im Abgleich zählen, steht unter [Umsatzsteuer je Monat](umzug.md#umsatzsteuer-je-monat).

### Steuerarten im Abgleich

| Umsatzsteuerfall in FastBill | Im Abgleich |
| --- | --- |
| Standard | Kz 81, Kz 86 |
| Innergemeinschaftliche Lieferung | Kz 41 |
| Sonstige Leistung im übrigen Gemeinschaftsgebiet | Kz 21 |
| Ausfuhrlieferung (an Unternehmen oder Privatkunden im Drittland) | Kz 43 |
| Sonstige Leistung im Drittland | Kz 45 |
| Kleinunternehmerregelung | Steuerfrei |
| Lieferung an Privatkunden in der EU | Andere Sätze: ob der Fernverkauf über OSS lief, sagt FastBill nicht |
| nur „innergemeinschaftlich“ | Andere Sätze: ob Lieferung (Kz 41) oder sonstige Leistung (Kz 21), sagt FastBill nicht |

Bei Ausgaben zählt nur die Vorsteuer (Kz 66) im Monat des Belegs.

### Artikel

Artikel kommen in den [Artikelkatalog](rechnungen-texte.md#artikelkatalog), nicht ins Archiv. Der Kasten **Artikel** unter dem Abruf öffnet mit **Artikel aus FastBill übernehmen** den [CSV-Import](csv-import.md#artikel); dort holt **Aus FastBill holen** den Katalog in dieselbe Vorschau wie bei einer Datei.

- **Preis:** FastBill liefert ihn immer netto. Brutto eingegebene Artikel legt Haben mit Endpreis an, auf den Cent gerundet.
- **Einheit und Steuersatz** wie im [Artikel-Import](csv-import.md#artikel), Steuersätze 0, 7 und 19 %; andere und Preise in Fremdwährung zeigt die Vorschau als Fehler.

### Wiederkehrende Rechnungen

Jede Vorlage kommt als [wiederkehrende Rechnung](rechnungen.md#wiederkehrende-rechnungen), **pausiert**, als Entwurf und ohne E-Mail, damit nicht FastBill und Haben dieselbe Rechnung schicken. Stoppe die Vorlage in FastBill, prüfe sie in Haben und hake dann unter **Am Termin** **Vorlage aktiv** an.

- **Nächste Rechnung am** ist das Startdatum aus FastBill, liegt es in der Vergangenheit, der erste Termin ab heute. Prüfe es gegen die letzte Rechnung aus der Vorlage; bei einer Begrenzung auf eine Anzahl Rechnungen auch das Enddatum.
- **Umsatzsteuer** wie unter [Steuerarten](#steuerarten-im-abgleich); alles außer regulär steht mit Hinweis zum Prüfen auf der Seite der Vorlage.
- **Nicht übernommen:** Vorlagen in anderer Währung, mit Rabatt, anderem Steuersatz, nur „innergemeinschaftlich“, Lieferung an Privatkunden, ohne Positionen oder Startdatum oder ohne übernommenen Kunden. Der Abruf nennt sie.
- **Zum Prüfen:** Zahlungsart außer Überweisung, Skonto, Leistungszeitraum, Lieferdatum und Notiz übernimmt Haben nicht; das Zahlungsziel ist das aus deinen Firmendaten.

### Angebote

Angebote liegen danach unter **Archiv › Auftragsdokumente** mit Status, Kontakt, Beträgen und PDF. Sie buchen nichts und zählen nicht zum Abgleich. Fehlt ein PDF, reichst du es auf der Detailseite nach; ein neuer Abruf versucht es auch noch einmal. Schreibst du die Rechnung zu einem Angebot in Haben, trag die Angebotsnummer als **Eigene Auftragsnummer** ein ([Bestellnummer, Auftrag und Lieferschein](rechnungen.md#bestellnummer-auftrag-und-lieferschein)).

### Offene Zeiten

Der Ablauf steht unter [Offene Zeiten](umzug.md#offene-zeiten-fastbill-und-moco). Übernommen werden Arbeitstag, Dauer, abrechenbare Dauer (0 heißt nicht abrechenbar), Tätigkeit und Projektname; Stundensatz ist der des Projekts, sonst der des Kunden in Haben. Nicht übernommen:

- Zeiten, die FastBill einer Rechnung zuordnet; prüfe das bei Rechnungsentwürfen und Stornos in FastBill,
- Zeiten ohne Datum oder Dauer oder mit mehr als 24 Stunden,
- Zeiten zu Projekten in anderer Währung oder zu einem Kunden, der in Haben fehlt, archiviert oder kein Kunde ist,
- Laufzeit, Kostenstelle, Projektnummer und Steuersatz des Projekts; Projekte gibt es in Haben nicht.

<a id="grenzen-des-aktuellen-imports"></a>Die Projektverwaltung und die Dokumentenablage von FastBill übernimmt Haben nicht.

## Schritt 3 bis 5

Offene Posten, Exporte und Abgleich laufen wie unter [Umzug nach Haben](umzug.md#schritt-3-offene-posten-übernehmen). Bei FastBill:

- Die API liefert keine Buchungen und keine Bankumsätze. Lege unter **Import & Export** in FastBill je Geschäftsjahr „Buchungen im DATEV-Format“ als **DATEV-Buchungsstapel** ab, für alle Jahre auf einmal mit dem [Skript](#buchungsstapel-per-skript), und „DATEV XML-Schnittstelle online“ (ZIP mit Rechnungsdaten und Belegbildern) als **Sonstiges**.
- Einen Export für die Betriebsprüfung (IDEA) bietet FastBill nicht an; „IDEA-Export archiviert“ bleibt offen.

### Buchungsstapel per Skript

Den Buchungsstapel erzeugt FastBill nur Monat für Monat. Solange für ein Jahr mit Belegen aus FastBill kein Stapel im Archiv liegt, steht in Schritt 4 eingeklappt „Buchungsstapel per Skript holen“:

1. In my.fastbill.com anmelden und die Konsole der Entwicklerwerkzeuge öffnen (F12).
2. In Haben die Jahre anhaken (anfangs alle außer dem laufenden), **Skript kopieren**, in der Konsole einfügen und mit Enter starten. Das Skript lädt eine ZIP mit den Stapeln herunter.
3. Die ZIP in Schritt 4 mit **Ins Archiv legen** hochladen; Art und Geschäftsjahr gelten für sie nicht. Haben legt jeden Stapel einzeln ab und nennt Jahre ohne Buchungen oder ohne Datei.

> [!WARNING]
> Füge in die Konsole nur dieses Skript aus deiner eigenen Haben-Instanz ein, nie Code, den dir jemand schickt. Kein Support fragt dich danach ([Skripte im Browser](umzug.md#skripte-im-browser)).

| Wenn | Was du tust |
| --- | --- |
| Die Anmeldung lief ab, ein Jahr fehlt | Neu anmelden, das Skript neu kopieren; es holt nur die Jahre ohne Stapel |
| Ein Jahr ohne Buchungen bleibt in der Liste | Beim Kopieren abhaken; Haben legt keinen leeren Stapel ab |
| Du änderst ein Jahr in FastBill noch | Abhaken und erst nach dem Abschluss hochladen: Ein Stapel im Archiv lässt sich nicht ersetzen |

## Vor der Kündigung

Zur [gemeinsamen Checkliste](umzug.md#vor-der-kündigung):

- [ ] Kein Beleg aus FastBill wartet mehr auf seine Datei aus dem Browser-Skript
- [ ] Angebote im Archiv, fehlende PDFs nachgereicht
- [ ] DATEV-XML-Export je Jahr als „Sonstiges“ abgelegt
- [ ] Wiederkehrende Rechnungen in FastBill gestoppt, in Haben geprüft und aktiviert
- [ ] Offene Zeiten übernommen oder in FastBill abgerechnet
