import { abziehbarerAnteil, saetzeOhneVorsteuerabzug, uebernommeneAnteile, type BasisPoints, type ExpenseCategory } from "@haben/core";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { today } from "../../today.ts";
import { ownAccountAssignmentProblem } from "../eigene-konten/index.ts";
import { listCostCenters, type CostCenterAssignment } from "../kostenstellen/index.ts";
import { getContact, loadCompany } from "../stammdaten/index.ts";
import type { DocumentInput } from "./beleg-schema.ts";
import { DocumentError } from "./document-error.ts";
import { uploadDocument, type Document, type DocumentAmount, type UploadResult } from "./documents.ts";
import { formularansicht } from "./beleg-eingabe.ts";
import { loadPositionen, type Belegposition } from "./positionen.ts";

/*
 * Beleg duplizieren (#1295): ein neuer Entwurf mit der Kontierung eines vorhandenen Belegs, für wiederkehrende Einkäufe
 * beim selben Lieferanten. Jeder Beleg hat seine Datei (documents.sha256), deshalb kommt die neue gleich mit; sie geht
 * denselben Weg wie beim Hochladen, wird aber nicht ausgelesen. Datei, Zahlungen und Festschreibung des Originals
 * bleiben, wo sie sind.
 */

/** Steuersatz einer Zeile, wie ihn documentInputSchema annimmt; gespeichert sind nur diese drei */
type Satz = DocumentInput["amounts"][number]["taxRate"];

/**
 * Felder des Duplikats: Lieferant, Positionen (Kategorie, eigenes Konto, Kostenstellen, Privatanteil), Bezahlung, Steuerbehandlung und
 * Beträge je Satz wie am Original, das Belegdatum heute. Lassen sich die Positionen als Kategorie mit Privatanteil
 * darstellen (formularansicht), geht das Duplikat diesen Weg und rundet wie das Original; sonst als Positionen mit der
 * Steuer je Satz des Originals. Leer bleiben Rechnungsnummer, Fälligkeit,
 * Leistungszeitraum (und mit ihm das Häkchen „Teilleistungen je Monat“, #2182), Notiz und „erstattet bereits Bezahltes“; der Kurs einer Fremdwährung gilt neu für den Monat des
 * Belegdatums (resolveExchangeRate). `vorgabe`: Vorsteueranteil nach den Firmendaten ohne Angabe am Beleg.
 */
function duplicateFields(original: Document, amounts: DocumentAmount[], positionen: Belegposition[], vorgabe: BasisPoints, todayDate: string): DocumentInput {
  // Den Anteil 0 eines Satzes mit nicht abziehbaren Geschenken setzt das Buchen (wirksameVorsteuer); geerbt hielte er
  // auch, wenn das Duplikat eine andere Kategorie bekommt
  const ohneAbzug = saetzeOhneVorsteuerabzug(positionen);
  const anteile = uebernommeneAnteile(
    { gebucht: original.lockedAt !== null, ...original },
    amounts.map((a) => (ohneAbzug.has(a.taxRate) ? null : a.vorsteuerAnteil)),
    vorgabe,
  );
  const ansicht = formularansicht(original, positionen);
  const alsPositionen = ansicht.splits.length > 0;
  const fremd = original.currency !== "EUR";
  // Eine Aufteilung des bisherigen Formulars in Fremdwährung hat kein Netto laut Beleg; als Positionen ergäbe sie 0, als
  // Aufteilung bleibt sie wie gespeichert neben den Beträgen je Satz
  const alsAufteilung = fremd && ansicht.splits.some((p) => p.originalNet === null);
  const zeilen = ansicht.splits.map((p) => ({
    category: p.category as ExpenseCategory,
    ownAccountId: p.ownAccountId,
    kost1Id: p.kost1Id,
    kost2Id: p.kost2Id,
    taxRate: p.taxRate as Satz,
    net: fremd && !alsAufteilung ? (p.originalNet ?? 0) : p.net,
    description: p.description,
    parentId: p.parentId ?? null,
    allocation: p.allocation ?? null,
  }));
  return {
    supplierName: original.supplierName,
    supplierUstId: original.supplierUstId,
    supplierContactId: original.supplierContactId,
    invoiceNumber: "",
    documentDate: todayDate,
    dueDate: null,
    category: alsPositionen ? null : (ansicht.document.category as ExpenseCategory | null),
    ownAccountId: alsPositionen ? null : ansicht.document.ownAccountId,
    kost1Id: alsPositionen ? null : ansicht.document.kost1Id,
    kost2Id: alsPositionen ? null : ansicht.document.kost2Id,
    payment: original.payment,
    note: "",
    privateShare: alsPositionen ? 0 : ansicht.document.privateShare,
    vorsteuerAnteil: anteile.beleg,
    reverseCharge: original.reverseCharge,
    asset: original.asset,
    currency: original.currency,
    amounts: amounts.map((a, i) => ({
      taxRate: a.taxRate as Satz,
      net: a.net,
      tax: a.tax,
      vorsteuerAnteil: anteile.saetze[i] ?? null,
      originalNet: a.originalNet,
      originalTax: a.originalTax,
    })),
    splits: alsAufteilung ? zeilen : [],
    positions: alsAufteilung ? [] : zeilen,
  };
}

