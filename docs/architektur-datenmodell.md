---
title: "Datenmodell von Haben: Tabellen und ihr Schutz"
description: >-
  Schutzklassen und Tabellen von Haben mit Zweck und Schutz durch Trigger: Stammdaten, Rechnungen,
  Belege, Buchhaltung, Bank, Umsatzsteuer, Lohn, Archiv und Protokoll.
# Für Entwickler: nicht in der Suche der Website (entwicklung.md, „Navigation und Suche“)
search:
  exclude: true
---

# Datenmodell

Hier steht je Tabelle ihr Zweck und ihr Schutz. Die Spalten stehen in `apps/web/src/server/db/schema.ts`, die Trigger in `apps/web/drizzle/`; wie Sperren, Audit-Log und Siegel technisch arbeiten, unter [Unveränderbarkeit und Manipulationserkennung](architektur.md#unveränderbarkeit-und-manipulationserkennung). Beträge sind ganze Cent, Steuersätze Basispunkte ([Konventionen](entwicklung.md#konventionen)).

## Schutzklassen

| Schutz | Wirkung | Beispiele |
| --- | --- | --- |
| gesperrt ab Festschreibung | `UPDATE` und `DELETE` abgelehnt, sobald `locked_at` gesetzt ist; versiegelt | `journal_entries`, `invoices`, `documents`, `vat_returns`, `quotes`, `payslips` |
| gesperrt mit … | Abhängige Zeilen: Einfügen, Ändern und Löschen abgelehnt, wenn der Kopf festgeschrieben ist; Teil seines Siegels | `journal_lines`, `invoice_lines`, `invoice_taxes`, `document_amounts`, `document_splits` |
| nur anhängen | `UPDATE` und `DELETE` immer abgelehnt; Korrektur per Gegenzeile; manche mit eigenem Siegel | `audit_log`, `seals`, `bank_transactions`, `allocations`, `cash_entries`, `vat_return_submissions` |
| versioniert | jede Änderung als neue Version; löschbar, solange nichts darauf verweist (Fremdschlüssel), die Versionen bleiben | `contacts` mit `contact_versions` |
| teilweise fest | Einzelne Spalten ab einem Ereignis fest | `company` (Kontenrahmen, Versteuerung, Rechtsform ab der ersten Buchung; Beginn des Wirtschaftsjahres ab der ersten Buchung oder dem ersten Jahresabschluss), `assets` (ab der ersten AfA), Nummernkreise (Zähler darf nicht sinken) |
| Audit | Änderbar, jede Änderung im Audit-Log | Einstellungen, Artikel, Vorlagen |
| ohne Audit | Abgeleitete Daten oder Zugangsdaten | Sitzungen, Protokolle der API-Aufrufe |

Geschützte Tabellen und solche, deren Löschen das Audit-Log aufzeichnet, lehnen zusätzlich `TRUNCATE` ab. Geheimnisse stehen nur verschlüsselt in `ciphertext`-Spalten und nie im Audit-Log.

## Stammdaten

| Tabelle | Zweck | Schutz |
| --- | --- | --- |
| `year_closings` | Abgeschlossene Geschäftsjahre (GmbH, UG) mit Zahl und Prüfwert der Buchungen; `year` ist das Kalenderjahr, in dem das Wirtschaftsjahr endet (`company.wirtschaftsjahr_beginn`) | Nur anhängen; Buchungen mit Datum in einem abgeschlossenen Wirtschaftsjahr abgelehnt; Audit |
| `company` | Firmendaten mit Gläubiger-ID für Lastschriften, Rechtsform, Versteuerungsart, Kontenrahmen, Zahlungsziel, Rechnungsformat, Vorgabe ohne Vorsteuerabzug, erste Voranmeldung und erste Jahreserklärung aus Haben, Zeichen in der Navigation, Namenszusatz und abweichende Postanschrift für die Belege, eigene Belegtexte je Slug und Sprache, Schalter für Sphären und für mehrere Betriebe | Kontenrahmen, Versteuerung und Einschalten von § 19 gesperrt, sobald im laufenden Kalenderjahr gebucht ist; Beginn des Wirtschaftsjahres ab der ersten Buchung oder dem ersten Jahresabschluss |
| `kleinunternehmer_changes` | [Kleinunternehmer-Verlauf](architektur.md#firmendaten-und-steuerstatus) mit Stand, Tag der Umstellung oder angegebenem Tag und Kettenposition der Firmendaten | nur anhängen über den Trigger auf `company`, Audit, kein `TRUNCATE` |
| `einrichtung` | [Fragen zur Einrichtung](einrichtung.md#fragen-zur-einrichtung): ausgeblendete Menüpunkte (Pfad) und Funktionen, wann die Fragen zuletzt durchgegangen sind und ob Rechtsform oder Kleinunternehmer mit „weiß ich nicht“ offen sind | Audit, kein `TRUNCATE` |
| `elster_certificates` | ELSTER-Zertifikatsdatei, verschlüsselt | Audit ohne Chiffrat und PIN |
| `contacts` | Kunden und Lieferanten, mit Herkunft aus Lexoffice und externer Referenz eines Dienstes (`external_source`, `external_id`, zusammen eindeutig) | versioniert, löschbar, solange nichts darauf verweist, Audit, kein `TRUNCATE` |
| `contact_versions` | Stand eines Kontakts je Version, auch nach dessen Löschen (ohne Fremdschlüssel) | nur anhängen, Audit |
| `tags` | Tags (#2377): Name bis 40 Zeichen ohne Komma, eindeutig ohne Rücksicht auf Groß- und Kleinschreibung | löschbar, Audit, kein `TRUNCATE` |
| `contact_tags` | Zuordnung eines Tags zu einem Kontakt, nicht Teil der Kontaktversion | löschbar, Audit, kein `TRUNCATE` |
| `bankverbindungen` | Weitere Zahlungskonten für Rechnungen und Angebote: Bezeichnung, IBAN (eindeutig), BIC, Bank, Kontoinhaber | löschbar, Audit |
| `contact_persons` | Ansprechpartner eines Kontakts, höchstens ein aktiver davon Standard für neue Belege (eindeutiger Teilindex, `CHECK`) | löschbar, solange kein Angebot, keine Rechnung und keine Vorlage einer wiederkehrenden Rechnung auf die Person zeigt (Fremdschlüssel), Audit, kein `TRUNCATE` |
| `contact_notes` | Notizen am Kontakt (#2378): Text, Autor und Zeit, letzte Änderung, bei übernommenen Quelle und Kennung dort (zusammen eindeutig) | löschbar, Audit (im Jahresarchiv ohne Text), kein `TRUNCATE` |
| `contact_files` | Unterlagen am Kontakt (#4066): PDF oder Bild im Dokumentenspeicher mit Bezeichnung, Datum und Benutzer, je Kontakt jede Datei einmal | Bezeichnung und Datum änderbar, löschbar, Audit (im Jahresarchiv ohne Bezeichnung, Dateiname, Größe und Prüfsumme), kein `TRUNCATE` |
| `sepa_mandates` | SEPA-Lastschriftmandate eines Kunden: Mandatsreferenz (eindeutig ohne Rücksicht auf Groß- und Kleinschreibung), Datum der Unterschrift, CORE oder B2B, Sequenz des ersten Einzugs aus Haben, letzter Einzug vor Haben, Kontoinhaber, IBAN, BIC | nur anhängen, Audit |
| `sepa_mandate_files` | Unterschriebenes Mandat als PDF im Dokumentenspeicher (SHA-256) | nur anhängen, Audit |
| `sepa_mandate_revocations` | Widerruf eines Mandats mit Tag und Grund | nur anhängen, Audit |
| `ustid_bestaetigungen` | Bestätigungen ausländischer USt-IdNrn. beim BZSt | nur anhängen, Audit, kein `TRUNCATE` |
| `datev_personenkonten` | Debitoren und Kreditoren, die ein DATEV-Export geschrieben hat, je Kontakt und Rolle die erste Ausgabe | nur anhängen, Audit; ab dem ersten Export ist die Nummer am Kontakt fest |
| `reserved_ledger_accounts` | Freigehaltene Debitoren und Kreditoren gelöschter Kontakte aus einem Umzug und jeder Sammelkreditor des DATEV-Exports, auch ein früherer (Rolle, Nummer, Herkunft, Name) | nur anhängen, Audit |
| `bank_accounts` | Bankkonten, über die IBAN zugeordnet; Kreditkarten auch ohne IBAN; Konten bei einem Zahlungsdienstleister (`provider`) ohne IBAN, betrieblich mit Verrechnungs- oder Bank-Sachkonto, privat (`purpose`) ohne beides | [Ausschließen](bank.md#fremdes-konto-ausschließen) prüft ein Trigger, nach `closed_on` (stillgelegt) kein Umsatz mehr und nie zugleich ausgeschlossen, Verrechnungs- und Sachkonto, beim Zahlungsdienstleister auch der Zweck, fest ab dem ersten zugeordneten Umsatz oder Anfangsbestand, höchstens ein Konto beim Öffnen gezeigt (`open_by_default`, nie stillgelegt oder ausgeschlossen), Audit |
| `beleg_layouts` | Eigene Belegvorlagen: Name, Art, Typst-Quelltext, SHA-256, Version des Feldvertrags, Pakete und `approved_sha256` (Freigabe der Pakete für genau diesen Quelltext) | Audit mit Quelltext |
| `custom_fonts` | Eigene Schriften für eigene Layouts: Familie und Schnitt aus der Datei, Dateiname, Datei, SHA-256 (eindeutig), `embedding_restricted` | Audit ohne Schriftdaten (mit SHA-256), kein `TRUNCATE` |
| `letterhead_profiles` | [Markenprofile](beleggestaltung.md#markenprofile): Name, Gestaltung als JSON, Logo (PNG oder JPEG) und Briefpapier (PNG, JPEG oder geprüftes PDF) mit SHA-256, Marke, E-Mail, Telefon, Website, Zahlungskonto, Absender, Vorlagen (als JSON) und Signatur der E-Mails und Belegtexte je Slug und Sprache; leer gilt die Firma. `default_kost1_id` und `default_kost2_id` sind die Kostenstellen für neue Rechnungspositionen. Kontakte, Entwürfe von Rechnung und Angebot und Serienrechnungen verweisen darauf (`letterhead_profile_id`, gelöscht `NULL` = Standardprofil) | höchstens ein Standardprofil, Akzentfarbe nur `#RRGGBB`, festgeschriebene Rechnungen und Angebote ohne Verweis (das Profil steht im Verkäufer), Audit ohne Bilddaten (mit SHA-256) |
| `custom_pages` | [Eigene Seiten](eigene-seiten.md): Name, Adresse, Position und Öffnen im Rahmen, im neuen oder im selben Tab | Audit |
| `procedure_details` | [Angaben zum Betrieb](verfahrensdokumentation.md#angaben-zum-betrieb) für die Verfahrensdokumentation (Verantwortliche, Ort der Aufbewahrung, Papierbelege, Kasse, Betrieb des Servers, Datensicherung, Ablage von Schlüsseln, Ergänzungen) | Audit, kein `TRUNCATE` |
| `exchange_rates` | Umsatzsteuer-Umrechnungskurse (§ 16 Abs. 6 UStG) je Währung und Monat, vom BMF abgerufen oder von Hand eingetragen | Audit |

## Rechnungen und Belege

| Tabelle | Zweck | Schutz |
| --- | --- | --- |
| `invoices` | Ausgangsrechnungen, Stornos und Korrekturen mit PDF (im [Dokumentenspeicher](architektur.md#dateiablage) unter `pdf_sha256`, ältere Zeilen in `pdf`), XML, SHA-256 und umsatzsteuerlicher Behandlung | gesperrt ab Festschreibung, Audit ohne PDF/XML |
| `recurring_invoices` | Vorlagen für wiederkehrende Rechnungen: Positionen, Intervall als Dauer nach ISO 8601, nächster Termin, Modus (Entwurf oder festschreiben), Zahlungsart, Ansprechpartner des Kunden | Audit |
| `recurring_invoice_attachments` | PDF-Anhänge einer Vorlage für wiederkehrende Rechnungen: Dateiname, Größe, SHA-256, `next_only` für nur die nächste Rechnung; der Lauf legt sie als `invoice_attachments` an die Rechnung | änderbar, Audit |
| `dunnings` | Zahlungserinnerungen und Mahnungen mit Stufe, Frist, Gebühr, Pauschale, Zinsen und PDF (im [Dokumentenspeicher](architektur.md#dateiablage) unter `pdf_sha256`, ältere Zeilen in `pdf`) | nur anhängen, Audit mit SHA-256 statt PDF |
| `dunning_holds` | Rechnungen, die bis zu einem Datum nicht gemahnt werden, mit internem Grund (#4051); außerhalb jedes Siegels | löschbar, Audit, kein `TRUNCATE` |
| `invoice_lines` | Positionen einer Rechnung: Bezeichnung, optionaler mehrzeiliger Text, Artikelnummer, Einzelpreis wie eingegeben, Positionsrabatt wie eingegeben, Zeilennetto nach Rabatt, Kennzeichen Arbeits-, Maschinen- und Fahrtkosten mit Anteil in Prozent oder als Betrag, Gliederung, abgerechneter Lieferschein (`delivery_note_id`) | gesperrt mit der Rechnung, Audit |
| `invoice_taxes` | Netto und Umsatzsteuer je Steuersatz, beim Speichern des Entwurfs berechnet, bei einer Korrektur beim Festschreiben noch einmal aus dem Gesamtstand, beim Storno die negierten Werte des stornierten Belegs | gesperrt mit der Rechnung, Audit |
| `invoice_attachments` | Zusätzliche PDF-Anhänge einer Rechnung: Dateiname, Größe, SHA-256 der Datei im Dateisystem (wie bei Belegen) | gesperrt mit der Rechnung, im Siegel der Rechnung, Audit |
| `invoice_post_attachments` | Nachgereichte PDF-Anhänge an einer festgeschriebenen Rechnung: Dateiname, Größe, SHA-256 (§ 147 Abs. 1 Nr. 3 AO); Rechnung und Siegel bleiben unverändert | nur anhängen ab Festschreibung, kein `TRUNCATE`, Audit |
| `invoice_number_counters` | Letzte Nummer je Kreis (Jahr, durchlaufend, je Kunde); springt hinter eine übernommene Fremdrechnung im eigenen Format | darf nicht sinken, Audit |
| `quotes` | Angebote mit Gültigkeit, Revision und ersetzter Fassung ([Neue Revision](angebote.md#neue-revision)), PDF (im [Dokumentenspeicher](architektur.md#dateiablage) unter `pdf_sha256`, ältere Zeilen in `pdf`), SHA-256, Bestell-, Auftrags- und Lieferscheinnummer wie bei `invoices`, externe Referenz aus der REST-API, Gesamtrabatt, Zahlungsplan und ob er in die Auftragsbestätigung kommt, Antwort des Kunden und daraus entstandener Rechnung | gesperrt ab Festschreibung bis auf Antwort und Rechnung, versiegelt, Audit ohne PDF |
| `quote_lines` | Positionen eines Angebots: Bezeichnung, optionaler mehrzeiliger Text, Artikelnummer, Positionsrabatt, Art, Kennzeichen `arbeitskosten` mit Anteil und Gliederung wie bei der Rechnung | gesperrt und versiegelt mit dem Angebot, Audit |
| `quote_attachments` | Zusätzliche PDF-Anhänge eines Angebots, wie `invoice_attachments`: Dateiname, Größe, SHA-256 der Datei im Dateisystem | gesperrt und versiegelt mit dem Angebot, Audit |
| `quote_default_attachments` | Standardanhänge für Angebote aus den Einstellungen: Dateiname, Größe, SHA-256 | änderbar, Audit |
| `order_confirmations` | Festgeschriebene Auftragsbestätigungen: Nummer im Format `company.order_confirmation_number_format`, Kreis wie bei Rechnungen (Jahr oder 0 für durchlaufend), Belegdatum, Kunde, Angebot, externe Referenz aus der REST-API, Belegdaten als JSON und PDF (im [Dokumentenspeicher](architektur.md#dateiablage) unter `pdf_sha256`, ältere Zeilen in `pdf`) | nur anhängen, TRUNCATE gesperrt, Audit mit SHA-256 statt PDF |
| `quote_choices` | Auswahl des Kunden: gewählte optionale und alternative Positionen eines festgeschriebenen Angebots | nur anlegen und löschen, fest ab der ersten festgeschriebenen, nicht stornierten Rechnung zum Angebot, Audit |
| `delivery_note_drafts` | Lieferscheine im Entwurf, zu einer festgeschriebenen Auftragsbestätigung oder frei ohne sie: Datum, Lieferdatum, Fußtext (`note`), Lieferanschrift, externe Referenz aus der REST-API, bei einer Korrektur der ersetzte Lieferschein. Zur Bestätigung Mengen und Ergänzung der Beschreibung je ihrer Positionen; frei Kontakt oder eingetippter Empfänger (höchstens eins), die Positionen selbst und gegebenenfalls die Rechnung, aus der er kommt | änderbar, Audit, TRUNCATE gesperrt |
| `delivery_notes` | Festgeschriebene Lieferscheine: Nummer im Format `company.delivery_note_number_format`, Kreis wie bei Auftragsbestätigungen, Kunde (leer beim eingetippten Empfänger), Auftragsbestätigung oder Rechnung (höchstens eins, leer beim freien), Inhalt wie gesetzt, PDF (im [Dokumentenspeicher](architektur.md#dateiablage) unter `pdf_sha256`, ältere Zeilen in `pdf`) und externe Referenz des Entwurfs; bei einer Korrektur der ersetzte Lieferschein | nur anhängen, Audit, TRUNCATE gesperrt |
| `delivery_note_cancellations` | Storno eines festgeschriebenen Lieferscheins: Lieferschein und Tag des Stornos | nur anhängen, Audit, TRUNCATE gesperrt |
| `quote_number_counters` | Letzte Angebotsnummer je Kreis wie bei `invoice_number_counters` | darf nicht sinken, Audit |
| `order_confirmation_number_counters`, `delivery_note_number_counters` | Letzte Nummer der Auftragsbestätigungen bzw. Lieferscheine je Kreis (Jahr oder durchlaufend), ohne Kreis je Kunde | darf nicht sinken, Audit, TRUNCATE gesperrt |
| `documents` | Eingangsbelege | gesperrt ab Buchung, Teil des Siegels, Audit |
| `document_amounts` | Beträge eines Belegs je Steuersatz und Vorsteueranteil des Satzes (`vorsteuer_anteil`: im Entwurf die abweichende Angabe, leer = Beleganteil; gebucht der angewandte, leer bei einem gemischten Satz) | gesperrt mit dem Beleg, Audit |
| `extraction_key` | Zugang der KI-Auslesung aus den Einstellungen (Anthropic, OpenAI, OpenRouter, Ollama oder eigener Dienst; eine Zeile), Schlüssel verschlüsselt in `ciphertext` | Audit ohne den Schlüssel |
| `recurring_documents` | Dauerbelege mit Positionen und Privatanteil als Entnahmezeile | änderbar, Audit; die Belege selbst wie jeder Beleg |
| `recurring_document_dismissals` | Gegenparteien (IBAN, sonst Name), deren regelmäßige Abbuchung nicht mehr als Dauerbeleg vorgeschlagen wird (#4063); außerhalb jedes Siegels | Audit, kein `TRUNCATE` |
| `document_splits` | Positionen eines Belegs (#271, #1975, [Entscheidung](adr/belege-positionen.md)); an einer Entnahme in `allocation`, wie ihr Betrag entstand ([Entscheidung](adr/positionen-allocation.md)); `vorsteuer_anteil` hält beim Buchen den Abzug je Position fest und ist bei einem gemischten Satz die Quelle; `asset_number` nennt bei Anlagegütern die Anlage der Position (leer oder 1 = Angaben am Beleg, ab 2 `documents.further_assets`, #1469) | gesperrt mit dem Beleg, Teil seines Siegels, Audit |
| `file_texts` | Text von Dateien für die Suche, aus der Datei gelesen (#2160, [Entscheidung](adr/suche-pdf-text.md)) oder als OCR-Text mit dem Beleg hochgeladen (`source` = `api-ocr`, #1685), dann auch für die KI-Auslesung | abgeleitet, bis auf den hochgeladenen Text neu erzeugbar, kein Siegel, Audit, kein `TRUNCATE` |
| `document_cancellations` | Storno eines gebuchten Belegs: Beleg, Gegenbuchung, Datum der Gegenbuchung (im noch nicht gemeldeten Zeitraum der Belegbuchung deren Datum, sonst Tag des Stornos), Grund | nur anhängen, Audit, Siegel |
| `document_hospitality` | Angaben zur Bewirtung an einem Beleg ([Bewirtung](belege-bewirtung.md)): je Änderung eine Fassung mit Anlass, Teilnehmern, Ort, Tag, Höhe, Trinkgeld, Person, Zeitpunkt und ob bestätigt. Es gilt die jüngste. Ohne Fremdschlüssel: Die Fassungen eines gelöschten Entwurfs bleiben | nur anhängen, Audit, nicht Teil des Siegels am Beleg |
| `articles` | Artikel und Leistungen zum Einfügen in Rechnungen, Angebote und direkte Auftragsbestätigungen: Bezeichnung, optionaler mehrzeiliger Text, beides optional auf Englisch, Preis netto oder brutto, Steuersatz, Vorgabe `arbeitskosten` mit Anteil (§ 35a EStG), Namen der Pflichtfelder (`required_fields`; ihre Werte stehen als Zeilen in `invoice_lines.detail`), archivierbar | änderbar, Audit |
| `article_discounts` | Je Artikel und Kunde ein Rabatt in Basispunkten oder Cent je Einheit | änderbar, Audit, kein `TRUNCATE` |
| `units` | Eigene Mengeneinheiten: Bezeichnung und Code nach UN/ECE Rec. 20/21 für BT-130, archivierbar | Löschen und Ändern von Bezeichnung und Code gesperrt, Audit |
| `text_blocks` | Textbausteine: Kopf- oder Fußtext zum Einfügen in Rechnungen, Angebote und wiederkehrende Rechnungen, optional einem Kunden zugeordnet oder als Standard einer Belegart, für alle Marken oder ein Markenprofil, archivierbar und löschbar | änderbar, Audit |

## Buchhaltung, Bank und Umsatzsteuer

| Tabelle | Zweck | Schutz |
| --- | --- | --- |
| `journal_entries` | Buchungen mit Herkunft (Rechnung, Beleg, Zuordnung, Lohnabrechnung …), Verweis auf die stornierte Buchung und bei einer GbR die Beteiligtennummer einer Einlage oder Entnahme | geschrieben nur von `ledger.post`; gesperrt ab Entstehung, Soll = Haben beim Sperren (festgeschrieben wird erst nach den Zeilen), beim Commit festgeschrieben, Kontenrahmen = Firmendaten, Audit |
| `journal_lines` | Buchungszeilen mit Konto, Soll, Haben, Steuerschlüssel, Kostenstellen und `euer_gruppierung` (hält durch Kostenstellen geteilte Zeilen für die EÜR-Rundung zusammen) | gesperrt mit der Buchung |
| `own_accounts` | Eigene Sachkonten | Nummer, Kontenrahmen und Elternkategorie fest, Audit, Sperre gegen `TRUNCATE` |
| `cost_centers` | Eigene Kostenstellen: Dimension, Kennung (DATEV-Format, 1 bis 36 Zeichen, eindeutig je Dimension), Name, `sphaere` (nur KOST1, Sphäre oder Sammelposten), `betrieb_id` (nur KOST1, Betrieb eines Einzelunternehmens, nie zugleich mit einer Sphäre) und `archived_at` | Kennung, Dimension, Sphäre und Betrieb fest, kein Löschen, Audit, Sperre gegen `TRUNCATE` |
| `betriebe` | Betriebe eines Einzelunternehmers: Name (eindeutig ohne Rücksicht auf Groß- und Kleinschreibung), Einkunftsart, `is_fallback` (der Betrieb für Buchungszeilen ohne KOST1) und `ohne_vorsteuerabzug` (leer wie die Firmendaten, sonst mit oder ohne Abzug) und optional eigene Steuernummer mit Bundesland und W-IdNr | Kein Löschen, höchstens ein Fallback, Steuernummer nur mit Bundesland, W-IdNr nach Muster, Audit, Sperre gegen `TRUNCATE` |
| `cash_entries` | Kassenbuch: jede Bewegung der Barkasse mit lückenloser Nummer, Beleg oder Art, Buchung | nur anhängen, Bareinnahme nur auf eine festgeschriebene Rechnung, Audit |
| `cash_entry_files` | Belege zu Einlage, Entnahme, Abhebung und Einzahlung mit Verweis auf die Datei im Dokumentenspeicher (SHA-256) | nur anhängen, je Zeile jede Datei einmal, Audit, `TRUNCATE` gesperrt |
| `cash_counts` | Zählungen der Kasse: Zeitpunkt, Person, Anzahl je Schein und Münze, Summe, Bestand laut Kassenbuch mit letzter Nummer, Bemerkung | nur anhängen, Audit, `TRUNCATE` gesperrt |
| `bank_imports` | Auszugsdateien und Bankabrufe mit SHA-256, Zeitraum, Salden und gegebenenfalls eigener CSV-Zuordnung | nur anhängen, Audit |
| `amazon_sp_connections` | Zugang zur Selling Partner API von Amazon, genau eine Zeile | Audit ohne `ciphertext`, TRUNCATE gesperrt |
| `amazon_settlement_reports` | Protokoll der Amazon-Abrechnungen: je übernommener Abrechnung (Datei oder Abruf) und je Versuch des Abrufs ohne Übernahme eine Zeile mit Quelle, Settlement-ID, Marktplatz, Währung, Zeitraum, Ergebnis (`kein_kurs`: der Umrechnungskurs fehlt, der nächste Abruf versucht es erneut), Konto und Import | nur anhängen, Audit, TRUNCATE gesperrt |
| `abruf_laeufe` | Protokoll der Abrufe von Amazon, Etsy, PayPal, Stripe, eBay, Bankverbindungen und Wechselkursen: je Lauf Anbieter, Verbindung, Auslöser (Zeitplan oder von Hand), Start und Ende, Ergebnis, neue Transaktionen sowie neue und geänderte Kurse, bereinigter Fehlertext und die betroffenen Konten oder Amazon-Reports | nur anhängen, Audit, TRUNCATE gesperrt |
| `bank_import_transactions` | Ordnet einem Enable-Banking-Abruf bereits vorhandene Umsätze aus einem früheren Abruf, einer Datei oder FinTS zu. Neue Umsätze sind über ihren ursprünglichen Import verbunden. | nur anhängen, Audit, kein `TRUNCATE` |
| `bank_duplicate_reviews` | Verdachtspaare aus Bankabruf oder Bestandsprüfung und manuell gewählte Paare | nur anhängen, Audit, kein `TRUNCATE` |
| `bank_duplicate_decisions` | Entscheidungen zu diesen Paaren und Gegenzeilen, die jeweils eine konkrete Entscheidung aufheben | nur anhängen, Audit, kein `TRUNCATE` |
| `bank_duplicate_check` | Abschluss der einmaligen Prüfung bestehender Bankumsätze auf Dubletten, auch ohne Treffer | nur anhängen, Audit, kein `TRUNCATE` |
| `bank_transactions` | Importierte Umsätze mit Hash zur Deduplizierung | nur anhängen, Audit |
| `bank_pending_transactions` | Vorgemerkte Umsätze des letzten Kontoabrufs (#1394): Konto, Tag (soweit die Bank ihn nennt), Betrag, Gegenseite, Zweck; nur zur Anzeige, der nächste Abruf ersetzt sie | löschbar, Audit (ohne Gegenseite, IBAN und Zweck), kein `TRUNCATE` |
| `bank_statements` | Kontoauszug als Datei (#2546): Konto, Datei (SHA-256, Typ), Zeitraum, Nummer, Salden, `locked_at` | Entwurf änderbar, festgeschrieben gesperrt und versiegelt; eine Datei nur an einem nicht stornierten Auszug; Audit, kein `TRUNCATE` |
| `bank_statement_transactions` | Umsätze eines Kontoauszugs | nur am Entwurf änderbar, Teil des Siegels; Trigger prüft das Konto und höchstens einen nicht stornierten Auszug je Umsatz; Audit, kein `TRUNCATE` |
| `bank_statement_cancellations` | Storno eines festgeschriebenen Kontoauszugs, höchstens eines | nur anhängen, versiegelt, Audit, kein `TRUNCATE` |
| `bank_manual_entries` | Von Hand eingetragener Umsatz: Umsatz aus einem eigenen Import im Format `hand`, wer und wann; ein Storno als Gegenzeile mit `reverses_id` | nur anhängen, Trigger prüft Import „hand“ und beim Storno gleiches Konto, gleichen Tag und Gegenbetrag; höchstens ein Storno je Eintrag; Audit |
| `bank_manual_entry_references` | Fundstelle eines Eintrags auf dem Kontoauszug oder in der Kontoübersicht des Zahlungsdienstleisters, bis 200 Zeichen; je Nachtrag eine Zeile, es gilt die letzte | nur anhängen, Audit |
| `import_sources` | Quellenbindung des Importvertrags: Konto, Kennung beim Anbieter und Stichtag (erster Tag, den die Quelle liefert, gesetzt mit der Bindung), eindeutig je Anbieter und Kennung | nur anhängen, Audit |
| `import_batches` | Angenommene Lieferungen mit Prüfwert, Fenster, offenen Ereignissen, nachweislich mehrfach vergebenen Enable-Banking-Referenzen und dem Abrufstand danach | nur anhängen, Audit |
| `import_movements` | Quellenidentität: Ereignis und Komponente mit buchungsrelevantem Kern, den gelieferten Referenzen und dem Umsatz in `bank_transactions` | nur anhängen, Audit |
| `import_conflicts` | Konflikt im Abruf | nur anhängen, Audit |
| `import_resolutions` | Entscheidung zu einem Konflikt, genau eine: bisherigen behalten oder als weiteren Umsatz übernehmen (dann mit dem neuen Umsatz) | nur anhängen, Audit |
| `sepa_transfers` | Erzeugte SEPA-Dateien (pain.001) mit Auftraggeberkonto, Ausführungsdatum, Anzahl, Summe und XML | nur anhängen, Audit mit SHA-256 statt XML |
| `sepa_transfer_items` | Je Beleg eine Überweisung der Datei: EndToEndId (eindeutig), Betrag, Skonto, Empfänger, IBAN, Verwendungszweck | nur anhängen, Audit |
| `sepa_direct_debits` | Erzeugte Lastschriftdateien mit Gläubigerkonto, Anzahl, Summe und XML | nur anhängen, Audit mit SHA-256 statt XML |
| `sepa_direct_debit_items` | Je Rechnung eine Lastschrift der Datei: Mandat, Sammler, EndToEndId (eindeutig), Verfahren, Sequenz (FRST, RCUR), Einzugstag, Betrag, Konto, Verwendungszweck | nur anhängen, Audit |
| `document_iban_decisions` | Entscheidung je Beleg, welche IBAN gilt, wenn die E-Rechnung (BT-84) eine andere nennt als der Kontakt: Kontakt- und Rechnungs-IBAN beim Entscheiden, Wahl, Person | nur anhängen, Audit |
| `bank_connections` | Zustimmungen für den Kontoabruf über Enable Banking: Bank, Status, Ablauf, beim Verbinden gewählter Abrufbeginn, die freigegebenen Konten in Euro mit IBAN und die gewählten mit Abrufstand | Audit ohne Chiffrat |
| `allocations` | Zuordnung eines Umsatzes (ganz oder teilweise); die Rückzahlung einer Überzahlung verweist mit `overpayment_id` auf die Überzahlung (Check: nur bei der Art `ueberzahlung`, Pflicht beim Ausgang) | nur anhängen, Betragsprüfung, Bezug nur zu einer abgegebenen Voranmeldung, Audit |
| `allocation_notes` | Notiz zu einer Direktbuchung, jede Fassung eine Zeile mit Benutzer, die jüngste gilt, eine leere entfernt sie | nur anhängen, Audit, `TRUNCATE` gesperrt |
| `allocation_files` | Externe PDF-Belege je steuerfreier Direktbuchung mit Verweis auf die Datei im Dokumentenspeicher (SHA-256) | nur anhängen, Audit, `TRUNCATE` gesperrt |
| `bank_neutralizations` | Verrechnung zweier gegenläufiger Umsätze desselben Kontos, die zusammen null ergeben, mit Notiz und Person | nur anhängen, Trigger prüft Konto, Summe, keine Zuordnung und höchstens eine gültige Verrechnung je Umsatz; Zuordnung auf einen verrechneten Umsatz lehnt ein Trigger ab; Audit |
| `write_offs` | Ausbuchung des Rests einer Rechnung oder eines Belegs: gewährtes oder erhaltenes Skonto, Forderungsausfall, Kursdifferenz | nur anhängen, Audit |
| `document_settlements` | Verrechnung zweier Eingangsbelege desselben Lieferanten ohne Zahlung: zwei Zeilen je Verrechnung, Betrag mit Vorzeichen, ein Tag der Aufrechnung, Aufhebung per Gegenzeile; verbraucht ein Beleg eine Aufladung, eine Zeile mit deren Zuordnung in `counter_allocation_id` | nur anhängen, Audit, TRUNCATE gesperrt, Betrag ungleich null, genau ein Gegenbeleg oder eine Aufladung, zwei verschiedene Belege, Aufhebung höchstens einmal je Zeile |
| `invoice_settlements` | Verrechnung einer Ausgangsrechnung mit ihrer Kundenkorrektur ohne Zahlung: zwei Zeilen je Verrechnung mit gemeinsamer `settlement_id`, Betrag mit Vorzeichen, ein Tag der Aufrechnung, Aufhebung per Gegenzeilpaar | nur anhängen, Audit, TRUNCATE gesperrt, Betrag ungleich null, zwei verschiedene Belege, Aufhebung höchstens einmal je Zeile |
| `business_plans` | Plan für die BWA (#1611), einer je Wirtschaftsjahr: Zeitraum, Zeitraum der Vorbelegung, Verteilung, Regler gesamt und je Kostenart, Version gegen gleichzeitiges Speichern | änderbar und löschbar, Audit, `TRUNCATE` gesperrt |
| `business_plan_values` | Zeilen des Plans: je Kostenart und Herkunft Beträge für jeden Monat, dazu die Basis vor dem Regler und der Grund, wenn die Zeile nicht zählt | änderbar und löschbar, Audit, `TRUNCATE` gesperrt |
| `loans` | Aufgenommene Darlehen: Name, Geber, Restlaufzeit, Verwendung, Restschuld zum Stichtag bei Übernahme, Vorgabe für KOST1 und KOST2 | Geber, Restlaufzeit, Verwendung und Restschuld fest nach der ersten Zuordnung (Trigger), Audit |
| `vat_returns` | Voranmeldungen je Monat oder Quartal mit Kennzahlen, berechnet oder überschrieben; Kz 64 (§ 15a) nur von Hand, leer bei Anmeldungen von vor 0495; Kz 87 (0 % nach § 12 Abs. 3 UStG) leer bei Anmeldungen von vor 0535 | gesperrt nach Echtübermittlung oder Abgabevermerk, Audit |
| `vat_return_filings` | Abgabevermerk einer außerhalb von Haben abgegebenen Voranmeldung: Tag, Transferticket, Kz 83 laut Protokoll, Protokoll-PDF im Dokumentenspeicher (SHA-256), Haken „Schon außerhalb von Haben bezahlt“ (`paid_in_previous_books`: ohne Zahlung mit Bezug kein offener Posten) | nur anhängen, nur zusammen mit der Festschreibung der Anmeldung in derselben Transaktion, mit deren Transferticket und Kz 83 (beim Commit geprüft), im Siegel der Voranmeldung, Audit |
| `vat_frequencies` | Voranmeldungszeitraum ab Jahr und Quartalsbeginn: monatlich, vierteljährlich oder keine Voranmeldung, dann auf Wunsch mit jährlicher Zusammenfassender Meldung | Audit |
| `vat_extensions` | Dauerfristverlängerung je Jahr mit angemeldeter Sondervorauszahlung, aus der Echtübermittlung oder von Hand | Audit |
| `vat_extension_submissions` | Prüfungen und Übermittlungen des Antrags auf Dauerfristverlängerung (USt 1 H) mit XML und Protokoll | nur anhängen, Audit mit SHA-256 statt PDF und XML |
| `zm_submissions` | Prüfungen und Übermittlungen der Zusammenfassenden Meldung je Quartal oder Kalenderjahr mit den gemeldeten Zeilen, XML und Protokoll | nur anhängen, Audit mit SHA-256 statt PDF und XML |
| `zm_filings` | Abgabevermerk einer außerhalb von Haben abgegebenen Zusammenfassenden Meldung je Quartal oder Kalenderjahr: Tag, Transferticket oder Vorgangsnummer, die Meldezeilen zum Zeitpunkt des Vermerks, Protokoll-PDF im Dokumentenspeicher (SHA-256) | nur anhängen, je Zeitraum und je Kennung einer, nicht nach einer Echtübermittlung (Trigger), Audit |
| `vat_items_since` | Stichtag der offenen Posten aus Voranmeldungen; vorher gesendete sind nur mit einer Zahlung mit Bezug ein Posten | eine Zeile, nur anhängen, Audit |
| `vat_return_submissions` | Jede Prüfung und Übermittlung mit XML und Protokoll-PDF | nur anhängen, Audit mit SHA-256 statt PDF und XML |
| `elster_messages` | Nachrichten an das Finanzamt (Sonstige Nachricht, Antrag auf Anpassung der Vorauszahlungen, Änderung der Bankverbindung) mit Text, Werten und XML | nur anhängen, Audit mit SHA-256 statt XML |
| `elster_jobs` | Übermittlungen an ELSTER im Hintergrund: Hash der Abgabe, Vorgang, Stand (läuft, fertig, Fehler, unklar) und die Antwort für die Oberfläche, nie die PIN; je Abgabe höchstens ein laufender. Beim echten Senden dazu Bezeichnung der Abgabe, Zeitpunkt der Übergabe an ERiC, der gesendete Inhalt in `ciphertext` (gelöscht, sobald der Ausgang feststeht; bei unklarem Ausgang mit der Antwort von ERiC, soweit vorhanden) und die Klärung mit Nachweis | Audit ohne `ciphertext`, TRUNCATE gesperrt |
| `postfach_requests` | Abrufe des ELSTER-Postfachs und Bestätigungen der Abholung mit XML | nur anhängen, Audit mit SHA-256 statt XML |
| `postfach_documents` | Abgeholte Bescheide und Mitteilungen, Datei im Dokumentenspeicher | nur anhängen, Audit |
| `postfach_erledigt` | Erledigt-Vermerke zu Bescheiden: geprüft oder wieder offen, je Ereignis mit Zeitpunkt im Audit-Log | nur anhängen, Audit, TRUNCATE gesperrt |
| `fints_connections` | Verbindungen für den Kontoabruf über FinTS: Bank, Bankleitzahl, FinTS-Adresse, Anmeldename, gewähltes TAN-Verfahren, Status (aktiv, TAN nötig, Fehler), Konten mit Abrufstand | Audit ohne Chiffrat |
| `enable_banking_settings` | Zugang zu Enable Banking (eine Zeile): Application ID, privater Schlüssel verschlüsselt | Audit ohne Schlüssel |
| `store_connections` | Zugänge zu den Finanzberichten von Google Play und App Store Connect, eine Zeile je Store: Angaben ohne Geheimnis, Servicekonto-JSON bzw. .p8 verschlüsselt, Stand des Abrufs | Audit ohne Schlüssel |
| `etsy_connections` | Zugang zu Etsy Payments, genau eine Zeile: App-Schlüssel, Shop, Rhythmus, Abruf ab, Stand des Abrufs | Audit ohne `ciphertext`, TRUNCATE gesperrt |
| `psp_connections` | Verbindungen zu Zahlungsdienstleistern über ihre API (Stripe, PayPal …), eine Zeile je Verbindung | Audit ohne `ciphertext`, TRUNCATE gesperrt |
| `psp_oauth` | Kurzlebige OAuth-Anmeldung und abgeschlossenes Einrichtungsticket eines Zahlungsdienstleisters, an Inhaber, Anbieter und Ablaufzeit gebunden. Zugangsdaten und Token liegen in `ciphertext`. Der Zeitplan entfernt abgelaufene Einträge. | Audit ohne `ciphertext`, TRUNCATE gesperrt |
| `ebay_deletion_notifications` | Verifizierte eBay-Kontolöschungs-Meldungen: Kennung, Zeitpunkte und Ergebnis für den Finanzabruf | append-only; Audit und TRUNCATE-Schutz |
| `ebay_deletion_settings` | Empfangszugang für die eBay-Kontolöschungen (eine Zeile): die ausgewählte Verbindung aus `psp_connections`, leer nach dem Trennen; ohne Zeile ordnet Haben eine einzelne eBay-Verbindung automatisch zu | Audit und TRUNCATE-Schutz |
| `mail_settings` | Zugang für E-Mails (eine Zeile): Versandweg `smtp` (Server, Port, Benutzer) oder `graph` (Tenant, Client, Anmeldeart, Fingerabdruck des Zertifikats, Postfach), dazu Vorlagen und Signatur. Bei [Instanzvorgabe](installation-konfiguration.md#e-mail-zugang-der-instanz) ohne früheren Zugang hält `instance` nur die Einstellungen der Firma | Audit ohne Geheimnis |
| `inbox_settings` | Zugang für Belege per E-Mail: `instance` nur für Abrufregeln und Stand, IMAP (Passwort verschlüsselt) oder Microsoft 365 über Graph (nur die Adresse des Postfachs, angemeldet mit der App aus `mail_settings`; ein CHECK sichert die Spalten des gewählten Weges), Ordner für Eingang und Ausgangsrechnungen, freigegebene Absender, was nach dem Abruf mit der Mail geschieht (gelesen, verschoben, gelöscht, unverändert) samt Zielordner, letzter Abruf mit der Zahl abgelehnter Mails und Fehler | Audit bei Änderungen an Zugang, Ordnern, Absenderfreigabe, Verhalten nach dem Abruf und „Stündlich abrufen“, ohne Passwort |
| `inbox_outgoing` | Ausgangsrechnungen aus dem Ausgangsordner des Postfachs, über die REST-API oder zu mehreren hochgeladen, die auf „Übernehmen“ warten (Status offen, übernommen oder verworfen) | Audit, TRUNCATE gesperrt |
| `inbox_messages` | Abgerufene Mails je Message-ID und Ordner mit angelegten Belegen, Dubletten und übersprungenen Anhängen | nur anhängen, Audit |
| `archive_target` | Ablage im Dokumentenarchiv (eine Zeile): Adresse, Dateifeld, Name der Kopfzeile, ihr Wert verschlüsselt in `ciphertext`, Zusatzfelder, Datei, Link-Vorlage, ab wann übertragen wird, letzter Lauf | Audit nur bei Änderungen am Ziel, ohne Geheimnis |
| `archive_deliveries` | Weitergabe je Rechnung und Adresse: Datei mit SHA-256, Ergebnis, HTTP-Status, id und Link aus der Antwort, Versuche | Audit bei neuem Ergebnis |
| `mail_log` | Gesendete E-Mails mit Versandweg, Empfänger, Kopie, Blindkopie, Anhängen, Fehler, Ordner der Ablage im Postfach bzw. warum sie scheiterte, Bezug zu Rechnung, Mahnung bzw. Angebot und den erinnerten Fristen (Schlüssel Frist:Stufe) | nur anhängen, Audit |
| `dividends` | Gewinnausschüttungen einer GmbH oder UG: Beschluss, Zufluss, Bruttobetrag, Steuerabzug je Gesellschafter (JSON), Buchung | nur anhängen, Audit |
| `kapest_submissions` | Prüfungen und Übermittlungen der Kapitalertragsteuer-Anmeldung je Ausschüttung mit XML und Protokoll-PDF | nur anhängen, Audit mit SHA-256 statt PDF und XML |
| `residual_terms` | Restlaufzeiten der Forderungen und Verbindlichkeiten einer GmbH oder UG je Jahr als JSON | änderbar, Audit |
| `abschluss_vermerke` | Vermerke zum Jahresabschluss einer GmbH oder UG je Jahr und Art: E-Bilanz außerhalb von Haben übermittelt oder Bilanz hinterlegt, mit Tag und Notiz | änderbar, Audit, TRUNCATE gesperrt |
| `corporate_tax_inputs` | Steuerangaben je Jahr als JSON: einer GmbH oder UG zu Körperschaft- und Gewerbesteuer (Hebesatz, Verlustvorträge, Rücktrag, unter `erklaerung` Anteilseigner, Verträge, Gründung, Einlagekonto), einer gewerblichen GbR unter `gbrGewerbesteuer` (Hebesatz, Gewerbeverlust, Kürzungen, Gewerbesteuer laut Bescheid), einem gewerblichen Einzelunternehmen unter `einzelGewerbesteuer` (dazu Messbetrag laut Bescheid) | änderbar, Audit |
| `gbr_partners` | Gesellschafter einer GbR mit Beteiligtennummer der Feststellung (1–9999) und Name | änderbar, Audit, TRUNCATE gesperrt |
| `gbr_shares` | Verteilungsschlüssel der GbR je Jahr und Gesellschafter als ganzzahliges Gewicht | änderbar, Audit, TRUNCATE gesperrt |
| `gbr_assignments` | Nachträgliche Zuordnung einer Einlage oder Entnahme ohne Gesellschafter an der Buchung zu einem Gesellschafter, mit Version, vorher, nachher, wer und wann | nur anhängen, Audit, TRUNCATE gesperrt |
| `gbr_capital_openings` | Anfangsstand des Kapitalkontos eines Gesellschafters am 1. Januar in Cent, je Jahr und Gesellschafter | änderbar, Audit, TRUNCATE gesperrt |
| `gbr_special_items` | Sonderbetrieb der GbR: Sondervergütung (Unterart Pflicht: Tätigkeit, Darlehen oder Überlassung, Zeilen 8 bis 10 der Anlage SE), Sonderbetriebseinnahme oder -ausgabe (Zinsen als eigene Unterart) eines Gesellschafters mit Datum, Betrag, Text und freiwillig einem Beleg der GbR (`document_id`, leer, wenn der Entwurf gelöscht wird); nicht im Journal, nur in der Feststellung. Haben legt Posten an und löscht sie, ändert sie aber nicht | löschbar, Audit, TRUNCATE gesperrt |
| `shareholder_resolutions` | Unveränderliche Beschlussvorlagen einer Einpersonen-GmbH je abgeschlossenem Jahr: Abschlusszahlen und bezeichnete Fassung als JSON, Jahresprüfwert, PDF-Dateiverweis | nur anhängen, Audit, TRUNCATE gesperrt |
| `shareholder_resolution_files` | Vom Nutzer als unterschrieben bestätigte PDFs zur Beschlussvorlage, mit Notiz | nur anhängen, Audit, TRUNCATE gesperrt |
| `input_tax_adjustments` | Berichtigung des Vorsteuerabzugs nach § 15a UStG je Jahr für die Umsatzsteuererklärung: Beträge in Cent je Art, nachträglich abziehbar und zurückzuzahlen, Gründe, Begründung für ELSTER, Notiz | änderbar, Audit, TRUNCATE gesperrt |
| `annual_submissions` | Prüfungen und Übermittlungen der Jahreserklärungen und der E-Bilanz mit Werten, XML und Protokoll-PDF, dazu Vermerke einer Abgabe außerhalb von Haben (nicht für die E-Bilanz); bei der Anlage EÜR mit mehreren Betrieben `betrieb_id` | nur anhängen, Audit mit SHA-256 statt PDF und XML |
| `pauschalen` | Pauschalen ohne Beleg (Homeoffice, Arbeitszimmer-Jahrespauschale, Fahrt, Verpflegung, Wege zur Betriebsstätte) mit Angaben, Betrag und Buchung | nur anhängen, Audit |
| `assets` | Anlagenverzeichnis: Art, Abschreibung, Anlagekonto, Kostenstellen, Beleg und Nummer der Anlage am Beleg (`document_asset_number`, leer = die erste, #1469), Anschaffung, Nutzungsdauer, degressiver Satz, Wechsel zur linearen AfA, Erinnerungswert, Übernahme, Sonder-AfA, Abgang samt Entnahme | Grundlagen samt Kostenstellen fest und versiegelt nach der ersten Buchung (Wechsel zur linearen AfA, Sonder-AfA und Abgang nur für noch nicht gebuchte Jahre), Audit |
| `asset_depreciations` | Gebuchte AfA je Anlage und Jahr mit Verweis auf die Buchung | nur anhängen, Audit |
| `iab_abzuege` | Investitionsabzugsbeträge: Abzugsjahr, Betrag, Art (neu oder übernommener Altbestand), Kosten, Gewinn, Prüfstand, Korrektur und `betrieb_id` (Betrieb eines Einzelunternehmens; leer gilt als Betrieb für Buchungszeilen ohne KOST1 und ohne Betriebe als der eine) | Audit, Sperre gegen `TRUNCATE` |
| `iab_zuordnungen` | Zuordnung eines IAB zu einer Anlage mit Hinzurechnung und Herabsetzung | Audit, Sperre gegen `TRUNCATE` |
| `leased_vehicles` | Gemietete und geleaste Fahrzeuge mit Privatnutzung: Bezeichnung, Listenpreis, Antrieb, Satz, Umsatzsteuer ja oder nein, Leasing ab und bis, In Haben ab, Notiz | nach der ersten Buchung Grundlagen, Beginn und „In Haben ab“ fest, das Ende nur in ein noch nicht gebuchtes Jahr, nicht löschbar; Audit, TRUNCATE gesperrt |
| `leased_vehicle_years` | Gebuchte Privatnutzung je Fahrzeug und Jahr (Entnahme, Umsatzsteuer) mit Verweis auf die Buchung des ersten Monats | nur anhängen, versiegelt, Audit, TRUNCATE gesperrt |
| `liquidity_snapshots` | Wöchentliche [Momentaufnahme](liquiditaet.md#momentaufnahmen) der Liquiditätsvorschau (#2539): Montag der Woche (eindeutig), Startstand, IDs der Konten darin, Stand je Tag, Summe je Quelle und Woche | nicht änderbar, nach zwei Jahren gelöscht, Audit, `TRUNCATE` gesperrt |
| `liquidity_plan_items` | [Planposten](liquiditaet.md#planposten) der Liquiditätsvorschau (#2760): Text, Richtung, Betrag, erster Termin, Rhythmus (leer = einmalig), Ende, Sicherheit, Version gegen gleichzeitiges Ändern; nicht mit Buchungen verknüpft | änderbar und löschbar, Audit, `TRUNCATE` gesperrt |

## Lohn

| Tabelle | Zweck | Schutz |
| --- | --- | --- |
| `employees` | Mitarbeiter: Person, Lohnsteuerabzugsmerkmale, Kranken- und Pflegeversicherung, Meldedaten, Monatsgehalt, Eintritt und Austritt, Statusfeststellung des Gesellschafter-Geschäftsführers, Zeiträume ohne Lohn in Haben | änderbar, Audit |
| `payroll_runs` | Lohnlauf je Monat mit Zahltag | Audit |
| `payslips` | Abrechnung je Mitarbeiter und Monat: Stand der Stammdaten (JSON), Bestandteile, Brutto, Steuern, SV-Anteile mit Einzelheiten, Netto, Auszahlung, Stufe, frühere Gegenprüfung, festgeschrieben mit PDF (im [Dokumentenspeicher](architektur.md#dateiablage) unter `sha256`, ältere Zeilen in `pdf`) | Entwurf in A und B änderbar, C nur lesbar. Ab `locked_at` gesperrt und versiegelt. Je Mitarbeiter und Monat höchstens eine aktive Abrechnung (Trigger, frühere C-Entwürfe zählen nicht); Audit ohne PDF |
| `payslip_cancellations` | Storno einer festgeschriebenen Abrechnung mit Tag und Grund | nur anhängen, nur für festgeschriebene, Audit, Siegel |
| `lsta_turnus` | Anmeldungszeitraum der Lohnsteuer je Jahr, wenn der Nutzer ihn abweichend vom Vorschlag festlegt | änderbar, Audit |
| `lsta_submissions` | Prüfungen und Übermittlungen der Lohnsteuer-Anmeldung je Zeitraum mit gemeldeten Kennzahlen (JSON), berichtigt, XML, Antwort und Protokoll-PDF | nur anhängen, Audit mit SHA-256 statt PDF und XML |
| `lstb_submissions` | Lohnsteuerbescheinigung je Mitarbeiter und Jahr | nur anhängen, je echt gesendeter KmId eine Zeile, Audit mit SHA-256 statt PDF und XML |
| `sv_portal_filings` | Vermerke „im SV-Meldeportal abgegeben“ je Beitragsnachweis oder Meldung: Tag, Werte der Ausfüllliste beim Vermerk (JSON), Notiz, Protokoll im Dokumentenspeicher (SHA-256, Name, Typ, Größe) | nur anhängen, Rücknahme nur einmal und nur zum selben Gegenstand (Trigger), Audit |

## Archiv und Umzug

| Tabelle | Zweck | Schutz |
| --- | --- | --- |
| `archive_files` | Originalexporte (DATEV, IDEA, ELSTER-Protokolle, Kontoauszüge) unter SHA-256 | nur anhängen, Audit |
| `store_reports` | Abgerufene Finanzberichte der App-Stores je Store, Monat und Teil, mit Verweis auf die Originaldatei in `archive_files` | nur anhängen, Audit |
| `store_payouts` | Übernommene Auszahlungen der App-Stores: Bankeingang, angelegte Auszahlung und Kursdifferenz im Konto des Stores, bezahlte Monatsumsätze | nur anhängen, Audit |
| `datev_bookings` | Zeilen eines DATEV-Buchungsstapels, unverändert | nur anhängen, Audit |
| `lexoffice_connection` | API-Schlüssel für Lexware Office, verschlüsselt | Audit ohne Chiffrat |
| `sevdesk_connection` | API-Token für sevDesk, verschlüsselt, mit Buchhaltungsversion | Audit ohne Chiffrat |
| `fastbill_connection` | Login-E-Mail und API-Schlüssel für FastBill, der Schlüssel verschlüsselt, mit Stundengrenze des Tarifs | Audit ohne Chiffrat |
| `moco_connection` | Subdomain und API-Schlüssel für MOCO, der Schlüssel verschlüsselt | Audit ohne Chiffrat |
| `papierkram_connection` | Subdomain des Papierkram-Quellkontos und verschlüsselter API-Schlüssel | Audit ohne Chiffrat, TRUNCATE gesperrt |
| `fastbill_receipts` | Ausgaben und Einnahmen, deren Beleg FastBill nur im Browser herausgibt, bis zum Archivieren: wartend, mit Datei aus dem Browser-Skript oder „ohne Beleg“ | kein Audit (Zwischenlager, Download-Links mit eigenem Schlüssel) |
| `fastbill_recurring_templates` | Aus FastBill übernommene Vorlagen wiederkehrender Rechnungen: Antwort der API ohne Bankdaten, Hinweise zum Prüfen und die pausierte Vorlage in `recurring_invoices` | Audit, TRUNCATE gesperrt |
| `moco_recurring_templates` | Aus MOCO übernommene wiederkehrende Zusatzleistungen: Antwort der API, Hinweise zum Prüfen und die pausierte Vorlage in `recurring_invoices`, die sich gebündelte Zusatzleistungen teilen | Audit, TRUNCATE gesperrt |
| `lexoffice_imports` | Läufe der Archivumzüge mit Fortschritt. Unter den in dieser Tabelle geführten Läufen kann höchstens einer den Status `laeuft` haben. Der JSON-Import steht getrennt in `external_imports`. | Audit beim Anlegen |
| `lexoffice_vouchers` | Rechnungen und Belege aller Umzugsquellen mit vollständiger Quellantwort beziehungsweise Originalpaket | nur anhängen, Audit |
| `lexoffice_voucher_files` | Dateiverweise zu archivierten Belegen aller Umzugsquellen | nur anhängen, Audit |
| `sevdesk_check_account_balances` | Stand je Zahlungskonto in sevDesk am Tag des Abrufs mit dem Konto (raw) | nur anhängen, Audit |
| `bank_opening_balances` | Anfangsbestand eines Bankkontos zum Stichtag, von einer Person bestätigt oder festgelegt | nur anhängen, Audit |
| `legacy_feed_entries` | Verlauf aus sevDesk: Notizen und Einträge des Systems je Objekt, mit unveränderter Antwort | nur anhängen, Audit, TRUNCATE gesperrt |
| `legacy_bank_transactions` | Bankumsätze aus sevDesk und Papierkram (API oder Jahres-ZIP), auch ohne Zuordnung, mit unveränderter Quellantwort | nur anhängen, Audit |
| `legacy_voucher_payments` | Belegte Einzelzahlungen aus sevDesk, lokalen Paketen oder Papierkram-Jahres-ZIPs mit Datum, Betrag, Konto und Herkunft | nur anhängen, Audit |
| `legacy_payment_states` | Zahlungsstand eines sevDesk-Belegs, wenn ein späterer Abruf ihn anders nennt als Haben oder andere Zahlungen dazu liefert, mit den Zuordnungen aus `legacy_voucher_payments`, die dazu gehören; der jüngste gilt | nur anhängen, Audit, TRUNCATE gesperrt |
| `sevdesk_list_snapshots` | Listen aus sevDesk je Abruf, unverändert: Tags, ihre Zuordnungen, eigene Kontaktfelder, Kontakte, Ordner der Dateiablage, versendete E-Mails mit ihren Anhängen, Zeiten und Textvorlagen | nur anhängen, Audit, TRUNCATE gesperrt |
| `sevdesk_accounting_types` | Kontostamm der Buchungskonten aus sevDesk, unverändert | nur anhängen, Audit, TRUNCATE gesperrt |
| `sevdesk_accounting_type_decisions` | Kontoart einer sevDesk-Gutschrift auf ein Buchungskonto, von Hand festgelegt (Erlös- oder Aufwandskonto) | nur anhängen, Audit, TRUNCATE gesperrt |
| `legacy_order_documents` | Angebote, Auftragsbestätigungen und Lieferscheine aus sevDesk oder lokalen Paketen, Angebote aus FastBill und MOCO, Angebote aus der Papierkram-API sowie Angebote und Lieferscheine aus dem Papierkram-Jahres-ZIP | nur anhängen, Audit |
| `legacy_order_pdf_attempts` | Vorher-/Nachher-Quellantworten und Ergebnis automatischer Auftrags-PDF-Abrufe mit Buchhaltungsversion | nur anhängen, Audit |
| `legacy_order_files` | Automatisch abgerufene oder manuell nachgereichte Original-PDFs zu Auftragsdokumenten mit Prüfsumme und Zeitpunkt | nur anhängen, Audit |
| `legacy_quote_decisions` | In Haben erfasste Annahme oder Ablehnung eines lokal importierten Angebots | nur anhängen, Audit, TRUNCATE gesperrt |
| `legacy_dunnings` | Mahnungen aus sevDesk oder dem Papierkram-Jahres-ZIP, je Stufe eine Zeile mit Kennung der gemahnten Rechnung, Stufe, Frist, gemahntem Betrag und Quelldaten | nur anhängen, Audit, TRUNCATE gesperrt |
| `legacy_dunning_files` | PDFs der Mahnungen aus sevDesk oder Papierkram-Export mit Prüfsumme | nur anhängen, Audit, TRUNCATE gesperrt |
| `legacy_vat_reports` | übermittelte Umsatzsteuer-Voranmeldungen aus sevDesk: Zeitraum, Übermittlung, Transferticket, Kz 83 und die unveränderte API-Antwort | nur anhängen, Audit, TRUNCATE gesperrt |
| `legacy_vat_report_files` | Übermittlungsprotokolle (PDF) dieser Voranmeldungen mit Prüfsumme | nur anhängen, Audit, TRUNCATE gesperrt |
| `external_imports` | Quellidentität und Inhaltshash eines lokalen Paketvorgangs mit genau einem Verweis auf Originalbeleg, Auftragsdokument oder Journalbuchung; eine Buchung nennt ihren Beleg derselben Quelle in `payload.beleg` (kein Fremdschlüssel, aufgelöst über `source` und `external_id`) | nur anhängen, Audit; vorhandene Herkunft nicht per TRUNCATE leerbar |
| `external_import_settlements` | Bestätigter Bezug einer importierten Zahlungsbuchung zur ursprünglichen OP-Buchung derselben Quelle | nur anhängen, Audit, TRUNCATE gesperrt; bestehende Originale und Herkunftshashes unverändert |

## Protokoll und Anmeldung

| Tabelle | Zweck | Schutz |
| --- | --- | --- |
| `audit_log` | Jede Änderung mit Zeitpunkt, Nutzer, Tabelle, altem und neuem Wert | nur anhängen, auch kein `TRUNCATE` |
| `audit_chain` | Kopf der Hash-Kette: letzte Nummer und Hash, genau eine Zeile | nur vom Trigger auf `audit_log` fortgeschrieben |
| `audit_hash_since` | Stichtag der Hashes von PDF und XML im Audit-Log: Nummer des letzten Eintrags vor ihrem Nachtrag, genau eine Zeile | nur anhängen, Audit |
| `integrity_explanations` | Vom Inhaber erklärter Befund der Kettenprüfung: Art, Tabelle, Zeile, Nummer im Audit-Log und Text des Befunds, Hash über den Stand des Datensatzes, Begründung, Person | nur anhängen, Audit, `TRUNCATE` gesperrt |
| `app_versions` | Eingesetzte Haben- und PostgreSQL-Version mit Startzeitpunkt, eine Zeile je Wechsel einer der beiden (auch beim Zurückrollen) | nur anhängen (`UPDATE`, `DELETE` und `TRUNCATE` abgelehnt), über `audit_log` mitgeschnitten |
| `journal_umstellung` | Ergebnis der Prüfung beim Update auf das Journal als einzige Quelle: früheres Stichjahr, „offen“, „bestanden“ oder „uebernommen“ mit den Befunden je Jahr | nur anhängen (`UPDATE`, `DELETE` und `TRUNCATE` abgelehnt), über `audit_log` mitgeschnitten |
| `seals` | Siegel festgeschriebener Buchungen, Rechnungen, Belege, Voranmeldungen, Angebote und Lohnabrechnungen, gebuchter Anlagen sowie jeder Zeile in Kassenbuch, Zuordnungen, Pauschalen, AfA, gebuchter Privatnutzung gemieteter oder geleaster Fahrzeuge und der Stornos von Belegen und Lohnabrechnungen | nur anhängen, Audit |
| `seal_formats` | Formate der Siegel je Art: Dokumentfunktion, Pfade zu Inhalten, Felder, die erst dieses Format liest, mit ihrem Standardwert | nur anhängen, Audit |
| `seal_documents` | Dokument jedes Siegels: der Text, über den sein SHA-256 geht, auch für Siegel von vor der Umstellung (Format 0) | nur anhängen, ohne Audit (das Siegel deckt es) |
| `seal_contents` | Binärdaten aus Dokumenten (PDF), einmal unter ihrem SHA-256 | nur anhängen, ohne Audit (der Hash im Dokument deckt sie) |
| `user`, `session`, `account`, `verification`, `passkey` | Tabellen von Better Auth samt Passkey-Plugin; an `user` auch die Karten der Übersicht dieser Person (`overview_cards`) | `user`: der letzte aktive lokale Inhaber ist weder zu sperren noch zu löschen, ein weiterer nur mit Einladung, lokale Rolle nur durch den auditierten Offline-Rückweg änderbar, Audit; Passwörter und Sitzungen ohne Audit |
| `two_factor` | Optionaler Authenticator für die Passwort-Anmeldung: verschlüsselter Schlüssel und Wiederherstellungscodes, Bestätigung, Fehlversuche, Sperrfrist und Hashes bereits verwendeter TOTP-Codes | Audit ohne Schlüssel und Wiederherstellungscodes; `TRUNCATE` gesperrt |
| `invitations` | Einladungen für Inhaber, Steuerberatung und `vertrieb`: SHA-256 des Tokens, Rolle, Bezeichnung, Frist, eingelöst bzw. zurückgezogen | nur einmal einlösen oder zurückziehen, nie löschen; Audit |
| `user_logins` | Jede abgeschlossene Anmeldung mit Konto, Rolle und Art (Passwort, Passkey, Authenticator, Wiederherstellungscode, Einrichtung, SSO) | nur anhängen, Audit |
| `password_changes` | Jeder Passwortwechsel mit Konto und Zeitpunkt, ohne Passwort oder Hash | nur anhängen, Audit |
| `password_reset_links` | Links eines Inhabers für ein neues Passwort der Steuerberatung oder von `vertrieb`: SHA-256 des Tokens, Konto, Frist, eingelöst bzw. zurückgezogen | nur einmal einlösen oder zurückziehen, nie löschen; Audit |
| `sso_issuers`, `sso_takeovers` | Einrichtung je Issuer und Betreiberzuordnung | nur anhängen, Audit |
| `sso_roles` | Zuletzt bestätigte externe Rolle je Konto und Issuer | Audit |
| `token_events`, `local_owner_recoveries` | Token-Verwaltung ohne Geheimnisse und Offline-Vorbereitung eines lokalen Inhabers | nur anhängen, Audit |
| `mcp_tokens` | API-Tokens für MCP und REST-API: Name, SHA-256 des Tokens, Anfang zum Wiedererkennen, Rechte, mit `rechnungen:festschreiben`, `rechnungen:mahnen` oder `lieferscheine:festschreiben` die Quelle (`finalize_source`), mit `rechnungen:festschreiben` auch, ob unbezahlte Entwürfe, Ablauf, letzte Nutzung, Widerruf | ohne Audit (Zugangsdaten wie die Passkeys) |
| `webhooks` | Ausgehende Webhooks: Adresse, Ereignisse, Beschreibung, pausiert, Secret verschlüsselt in `ciphertext`, Token, das ihn über die API angelegt hat (wird es gelöscht, auch der Webhook), Adresse von Haben beim Anlegen (eine Kopie unter anderer Adresse stellt nichts zu) | Audit ohne Secret |
| `webhook_deliveries` | Outbox der Meldungen je Webhook: Ereignis, Objekt, Versuche, nächster Versuch, Ergebnis; nach 30 Tagen gelöscht | ohne Audit (Betriebsdaten) |
| `webhook_bezahlt` | Rechnungen, die der Abgleich als bezahlt gemeldet hat, damit jede nur einmal meldet | ohne Audit (Betriebsdaten) |
| `webhook_beleg_bezahlt` | Belege, die der Abgleich als bezahlt gemeldet hat, damit jeder nur einmal meldet | ohne Audit (Betriebsdaten) |
| `webhook_rechnung_zahlung` | Zahl der Zahlungszeilen je Rechnung beim letzten Abgleich, gezählt wie `payments`; ändert sie sich, meldet der Abgleich `rechnung.zahlung` | ohne Audit (Betriebsdaten) |
| `mcp_oauth_clients` | Per Dynamic Client Registration angemeldete OAuth-Clients: `client_id`, SHA-256 des Secrets, Name, Redirect-URIs | ohne Audit (Zugangsdaten) |
| `mcp_calls` | Aufrufe über MCP und REST-API ohne Inhalte: Token, Werkzeug, Erfolg, Dauer | ohne Audit |
| `backup_status` | Läufe des Backup-Containers (tägliches Backup, wöchentlicher Test-Restore) mit Ergebnis, Snapshot, Größe, Meldung und Ziel ohne Zugangsdaten (`target`, für Einstellungen › Prüfung und Betrieb und die [Verfahrensdokumentation](verfahrensdokumentation.md)) | ohne Audit und Siegel (Betriebsdaten) |
| `file_checks` | Zeitpunkt der Vollprüfung, Anzahl der geprüften Dateien, Zahl der Befunde und die ersten 100 davon (Tabelle, Datensatz, Dateiname, Befund). Anzahl und Größe verwaister Dateien stehen in `orphan_count` und `orphan_bytes`, beide leer bei früheren Läufen. | ohne Audit und Siegel (Betriebsdaten) |
