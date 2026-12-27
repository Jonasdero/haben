import type { TokenScope } from "../server/modules/mcp/index.ts";
import type { SelectOption } from "./Select.tsx";

export const MCP_SCOPE: TokenScope = "haben:lesen";
export const FESTSCHREIBEN_SCOPE: TokenScope = "rechnungen:festschreiben";
/**
 * Rechte der Quelle: gelten nur für Belege der einen externen Quelle, die beim Anlegen gewählt wird (#1918, #3562).
 * Gleich QUELLEN_RECHTE in server/modules/mcp/tokens.ts; McpTokenAnlegen.test.ts hält beide gleich.
 */
export const QUELLEN_SCOPES: readonly TokenScope[] = ["rechnungen:festschreiben", "rechnungen:mahnen", "lieferscheine:festschreiben"];

export const istQuellenScope = (scope: TokenScope) => QUELLEN_SCOPES.includes(scope);

export const GUELTIGKEIT_OPTIONEN: SelectOption[] = [
  { value: "30", label: "30 Tage" },
  { value: "90", label: "90 Tage" },
  { value: "365", label: "1 Jahr" },
];

export interface BereichStufe {
  value: "aus" | TokenScope;
  label: string;
  name: string;
}

export interface RestBereich {
  id: string;
  label: string;
  kurz?: string;
  stufen: readonly BereichStufe[];
}

/** MCP-Zugang als eine Zeile, getrennt von den REST-API-Bereichen (#3585) */
export const MCP_BEREICH: RestBereich = {
  id: "mcp",
  label: "Buchhaltung",
  kurz: "KI-Assistent (MCP)",
  stufen: [
    { value: "aus", label: "Aus", name: "Kein Zugriff für KI-Assistenten über MCP" },
    { value: MCP_SCOPE, label: "Lesen", name: "KI-Assistent (MCP): Buchhaltung lesen (haben:lesen)" },
    {
      value: "haben:entwuerfe",
      label: "Entwürfe",
      name: "KI-Assistent (MCP): Buchhaltung lesen, Entwürfe für Rechnungen und Angebote anlegen und die selbst angelegten ändern (haben:entwuerfe)",
    },
  ],
};

/**
 * Standard-Bereiche der REST-API als Matrix mit Segmented-Stufen: Eine höhere Stufe schließt das Leserecht automatisch mit
 * ein (IMPLIED in server/modules/mcp/tokens.ts), sodass doppelte Lese-/Schreib-Checkboxen entfallen.
 */
