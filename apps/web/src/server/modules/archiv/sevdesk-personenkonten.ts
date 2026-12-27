import { PERSONENKONTO_LABEL, personenkontoProblem } from "@haben/core";
import { mapSevPersonenkonten, SevdeskApiError, type SevAccountingContact, type SevdeskClient, type SevPersonenkontoOhneKontakt } from "@haben/import";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import type { LexofficeImportProgress } from "../../db/schema.ts";
import { lockLedgerAccounts, personenkontoBelegtVon, personenkontoKontakt, reserveLedgerAccounts } from "../stammdaten/index.ts";
import { progressMessage } from "./umzug-gemeinsam.ts";

/*
 * DATEV-Personenkonten aus sevDesk an die übernommenen Kontakte (#472): Debitor und Kreditor wie in sevDesk, damit ein
 * DATEV-Export aus Haben zum alten Stand passt. Haben setzt eine Nummer nur, wo der Kontakt noch keine hat und keine andere
 * Stelle sie belegt (anderer Kontakt, früherer Stand eines Kontakts, schon exportiert); sonst bleibt alles, wie es ist, und
 * der Abruf nennt den Fall. Nummern gelöschter sevDesk-Kontakte hält Haben frei (Refs #2315): Bei der Steuerberatung
 * stehen darunter Buchungen des alten Partners, ein neuer Kontakt darf sie nicht bekommen.
 */

export async function importSevdeskPersonenkonten(actor: string, client: SevdeskClient, progress: LexofficeImportProgress, signal: AbortSignal): Promise<void> {
  try {
    const entries: SevAccountingContact[] = [];
    for await (const e of client.accountingContacts()) entries.push(e);
    const { konten, ohneKontakt } = mapSevPersonenkonten(entries);
    const counts = { uebernommen: 0, vorhanden: 0, abweichend: 0, ohneKontakt: ohneKontakt.length, nichtInHaben: 0 };
    let reserved: string[] = [];
    await withActor(actor, async (tx) => {
      // Bis zum Schreiben gesperrt: Eine Nummer, die jemand gleichzeitig von Hand oder ein Export vergibt, ginge sonst verloren
      const sevdeskIds = konten.map((konto) => konto.sevdeskId);
      const betroffen = await tx.select({ id: schema.contacts.id }).from(schema.contacts).where(inArray(schema.contacts.sevdeskId, sevdeskIds));
      await lockLedgerAccounts(
        tx,
        betroffen.map((c) => c.id),
      );
      for (const konto of konten) {
        const [contact] = await tx
          .select({ id: schema.contacts.id, name: schema.contacts.name, debitorNr: schema.contacts.debitorNr, kreditorNr: schema.contacts.kreditorNr })
          .from(schema.contacts)
          .where(eq(schema.contacts.sevdeskId, konto.sevdeskId));
        if (!contact) {
          // Ansprechpartner und Kontakte, die der Umzug nicht übernimmt
          counts.nichtInHaben += 1;
          continue;
        }
        for (const rolle of ["debitor", "kreditor"] as const) {
          const nr = konto[rolle];
          if (nr === null) continue;
          const label = PERSONENKONTO_LABEL[rolle];
          const current = rolle === "debitor" ? contact.debitorNr : contact.kreditorNr;
          const hinweis = (message: string) => {
            counts.abweichend += 1;
            progress.failed.push({ lexofficeId: `personenkonto/${konto.sevdeskId}/${rolle}`, number: contact.name, message });
          };
          if (current === nr) counts.vorhanden += 1;
          else if (current !== null) hinweis(`${label} ${nr} aus sevDesk nicht übernommen: Der Kontakt hat in Haben schon ${current}.`);
          else if (personenkontoProblem(rolle, nr)) hinweis(`${label} ${nr} aus sevDesk nicht übernommen: ${personenkontoProblem(rolle, nr)}.`);
          else {
            const andere = await personenkontoBelegtVon(tx, rolle, nr, contact.id);
            if (andere) hinweis(`${label} ${nr} aus sevDesk nicht übernommen: Die Nummer gehört in Haben zu ${andere}.`);
            else {
              const column = rolle === "debitor" ? schema.contacts.debitorNr : schema.contacts.kreditorNr;
              const gesetzt = await tx
                .update(schema.contacts)
                .set(rolle === "debitor" ? { debitorNr: nr } : { kreditorNr: nr })
                .where(and(eq(schema.contacts.id, contact.id), isNull(column)))
                .returning({ id: schema.contacts.id });
              if (gesetzt.length > 0) counts.uebernommen += 1;
              else hinweis(`${label} ${nr} aus sevDesk nicht übernommen: Der Kontakt hat inzwischen eine andere Nummer.`);
            }
          }
        }
      }
      reserved = await reserveDeleted(tx, ohneKontakt, progress);
    });
    if (reserved.length > 0) {
      progress.failed.push({
        lexofficeId: "personenkonten/geloescht",
        number: "Debitoren und Kreditoren",
        message: `In sevDesk an gelöschten Kontakten, in Haben freigehalten: ${reserved.join(", ")}.`,
      });
    }
    progress.sevdeskPersonenkonten = counts;
  } catch (error) {
    if (signal.aborted || (error instanceof SevdeskApiError && (error.status === 401 || error.status === 403))) throw error;
    // Kennt sevDesk den Endpunkt nicht, fehlen die Nummern still, wie bei Einzelzahlungen und Bankumsätzen
    if (error instanceof SevdeskApiError && error.status === 404) return;
    progress.failed.push({ lexofficeId: "personenkonten", number: "Debitoren und Kreditoren", message: `Nicht abgerufen: ${progressMessage(error)}` });
  }
}

