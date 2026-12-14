import { count } from "drizzle-orm";
import { auth } from "../auth.ts";
import { db, schema } from "../db/index.ts";
import { createAccount, umsatzEintragen } from "../modules/bank/index.ts";
import { bookDocument, createDauerbeleg, documentInputSchema, runDueDauerbelege, uploadDocument } from "../modules/belege/index.ts";
import { einrichtungSpeichern, kleinunternehmerStand, saveCompany } from "../modules/auswertungen/index.ts";
import {
  createDeliveryNoteDraft,
  createDraft,
  createDunning,
  createOrderConfirmation,
  createQuoteDraft,
  createRecurring,
  finalizeDeliveryNote,
  finalizeInvoice,
  finalizeQuote,
  setQuoteDecision,
} from "../modules/rechnungen/index.ts";
import { companySchema, createContact, loadCompany } from "../modules/stammdaten/index.ts";
import { setupCode } from "../setup-code.ts";
import { today } from "../today.ts";
import { belegPdf } from "./beleg-pdf.ts";

/*
 * Testdaten für Dev-Server und Screenshots (`bun run dev:daten`, docs/entwicklung.md): eine eingerichtete Firma mit je
 * einem Beispiel für jeden Belegeditor, angelegt über die Module wie aus der Oberfläche, also mit Audit, Sperren und
 * Buchungen. Namen und Werte wie in den E2E-Tests (e2e/daten.ts, e2e/einrichtung.ts), damit Bilder und Tests dieselbe
 * Firma zeigen. Daten zählen vom heutigen Tag zurück; Termine in der Zukunft nur, wo Haben sie verlangt.
 */

/** Das Konto aus e2e/daten.ts (USER) */
export const TESTZUGANG = { name: "Max Mustermann", email: "max@example.com", password: "ein-sehr-langes-e2e-passwort" } as const;

const IBAN_FIRMA = "DE89370400440532013000";
const IBAN_LIEFERANT = "DE02120300000000202051";

/** Datum `tage` Tage nach `heute` als YYYY-MM-DD */
const tag = (heute: string, tage: number) => new Date(Date.parse(`${heute}T00:00:00Z`) + tage * 86_400_000).toISOString().slice(0, 10);

/** YYYY-MM-DD als TT.MM.JJJJ, für den Text der Beleg-PDFs */
const deutsch = (iso: string) => iso.split("-").reverse().join(".");

/** Der Erste des nächsten Monats, der Start der Serienrechnung */
function naechsterMonat(heute: string): string {
  const [jahr, monat] = heute.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(jahr, monat, 1)).toISOString().slice(0, 10);
}

const kontakt = (name: string, strasse: string, plz: string, ort: string, rolle: { isCustomer: boolean; isSupplier: boolean }, email = "") => ({
  kundennummer: "",
  name,
  strasse,
  plz,
  ort,
  land: "DE",
  email,
  ustId: "",
  iban: "",
  leitwegId: "",
  defaultFormat: null,
  ...rolle,
});
const KUNDE = { isCustomer: true, isSupplier: false };
const LIEFERANT = { isCustomer: false, isSupplier: true };

/** Eine Position: Menge in Tausendsteln, Preis in Cent, Satz in Basispunkten */
const position = (description: string, menge: number, unitPrice: number, unit = "Std.") => ({
  description,
  quantity: menge * 1000,
  unit,
  unitPrice,
  taxRate: 1900 as const,
});

/** Konto und Firma: das erste Konto ist Inhaber, Fragen zur Einrichtung und Firmendaten wie in e2e/einrichtung.ts */
async function kontoUndFirma(heute: string): Promise<string> {
  const { user } = await auth().api.signUpEmail({ body: { ...TESTZUGANG }, headers: new Headers({ "x-haben-setup-code": setupCode() }) });
  const actor = user.id;
  await einrichtungSpeichern(
    actor,
    {
      selbstaendig: "freiberufler",
      kleinunternehmer: false,
      versteuerung: "ist",
      voranmeldung: "monatlich",
      ohneVorsteuerabzug: false,
      kontenrahmen: "SKR03",
      bereiche: {},
    },
    heute,
  );
  const firma = companySchema.parse({
    ...(await loadCompany()),
    name: "Mustermann IT · Max Mustermann",
    email: "rechnung@mustermann.example",
    strasse: "Musterstraße 12",
    plz: "93047",
    ort: "Regensburg",
    bundesland: "BY",
    steuernummer: "198/113/10010",
    iban: IBAN_FIRMA,
    bic: "COBADEFFXXX",
    bank: "Commerzbank",
  });
  await saveCompany(actor, firma, heute);
  return actor;
}