export const REST_BEREICHE: readonly RestBereich[] = [
  {
    id: "kontakte",
    label: "Kontakte",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf Kontakte" },
      { value: "kontakte:lesen", label: "Lesen", name: "Kontakte lesen (kontakte:lesen)" },
      { value: "kontakte:schreiben", label: "Schreiben", name: "Kontakte lesen, anlegen und ändern (kontakte:schreiben)" },
    ],
  },
  {
    id: "mandate",
    label: "Lastschriftmandate",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf SEPA-Lastschriftmandate" },
      { value: "mandate:lesen", label: "Lesen", name: "SEPA-Lastschriftmandate lesen, mit Kontoinhaber und IBAN (mandate:lesen)" },
      { value: "mandate:schreiben", label: "Schreiben", name: "SEPA-Lastschriftmandate lesen, anlegen und widerrufen (mandate:schreiben)" },
    ],
  },
  {
    id: "rechnungen",
    label: "Rechnungen",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf Rechnungen" },
      { value: "rechnungen:lesen", label: "Lesen", name: "Rechnungen, Entwürfe und Serienvorlagen lesen (rechnungen:lesen)" },
      { value: "rechnungen:entwuerfe", label: "Entwürfe", name: "Rechnungen lesen, Entwürfe anlegen, ändern und löschen (rechnungen:entwuerfe)" },
    ],
  },
  {
    id: "angebote",
    label: "Angebote",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf Angebote" },
      { value: "angebote:lesen", label: "Lesen", name: "Angebote und Entwürfe lesen (angebote:lesen)" },
      { value: "angebote:entwuerfe", label: "Entwürfe", name: "Angebote lesen, Entwürfe anlegen, ändern und löschen (angebote:entwuerfe)" },
    ],
  },
  {
    id: "auftragsbestaetigungen",
    label: "Auftragsbestätigungen",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf Auftragsbestätigungen" },
      { value: "auftragsbestaetigungen:lesen", label: "Lesen", name: "Auftragsbestätigungen und ihre PDFs lesen (auftragsbestaetigungen:lesen)" },
      {
        value: "auftragsbestaetigungen:anlegen",
        label: "Festschreiben",
        name: "Auftragsbestätigungen festschreiben und lesen (auftragsbestaetigungen:anlegen)",
      },
    ],
  },
  {
    id: "lieferscheine",
    label: "Lieferscheine",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf Lieferscheine" },
      { value: "lieferscheine:lesen", label: "Lesen", name: "Lieferscheine und Entwürfe lesen (lieferscheine:lesen)" },
      { value: "lieferscheine:entwuerfe", label: "Entwürfe", name: "Lieferscheine lesen, Entwürfe anlegen, ändern und löschen (lieferscheine:entwuerfe)" },
    ],
  },
  {
    id: "belege",
    label: "Belege",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf Belege" },
      { value: "belege:lesen", label: "Lesen", name: "Belege lesen (belege:lesen)" },
      { value: "belege:anlegen", label: "Hochladen", name: "Belege lesen und hochladen, landen als „Zu prüfen“ (belege:anlegen)" },
    ],
  },
  {
    id: "artikel",
    label: "Artikel",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf Katalogartikel" },
      { value: "artikel:lesen", label: "Lesen", name: "Katalogartikel lesen (artikel:lesen)" },
      { value: "artikel:schreiben", label: "Schreiben", name: "Katalogartikel lesen, anlegen und ändern (artikel:schreiben)" },
    ],
  },
  {
    id: "leistungen",
    label: "Leistungen",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf Leistungen" },
      { value: "leistungen:lesen", label: "Lesen", name: "Leistungseinträge lesen (leistungen:lesen)" },
      { value: "leistungen:schreiben", label: "Schreiben", name: "Leistungseinträge lesen, anlegen und löschen (leistungen:schreiben)" },
    ],
  },
  {
    id: "bank",
    label: "Bankumsätze",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf Bankumsätze" },
      {
        value: "bank:lesen",
        label: "Lesen",
        name: "Bankumsätze aller Konten, auch privater, mit Gegenpartei, Verwendungszweck und Zuordnungen lesen (bank:lesen)",
      },
    ],
  },
  {
    id: "anlagen",
    label: "Anlagen",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf das Anlagenverzeichnis" },
      { value: "anlagen:lesen", label: "Lesen", name: "Anlagenverzeichnis lesen (anlagen:lesen)" },
    ],
  },
  {
    id: "ist-kosten",
    label: "Ist-Kosten",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf gebuchte Ist-Kosten" },
      { value: "ist-kosten:lesen", label: "Lesen", name: "Gebuchte Ist-Kosten mit Kostenstellen lesen (ist-kosten:lesen)" },
    ],
  },
  {
    id: "uebersicht",
    label: "Übersicht & offene Posten",
    kurz: "Übersicht",
    stufen: [
      { value: "aus", label: "Aus", name: "Kein Zugriff auf Übersicht und offene Posten" },
      {
        value: "uebersicht:lesen",
        label: "Lesen",
        name: "Stand auf einen Blick und offene Posten lesen; keine einzelnen Bankumsätze (uebersicht:lesen)",
      },
    ],
  },
];

export interface ErweitertesRecht {
  scope: TokenScope;
  label: string;
  /** Kurzname für die Statuszeile im zugeklappten Abschnitt */
  kurz: string;
  /** Kompakte Anzeige in der Liste bestehender Tokens */
  zeilenLabel: string;
  hint: string;
  /** Leserecht, das dieses Recht einschließt (IMPLIED in server/modules/mcp/tokens.ts); die Matrix zeigt es an */
  liest?: TokenScope;
  /** Überschrift über zusammengehörigen Rechten, die in der Liste nacheinander stehen */
  gruppe?: string;
}

