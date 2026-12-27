import type { LayoutDocumentType } from "@haben/core";
import { z } from "zod";
import { absender, blocks, flag, row, runs, text } from "./layout-schema-text.ts";

/*
 * Feldvertrag der Belegvorlagen (#113): Was eine Vorlage über sys.inputs.data bekommt, mit Beschreibung. Eigene Layouts
 * hängen davon ab, deshalb gilt:
 * - Jedes Feld, das die Daten tragen, steht hier (layout-schema.test.ts scheitert sonst).
 * - Felder kommen nur dazu. Wegfallen, umbenennen oder den Typ wechseln darf keines, solange die Version gilt; der
 *   eingefrorene Stand liegt in layout-schema.v1.json. Ein unvermeidbarer Bruch wird eine neue Version mit Adapter.
 * - Alles ist fertig formatierter Text: Beträge, Daten und Mengen setzt Haben, die Vorlage rechnet nichts. Nur totalAmount
 *   ist eine Zahl, für eigene QR-Codes und Links (#1912).
 */

/** Version des Feldvertrags; ein eigenes Layout merkt sich, für welche es geschrieben ist */
export const LAYOUT_SCHEMA_VERSION = 1;

/** Was jede Vorlage bekommt, gleich ob Beleg oder Mahnung */
const common = {
  docTitle: text("Titel des PDF-Dokuments, z. B. „Rechnung 2026-001“"),
  author: text("Verfasser im PDF, der Firmenname"),
  authorAddition: text("Namenszusatz der Firma, z. B. „Inh. Max Mustermann“, klein unter author im Briefkopf; fehlt ohne").optional(),
  title: text("Überschrift auf dem Blatt, z. B. „Rechnung“ oder „Angebot“"),
  reference: text("Bezugszeile unter der Überschrift, etwa auf die stornierte Rechnung").nullable(),
  senderLine: text("Kleine Absenderzeile über dem Anschriftfeld"),
  sender: absender,
  recipient: z.array(z.string()).describe("Anschrift des Empfängers, eine Zeile je Eintrag"),
  meta: z
    .array(
      row.extend({
        group: z
          .enum(["kerndaten", "referenz"])
          .describe(
            "„kerndaten“ bei den Kerndaten (Nummer, Datum, Leistungsdatum, Kundennummer, Bestellung des Kunden …), „referenz“ bei weiteren Referenzen (unser Auftrag, Lieferschein, Leitweg-ID …), die ein Layout gesondert setzen kann",
          ),
      }),
    )
    .describe("Angaben rechts neben der Anschrift: Nummer, Datum, Leistungsdatum, Kundennummer, Referenzen"),
  payment: text("Satz zur Zahlung, etwa Fälligkeit, Skonto oder Lastschrift").nullable(),
  qr: text("GiroCode als SVG; null oder fehlt, wenn keiner gedruckt wird").nullable().optional(),
  paymentLink: text("Zahlungslink aus den Firmendaten mit eingesetztem Betrag, etwa für link(); null oder fehlt, wenn keiner gedruckt wird")
    .nullable()
    .optional(),
  paymentLinkQr: text("Zahlungslink als QR-Code (SVG); null oder fehlt wie paymentLink").nullable().optional(),
  paymentLinkLabel: text("Beschriftung zum Zahlungslink, z. B. „Bezahlen per PayPal“; null oder fehlt ohne Zahlungslink").nullable().optional(),
  totalAmount: z
    .number()
    .int()
    .optional()
    .describe(
      "Gesamtbetrag als Zahl in Cent der Währung des Belegs, wie totals.gross.value bzw. auf der Mahnung total.value: 123450 für 1.234,50 €; fehlt auf dem Lieferschein",
    ),
  footer: z
    .array(z.array(z.string()))
    .describe("Spalten der Fußzeile, je Spalte die Zeilen als Text; eine leere Zeile der eigenen Fußzeile ist ein leerer Text und bleibt als Abstand stehen"),
  footerFormatted: z
    .array(z.array(runs))
    .nullable()
    .describe(
      "Eigene Fußzeile mit Auszeichnungen, je Spalte und Zeile; eine leere Zeile ist ein Abschnitt mit leerem Text; null bei der automatischen Fußzeile",
    ),
  footerRows: z
    .array(
      z.array(
        z.strictObject({
          label: runs.describe("Beschriftung einer Zeile mit bündigem Wert. Fehlt bei einer Zeile über die ganze Spaltenbreite").optional(),
          runs: runs.describe("Rechter Wert, wenn label vorhanden ist, sonst Inhalt über die ganze Spaltenbreite"),
        }),
      ),
    )
    .describe(
      "Eigene Fußzeile je Spalte und Zeile, wenn die Werte bündig stehen (Einstellung „Werte bündig“). footer und footerFormatted enthalten dieselben Zeilen als fortlaufenden Text",
    )
    .optional(),
  legal: text(
    "Pflichtangaben einer GmbH oder UG (§ 35a GmbHG) in einer Zeile, Angaben getrennt durch „ · “; null ohne und wenn sie über ihre Platzhalter schon in der eigenen Fußzeile (footer) stehen",
  ).nullable(),
  // Aus dem Briefkopf (templateInputs)
  accent: text("Akzentfarbe #RRGGBB"),
  palette: z
    .strictObject({ ink: text("Text"), muted: text("Beschriftungen"), rule: text("Linien") })
    .describe("Grautöne #RRGGBB, aus der Akzentfarbe abgeleitet"),
  look: z
    .strictObject({
      logoHeight: z.number().describe("Größte Höhe des Logos in mm"),
      logoWidth: z.number().describe("Größte Breite des Logos in mm"),
      logoLeft: flag("Logo links; false bei „rechts“ und „mitte“, look.logoPosition nennt alle drei"),
      logoPosition: z.enum(["links", "mitte", "rechts"]).describe("Stelle des Logos im Briefkopf"),
      foldMarks: flag("Falz- und Lochmarken drucken"),
      backgroundPages: z.enum(["erste", "alle"]).describe("Briefpapier nur auf der ersten oder auf allen Seiten"),
      marginLeft: z
        .number()
        .optional()
        .describe("Linker Rand des Inhalts in mm von der Blattkante, wenn neben dem Briefpapier eigene Ränder gelten; fehlt sonst (üblich sind 25)"),
      marginRight: z.number().optional().describe("Rechter Rand des Inhalts in mm von der Blattkante, wie look.marginLeft; fehlt sonst (üblich sind 20)"),
      legalPosition: z
        .enum(["layout", "spalte", "zeile"])
        .optional()
        .describe(
          "Stelle von legal im Fuß: „spalte“ als eigene Spalte neben footer, je Angabe eine Zeile; „zeile“ als Zeile unter den Spalten; „layout“, wie es das Layout vorsieht. Eingebaute Layouts bekommen die Stelle aufgelöst, außer mit Randspalte (Elegant, Atelier): Die setzt legal immer selbst und bekommt die Wahl, wie sie ist",
        ),
      footerAlign: z
        .enum(["oben", "unten"])
        .optional()
        .describe(
          "Spalten von footer oben oder unten bündig, für alle gemeinsam; bei „unten“ stehen die letzten Zeilen auf einer Linie. Gilt auch für die Spalte aus legal; eine Randspalte, die die Spalten untereinander setzt, braucht es nicht",
        ),
      options: z
        .record(z.string(), z.string())
        .optional()
        .describe("Optionen eines eingebauten Layouts, schon aufgelöst, etwa { fuss: „rechts“ }; leer bei eigenen Layouts"),
    })
    .describe("Einstellungen der Gestaltung"),
  font: z
    .strictObject({ regular: text("Familie für normalen Text"), medium: text("Familie für mittelfett"), semibold: text("Familie für halbfett") })
    .describe("Gewählte Schrift; Familien, wie Typst sie nennt"),
  logo: text("Dateiname des Logos neben der Vorlage, z. B. logo.png; fehlt ohne Logo").optional(),
  background: text("PNG/JPEG-Dateiname neben der Vorlage; PDF-Briefpapier wird nach Typst unterlegt").optional(),
  draft: text("Vermerk über jeder Seite, wenn es ein Entwurf ist, z. B. „ENTWURF“; fehlt sonst").optional(),
  qrPlaceholder: text("Entwurf: Text im Platzhalter an der Stelle des GiroCodes; null ohne GiroCode").nullable().optional(),
  paymentLinkPlaceholder: text("Entwurf: Text im Platzhalter an der Stelle des QR-Codes zum Zahlungslink; null ohne").nullable().optional(),
};