/**
 * Legt mit der Datei `file` einen Entwurf mit den Feldern des Belegs `id` an. Liegt die Datei schon in Haben, entsteht
 * nichts, und das Ergebnis nennt den vorhandenen Beleg (duplicate), wie beim Hochladen.
 */
export async function duplicateDocument(actor: string, id: string, file: { bytes: Uint8Array; filename: string }): Promise<UploadResult> {
  const [original] = await db.select().from(schema.documents).where(eq(schema.documents.id, id));
  if (!original) throw new DocumentError("Beleg nicht gefunden.");
  if (original.extractionStatus === "laeuft" || original.extractionStatus === "wartet")
    throw new DocumentError("Der Beleg wird gerade ausgelesen. Dupliziere ihn, wenn die Felder da sind.");
  const amounts = await db.select().from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, id)).orderBy(desc(schema.documentAmounts.taxRate));
  // Was sich heute am Beleg nicht mehr wählen ließe, fällt weg, statt das Duplikat abzulehnen: ein archivierter Kontakt oder
  // einer, der kein Lieferant mehr ist (wie listContactChoices), ein archiviertes oder unpassendes eigenes Konto (dann
  // gilt das Konto der Kategorie) oder eine archivierte Kostenstelle.
  const lieferant = original.supplierContactId ? (await getContact(original.supplierContactId))?.contact : null;
  const kontakt = lieferant?.isSupplier && !lieferant.archivedAt ? lieferant.id : null;
  const konto = async (ownAccountId: string | null, category: string | null) =>
    ownAccountId && !(await ownAccountAssignmentProblem(db, ownAccountId, category)) ? ownAccountId : null;
  const positionen = await loadPositionen(id);
  const kostenstellen = positionen.some((p) => p.kost1Id || p.kost2Id) ? await listCostCenters() : [];
  const aktiveIds = new Set(kostenstellen.filter((k) => k.archivedAt === null).map((k) => k.id));
  const uebernehmeKostenstellen = ({ kost1Id, kost2Id }: CostCenterAssignment) => ({
    kost1Id: kost1Id && aktiveIds.has(kost1Id) ? kost1Id : null,
    kost2Id: kost2Id && aktiveIds.has(kost2Id) ? kost2Id : null,
  });
  const beleg = {
    ...original,
    supplierContactId: kontakt,
    ownAccountId: await konto(original.ownAccountId, original.category),
  };
  const zeilen = await Promise.all(
    positionen.map(async (p) => ({ ...p, ...uebernehmeKostenstellen(p), ownAccountId: await konto(p.ownAccountId, p.category) })),
  );
  const fields = duplicateFields(beleg, amounts, zeilen, abziehbarerAnteil(await loadCompany(), null), today());
  return uploadDocument(actor, file, { fields });
}