/** Kritischere oder quellenbezogene Rechte, im EinklappAbschnitt abgesetzt von den Standard-Bereichen */
export const ERWEITERTE_RECHTE: readonly ErweitertesRecht[] = [
  {
    scope: "haben:bankabruf",
    label: "Bankabruf starten (KI-Assistent)",
    kurz: "Bankabruf",
    zeilenLabel: "Bankabruf",
    liest: "haben:lesen",
    hint: "Holt neue Umsätze wie „Jetzt abrufen“ unter Bank. TANs und Zugangsdaten gibst du nur in Haben ein, zuordnen und buchen kann der Assistent nicht.",
  },
  {
    scope: "rechnungen:festschreiben",
    label: "Entwürfe festschreiben & versenden",
    kurz: "Festschreiben",
    zeilenLabel: "Rechnungen: Festschreiben",
    liest: "rechnungen:lesen",
    hint: "Schreibt bereits bezahlte Entwürfe einer gewählten Quelle samt Buchung fest, unbezahlte nur mit dem Haken dafür, und versendet sie auf Wunsch per E-Mail; Abschlags- und Schlussrechnung, Storno und Korrektur bleiben in Haben.",
  },
  {
    scope: "rechnungen:mahnen",
    label: "Rechnungen mahnen",
    kurz: "Mahnen",
    zeilenLabel: "Rechnungen: Mahnen",
    liest: "rechnungen:lesen",
    hint: "Mahnt überfällige Rechnungen der gewählten Quelle wie unter Mahnwesen und versendet die Mahnung auf Wunsch per E-Mail; bucht nichts. Liegt im Bankabgleich ein passender Eingang, mahnt Haben nicht.",
  },
  {
    scope: "lieferscheine:festschreiben",
    label: "Lieferscheine festschreiben",
    kurz: "Lieferscheine",
    zeilenLabel: "Lieferscheine: Festschreiben",
    liest: "lieferscheine:lesen",
    hint: "Schreibt Lieferschein-Entwürfe der gewählten Quelle, die zu einer Rechnung gehören, mit Nummer und PDF fest; bucht nichts. Storno und Korrektur sowie Lieferscheine zu stornierten Rechnungen bleiben in Haben.",
  },
  {
    scope: "rechnungen:extern",
    label: "Fremdrechnungen einliefern",
    kurz: "Fremdrechnungen",
    zeilenLabel: "Rechnungen: Fremdsystem",
    hint: "Liefert Ausgangsrechnungen und Stornos aus einem Fremdsystem ein; übernommen und gebucht wird in Haben. Liest auch die nächste Rechnungsnummer und die letzte in Haben vergebene mit Datum, je Jahr, beim Zähler je Kunde für einzelne Kunden.",
  },
  {
    scope: "rechnungen:vorlagen-anlegen",
    label: "Serienvorlagen anlegen",
    kurz: "Vorlagen anlegen",
    zeilenLabel: "Serienvorlagen: Anlegen",
    hint: "Legt neue Vorlagen für wiederkehrende Rechnungen an.",
  },
  {
    scope: "rechnungen:vorlagen-bearbeiten",
    label: "Serienvorlagen bearbeiten",
    kurz: "Vorlagen bearbeiten",
    zeilenLabel: "Serienvorlagen: Bearbeiten",
    hint: "Ändert pausierte Vorlagen und löscht Vorlagen ohne erzeugte Rechnungen.",
  },
  {
    scope: "bank:importieren",
    label: "Bankumsätze importieren",
    kurz: "Bank-Import",
    zeilenLabel: "Bankumsätze: Importieren",
    hint: "Liefert Bankumsätze in freigegebene Quellen; liest keine Umsätze und bucht nichts.",
  },
  {
    scope: "webhooks:verwalten",
    label: "Webhooks verwalten",
    kurz: "Webhooks",
    zeilenLabel: "Webhooks: Verwalten",
    hint: "Legt eigene Webhooks an, liest, testet und löscht sie – nur für Ereignisse zu Daten, die das Token lesen darf.",
  },
  {
    scope: "adressbuch:lesen",
    label: "Adressbuch (CardDAV)",
    kurz: "Adressbuch",
    zeilenLabel: "Adressbuch (CardDAV)",
    hint: "Liest Kontakte und Ansprechpartner mit Telefon, E-Mail, Anschrift, Webseite, Kundennummer und Funktion fürs Handy.",
  },
  // Belege herunterladen (#3872), ändern und buchen (#439): eigene Rechte statt Stufen über „Hochladen“, sonst ersetzte eine höhere Stufe belege:anlegen
  {
    scope: "belege:dateien",
    label: "Belege herunterladen",
    kurz: "Belege herunterladen",
    zeilenLabel: "Belege: Herunterladen",
    liest: "belege:lesen",
    gruppe: "Belege",
    hint: "Liest Belege und lädt ihre Dateien herunter, wie sie hochgeladen wurden, auch von gebuchten und stornierten; ändert nichts.",
  },
  {
    scope: "belege:bearbeiten",
    label: "Belege ändern",
    kurz: "Belege ändern",
    zeilenLabel: "Belege: Ändern",
    liest: "belege:lesen",
    gruppe: "Belege",
    hint: "Ändert ungebuchte Belege (Lieferant, Nummer, Datum, Positionen, Steuer) mit Versionsprüfung; bucht nichts.",
  },
  {
    scope: "belege:buchen",
    label: "Belege buchen",
    kurz: "Belege buchen",
    zeilenLabel: "Belege: Buchen",
    liest: "belege:lesen",
    gruppe: "Belege",
    hint: "Liest die Buchungsvorschau und bucht Belege ohne Klick in Haben, mit denselben Prüfungen; gebuchte Belege sind festgeschrieben, Storno bleibt in Haben.",
  },
];