const line = z.strictObject({
  heading: text(
    "Überschrift über der Position, als eigene Zeile davor; gegliedert nummeriert mit der Nummer der Gruppe davor, z. B. „2. Website“; fehlt ohne",
  ).optional(),
  pos: text("Positionsnummer, gegliedert nummeriert z. B. „2.1“"),
  itemNumber: text("Artikelnummer; leer ohne"),
  description: text("Bezeichnung"),
  detail: text("Text zur Position ohne Auszeichnungszeichen; null ohne").nullable(),
  detailFormatted: runs.nullable().describe("Text zur Position mit Auszeichnungen; null ohne"),
  detailBlocks: blocks.nullable().describe("Text zur Position in Absätzen und Listen; null ohne"),
  quantity: text("Menge mit Einheit, z. B. „8 Std.“"),
  unitPrice: text("Einzelpreis; leer auf dem Lieferschein und bei ausgeblendetem Preis"),
  rate: text("Steuersatz, z. B. „19 %“; „–“ ohne Steuerausweis, leer auf dem Lieferschein"),
  net: text("Betrag der Zeile, bei Bruttopreisen brutto; leer auf dem Lieferschein und bei ausgeblendetem Preis"),
  discount: text("Rabatt der Position als Satz, z. B. „abzüglich 10 % Rabatt (95,00 €)“; null ohne und bei ausgeblendetem Preis").nullable().optional(),
  tag: text(
    "Angebot: Kennzeichen über der Bezeichnung mit dem Hinweis, etwa „Optional, nicht in der Angebotssumme“ oder „Alternative zu Pos. 1, nicht in der Angebotssumme“",
  ).optional(),
  kind: z
    .enum(["optional", "alternative"])
    .optional()
    .describe(
      "Angebot: Art der Position; fehlt bei einer regulären Position, die zur Summe zählt. Eine Alternative steht unter ihrer Hauptposition, `pos` trägt deren Nummer mit Buchstaben (1a)",
    ),
  kindLabel: text(
    "Angebot: kurze Kennzeile über der Bezeichnung, etwa „Optional“ oder „Alternative zu Pos. 1“, für Layouts, die labels.notInTotal am Betrag zeigen; fehlt wie kind bei einer regulären Position",
  ).optional(),
  textAfter: text(
    "Textzeile als eigene Zeile nach der Position, vor einer Zwischensumme, ohne Nummer, Menge und Preis; Text wie eingegeben, samt Auszeichnungszeichen, zum Setzen textAfterFormatted oder textAfterBlocks; fehlt ohne",
  ).optional(),
  textAfterFormatted: runs.optional().describe("Textzeile nach der Position mit Auszeichnungen; fehlt ohne"),
  textAfterBlocks: blocks.optional().describe("Textzeile nach der Position in Absätzen und Listen; fehlt ohne"),
  subtotal: row
    .optional()
    .describe("Zwischensumme als eigene Zeile nach der Position: Summe der Beträge seit der vorigen, auch ausgeblendeter; fehlt ohne und auf dem Lieferschein"),
});

