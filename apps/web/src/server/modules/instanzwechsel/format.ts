/*
 * Kennung und Version der Einstellungsdatei (#488), ohne Datenbank, damit felder.test.ts sie liest. Die Version steigt,
 * wenn eine ältere Instanz die neue Datei nicht mehr richtig übernähme, etwa weil ein Feld dazukommt, das sie still
 * verwürfe; der Import muss Dateien älterer Versionen weiter lesen.
 */
export const SETTINGS_EXPORT_FORMAT = "haben-einstellungen";
// 2: Textbausteine mit „Standard für“, die Standard-Einleitungen sind keine Firmendaten mehr (#1494). Eine Datei der
// Version 1 liest der Import weiter, ihre Einleitungen werden zu Standard-Bausteinen (alteStandardEinleitungen).
// 3: Artikel mit arbeitskosten (§ 35a EStG, #712). Eine Datei der Version 1 oder 2 liest der Import weiter, ihre Artikel
// bekommen false (articleInputSchema).
// 4: Standard-Textbaustein je Mahnstufe statt „mahnung“ (#1678). Ein Standard „mahnung“ einer älteren Datei gilt danach
// für jede Stufe (alterMahnungsStandard in stammdaten/uebernahme.ts).
// 5: weitere Zahlungskonten und das bevorzugte Zahlungskonto am Kontakt (#1887). Eine ältere Datei hat keine; ihre Kontakte
// bekommen den Standard.
// 6: Adresszusatz am Kontakt (#914). Eine ältere Datei hat keinen; ihre Kontakte bekommen einen leeren (contactSchema).
// 7: Antwortadresse im E-Mail-Versand (#2045). Eine ältere Datei hat keine; übernommen wird eine leere (mailCommonSchema).
// 8: Mindestbestand der Liquiditätsvorschau in den Firmendaten (#1381). Eine ältere Datei hat keinen; die Firma bekommt
// keinen (firmaErgaenzen in stammdaten/uebernahme.ts).
// 9: Abweichende Postanschrift in den Firmendaten (#923). Eine ältere Datei hat keine; die Firma behält ihre, in einer
// neuen Instanz also keine (companySchema in stammdaten/company.ts).
// 10: Zahlungssatz und Schlusssatz in den Firmendaten (#1211). Eine ältere Datei hat keine; die Firma behält ihre, in einer
// neuen Instanz also die Vorgabe (companySchema in stammdaten/company.ts).
// 11: Schalter „Lohn in der Liquiditätsvorschau“ in den Firmendaten (#1381). Eine ältere Datei hat keinen; die Firma bekommt
// „automatisch“ (firmaErgaenzen in stammdaten/uebernahme.ts).
// 12: Englische Bezeichnung und Beschreibung der Artikel (#2150). Eine ältere Datei hat keine; die Artikel kommen ohne
// an (articleInputSchema in stammdaten/articles.ts).
// 13: WEEE-Reg.-Nr. in den Firmendaten. Eine ältere Datei hat keine; die Firma behält ihre, in einer neuen Instanz also
// keine (companySchema in stammdaten/company.ts).
// 14: Herkunft aus dem Umzug aus MOCO am Kontakt (mocoId). Eine ältere Datei hat keine; ihre Kontakte bekommen keine
// (kontaktZusatzSchema in stammdaten/uebernahme.ts).
// 15: eigene Schriften für eigene Layouts (#1376). Eine ältere Datei hat keine.
// 16: gespeicherte Lieferanschriften am Kontakt (#913). Eine ältere Datei hat keine; ihre Kontakte kommen ohne an
// (contactSchema in stammdaten/contact-input.ts, die Spalte hat die Vorgabe []).
// 17: benannte E-Mail-Vorlagen (#2501). Eine ältere Datei hat keine; die Instanz behält ihre (mailCommonSchema in
// mail/settings.ts, das Feld ist optional).
// 18: Nummernformat der Lieferscheine (#2479). Eine ältere Datei hat keines; die Firma behält ihres, in einer neuen Instanz
// also die Vorgabe (formateSchema in rechnungen/uebernahme.ts).
// 19: Kontaktwege am Kontakt (#912): E-Mail-Adressen, Telefonnummern und Webseiten mit Zweck. Eine ältere Datei hat sie
// nicht; ihre Kontakte bekommen die Adressen und Nummern aus email und telefon (kommunikationAusText in stammdaten/contacts.ts).
// 20: Tag, ab dem nach dem Kleinunternehmer die Regelbesteuerung gilt (#2772). Eine ältere Datei hat keinen; die Firma
// bekommt ohne Wechsel keinen (companySchema in stammdaten/company.ts, regelbesteuerungAbNach in packages/core).
// 21: Die Anrede der Mahnung steht in der Einleitung (#355). Die Standard-Einleitungen der Mahnstufen aus einer älteren
// Datei bekommen sie vorangestellt (textbausteineUebernehmen in stammdaten/uebernahme.ts).
// 22: Eigene Seiten mit Position und drei Zielen (#3242). Bis Version 21 stand nur openInNewTab in der Datei.
// 23: Anrede am Ansprechpartner (#3129). Eine ältere Datei hat keine; ihre Ansprechpartner bekommen eine leere
// (contactPersonInputSchema in stammdaten/contact-persons.ts, im Text des Belegs gilt dann „Guten Tag“).
// 24: bestätigtes Umsatzsteuer-Sondergebiet am Kontakt (#2392). Eine ältere Datei hat keine manuelle Gebietsangabe.
// 25: Herkunft aus dem Umzug aus Papierkram am Kontakt (papierkramId, #416). Eine ältere Datei hat keine; ihre Kontakte bekommen keine.
// 26: Schalter „Zahlungsverhalten einrechnen“ in der Liquiditätsvorschau (#2759). Eine ältere Datei hat keinen; die Firma
// bekommt die Vorgabe „an“ (firmaErgaenzen in stammdaten/uebernahme.ts).
// 27: Briefpapier kann als geprüftes PDF vorliegen; ältere Instanzen kennen nur PNG und JPEG.
// 28: Umsatzsteuer-Vorgabe am Kontakt (#2512). Eine ältere Datei hat keine; ihre Kontakte bekommen keine (contactSchema in
// stammdaten/contact-input.ts), neue Entwürfe nehmen dann die Vorgabe aus den Firmendaten.
// 29: Kennzeichen Sammelkontakt am Kontakt (isSammelkontakt, #3442). Eine ältere Datei hat keines; ihre Kontakte sind keine.
// 30: Beginn des Wirtschaftsjahres in den Firmendaten (#2881). Eine ältere Datei hat keinen; die Firma behält ihren, in einer
// neuen Instanz also Januar (companySchema in stammdaten/company.ts, wirtschaftsjahrBeginnNach in auswertungen/settings-guard.ts).
// 31: Referenz eines Dienstes am Kontakt (externalSource und externalId, #3500). Eine ältere Datei hat keine; ihre Kontakte bekommen keine.
// 32: Nummernformat der Auftragsbestätigungen und „Zähler läuft weiter“ für Auftragsbestätigungen und Lieferscheine
// (#3610). Eine ältere Datei hat sie nicht; die Firma behält ihre, in einer neuen Instanz also die Vorgabe (formateSchema
// in rechnungen/uebernahme.ts).
// 33: Eigene Belegtexte je Slug und Sprache (#3630). Ältere Dateien überführen Zahlungssatz und Angebotsschlusssatz.
// 34: Tags am Kontakt (tags, Namen, #2377). Eine ältere Datei hat keine; ihre Kontakte kommen ohne Tags an (contactSchema in
// stammdaten/contact-input.ts, das Feld ist optional).
// 35: Namenszusatz in den Firmendaten (#1361). Eine ältere Datei hat keinen; die Firma behält ihren, in einer neuen Instanz also
// keinen (companySchema in stammdaten/company.ts, das Feld ist optional).
// 36: Zahlungsziel am Kontakt (paymentTermDays, #2585). Eine ältere Datei hat keins; ihre Kontakte bekommen keins (contactSchema in
// stammdaten/contact-input.ts, das Feld ist optional).
// 37: Markenprofile (#245): alle Profile mit Kontaktangaben, Zahlungskonto, Logo und Briefpapier, das Profil am Kontakt.
// Eine ältere Datei hat nur das Standardprofil mit Logo und Briefpapier daneben (logo, background); ihre Kontakte nutzen es.
// 38: Erste Voranmeldung und erste Jahreserklärung aus Haben in den Firmendaten (#3662). Eine ältere Datei hat sie nicht; die Firma
// behält ihre, in einer neuen Instanz also keine (companySchema in stammdaten/company.ts, die Felder sind optional).
// 39: Herkunft aus dem Umzug aus Lexware Office am Artikel (lexofficeId, #1910). Eine ältere Datei hat keine; ihre Artikel
// bekommen keine (herkunftArtikel in stammdaten/uebernahme.ts).
// 40: Standard-Ansprechpartner am Kontakt (isDefault, #3880). Eine ältere Datei hat keinen; ihre Kontakte bekommen keinen
// (contactPersonInputSchema in stammdaten/contact-persons.ts).
// 41: Anrede am Kontakt (anrede, #3847). Eine ältere Datei hat keine; ihre Kontakte bekommen eine leere (contactSchema in
// stammdaten/contact-input.ts, das Feld ist optional).
// 42: Absender, E-Mail-Vorlagen und Belegtexte am Markenprofil und das Markenprofil am Standard-Textbaustein (#245). Eine ältere
// Datei hat sie nicht: Neue Profile nehmen dann Absender und Texte der Firma, vorhandene behalten ihre (profilSchema in
// stammdaten/uebernahme-gestaltung.ts, die Felder sind optional); ihre Standards gelten für alle Marken.
// 43: Angabe zur Kasse für die Verfahrensdokumentation (#3378). Eine ältere Datei hat keine; die Instanz behält ihre, eine
// neue also keine (procedureDetailsSchema in verfahrensdoku/angaben.ts, das Feld ist optional).
// 44: Monatliche Zähler für Rechnungen, Angebote, Auftragsbestätigungen und Lieferscheine (#3632). Ältere Dateien starten sie ausgeschaltet.
// 45: Prozentsatz der Steuer-Rücklage in den persönlichen Angaben (#1629). Eine ältere Datei hat keinen; die Firma bekommt
// keinen (taxpayerUebernahmeSchema in stammdaten/taxpayer.ts).
// 46: Notizen am Kontakt (contactNotes, #2378). Eine ältere Datei hat keine; ihre Kontakte kommen ohne an.
// 47: Rand links und rechts neben dem Briefpapier am Markenprofil (#665). Eine ältere Datei hat keine; ihre Profile behalten die
// üblichen Ränder (designWithDefaults in packages/core).
// 48: Arbeitsanteil am Artikel (arbeitsanteilProzent, arbeitsanteilBetrag, #3620). Eine ältere Datei hat keinen; mit
// Kennzeichen zählt der ganze Artikel wie bisher (artikelUebernehmen in stammdaten/uebernahme.ts).
// 49: Pflichtfelder am Artikel (requiredFields, #1142). Eine ältere Datei hat keine; ihre Artikel bekommen keine
// (articleInputSchema in stammdaten/articles.ts).
// 50: Vermerk zur E-Rechnung am Lieferanten (eInvoiceExemption, #4058). Eine ältere Datei hat keinen; ihre Kontakte kommen ohne
// an (contactSchema in stammdaten/contact-input.ts, das Feld ist optional).
// 51: Tage vor dem Ablauf eines Angebots in den Firmendaten (quoteReminderDays, #4052). Eine ältere Datei hat keine; die Firma
// bekommt sieben (firmaErgaenzen in stammdaten/uebernahme.ts). Dazu Mailvorlagen der Art „nachfassen“.
// 52: Abteilung am Ansprechpartner (abteilung, #3958). Eine ältere Datei hat keine; ihre Personen bekommen eine leere
// (contactPersonInputSchema in stammdaten/contact-persons.ts).
// 53: Signatur unter Mails an Kunden mit dem Schalter für das Logo, je Markenprofil eine eigene (#4021). Eine ältere Datei hat
// keine; die Einstellungen und Profile dieser Instanz behalten ihre (mailCommonSchema in mail/settings.ts, versandSchema in
// stammdaten/uebernahme-gestaltung.ts).
// 54: Zusammenfassende Meldung jährlich am Voranmeldungszeitraum (zmJaehrlich, #2717). Eine ältere Datei hat es nicht; es bleibt
// bei der Meldung je Quartal (frequencySchema in import.ts, das Feld ist optional).
// 55: Schalter „DATEV-Personenkonten aus Kunden- und Lieferantennummer“ (datevPersonenkontoAusNummer, #4174). Eine ältere
// Datei hat keinen; die Instanz behält ihren (firmendatenUebernehmen).
// 56: Zahlungslink und seine Beschriftung in den Firmendaten (#1912). Eine ältere Datei hat keinen; die Firma behält ihren
// (companySchema in stammdaten/company.ts, die Felder sind optional).
export const SETTINGS_EXPORT_VERSION = 56;