const WEITERE_RECHTE_UEBERSICHT = "Bankabruf, Festschreiben, Mahnen, Vorlagen, Bank-Import, Webhooks und mehr";

/** Alle in der Oberfläche abgebildeten Scopes (mit etwaigen Doppelten, damit der Vollständigkeitstest sie findet) */
export function alleAbgebildetenScopes(): TokenScope[] {
  const bereichScopes = [MCP_BEREICH, ...REST_BEREICHE].flatMap((bereich) =>
    bereich.stufen.map((stufe) => stufe.value).filter((value): value is TokenScope => value !== "aus"),
  );
  return [...bereichScopes, ...ERWEITERTE_RECHTE.map((recht) => recht.scope)];
}

/** Gewählte Rechte unter „Weitere Rechte“, die das Lesen dieses Bereichs einschließen */
const lesenDurch = (selected: ReadonlySet<TokenScope>, bereich: RestBereich): ErweitertesRecht[] =>
  ERWEITERTE_RECHTE.filter((recht) => selected.has(recht.scope) && bereich.stufen.some((stufe) => stufe.value === recht.liest));

/**
 * Wirksame Stufe eines Bereichs in der Matrix; bei mehreren gilt die höchste Stufe der Liste. Ohne eigene Stufe zählt das
 * Lesen, das ein Recht unter „Weitere Rechte“ einschließt: Das Token liest dann auch, wenn hier nichts gewählt ist.
 */
export function bereichStufe(selected: ReadonlySet<TokenScope>, bereich: RestBereich): "aus" | TokenScope {
  const gewaehlt = [...bereich.stufen].reverse().find((stufe) => stufe.value !== "aus" && selected.has(stufe.value));
  return gewaehlt?.value ?? lesenDurch(selected, bereich)[0]?.liest ?? "aus";
}

/**
 * Warum sich das Lesen eines Bereichs nicht mit „Aus“ entziehen lässt und wie es geht; null, wenn „Aus“ genügt. Eine in der
 * Matrix selbst gewählte Stufe bleibt ohne den Haken stehen, dann gehört auch „Aus“ dazu. Der Satz nennt den Bereich, weil
 * der Screenreader ihn ohne die Zeile ansagt.
 */