/** Abweichende Lieferanschrift (#913); steht außerdem als Zeile in meta, ein Layout braucht sie nur für einen eigenen Block */
const lieferanschrift = z
  .strictObject({ label: text("Beschriftung, z. B. „Lieferanschrift“"), lines: z.array(z.string()).describe("Name und Anschrift, je Zeile ein Eintrag") })
  .nullable()
  .optional()
  .describe("Lieferanschrift, wenn sie von der des Empfängers abweicht, sonst null oder fehlt; steht auch als Zeile in meta (Gruppe „referenz“)");

const totalsBlock = z
  .strictObject({
    rows: z.array(row).describe("Zeilen über dem Gesamtbetrag: Rabatt, Summe netto, Umsatzsteuer je Satz"),
    gross: row.describe("Gesamtbetrag"),
    included: z
      .strictObject({ label: text("Überschrift, z. B. „darin enthalten“"), rows: z.array(row).describe("Enthaltenes Netto und Umsatzsteuer je Satz") })
      .nullable()
      .optional()
      .describe("Bruttopreise: enthaltenes Netto und Umsatzsteuer je Satz; null bei Nettopreisen"),
    euroTax: z
      .strictObject({ label: text("Überschrift mit dem Kurs"), rows: z.array(row).describe("Umsatzsteuer in Euro je Satz, bei mehreren Sätzen auch gesamt") })
      .nullable()
      .optional()
      .describe("Fremdwährung: Umsatzsteuer in Euro (§ 14 Abs. 4 Nr. 8 UStG); null in Euro"),
  })
  .describe("Summenblock");

