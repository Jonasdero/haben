import {
  AUFLADUNG,
  aufladungFehler,
  aufladungPosting,
  istSphaerenEinnahme,
  kategorieFehler,
  kategoriePosting,
  kategorieText,
  type Cents,
  type DirektKategorie,
  type KategorieAngabe,
  type Kontenrahmen,
  type PostingLine,
  type Rechtsform,
  type Section4Provision,
  inBasisPoints,
  kalenderjahr,
  sphaerenAktiv,
  sphaerenEinnahmeFehler,
} from "@haben/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { UserError } from "../../errors.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { ownAccountAssignmentProblem } from "../eigene-konten/index.ts";
import { kleinunternehmerForMonth } from "../stammdaten/index.ts";

/*
 * „Direkt buchen“ auf eine Einnahme- oder Ausgabekategorie mit Steuersatz (Roadmap Platz 1, #324): Kontierung und Buchung
 * aus packages/core/src/direkt-kategorie.ts, hier dazu der Kleinunternehmer-Stand im Monat der Zahlung.
 */

export class KategorieError extends UserError {}

/**
 * Welche Kategorien es gibt, prüft kategorieFehler; die Ausgabekategorien wachsen, gebuchte bleiben gültig.
 * `ownAccountId` ist das eigene Aufwandskonto einer Ausgabe (#270); die Oberfläche führt das leere Feld als leere
 * Zeichenkette, deshalb wird sie hier vor der Prüfung zu `undefined` — sonst lehnte `z.uuid()` jede gewöhnliche
 * Kategoriebuchung ab.
 */
export const kategorieAngabeSchema = z.object({
  kategorie: z.string().min(1).max(40),
  steuersatz: inBasisPoints(z.number().int().min(0).max(10_000)),
  exemption: z
    .object({
      number: z.string().regex(/^(?:[89]|1[0-9]|2[0-9])(?:[abc])?$/),
      letter: z
        .string()
        .regex(/^[a-n]$/)
        .nullish(),
    })
    .nullish(),
  ancillary: z.boolean().nullish(),
  serviceDate: z.iso.date().nullish(),
  fullPaymentAmount: z.number().int().positive().nullish(),
  ownAccountId: z.preprocess((wert) => (wert === "" ? undefined : wert), z.uuid().nullish()),
});

export interface Kategoriebuchung {
  lines: PostingLine[];
  description: string;
  target: {
    category: DirektKategorie;
    taxRate: number;
    ownAccountId: string | null;
    serviceDate?: string;
    taxExemption?: { provision: Section4Provision; ancillary: boolean | null };
  };
}

/** Ein eigenes Aufwandskonto aufgelöst: ID für den Vorschlagsweg, Nummer, Elternkategorie und Name für Anzeige und Buchung */
async function eigenesKonto(tx: Tx, id: string) {
  const [konto] = await tx
    .select({
      id: schema.ownAccounts.id,
      account: schema.ownAccounts.account,
      name: schema.ownAccounts.name,
      parentCategory: schema.ownAccounts.parentCategory,
    })
    .from(schema.ownAccounts)
    .where(eq(schema.ownAccounts.id, id));
  return konto ?? null;
}

/** Bei einer abgegebenen Jahres-USt betrifft eine nachgetragene Leistung auch die Jahreserklärung. */
export async function gemeldeteUstJahre() {
  const a = schema.annualSubmissions;
  const jahre = await db
    .selectDistinct({ year: a.year })
    .from(a)
    .where(and(eq(a.form, "ust"), inArray(a.kind, ["send", "vermerk"]), eq(a.ok, true)));
  return jahre.map((j) => j.year);
}

/** Die Journalsperre (0098) sieht nur den Zahlungstag. Der Leistungstag kann im Vorjahr liegen. */
async function pruefeLeistungsjahr(tx: Tx, tag: string) {
  await tx.execute(sql`select haben_lock_audit_chain()`);
  // Derselbe Jahresbezug wie bei der Abschlusssperre haben_check_year_open aus Migration 0491.
  const [abschluss] = await tx
    .select({ year: schema.yearClosings.year })
    .from(schema.yearClosings)
    .where(eq(schema.yearClosings.year, sql`haben_wirtschaftsjahr(${tag}::date)`));
  if (abschluss)
    throw new KategorieError(`Das Leistungsjahr ${abschluss.year} ist abgeschlossen. Eine Direktbuchung für diese Leistung ist nicht mehr möglich.`);
}