export function leseHinweis(selected: ReadonlySet<TokenScope>, bereich: RestBereich): string | null {
  const durch = lesenDurch(selected, bereich);
  if (durch.length === 0) return null;
  const namen = new Intl.ListFormat("de").format(durch.map((recht) => `„${recht.label}“`));
  const verb = durch.length === 1 ? "schließt" : "schließen";
  const haken = ["den Haken", "beide Haken"][durch.length - 1] ?? `alle ${durch.length} Haken`;
  const gewaehlt = bereich.stufen.some((stufe) => stufe.value !== "aus" && selected.has(stufe.value));
  const undAus = gewaehlt ? ` und „${bereich.label}“ auf „Aus“ stellen` : "";
  return `${namen} ${verb} das Lesen unter „${bereich.label}“ ein. Zum Entziehen ${haken} unter „Weitere Rechte“ entfernen${undAus}.`;
}

/** Setzt die Stufe eines Bereichs und entfernt seine übrigen Scopes, sodass nie Lesen + Schreiben doppelt gesendet werden */
export function setzeBereichStufe(selected: ReadonlySet<TokenScope>, bereich: RestBereich, stufe: "aus" | TokenScope): Set<TokenScope> {
  const neu = new Set(selected);
  for (const eintrag of bereich.stufen) {
    if (eintrag.value !== "aus") neu.delete(eintrag.value);
  }
  if (stufe !== "aus") neu.add(stufe);
  return neu;
}

export function setzeScope(selected: ReadonlySet<TokenScope>, scope: TokenScope, aktiv: boolean): Set<TokenScope> {
  const neu = new Set(selected);
  if (aktiv) neu.add(scope);
  else neu.delete(scope);
  return neu;
}

/** Kurzstatus für den Kopf des zugeklappten Abschnitts „Weitere Rechte“ */
export function erweiterteKurzstatus(selected: ReadonlySet<TokenScope>): string {
  const aktiv = ERWEITERTE_RECHTE.filter((recht) => selected.has(recht.scope)).map((recht) => recht.kurz);
  if (aktiv.length === 0) return WEITERE_RECHTE_UEBERSICHT;
  return `${aktiv.length} aktiv: ${aktiv.join(", ")}`;
}

/** Zusammenfassung über dem Knopf „Token anlegen“ */
export function rechteZaehlerText(anzahl: number): string {
  return anzahl === 1 ? "1 Recht gewählt" : `${anzahl} Rechte gewählt`;
}

const KURZ_LABELS: ReadonlyMap<string, string> = new Map<string, string>([
  ...[MCP_BEREICH, ...REST_BEREICHE].flatMap((bereich) =>
    bereich.stufen
      .filter((stufe): stufe is BereichStufe & { value: TokenScope } => stufe.value !== "aus")
      .map((stufe): [string, string] => [stufe.value, `${bereich.kurz ?? bereich.label}: ${stufe.label}`]),
  ),
  ...ERWEITERTE_RECHTE.map((recht): [string, string] => [recht.scope, recht.zeilenLabel]),
]);

/** Kompakte Darstellung eines Rechts in der Liste bestehender Tokens ohne wiederholtes „API:“ */
export function kurzLabelFuerScope(scope: string): string {
  return KURZ_LABELS.get(scope) ?? scope;
}

/**
 * Rechte eines Tokens in einer Zeile, die des KI-Assistenten zuerst und zusammen. Der Bankabruf schließt das Lesen ein, sein
 * Name sagt es aber nicht; „Entwürfe“ steht wie in der Matrix für beides.
 */
export function rechteZeile(scopes: readonly string[]): string {
  const assistent = scopes.filter((scope) => scope.startsWith("haben:"));
  const stufe = assistent.includes("haben:entwuerfe") ? "haben:entwuerfe" : MCP_SCOPE;
  const weitere = assistent.filter((scope) => scope !== stufe && scope !== MCP_SCOPE);
  const zeile = assistent.length > 0 ? [[stufe, ...weitere].map(kurzLabelFuerScope).join(", ")] : [];
  return [...zeile, ...scopes.filter((scope) => !scope.startsWith("haben:")).map(kurzLabelFuerScope)].join(" · ");
}