/** Daten für templates/rechnung.typ: Rechnung, Storno, Korrektur, Angebot, Auftragsbestätigung, Lieferschein */
export const belegDatenSchema = z
  .strictObject({
    ...common,
    labels: z
      .strictObject({
        columns: z
          .strictObject({
            pos: text("Kopf der Spalte Position"),
            itemNumber: text("Kopf der Spalte Artikelnummer"),
            description: text("Kopf der Spalte Bezeichnung"),
            quantity: text("Kopf der Spalte Menge"),
            unitPrice: text("Kopf der Spalte Einzelpreis"),
            vat: text("Kopf der Spalte Steuersatz"),
            net: text("Kopf der Spalte Betrag"),
          })
          .describe("Köpfe der Positionstabelle in der Sprache des Belegs"),
        page: z.array(z.string()).describe('Teile von „Seite x von y“, z. B. ["Seite", "von"]'),
        notInTotal: text(
          "Angebot: Hinweis unter dem Betrag optionaler und alternativer Positionen, z. B. „nicht in der Angebotssumme“; fehlt sonst",
        ).optional(),
      })
      .describe("Beschriftungen in der Sprache des Belegs"),
    deliveryAddress: lieferanschrift,
    itemNumbers: flag("Spalte Artikelnummer zeigen"),
    hideVatColumn: flag("Spalte Steuersatz weglassen (ein einziger Satz, abgewählt); fehlt auf dem Lieferschein").optional(),
    lines: z.array(line).describe("Positionen"),
    totals: totalsBlock.nullable().describe("Summenblock; null auf dem Lieferschein"),
    taxNote: text(
      "Feste Hinweise unter den Summen: ohne Steuerausweis (etwa Kleinunternehmer, Reverse Charge), zur Aufbewahrung privater Grundstücksleistungen und zum Anteil der Arbeits-, Maschinen- und Fahrtkosten (§ 35a EStG); null ohne",
    ).nullable(),
    intro: text("Einleitung über den Positionen ohne Auszeichnungszeichen; null ohne, fehlt auf dem Lieferschein").nullable().optional(),
    introFormatted: runs.nullable().optional().describe("Einleitung mit Auszeichnungen; null ohne, fehlt auf dem Lieferschein"),
    note: text("Hinweis unter den Summen ohne Auszeichnungszeichen; null ohne").nullable(),
    noteFormatted: runs.nullable().describe("Hinweis mit Auszeichnungen; null ohne"),
    introBlocks: blocks.nullable().optional().describe("Einleitung in Absätzen und Listen; null ohne, fehlt auf dem Lieferschein"),
    noteBlocks: blocks.nullable().describe("Hinweis in Absätzen und Listen; null ohne"),
    plan: z
      .strictObject({
        title: text("Überschrift des Zahlungsplans"),
        columns: z
          .strictObject({
            label: text("Kopf der Spalte Bezeichnung"),
            due: text("Kopf der Spalte Fälligkeit"),
            share: text("Kopf der Spalte Anteil"),
            amount: text("Kopf der Spalte Betrag"),
          })
          .describe("Spaltenköpfe"),
        rows: z
          .array(z.strictObject({ label: text("Bezeichnung"), due: text("Fälligkeit"), share: text("Anteil"), amount: text("Betrag") }))
          .describe("Zeilen des Plans"),
      })
      .nullable()
      .optional()
      .describe("Angebot und Auftragsbestätigung: Zahlungsplan; null ohne"),
    noPrices: flag("Lieferschein: Positionen ohne Preise").optional(),
    signature: z
      .strictObject({ text: text("Satz zur Empfangsbestätigung"), label: text("Beschriftung unter der Unterschriftslinie") })
      .optional()
      .describe("Lieferschein: Feld für die Unterschrift"),
  })
  .describe(`Daten für Belege (Feldvertrag v${LAYOUT_SCHEMA_VERSION})`);