/** Buchung eines Teils eines Umsatzes auf eine Kategorie; lehnt ab, was ohne Beleg nicht richtig zu buchen ist */
export async function kategoriebuchung(
  tx: Tx,
  company: { kontenrahmen: Kontenrahmen; rechtsform: Rechtsform; sphaeren: boolean },
  bank: { bookingDate: string; counterpartyName: string },
  eingabe: z.infer<typeof kategorieAngabeSchema>,
  amount: Cents,
  kostenstellen?: Pick<PostingLine, "kost1" | "kost2">,
): Promise<Kategoriebuchung> {
  const ohneSphaeren = sphaerenEinnahmeFehler(eingabe.kategorie, sphaerenAktiv(company));
  if (ohneSphaeren) throw new KategorieError(ohneSphaeren);
  // Eigenes Aufwandskonto (#270): geprüft an einer Stelle (Kontenrahmen, Elternkategorie, Archivstand), dann aufgelöst —
  // ohne stilles Zurückfallen auf das Konto der Kategorie
  const ownAccountId = eingabe.ownAccountId ?? null;
  const problem = await ownAccountAssignmentProblem(tx, ownAccountId, eingabe.kategorie);
  if (problem) throw new KategorieError(problem);
  const eigenes = ownAccountId === null ? null : await eigenesKonto(tx, ownAccountId);
  const angabe: KategorieAngabe = {
    kategorie: eingabe.kategorie as DirektKategorie,
    steuersatz: eingabe.steuersatz,
    exemption: eingabe.exemption,
    ancillary: eingabe.ancillary,
    ownAccount: eigenes,
  };
  // Bei steuerfreien Erlösen zählt für die Umsatzsteuer der Leistungstag (Abschn. 19.7 Abs. 1 UStAE, USt 1 E Zeile 23),
  // sonst der Zahlungstag, wie die Voranmeldung ihn liest (computeVatFigures)
  const stichtag = angabe.kategorie === "steuerfrei" && eingabe.serviceDate ? eingabe.serviceDate : bank.bookingDate;
  const kleinunternehmer = await kleinunternehmerForMonth(kalenderjahr(stichtag), Number(stichtag.slice(5, 7)), tx);
  const fehler = kategorieFehler(angabe, kleinunternehmer);
  if (fehler) throw new KategorieError(fehler);
  const target: Kategoriebuchung["target"] = { category: angabe.kategorie, taxRate: angabe.steuersatz, ownAccountId };
  if (angabe.kategorie === "steuerfrei") {
    // Bank/EÜR am Zahlungstag; steuerfreie Umsätze für Kz 48 am Leistungstag (USt 1 E 2026, Zeile 23).
    // https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/2025-12-29-vordruckmuster-USt-voranmeldung-2026.pdf?__blob=publicationFile&v=7#page=10
    if (!eingabe.serviceDate || !eingabe.exemption) throw new KategorieError("Bitte Leistungsdatum und Befreiungsvorschrift angeben.");
    if (eingabe.serviceDate > bank.bookingDate) throw new KategorieError("Die Leistung muss bei Zahlung bereits erbracht sein.");
    if (eingabe.fullPaymentAmount !== amount)
      throw new KategorieError("Bestätige, dass die Leistung mit diesem Betrag vollständig bezahlt ist. Erfasse An- und Teilzahlungen über die Rechnung.");
    await pruefeLeistungsjahr(tx, eingabe.serviceDate);
    target.serviceDate = eingabe.serviceDate;
    target.taxExemption = { provision: eingabe.exemption, ancillary: eingabe.ancillary ?? null };
  } else if (eingabe.serviceDate) {
    throw new KategorieError("Ein Leistungsdatum ist hier nur für steuerfreie Erlöse vorgesehen.");
  }
  const [name, art] = [bank.counterpartyName || "Bankumsatz", kategorieText(angabe)];
  return {
    lines: kategoriePosting(angabe, amount, company.kontenrahmen, kostenstellen),
    // Spende und Zuschuss teilen ihr Konto; vorn übersteht die Art die 60 Zeichen des DATEV-Buchungstexts (#3769)
    description: istSphaerenEinnahme(angabe.kategorie) ? `${art} · ${name}` : `${name} · ${art}`,
    target,
  };
}

/**
 * Aufladung eines Guthabens (#1356): eine Zahlung ohne Beleg an einen Anbieter, bei dem das Geld als Guthaben liegt und
 * erst über eine spätere Rechnung verbraucht wird. Gebucht wie „Direkt buchen“ mit 0 %: Bank gegen das Konto der
 * Pflicht-Kostenkategorie, keine Vorsteuer, kein Beleg. Einen Steuersatz nimmt sie nicht an, auch keinen mitgegebenen:
 * Die Aufladung selbst trägt keine Umsatzsteuer (§ 3 Abs. 15 UStG), Vorsteuer entsteht erst mit der Rechnung über die
 * Leistung (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 2 UStG).
 */
export function aufladungBuchung(
  bank: { counterpartyName: string },
  eingabe: z.infer<typeof kategorieAngabeSchema>,
  amount: Cents,
  kontenrahmen: Kontenrahmen,
): Kategoriebuchung {
  // Ein mitgegebenes eigenes Aufwandskonto (#270) wird abgelehnt, nicht still ignoriert: Vor dem Cast, weil der
  // Aufladungspfad kein Konto auflöst und die aufgelöste Angabe es sonst gar nicht mehr sähe
  if (eingabe.ownAccountId) {
    throw new KategorieError("Eine Aufladung bucht auf das Konto ihrer Kategorie; ein eigenes Aufwandskonto gibt es hier nicht.");
  }
  // Ein mitgegebener Steuersatz wird abgelehnt, nicht still auf 0 gesetzt: Er wäre erfunden
  const angabe = eingabe as KategorieAngabe;
  const fehler = aufladungFehler(angabe);
  if (fehler) throw new KategorieError(fehler);
  return {
    lines: aufladungPosting(angabe, amount, kontenrahmen),
    // Die Aufladung steht vorn im Buchungstext: Daran erkennt der Archivabgleich ihre Zeile im DATEV-Stapel wieder,
    // auch wenn DATEV den Text auf 60 Zeichen kürzt (#1356)
    description: `${AUFLADUNG.text}: ${kategorieText(angabe)} · ${bank.counterpartyName || "Bankumsatz"}`,
    target: { category: angabe.kategorie, taxRate: 0, ownAccountId: null },
  };
}