/**
 * Nummern gelöschter Kontakte freihalten, in der Transaktion und unter der Sperre der Übernahme; eine schon freigehaltene
 * bleibt (zweiter Abruf). Trägt ein Kontakt in Haben die Nummer oder trug er sie, hält Haben sie trotzdem frei, damit
 * sie kein weiterer bekommt, und nennt den Kontakt. Gibt die freigehaltenen Nummern mit Namen zurück.
 */
async function reserveDeleted(tx: Tx, entries: readonly SevPersonenkontoOhneKontakt[], progress: LexofficeImportProgress): Promise<string[]> {
  const reserved: string[] = [];
  for (const entry of entries) {
    for (const rolle of ["debitor", "kreditor"] as const) {
      const nr = entry[rolle];
      if (nr === null) continue;
      const label = PERSONENKONTO_LABEL[rolle];
      const problem = personenkontoProblem(rolle, nr);
      if (problem) {
        progress.failed.push({
          lexofficeId: `personenkonto/geloescht/${rolle}/${nr}`,
          number: entry.name ?? "Gelöschter Kontakt",
          message: `${label} ${nr} eines gelöschten Kontakts aus sevDesk nicht freigehalten: ${problem}.`,
        });
        continue;
      }
      const kontakt = await personenkontoKontakt(tx, rolle, nr, null);
      // Gleicher Name: derselbe Partner, in sevDesk erst nach dem Umzug gelöscht; kein Zusammenstoß
      if (kontakt && kontakt.trim().toLowerCase() !== entry.name?.toLowerCase())
        progress.failed.push({
          lexofficeId: `personenkonto/geloescht/${rolle}/${nr}`,
          number: entry.name ?? "Gelöschter Kontakt",
          message: `${label} ${nr} gehörte in sevDesk einem gelöschten Kontakt und gehört in Haben zu ${kontakt}. Prüfe mit der Steuerberatung, ob unter ihr Buchungen zweier Partner stehen.`,
        });
      await reserveLedgerAccounts(tx, [{ role: rolle, number: nr, source: "sevdesk", partnerName: entry.name }]);
      reserved.push(`${nr}${entry.name ? ` (${entry.name})` : ""}`);
    }
  }
  return reserved;
}