/** Daten für templates/mahnung.typ */
export const mahnungDatenSchema = z
  .strictObject({
    ...common,
    salutation: text("„Sehr geehrte Damen und Herren,“, wenn die Zeile darunter ohne Leerraum mit Text beginnt; sonst leer, jede Anrede steht dann in intro"),
    intro: text("Einleitung ohne Auszeichnungszeichen"),
    introFormatted: runs.describe("Einleitung mit Auszeichnungen"),
    introBlocks: blocks.describe("Einleitung in Absätzen und Listen"),
    invoices: z
      .array(z.strictObject({ number: text("Rechnungsnummer"), date: text("Rechnungsdatum"), due: text("Fällig seit"), open: text("Offener Betrag") }))
      .describe("Gemahnte Rechnungen"),
    invoiceLabels: z
      .strictObject({ number: text("Rechnung oder Gutschrift"), date: text("Rechnungsdatum oder Gutschriftdatum") })
      .optional()
      .describe("Tabellenkopf über invoices[].number und invoices[].date; bei einer erhaltenen Gutschrift nennt er diese"),
    rows: z.array(row).describe("Forderung: offener Betrag, Gebühren, Pauschale, Zinsen"),
    total: row.describe("Zu zahlen"),
    paymentDetails: z
      .strictObject({
        amount: text("Zahlbetrag einschließlich angesetzter Kosten, wie total.value"),
        dueDate: text("Neue Zahlungsfrist der Mahnung"),
        reference: text("Verwendungszweck, wie im GiroCode"),
        accountHolder: text("Kontoinhaber, ersatzweise Firmenname"),
        bank: text("Name der Bank, leer ohne Angabe"),
        iban: text("IBAN in Vierergruppen, leer ohne Angabe"),
        bic: text("BIC, leer ohne Angabe"),
      })
      .optional()
      .describe("Zahlungsanweisung als einzelne Felder"),
    paymentHistory: z
      .array(
        z.strictObject({
          date: text("Buchungsdatum der Bankzahlung bzw. Datum der Bareinnahme"),
          amount: text("Zugeordneter Zahlbetrag; Erstattung negativ"),
          effect: text("Wirkung auf die Forderung: Zahlung negativ, Erstattung positiv; null bei Aufhebung").nullable(),
          method: text("Zahlungsweg: Bank oder Bar"),
          note: text("Bank: Name der Gegenpartei; Bar: Buchungstext"),
          reversed: flag("Bankzuordnung aufgehoben bzw. Bareinnahme storniert"),
        }),
      )
      .optional()
      .describe("Zugeordnete Bank- und Barzahlungen nach Datum, ohne Gegenzeilen; keine Verrechnungen oder Ausbuchungen"),
    claimDetails: z
      .strictObject({
        originalAmount: text("Bruttobetrag der gemahnten Rechnung; null, wenn der Aufrufer ihn nicht liefert").nullable(),
        openAmount: text("Aktueller offener Betrag nach Zahlungen, Korrekturen und sonstigem Ausgleich"),
        fee: text("Angesetzte Mahngebühr nach Anrechnung auf die Pauschale; null ohne").nullable(),
        flatFee: text("Angesetzte Verzugspauschale; null ohne").nullable(),
        interest: text("Berechnete Verzugszinsen; null ohne").nullable(),
        interestRate: text("Jährlicher Zinssatz mit Prozentzeichen; null ohne Zinsen").nullable(),
        interestDays: text("Anzahl der Zinstage"),
        invoiceDueDate: text("Fälligkeit der Rechnung"),
        calculatedOn: text("Datum der Mahnung und Zinsberechnung"),
      })
      .optional()
      .describe("Forderungsbestandteile aus der bestehenden Berechnung; keine neue Berechnung im Layout"),
    closing: text("Schlusstext ohne Auszeichnungszeichen"),
    closingFormatted: runs.describe("Schlusstext mit Auszeichnungen"),
    closingBlocks: blocks.describe("Schlusstext in Absätzen und Listen"),
    greeting: text("Gruß und Firmenname, mit Zeilenumbruch"),
  })
  .describe(`Daten für Mahnungen (Feldvertrag v${LAYOUT_SCHEMA_VERSION})`);

export type BelegDaten = z.infer<typeof belegDatenSchema>;
export type MahnungDaten = z.infer<typeof mahnungDatenSchema>;

/** Beide Verträge als JSON Schema, zum Herunterladen und für die Doku */
export function layoutJsonSchema() {
  return {
    version: LAYOUT_SCHEMA_VERSION,
    beleg: z.toJSONSchema(belegDatenSchema),
    mahnung: z.toJSONSchema(mahnungDatenSchema),
  };
}

/**
 * Felder, die ein eigenes Layout verwenden muss (#113): Haben sucht ihren Namen im Quelltext, bevor es setzt. So fällt
 * ein vergessenes Feld auch dann auf, wenn kein Beispiel es füllt, etwa der Hinweis bei Reverse Charge in taxNote.
 * Mehrere Namen mit „|“: einer davon genügt. Bei Listen zählt der letzte Teil des Pfads (lines[].rate → rate).
 * Ob das Feld auch auf dem Blatt erscheint, prüft erst das Setzen der Beispiele; mehr garantiert Haben nicht.
 */
