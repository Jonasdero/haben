import { kleinunternehmerRegelnGelten, landName, leistungsdatum } from "@haben/core";
import type { IncomingInvoice } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { geprueft as nachSchema, UserError } from "../../errors.ts";
import { euFrage } from "../../../lib/eu-kunde.ts";
import { kostenstellenAngaben } from "../../../lib/kostenstellen-angaben.ts";
import { listCostCenters } from "../kostenstellen/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { foreignInvoiceAngabenSchema } from "./fremdrechnung-angaben.ts";
import { eindeutigeAngaben, type Eindeutig, steuerText } from "./fremdrechnung-eindeutig.ts";
import { sphaereFehlt } from "./fremdrechnung-kostenstellen.ts";
import { foreignInvoiceSchema, proposalOfRead, readForeignFile } from "./fremdrechnung.ts";
import { kleinunternehmerAmLeistungstag } from "./kleinunternehmer-leistung.ts";
import { passtZumKaeufer, zuordnungErlaubt } from "./passt-zum-kaeufer.ts";

/**
 * Gelten für die Leistung die Regeln für Kleinunternehmer? Wie im Formular nach dem Stand im Jahr der Leistung: Nach dem Wechsel
 * zum Kleinunternehmer unterliegt eine Leistung aus einem Jahr davor der Regelbesteuerung (Abschn. 19.7 Abs. 5 UStAE, #2938).
 */
async function unterKleinunternehmer(proposal: { issueDate: string; serviceFrom: string | null; serviceTo: string | null }): Promise<boolean> {
  const company = await loadCompany();
  const leistungstag = leistungsdatum({ belegdatum: proposal.issueDate, leistungVon: proposal.serviceFrom, leistungBis: proposal.serviceTo });
  return kleinunternehmerRegelnGelten(company.kleinunternehmer, await kleinunternehmerAmLeistungstag(company, "regulaer", leistungstag, db));
}

/** Wie viele Kontakte zum Käufer der E-Rechnung passen, archivierte eingeschlossen wie beim Vorschlag im Formular (proposalOfFile) */
async function kontakteZumKaeufer(invoice: Pick<IncomingInvoice, "buyer">): Promise<number> {
  const alle = await db.select({ name: schema.contacts.name, ustId: schema.contacts.ustId }).from(schema.contacts);
  return alle.filter((c) => passtZumKaeufer(invoice, c)).length;
}

/** Liest die Datei wie das Formular, samt den Angaben, die ein Fremdsystem über die REST-API mitgeschickt hat, und entscheidet */
export async function eindeutigeFremdrechnung(
  file: { bytes: Uint8Array; filename: string; mimeType: string },
  angaben: Record<string, unknown> | null,
): Promise<Eindeutig> {
  const read = await readForeignFile(file);
  const proposal = await proposalOfRead(read, angaben);
  const nummer = proposal.number || null;
  const geparst = angaben ? foreignInvoiceAngabenSchema.safeParse(angaben) : null;
  const faelligkeitGenannt = read !== null && read !== "unlesbar" && Boolean(read.invoice.dueDate || (geparst?.success && geparst.data.dueDate));
  const ergebnis = eindeutigeAngaben(proposal, read, { kleinunternehmer: await unterKleinunternehmer(proposal), faelligkeitGenannt });
  if ("grund" in ergebnis) return { eindeutig: false, nummer, grund: ergebnis.grund };
  // Was das Formular beim Buchen ablehnte (etwa eine Nummer mit Steuerzeichen), bleibt mit Grund stehen, statt den Lauf abzubrechen
  try {
    nachSchema(foreignInvoiceSchema, ergebnis.angaben, "Die Rechnung lässt sich so nicht übernehmen");
  } catch (error) {
    if (error instanceof UserError) return { eindeutig: false, nummer, grund: error.message };
    throw error;
  }
  // Dieselbe Prüfung wie beim Buchen (createTakenOverInvoice), schon für die Rückfrage; das Buchen prüft sie erneut
  const [vergeben] = await db.select({ id: schema.invoices.id }).from(schema.invoices).where(eq(schema.invoices.number, ergebnis.angaben.number));
  if (vergeben) return { eindeutig: false, nummer, grund: `Die Rechnungsnummer ${ergebnis.angaben.number} gibt es in Haben schon.` };
  const [kontakt] = await db
    .select({
      name: schema.contacts.name,
      ustId: schema.contacts.ustId,
      land: schema.contacts.land,
      plz: schema.contacts.plz,
      vatTerritory: schema.contacts.vatTerritory,
      isSammelkontakt: schema.contacts.isSammelkontakt,
      archivedAt: schema.contacts.archivedAt,
    })
    .from(schema.contacts)
    .where(eq(schema.contacts.id, ergebnis.angaben.contactId));
  if (!kontakt) return { eindeutig: false, nummer, grund: "Der Kunde fehlt." };
  // Das Formular bietet archivierte Kontakte nicht an (listContactChoices): Dort wählt der Mensch den Kunden
  if (kontakt.archivedAt) return { eindeutig: false, nummer, grund: `Der Kunde „${kontakt.name}“ ist archiviert; wähle den Kunden im Formular.` };
  // Die contactId der REST-API wählt nur unter den Kontakten, die zum Käufer der E-Rechnung passen (BT-44, BT-48), oder einen
  // Sammelkontakt, wenn der Käufer keine USt-IdNr. nennt (#3442); einen anderen bestätigt der Mensch im Formular, wo er den
  // Käufer auf der Rechnung sieht
  const invoice = read && read !== "unlesbar" ? read.invoice : null;
  if (invoice && !zuordnungErlaubt(invoice, kontakt)) {
    return { eindeutig: false, nummer, grund: `Der Kunde „${kontakt.name}“ aus den Angaben der REST-API passt nicht zum Käufer auf der E-Rechnung.` };
  }
  // Der Sammelkontakt gilt nur für Käufer ohne eigenen Kontakt. Passen mehrere, schlägt das Formular keinen vor, und die
  // contactId des Sammelkontakts rückte nach; welcher es ist, entscheidet der Mensch (rechnungen.md, Sammelkontakt)
  if (invoice && !passtZumKaeufer(invoice, kontakt) && (await kontakteZumKaeufer(invoice)) > 0) {
    const grund = `Zu „${invoice.buyer?.name?.trim()}“ gibt es eigene Kontakte; wähle den Kunden im Formular statt des Sammelkontakts „${kontakt.name}“.`;
    return { eindeutig: false, nummer, grund };
  }
  const { taxTreatment, taxDetails } = ergebnis.angaben;
  const euKunde = euFrage({
    treatment: taxTreatment ?? "regulaer",
    details: taxDetails ?? null,
    kunde: kontakt,
    kleinunternehmer: false,
  });
  if (euKunde?.offen) {
    return { eindeutig: false, nummer, grund: `Kunde in ${landName(euKunde.land)}: Ob er Privatkunde ist und was er bekommt, wählst du im Formular.` };
  }
  const [ohneSphaere] = await sphaereFehlt(db, await loadCompany(), ergebnis.angaben);
  if (ohneSphaere) return { eindeutig: false, nummer, grund: `${ohneSphaere}.` };
  const kostenstellen = kostenstellenAngaben(await listCostCenters(), ergebnis.angaben);
  const brutto = proposal.taxes.reduce((summe, t) => summe + t.net + t.tax, 0);
  const { angaben: geprueft } = ergebnis;
  return { eindeutig: true, angaben: geprueft, nummer: proposal.number, kunde: kontakt.name, steuer: steuerText(geprueft), kostenstellen, brutto };
}