/** Noch kein Konto: die Datenbank ist leer oder nur migriert */
async function leer(): Promise<boolean> {
  const [konten] = await db.select({ n: count() }).from(schema.user);
  return (konten?.n ?? 0) === 0;
}

/**
 * Füllt eine leere, migrierte Datenbank. Gibt zurück, was angelegt ist, für die Ausgabe von `bun run dev:daten`.
 * Eine Datenbank mit Konto bleibt unberührt.
 */
export async function testdatenAnlegen(heute = today()): Promise<Record<string, number>> {
  if (!(await leer())) throw new Error("Die Datenbank hat schon ein Konto. Testdaten nur in eine leere Datenbank, etwa nach createdb.");
  const actor = await kontoUndFirma(heute);

  // Nacheinander: Die Kundennummern vergibt Haben fortlaufend
  const nordwerk = await createContact(actor, kontakt("Nordwerk Software GmbH", "Hafenstraße 5", "20457", "Hamburg", KUNDE, "buchhaltung@nordwerk.example"));
  const alpenblick = await createContact(actor, kontakt("Alpenblick Media AG", "Sonnenstraße 12", "80331", "München", KUNDE, "einkauf@alpenblick.example"));
  const rheinpixel = await createContact(actor, kontakt("Rheinpixel GmbH", "Mediapark 8", "50670", "Köln", KUNDE));
  const funknetz = await createContact(actor, kontakt("Funknetz Mobil GmbH", "Funkweg 3", "10115", "Berlin", LIEFERANT));
  const hafen = await createContact(actor, kontakt("Hafen Immobilien GmbH", "Kaiserkai 1", "20457", "Hamburg", LIEFERANT));
  const schmidt = await createContact(actor, kontakt("Bürobedarf Schmidt KG", "Gewerbering 7", "93053", "Regensburg", LIEFERANT));

  const rechnungen = await rechnungenAnlegen(actor, heute, { nordwerk: nordwerk.id, alpenblick: alpenblick.id, rheinpixel: rheinpixel.id });
  const angebote = await angeboteAnlegen(actor, heute, { alpenblick: alpenblick.id, rheinpixel: rheinpixel.id });
  const belege = await belegeAnlegen(actor, heute, { funknetz: funknetz.id, hafen: hafen.id, schmidt: schmidt.id });
  await bankAnlegen(actor, heute, rechnungen.bezahlt);

  return {
    Kontakte: 6,
    Rechnungen: rechnungen.anzahl,
    Mahnungen: 1,
    Angebote: 2,
    Auftragsbestätigungen: 1,
    Lieferscheine: angebote.lieferscheine,
    Serienrechnungen: 1,
    Belege: belege.anzahl,
    Dauerbelege: 1,
    Bankumsätze: 3,
  };
}

/**
 * Drei festgeschriebene Rechnungen wie in app.spec.ts (zwei überfällig, eine davon gemahnt, eine bezahlt), ein Entwurf
 * und eine Serienrechnung, die erst im nächsten Monat läuft
 */