export const LAYOUT_PFLICHTFELDER = {
  beleg: [
    "title",
    "reference",
    "senderLine",
    "recipient",
    "meta",
    "lines",
    "lines[].description",
    "lines[].quantity",
    "lines[].rate",
    "lines[].net",
    "totals",
    "taxNote",
    "payment",
    "footer|footerFormatted",
    "legal",
    "draft",
  ],
  mahnung: [
    "title",
    "senderLine",
    "recipient",
    "meta",
    "intro|introFormatted|introBlocks",
    "invoices",
    "rows",
    "total",
    "closing|closingFormatted|closingBlocks",
    "footer|footerFormatted",
    "legal",
    "draft",
  ],
} as const satisfies Record<"beleg" | "mahnung", readonly string[]>;

const ALLE_BELEGE = ["rechnung", "angebot", "auftragsbestaetigung", "lieferschein", "mahnung"] as const satisfies readonly LayoutDocumentType[];

/**
 * Einstellungen unter Einstellungen › Beleggestaltung, die nur über ein Feld des Vertrags aufs Blatt kommen (#113):
 * Nennt das zugeordnete eigene Layout keines der Felder, ändert die Einstellung dort nichts. belege sind die Belegarten,
 * auf die sie überhaupt wirkt, etwa der GiroCode nur auf Rechnung und Mahnung. Gesucht wird wie bei den Pflichtfeldern
 * der letzte Teil des Pfads im Quelltext (look.foldMarks → foldMarks), mehrere Pfade mit „|“: einer genügt.
 * Kundennummer, Fußzeile und „Fußzeile steht auf dem Briefpapier“ fehlen: Sie wirken über Pflichtfelder (meta, footer, legal) jedes Layouts.
 */
export const LAYOUT_GESTALTUNG = {
  accent: { label: "Akzentfarbe", felder: "accent|palette", belege: ALLE_BELEGE },
  font: { label: "Schrift", felder: "font", belege: ALLE_BELEGE },
  logo: { label: "Logo", felder: "logo", belege: ALLE_BELEGE },
  logoSize: { label: "Größe des Logos", felder: "look.logoHeight|look.logoWidth", belege: ALLE_BELEGE },
  logoPosition: { label: "Stelle des Logos", felder: "look.logoLeft|look.logoPosition", belege: ALLE_BELEGE },
  // Kennt ein Layout nur look.logoLeft, setzt es „mitte“ rechts; Hinweis nur, wenn es die Stelle überhaupt liest
  logoMitte: { label: "Stelle des Logos „Mitte“", felder: "look.logoPosition", belege: ALLE_BELEGE },
  foldMarks: { label: "Falz- und Lochmarken", felder: "look.foldMarks", belege: ALLE_BELEGE },
  giroCode: { label: "GiroCode", felder: "qr", belege: ["rechnung", "mahnung"] },
  paymentLink: { label: "Zahlungslink", felder: "paymentLink|paymentLinkQr", belege: ["rechnung", "mahnung"] },
  itemNumber: { label: "Artikelnummer", felder: "itemNumbers", belege: ["rechnung", "angebot", "auftragsbestaetigung", "lieferschein"] },
  vatColumn: { label: "Spalte USt je Position", felder: "hideVatColumn", belege: ["rechnung", "angebot", "auftragsbestaetigung"] },
  background: { label: "Briefpapier", felder: "background", belege: ALLE_BELEGE },
  backgroundPages: { label: "Seiten mit Briefpapier", felder: "look.backgroundPages", belege: ALLE_BELEGE },
  backgroundMargins: { label: "Rand links und rechts", felder: "look.marginLeft|look.marginRight", belege: ALLE_BELEGE },
  legalPosition: { label: "Registerangaben", felder: "look.legalPosition", belege: ALLE_BELEGE },
  footerAlign: { label: "Spalten ausrichten", felder: "look.footerAlign", belege: ALLE_BELEGE },
  footerAlignValues: { label: "Werte bündig", felder: "footerRows", belege: ALLE_BELEGE },
} as const satisfies Record<string, { label: string; felder: string; belege: readonly LayoutDocumentType[] }>;

export type LayoutGestaltung = keyof typeof LAYOUT_GESTALTUNG;
