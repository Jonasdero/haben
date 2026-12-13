import { darlehenText, kategorieAnzeige, steuerzahlungText } from "@haben/core";
import { asc, desc, eq, sql } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { db, schema } from "../../db/index.ts";
import { buchungenZu } from "../buchhaltung/index.ts";
import { gbrPartnerDerBuchung, loadCompany } from "../stammdaten/index.ts";
import { ustvaLabels } from "../umsatzsteuer/index.ts";

export async function transactionAllocations(id: string) {
  const allocationRows = await db
    .select({
      id: schema.allocations.id,
      kind: schema.allocations.kind,
      amount: schema.allocations.amount,
      reversesId: schema.allocations.reversesId,
      date: schema.allocations.date,
      reassignsId: schema.allocations.reassignsId,
      splitId: schema.allocations.splitId,
      createdAt: schema.allocations.createdAt,
      invoiceId: schema.allocations.invoiceId,
      invoiceNumber: schema.invoices.number,
      documentId: schema.allocations.documentId,
      documentSupplier: schema.documents.supplierName,
      documentNumber: schema.documents.invoiceNumber,
      /** Für die Vorschau unter „Zugeordnet“ (#2187) */
      documentMimeType: schema.documents.mimeType,
      documentFilename: schema.documents.filename,
      vatReturnId: schema.allocations.vatReturnId,
      taxType: schema.allocations.taxType,
      taxYear: schema.allocations.taxYear,
      taxItem: schema.allocations.taxItem,
      loanName: schema.loans.name,
      loanPart: schema.allocations.loanPart,
      category: schema.allocations.category,
      /** Rückzahlung einer Überzahlung (#2333): Buchungstag der Überzahlung */
      overpaymentId: schema.allocations.overpaymentId,
      ueberzahlungVom: sql<string | null>`(
        select coalesce(u.date, t.booking_date)::text from allocations u join bank_transactions t on t.id = u.transaction_id
        where u.id = ${schema.allocations.overpaymentId}
      )`,
      gbrPartner: sql<string | null>`(
        select p.id || ' ' || p.name
        from journal_entries e join gbr_partners p on p.id = ${gbrPartnerDerBuchung(sql.raw("e"))}
        where e.source_type = 'allocation' and e.source_id = ${schema.allocations.id}
        limit 1
      )`,
      taxRate: schema.allocations.taxRate,
      taxExemption: schema.allocations.taxExemption,
      serviceDate: schema.allocations.serviceDate,
      /** Eigenes Aufwandskonto der Zuordnung (#270): Nummer und Name stehen in own_accounts, darum der Join */
      ownAccountId: schema.allocations.ownAccountId,
      ownAccountNumber: schema.ownAccounts.account,
      ownAccountName: schema.ownAccounts.name,
      ownAccountParent: schema.ownAccounts.parentCategory,
    })
    .from(schema.allocations)
    .leftJoin(schema.invoices, eq(schema.invoices.id, schema.allocations.invoiceId))
    .leftJoin(schema.documents, eq(schema.documents.id, schema.allocations.documentId))
    .leftJoin(schema.loans, eq(schema.loans.id, schema.allocations.loanId))
    .leftJoin(schema.ownAccounts, eq(schema.ownAccounts.id, schema.allocations.ownAccountId))
    .where(eq(schema.allocations.transactionId, id))
    // Teile einer Aufteilung haben denselben Zeitstempel (eine Transaktion): Erlös vor Gebühr, damit die Reihenfolge feststeht
    .orderBy(asc(schema.allocations.createdAt), desc(schema.allocations.amount), asc(schema.allocations.id));
  const { kontenrahmen } = await loadCompany();
  const reversed = new Set(allocationRows.filter((a) => a.reversesId).map((a) => a.reversesId));
  const vatLabels = await ustvaLabels(allocationRows.flatMap((a) => (a.vatReturnId ? [a.vatReturnId] : [])));
  // Buchung jeder Zuordnung und die Gegenbuchung ihrer Aufhebung: der Weg vom Umsatz ins Journal (#1855)
  const buchungen = await buchungenZu(
    ["allocation"],
    allocationRows.map((a) => a.id),
  );
  return allocationRows
    .filter((a) => !a.reversesId)
    .map(({ taxExemption, serviceDate, ...a }) => ({
      ...a,
      reversed: reversed.has(a.id),
      buchungen: [a, ...allocationRows.filter((r) => r.reversesId === a.id)].flatMap((r) => buchungen.get(r.id) ?? []),
      vatReturnLabel: a.vatReturnId ? (vatLabels.get(a.vatReturnId) ?? null) : null,
      steuerLabel: a.taxType && a.taxYear !== null && a.taxItem ? steuerzahlungText({ art: a.taxType, jahr: a.taxYear, posten: a.taxItem }, a.amount) : null,
      darlehenLabel: a.loanName && a.loanPart ? darlehenText(a.loanName, a.loanPart) : null,
      kategorieLabel:
        a.category && a.taxRate !== null
          ? kategorieAnzeige(
              {
                kategorie: a.category,
                steuersatz: a.taxRate,
                exemption: taxExemption?.provision,
                ownAccount:
                  a.ownAccountId && a.ownAccountNumber !== null
                    ? { id: a.ownAccountId, account: a.ownAccountNumber, name: a.ownAccountName ?? "", parentCategory: a.ownAccountParent ?? "" }
                    : null,
              },
              kontenrahmen,
            ) + (serviceDate ? ` · Leistung am ${formatDate(serviceDate)}` : "")
          : null,
    }));
}