async function rechnungenAnlegen(actor: string, heute: string, kunden: { nordwerk: string; alpenblick: string; rheinpixel: string }) {
  const rechnung = async (contactId: string, tage: number, lines: ReturnType<typeof position>[], festschreiben = true) => {
    const entwurf = await createDraft(actor, {
      contactId,
      issueDate: tag(heute, tage),
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines,
    });
    return festschreiben ? finalizeInvoice(actor, entwurf.id, kleinunternehmerStand) : null;
  };
  const gemahnt = await rechnung(kunden.nordwerk, -40, [position("Softwareentwicklung", 96, 9_500)]);
  await rechnung(kunden.alpenblick, -30, [position("Beratung Architektur", 3, 96_000, "Tag"), position("Workshop-Unterlagen", 1, 25_000, "Psch.")]);
  const bezahlt = await rechnung(kunden.rheinpixel, -12, [position("Wartung und Support", 1, 145_000, "Psch.")]);
  await rechnung(kunden.nordwerk, 0, [position("Code-Review", 12, 9_500)], false);
  await createDunning(
    actor,
    {
      invoiceId: gemahnt!.id,
      level: 1,
      dueDate: tag(heute, 10),
      fee: 0,
      flatFee: false,
      interest: null,
      intro: "sicher ist Ihnen entgangen, dass die folgende Rechnung noch offen ist.",
      closing: "Sollten Sie inzwischen gezahlt haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.",
    },
    heute,
  );
  await createRecurring(actor, {
    name: "Wartungsvertrag Rheinpixel",
    active: true,
    contactId: kunden.rheinpixel,
    format: "zugferd",
    paymentTermDays: 14,
    note: "",
    taxTreatment: "regulaer",
    exemptionReason: "",
    lines: [position("Wartung und Support", 1, 145_000, "Psch.")],
    recurrence: "P1M",
    nextDate: naechsterMonat(heute),
    endDate: null,
    servicePeriod: "laufend",
    mode: "entwurf",
  });
  return { anzahl: 4, bezahlt: bezahlt! };
}

/**
 * Ein Angebot als Entwurf und eines angenommen, mit Auftragsbestätigung, einem festgeschriebenen Lieferschein über einen
 * Teil und einem Entwurf über den Rest. Die Bestätigung liegt frühestens am Tag der Annahme, also heute.
 */
async function angeboteAnlegen(actor: string, heute: string, kunden: { alpenblick: string; rheinpixel: string }) {
  const angebot = (contactId: string, lines: ReturnType<typeof position>[]) =>
    createQuoteDraft(actor, { contactId, issueDate: tag(heute, -14), validUntil: tag(heute, 16), serviceFrom: null, serviceTo: null, note: "", lines });
  await angebot(kunden.rheinpixel, [position("Relaunch Website", 1, 480_000, "Psch."), position("Schulung Redaktion", 2, 96_000, "Tag")]);
  const entwurf = await angebot(kunden.alpenblick, [position("Monitor 27 Zoll", 10, 34_900, "Stk."), position("Einrichtung Arbeitsplätze", 6, 9_500)]);
  const angenommen = await finalizeQuote(actor, entwurf.id);
  await setQuoteDecision(actor, angenommen.id, "angenommen");
  const { confirmation } = await createOrderConfirmation(actor, { quoteId: angenommen.id }, heute, { id: crypto.randomUUID() });
  const teil = await createDeliveryNoteDraft(actor, confirmation.id, heute, { lines: [{ position: 1, quantity: 6000 }] });
  await finalizeDeliveryNote(actor, teil.id);
  await createDeliveryNoteDraft(actor, confirmation.id, heute);
  return { lieferscheine: 2 };
}

/**
 * Ein gebuchter Beleg, einer zu prüfen und ein Dauerbeleg (Büromiete) mit Mietvertrag, dessen erster Termin schon
 * fällig ist: Der Lauf legt daraus einen Beleg an, wie es der Scheduler täte
 */
