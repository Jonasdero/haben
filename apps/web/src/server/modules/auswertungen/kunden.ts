import {
  roundHalfAwayFromZero,
  vorjahreszeitraum,
  zahlungsdauerKunde,
  zahlungsdauerRechnung,
  type BasisPoints,
  type KundenDauer,
  type RechnungsDauer,
  type Zeitraum,
} from "@haben/core";
import { inArray } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { invoiceLosses, invoicePaymentDates, listInvoices } from "../rechnungen/index.ts";

/*
 * Auswertungen › Kunden (#1384): Rangliste nach Umsatz, Abhängigkeit von den größten Kunden und Zahlungsdauer je Kunde.
 * Rechnet nur aus festgeschriebenen Rechnungen, Zahlungen und Mahnungen und bucht nichts.
 */

export interface KundenZeile {
  contactId: string;
  name: string;
  /** Netto aller festgeschriebenen Rechnungen im Zeitraum, Stornos und Korrekturen verrechnet */
  netto: number;
  anteilBp: BasisPoints;
  /** Netto im selben Zeitraum ein Jahr früher */
  vorjahrNetto: number;
  anzahlRechnungen: number;
  /** Aus den bezahlten Rechnungen des Zeitraums; null, wenn keine bezahlt ist */
  dauer: KundenDauer | null;
  mahnungen: number;
  /** Als Forderungsausfall ausgebuchte Rechnungen: gesondert, nicht in der Zahlungsdauer */
  ausgebucht: { anzahl: number; betrag: number };
}

export interface KundenBericht {
  zeitraum: Zeitraum;
  vorjahr: Zeitraum;
  /** Summe der Rangliste und der Rechnungen ohne Kontakt */
  netto: number;
  ohneKontakt: { netto: number; anzahlRechnungen: number };
  zeilen: KundenZeile[];
  /** Anteil der größten 1, 3 und 5 Kunden am Gesamtumsatz */
  abhaengigkeit: { top1Bp: BasisPoints; top3Bp: BasisPoints; top5Bp: BasisPoints };
}

const anteil = (teil: number, summe: number): BasisPoints => (summe > 0 ? roundHalfAwayFromZero((teil * 10_000) / summe) : 0);

export async function kundenBericht(zeitraum: Zeitraum, heute: string, q: Db | Tx = db): Promise<KundenBericht> {
  const vorjahr = vorjahreszeitraum(zeitraum);
  const festgeschrieben = (await listInvoices(heute, undefined, q)).filter((i) => i.status === "final");
  const imZeitraum = (z: Zeitraum) => festgeschrieben.filter((i) => i.issueDate >= z.von && i.issueDate <= z.bis);
  const aktuell = imZeitraum(zeitraum);
  const vorher = imZeitraum(vorjahr);

  // Bezahlt und nicht ausgebucht oder storniert: nur sie haben eine Zahlungsdauer
  const bezahlte = aktuell.filter((i) => i.kind === "rechnung" && i.listStatus === "bezahlt");
  const zahlungen = await invoicePaymentDates(
    bezahlte.map((i) => i.id),
    q,
  );
  const dauern = new Map<string, RechnungsDauer[]>();
  for (const i of bezahlte) {
    // Bei einer ersetzten Rechnung rechnen Datum und Frist der ursprünglichen, die der Kunde bezahlt hat
    const stand = zahlungen.get(i.id);
    const dauer = stand && zahlungsdauerRechnung({ issueDate: stand.issueDate, dueDate: stand.dueDate, zahlungen: stand.zahlungen });
    if (dauer && i.contactId) dauern.set(i.contactId, [...(dauern.get(i.contactId) ?? []), dauer]);
  }

  const rechnungsIds = aktuell.filter((i) => i.kind === "rechnung").map((i) => i.id);
  const verluste = await invoiceLosses(rechnungsIds, q);
  const mahnungen = new Map<string, number>();
  if (rechnungsIds.length > 0) {
    const mahnzeilen = await q.select({ invoiceId: schema.dunnings.invoiceId }).from(schema.dunnings).where(inArray(schema.dunnings.invoiceId, rechnungsIds));
    const kontakt = new Map(aktuell.map((i) => [i.id, i.contactId]));
    for (const { invoiceId } of mahnzeilen) {
      const contactId = kontakt.get(invoiceId);
      if (contactId) mahnungen.set(contactId, (mahnungen.get(contactId) ?? 0) + 1);
    }
  }

  const summe = (liste: typeof aktuell) => liste.reduce((s, i) => s + i.net, 0);
  const ohneKontaktListe = aktuell.filter((i) => !i.contactId);
  const gesamt = summe(aktuell);
  const kontakte = [...new Set(aktuell.map((i) => i.contactId).filter((id): id is string => id !== null))];
  const zeilen = kontakte
    .map((contactId): KundenZeile => {
      const eigene = aktuell.filter((i) => i.contactId === contactId);
      const ausgebucht = eigene.filter((i) => i.kind === "rechnung" && (verluste.get(i.id) ?? 0) > 0);
      const netto = summe(eigene);
      return {
        contactId,
        name: eigene[0]!.customer,
        netto,
        anteilBp: anteil(netto, gesamt),
        vorjahrNetto: summe(vorher.filter((i) => i.contactId === contactId)),
        anzahlRechnungen: eigene.filter((i) => i.kind === "rechnung").length,
        dauer: zahlungsdauerKunde(dauern.get(contactId) ?? []),
        mahnungen: mahnungen.get(contactId) ?? 0,
        ausgebucht: { anzahl: ausgebucht.length, betrag: ausgebucht.reduce((s, i) => s + verluste.get(i.id)!, 0) },
      };
    })
    .sort((a, b) => b.netto - a.netto || a.name.localeCompare(b.name, "de"));

  const topAnteil = (n: number) =>
    anteil(
      zeilen.slice(0, n).reduce((s, z) => s + Math.max(z.netto, 0), 0),
      gesamt,
    );
  return {
    zeitraum,
    vorjahr,
    netto: gesamt,
    ohneKontakt: { netto: summe(ohneKontaktListe), anzahlRechnungen: ohneKontaktListe.filter((i) => i.kind === "rechnung").length },
    zeilen,
    abhaengigkeit: { top1Bp: topAnteil(1), top3Bp: topAnteil(3), top5Bp: topAnteil(5) },
  };
}
