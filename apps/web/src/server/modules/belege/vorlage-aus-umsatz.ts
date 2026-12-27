import { type Abbuchungsreihe, type Cents, kategorienMit } from "@haben/core";
import { and, asc, desc, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import { type DauerbelegValues, ohneFremdeKonten } from "../../../lib/dauerbeleg-werte.ts";
import { db, schema } from "../../db/index.ts";
import { dauerbelegReiheZu } from "../bank/index.ts";
import { ownAccountsOverview } from "../eigene-konten/index.ts";
import { loadPositionen } from "./positionen.ts";

/*
 * „Als Dauerbeleg anlegen“ an einer regelmäßigen Abbuchung (#4063): füllt das Dauerbeleg-Formular aus der Reihe und ihrem letzten
 * Beleg vor. Gespeichert wird erst im Formular; den Vertrag oder die Dauerrechnung lädt die Person dort selbst hoch.
 */

export interface VorlageAusUmsatz {
  transactionId: string;
  /** Der letzte zugeordnete Beleg; aus ihm stammen Lieferant, Kategorie und Steuer */
  beleg: { id: string; datum: string | null } | null;
  initial: DauerbelegValues;
}

type Position = DauerbelegValues["amounts"][number];
type Zeile = { taxRate: number; net: Cents; tax: Cents; category: string | null; ownAccountId: string | null };

const erlaubt = (category: string | null): category is string => (kategorienMit("dauerbeleg") as readonly (string | null)[]).includes(category);
const gleichKontiert = (a: Zeile, b: Zeile) => a.category === b.category && a.ownAccountId === b.ownAccountId;
const istSatz = (satz: number): satz is Position["taxRate"] => satz === 1900 || satz === 700 || satz === 0;

/**
 * Positionen der Vorlage. Passt der letzte Beleg ganz (Betrag, Sätze, Kategorien), übernimmt sie seine Beträge samt Steuer. Sonst
 * steht der abgebuchte Betrag ohne Umsatzsteuer da: Vorsteuer, die kein Beleg ausweist, erfindet Haben nicht.
 */
export function positionenDerReihe(betrag: Cents, zeilen: readonly Zeile[], inEuro: boolean): Position[] {
  const uebernehmbar = zeilen.flatMap((z) => {
    const { taxRate, category } = z;
    return istSatz(taxRate) && erlaubt(category) && z.net >= 0 && z.tax >= 0 ? [{ ...z, taxRate, category }] : [];
  });
  const summe = zeilen.reduce((s, z) => s + z.net + z.tax, 0);
  if (inEuro && zeilen.length > 0 && uebernehmbar.length === zeilen.length && summe === betrag) {
    // Eine Vorlage führt jeden Satz je Kategorie und Konto einmal (dauerbelegProbleme)
    return uebernehmbar.flatMap((zeile) => {
      const gleiche = uebernehmbar.filter((z) => z.taxRate === zeile.taxRate && gleichKontiert(z, zeile));
      if (gleiche[0] !== zeile) return [];
      return [{ ...zeile, net: gleiche.reduce((s, z) => s + z.net, 0), tax: gleiche.reduce((s, z) => s + z.tax, 0) }];
    });
  }
  // Auch ein Privatanteil lässt die Kategorie offen: Der ganze Betrag wäre sonst eine Betriebsausgabe
  const [erste] = zeilen;
  const eine = erste && erlaubt(erste.category) && zeilen.every((z) => gleichKontiert(z, erste));
  return [{ taxRate: 0, net: betrag, tax: 0, category: eine ? erste.category! : "", ownAccountId: eine ? erste.ownAccountId : null }];
}

/** Womit die Reihe zuletzt gebucht wurde: der jüngste Beleg, ohne Beleg die jüngste Buchung auf eine Kategorie */
async function letzteBuchung(transactionIds: string[]) {
  const a = schema.allocations;
  const [zuordnung] = await db
    .select({ documentId: a.documentId, category: a.category, ownAccountId: a.ownAccountId })
    .from(a)
    .innerJoin(schema.bankTransactions, eq(schema.bankTransactions.id, a.transactionId))
    .where(
      and(
        inArray(a.transactionId, transactionIds),
        inArray(a.kind, ["document", "kategorie"]),
        isNull(a.reversesId),
        sql`not exists (select 1 from allocations r where r.reverses_id = ${a.id})`,
      ),
    )
    .orderBy(sql`${a.documentId} is null`, desc(schema.bankTransactions.bookingDate), asc(a.id))
    .limit(1);
  return zuordnung ?? null;
}

async function belegMitPositionen(id: string) {
  const d = schema.documents;
  const [beleg] = await db
    .select({
      id: d.id,
      documentDate: d.documentDate,
      supplierName: d.supplierName,
      supplierUstId: d.supplierUstId,
      supplierContactId: d.supplierContactId,
      currency: d.currency,
      privateShare: d.privateShare,
    })
    .from(d)
    .where(eq(d.id, id));
  if (!beleg) return null;
  // Der Privatanteil eines Altbelegs steht nicht in den Positionen; auch er lässt die Kategorie offen
  const zeilen = (await loadPositionen(id)).map(({ taxRate, net, tax, category, ownAccountId }) => ({
    taxRate,
    net,
    tax,
    category: beleg.privateShare > 0 ? null : category,
    ownAccountId,
  }));
  return { ...beleg, zeilen };
}

/** Der Lieferant unter den Kontakten: der des letzten Belegs, sonst der einzige mit der IBAN der Abbuchung */
async function lieferantenKontakt(contactId: string | null, iban: string | null) {
  const c = schema.contacts;
  const lieferanten = (bedingung: SQL) =>
    db
      .select({ id: c.id, name: c.name, ustId: c.ustId })
      .from(c)
      .where(and(eq(c.isSupplier, true), isNull(c.archivedAt), bedingung));
  const [ausBeleg] = contactId ? await lieferanten(eq(c.id, contactId)) : [];
  if (ausBeleg) return ausBeleg;
  const mitIban = iban ? await lieferanten(sql`upper(replace(${c.iban}, ' ', '')) = ${iban}`) : [];
  return mitIban.length === 1 ? mitIban[0]! : null;
}

async function werteAus(reihe: Abbuchungsreihe): Promise<Pick<VorlageAusUmsatz, "beleg" | "initial">> {
  const buchung = await letzteBuchung(reihe.transactionIds);
  const beleg = buchung?.documentId ? await belegMitPositionen(buchung.documentId) : null;
  const kontakt = await lieferantenKontakt(beleg?.supplierContactId ?? null, reihe.counterpartyIban);
  // Ohne Beleg nur die Kategorie der letzten Buchung, nie ihren Steuersatz
  const direkt = buchung && !beleg ? [{ taxRate: 0, net: 0, tax: 0, category: buchung.category, ownAccountId: buchung.ownAccountId }] : [];
  // Ein archiviertes Konto oder eines aus dem früheren Kontenrahmen nimmt die Vorlage nicht mehr an; die Kategorie bleibt
  const konten = (await ownAccountsOverview()).accounts.filter((k) => !k.archived);
  const amounts = ohneFremdeKonten(positionenDerReihe(reihe.amount, beleg?.zeilen ?? direkt, beleg?.currency === "EUR"), konten);
  const supplierName = (beleg?.supplierName || kontakt?.name || reihe.counterpartyName).slice(0, 200);
  return {
    beleg: beleg && { id: beleg.id, datum: beleg.documentDate },
    initial: {
      name: supplierName,
      supplierName,
      supplierUstId: beleg?.supplierUstId || kontakt?.ustId || "",
      supplierContactId: kontakt?.id ?? null,
      reference: "",
      payment: "bank",
      amounts,
      taxShown: amounts.some((a) => a.tax !== 0),
      kleinbetrag: false,
      note: "",
      recurrence: reihe.recurrence,
      nextDate: reihe.nextDate,
      anchorDay: reihe.anchorDay,
      // Wann der Vertrag begann, sagen die Abbuchungen nicht
      startDate: null,
      endDate: null,
      dueDays: 0,
    },
  };
}

/** Vorbelegung aus der Reihe, zu der dieser Umsatz gehört; null, wenn es dafür keinen Vorschlag (mehr) gibt */
export async function vorlageAusUmsatz(transactionId: string, heute: string): Promise<VorlageAusUmsatz | null> {
  const reihe = await dauerbelegReiheZu(transactionId, heute);
  return reihe && { transactionId, ...(await werteAus(reihe)) };
}
