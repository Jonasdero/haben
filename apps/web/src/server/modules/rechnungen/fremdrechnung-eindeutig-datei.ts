import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { geprueft as nachSchema, UserError } from "../../errors.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { foreignInvoiceAngabenSchema } from "./fremdrechnung-angaben.ts";
import { eindeutigeAngaben, type Eindeutig, steuerText } from "./fremdrechnung-eindeutig.ts";
import { foreignInvoiceSchema, proposalOfRead, readForeignFile } from "./fremdrechnung.ts";
import { passtZumKaeufer } from "./passt-zum-kaeufer.ts";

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
  const ergebnis = eindeutigeAngaben(proposal, read, { kleinunternehmer: (await loadCompany()).kleinunternehmer, faelligkeitGenannt });
  if ("grund" in ergebnis) return { eindeutig: false, nummer, grund: ergebnis.grund };
  // Was das Formular beim Buchen ablehnte (etwa eine Nummer mit Schrägstrich), bleibt mit Grund stehen, statt den Lauf abzubrechen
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
    .select({ name: schema.contacts.name, ustId: schema.contacts.ustId, archivedAt: schema.contacts.archivedAt })
    .from(schema.contacts)
    .where(eq(schema.contacts.id, ergebnis.angaben.contactId));
  if (!kontakt) return { eindeutig: false, nummer, grund: "Der Kunde fehlt." };
  // Das Formular bietet archivierte Kontakte nicht an (listContactChoices): Dort wählt der Mensch den Kunden
  if (kontakt.archivedAt) return { eindeutig: false, nummer, grund: `Der Kunde „${kontakt.name}“ ist archiviert; wähle den Kunden im Formular.` };
  // Die contactId der REST-API wählt nur unter den Kontakten, die zum Käufer der E-Rechnung passen (BT-44, BT-48); einen anderen
  // bestätigt der Mensch im Formular, wo er den Käufer auf der Rechnung sieht
  if (read && read !== "unlesbar" && !passtZumKaeufer(read.invoice, kontakt)) {
    return { eindeutig: false, nummer, grund: `Der Kunde „${kontakt.name}“ aus den Angaben der REST-API passt nicht zum Käufer auf der E-Rechnung.` };
  }
  const brutto = proposal.taxes.reduce((summe, t) => summe + t.net + t.tax, 0);
  return { eindeutig: true, angaben: ergebnis.angaben, nummer: proposal.number, kunde: kontakt.name, steuer: steuerText(ergebnis.angaben), brutto };
}
