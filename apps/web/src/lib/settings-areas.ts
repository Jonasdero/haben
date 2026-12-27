/** Bereiche der Einstellungen; ?bereich=… in der Adresse wählt einen aus. Ohne Angabe zeigt der Desktop „firma“,
    das Handy die Liste aller Bereiche. `hint` ist der Untertext (ein Satz in Klartext, eine Zeile, ohne Klammern),
    `keywords` sind Fachwörter, die nur die Schnellsuche kennt (#1253). `gruppe`: die häufigen Bereiche stehen oben,
    die seltenen darunter unter „Erweitert“ (#2459); die Reihenfolge hier ist die der Liste, die Gruppen stehen je zusammen.
    Die IDs bleiben, alte Links und Mails führen mit ?bereich=… weiter dorthin. */
export const SETTINGS_AREAS = [
  { id: "firma", gruppe: "haeufig", label: "Firma", hint: "Anschrift, Steuern, Bank, Mahnwesen", keywords: "Handelsregister Privatanteile Basiszinssatz" },
  { id: "persoenlich", gruppe: "haeufig", label: "Persönliche Angaben", hint: "Steuer-ID, Name, Geburtsdatum" },
  { id: "rechnungen", gruppe: "haeufig", label: "Rechnungen", hint: "Nummern, Zahlungspläne, Anhänge", keywords: "ablaufende Angebote nachfassen Erinnerung" },
  { id: "belegtexte", gruppe: "haeufig", label: "Belegtexte", hint: "Zahlungs- und Angebotstexte auf Deutsch und Englisch" },
  { id: "gestaltung", gruppe: "haeufig", label: "Beleggestaltung", hint: "Logo, Briefpapier, Farbe, Fußzeile" },
  { id: "elster", gruppe: "haeufig", label: "ELSTER", hint: "Zertifikat und Übermittlung", keywords: "ERiC" },
  { id: "email", gruppe: "haeufig", label: "E-Mail", hint: "Versand, Vorlagen, Signatur, Postfach für Belege" },
  { id: "bank", gruppe: "haeufig", label: "Bank", hint: "Verbindungen der Konten, Abruf über Enable Banking und FinTS" },
  { id: "sicherheit", gruppe: "haeufig", label: "Sicherheit", hint: "Passkeys, Authenticator, Passwort, Zugänge" },
  {
    id: "bereiche",
    gruppe: "erweitert",
    label: "Bereiche",
    hint: "Menüpunkte, Einrichtung, Suche",
    keywords: "ausblenden einblenden Schnellsuche Archiv durchsuchen Umzugsarchiv",
  },
  {
    id: "konten",
    gruppe: "erweitert",
    label: "Eigene Konten",
    hint: "Eigene Sachkonten, Kostenstellen und Betriebe",
    keywords: "Betrieb",
  },
  { id: "stammdaten", gruppe: "erweitert", label: "Stammdaten", hint: "Tags und Einheiten", keywords: "Schlagworte Etiketten Mengeneinheiten" },
  { id: "waehrung", gruppe: "erweitert", label: "Fremdwährung", hint: "Umrechnungskurse zur Umsatzsteuer", keywords: "USt-Umrechnungskurse BMF Tageskurs" },
  {
    id: "ki",
    gruppe: "erweitert",
    label: "KI-Assistenten und API",
    hint: "Zugang, Schlüssel, Belegauslesung",
    keywords: "Assistenten MCP API-Tokens Belege auslesen Grenzen Tokens Rate Limit Warteschlange",
  },
  { id: "seiten", gruppe: "erweitert", label: "Eigene Seiten", hint: "Eigene Werkzeuge im Menü" },
  {
    id: "import",
    gruppe: "erweitert",
    label: "Import",
    hint: "Umzug aus einem anderen Programm, CSV-Listen",
    keywords:
      "Umzug Wechsel Lexoffice Lexware Office sevDesk FastBill MOCO Accountable BuchhaltungsButler WISO DATEV CSV Excel Stammdaten übernehmen offene Posten Stichtag",
  },
  {
    id: "export",
    gruppe: "erweitert",
    label: "Export",
    hint: "Jahresarchiv, Einstellungen, Ablage",
    keywords: "DATEV Buchungsstapel Steuerberatung Dokumentenarchiv Umzug Instanz",
  },
  {
    id: "betrieb",
    gruppe: "erweitert",
    label: "Prüfung und Betrieb",
    hint: "Prüfwert, Backup, Version, Datenbank",
    keywords: "Änderungsprotokoll Kette prüfen Hash-Kette Siegel Prüfung Update Datenbankzugriff Datenbankrollen Verfahrensdokumentation GoBD",
  },
] as const;

export type SettingsGruppe = (typeof SETTINGS_AREAS)[number]["gruppe"];

/** Im SSO-Modus ersetzt „Zugänge“ den Bereich Sicherheit: Passkeys, Passwort und Einladungen gibt es dort nicht */
const SSO_ACCOUNTS_AREA = { id: "zugaenge", gruppe: "haeufig", label: "Zugänge", hint: "Per SSO angemeldete Konten" } as const;
export type SettingsArea = (typeof SETTINGS_AREAS)[number]["id"] | "zugaenge";
export const settingsAreas = (only: boolean): { id: SettingsArea; gruppe: SettingsGruppe; label: string; hint: string; keywords?: string }[] =>
  SETTINGS_AREAS.map((area) => (only && area.id === "sicherheit" ? SSO_ACCOUNTS_AREA : area));