async function belegeAnlegen(actor: string, heute: string, lieferanten: { funknetz: string; hafen: string; schmidt: string }) {
  // Mit den Feldern beim Hochladen: Ein eingerichteter KI-Dienst liest dann nichts aus
  const beleg = (
    filename: string,
    zeilen: string[],
    felder: {
      supplierName: string;
      supplierContactId: string;
      invoiceNumber: string;
      tage: number;
      dueDate: string | null;
      category: string;
      net: number;
      tax: number;
    },
  ) =>
    uploadDocument(
      actor,
      { bytes: belegPdf([felder.supplierName, `Rechnung ${felder.invoiceNumber}`, `Datum ${deutsch(tag(heute, felder.tage))}`, ...zeilen]), filename },
      {
        fields: documentInputSchema.parse({
          supplierName: felder.supplierName,
          supplierUstId: "",
          supplierContactId: felder.supplierContactId,
          invoiceNumber: felder.invoiceNumber,
          documentDate: tag(heute, felder.tage),
          dueDate: felder.dueDate,
          category: felder.category,
          payment: "bank",
          note: "",
          reverseCharge: null,
          asset: null,
          amounts: [{ taxRate: 1900, net: felder.net, tax: felder.tax }],
        }),
      },
    );
  const mobilfunk = await beleg("funknetz-mf-0815.pdf", ["Mobilfunk Business", "Netto 38,57 €", "USt 19 % 7,33 €", "Gesamt 45,90 €"], {
    supplierName: "Funknetz Mobil GmbH",
    supplierContactId: lieferanten.funknetz,
    invoiceNumber: "MF-0815",
    tage: -9,
    dueDate: null,
    category: "telefon",
    net: 3_857,
    tax: 733,
  });
  await bookDocument(actor, mobilfunk.id);
  await beleg("schmidt-bs-2291.pdf", ["Druckerpapier und Ordner", "Netto 84,00 €", "USt 19 % 15,96 €", "Gesamt 99,96 €"], {
    supplierName: "Bürobedarf Schmidt KG",
    supplierContactId: lieferanten.schmidt,
    invoiceNumber: "BS-2291",
    tage: -4,
    dueDate: tag(heute, 10),
    category: "buero",
    net: 8_400,
    tax: 1_596,
  });

  await createDauerbeleg(
    actor,
    {
      name: "Büromiete Hafenstraße",
      supplierName: "Hafen Immobilien GmbH",
      supplierContactId: lieferanten.hafen,
      reference: "MV-2026-17",
      category: "miete",
      payment: "bank",
      amounts: [{ taxRate: 1900, net: 100_000, tax: 19_000 }],
      taxShown: true,
      note: "",
      recurrence: "P1M",
      nextDate: tag(heute, -3),
      endDate: null,
      dueDays: 3,
    },
    {
      bytes: belegPdf([
        "Mietvertrag MV-2026-17",
        "Hafen Immobilien GmbH an Max Mustermann",
        "Büro Hafenstraße 5, 2. OG",
        "Miete monatlich 1.000,00 € zzgl. 19 % USt",
      ]),
      filename: "mietvertrag.pdf",
    },
  );
  const lauf = await runDueDauerbelege(heute);
  if (lauf.errors.length > 0) throw new Error(`Dauerbeleg: ${lauf.errors.map((fehler) => JSON.stringify(fehler)).join(", ")}`);
  return { anzahl: 2 + lauf.created };
}

/** Geschäftskonto mit Umsätzen von Hand: die Zahlung der bezahlten Rechnung zugeordnet, zwei Ausgänge offen für den Abgleich */
async function bankAnlegen(actor: string, heute: string, bezahlt: Awaited<ReturnType<typeof finalizeInvoice>>) {
  const konto = await createAccount(actor, { name: "Geschäftskonto", iban: IBAN_FIRMA });
  const umsatz = (tage: number, amount: number, counterpartyName: string, purpose: string, extra: object = {}) =>
    umsatzEintragen(actor, { id: crypto.randomUUID(), bankAccountId: konto.id, bookingDate: tag(heute, tage), amount, counterpartyName, purpose, ...extra });
  await umsatz(-2, bezahlt.gross, "Rheinpixel GmbH", `Rechnung ${bezahlt.number}`, { ziel: { kind: "invoice", invoiceId: bezahlt.id } });
  await umsatz(-6, -4_590, "Funknetz Mobil GmbH", "Mobilfunk MF-0815", { counterpartyIban: IBAN_LIEFERANT });
  await umsatz(-1, -119_000, "Hafen Immobilien GmbH", "Miete MV-2026-17");
}
