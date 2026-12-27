import { ACCOUNTS, type Kontenrahmen } from "@haben/core";
import { beforeAll, beforeEach } from "vitest";
import { leeren } from "../../test-db.ts";
import { actor, firma as setzeFirma, type Umgebung, type Zeile } from "./test-korrektur-ausbuchung.ts";
import { neuerSatz } from "./test-neuer-satz.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";

/*
 * Umgebung der Tests zu #3909: zwei Betriebe mit je einer KOST1 und die Rechnung aus dem Issue über 1.000,00 € „PV“ und
 * 100,00 € „LEHRE“ netto zu 19 % (1.309,00 €). Die Korrektur nimmt „LEHRE“ zurück (−119,00 €).
 */

export type Kost1 = "PV" | "LEHRE";
export type Position = Zeile & { kost1?: Kost1 };
export type Fall = { kontenrahmen: Kontenrahmen; versteuerung: "ist" | "soll"; leistung: string | null };

export const PV: Position = { netto: 100_000, satz: 1900, kost1: "PV" };
export const LEHRE: Position = { netto: 10_000, satz: 1900, kost1: "LEHRE" };
export const minus = (p: Position): Position => ({ ...p, netto: -p.netto });
/** Ohne KOST1 berechnet und zu 7 %: Die Korrektur `NACHGETRAGEN` gibt der ersten ihre Kostenstelle und mindert die zweite */
export const OHNE: Position = { netto: 10_000, satz: 1900 };
export const SIEBEN: Position = { netto: 10_000, satz: 700, kost1: "PV" };
export const NACHGETRAGEN: Position[] = [minus(OHNE), LEHRE, { ...SIEBEN, netto: -5_000 }];

/** Mit und ohne Leistungsdatum: Mit bucht der Anzahlungsplan die Umsatzsteuer, ohne buchen Rechnung (Soll) und Zahlung (Ist) sie selbst */
export const FAELLE: Fall[] = (["SKR03", "SKR04"] as const).flatMap((kontenrahmen) =>
  (["ist", "soll"] as const).flatMap((versteuerung) => [null, "2026-09-01"].map((leistung) => ({ kontenrahmen, versteuerung, leistung }))),
);

export function kost1Korrektur(u: Umgebung) {
  const kost1Id = new Map<Kost1, string>();
  const betrieb = new Map<Kost1, string>();
  const { verrechne, zahle, voranmeldung, einnahmen, genannt } = neuerSatz(u);

  // Einmal für alle Tests: Die Umgebung leert Betriebe und Kostenstellen nicht, und ihr Leeren nähme das Bankkonto mit
  beforeAll(async () => {
    await leeren(u.sql)`truncate cost_centers, betriebe cascade`;
    for (const [code, einkunftsart] of [
      ["PV", "gewerbe"],
      ["LEHRE", "selbstaendig"],
    ] as const) {
      const [b] = await u.sql<{ id: string }[]>`insert into betriebe (name, einkunftsart, is_fallback, created_by)
        values (${code}, ${einkunftsart}, ${code === "PV"}, 'test') returning id`;
      const [k] = await u.sql<{ id: string }[]>`insert into cost_centers (dimension, code, name, betrieb_id, created_by)
        values ('kost1', ${code}, ${code}, ${b!.id}, 'test') returning id`;
      betrieb.set(code, b!.id);
      kost1Id.set(code, k!.id);
    }
  });
  beforeEach(() => u.sql`update company set mehrere_betriebe = true`);

  /** Leistungstag der Belege; mit ihm bucht der Anzahlungsplan */
  const einstellung = { leistung: null as string | null };
  async function firma({ kontenrahmen, versteuerung, leistung }: Fall) {
    einstellung.leistung = leistung;
    await setzeFirma(u, { kontenrahmen, versteuerung });
  }

  /** Weitere Angaben am Entwurf, etwa eine ersetzte Rechnung oder die abgezogenen Anzahlungen */
  type Angaben = Partial<Parameters<typeof u.invoices.createDraft>[1]>;

  async function beleg(positionen: Position[], issueDate: string, correctsId?: string, angaben: Angaben = {}): Promise<string> {
    const draft = await u.invoices.createDraft(
      actor,
      {
        contactId: u.contactId,
        issueDate,
        serviceFrom: einstellung.leistung,
        serviceTo: null,
        paymentTermDays: 14,
        format: "zugferd",
        note: "",
        lines: positionen.map((p) => ({
          description: "Leistung",
          quantity: 1000,
          unit: "Psch.",
          unitPrice: p.netto,
          taxRate: p.satz,
          kost1Id: p.kost1 ? kost1Id.get(p.kost1)! : null,
        })),
        ...angaben,
      },
      correctsId ? { kind: "korrektur", correctsId } : {},
    );
    return (await u.invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand, { nullsatz: true })).id;
  }

  const rechnung = (positionen = [PV, LEHRE]) => beleg(positionen, "2026-09-01");
  const korrektur = (id: string, positionen = [minus(LEHRE)]) => beleg(positionen, "2026-09-10", id);

  /** Haben-Saldo je KOST1, ohne Gruppen auf null */
  async function jeKost1(konto: "ust" | "ustNichtFaellig") {
    const konten = Object.values(ACCOUNTS[u.kr][konto]);
    const rows = await u.sql<{ kost1: string | null; saldo: string }[]>`
      select kost1, sum(credit - debit)::bigint as saldo from journal_lines where account in ${u.sql(konten)} group by kost1 having sum(credit - debit) <> 0`;
    return Object.fromEntries(rows.map((r) => [r.kost1 ?? "ohne", Number(r.saldo)]));
  }

  const steuer = async () => ({ faellig: await jeKost1("ust"), nichtFaellig: await jeKost1("ustNichtFaellig") });

  /** Die Konten „Umsatzsteuer“ und „Umsatzsteuer nicht fällig“ aller Sätze */
  const steuerkonten = () => [...Object.values(ACCOUNTS[u.kr].ust), ...Object.values(ACCOUNTS[u.kr].ustNichtFaellig)];

  /** Kz 81 und 86 aus September bis Dezember 2026: je Betrieb aus dem Bericht und zusammen aus der Voranmeldung */
  async function kennzahlen() {
    const { betriebeUmsatzsteuer } = await import("./betriebe-umsatzsteuer.ts");
    const summe = { PV: [0, 0], LEHRE: [0, 0], zusammen: [0, 0] };
    const dazu = (name: keyof typeof summe, k: { kz81: number; tax81: number; kz86: number; tax86: number }) => {
      summe[name] = [summe[name][0]! + k.kz81 + k.kz86, summe[name][1]! + k.tax81 + k.tax86];
    };
    for (const month of [9, 10, 11, 12]) {
      const { gruppen } = (await betriebeUmsatzsteuer({ year: 2026, month }))!;
      for (const [name, id] of betrieb) dazu(name, gruppen.find((g) => g.gruppe === id)!.kennzahlen);
      dazu("zusammen", await voranmeldung(month));
    }
    return summe;
  }

  /** Einnahmen der EÜR je Betrieb: Entgelt und vereinnahmte Umsatzsteuer */
  async function euer() {
    const { euerJeBetrieb } = await import("./betriebe-euer.ts");
    const { zuordnung, je } = (await euerJeBetrieb(2026))!;
    const zeile = (id: string, key: string) => je.get(id)!.euer.einnahmen.find((z) => z.key === key)?.amount ?? 0;
    return Object.fromEntries(zuordnung.betriebe.map(({ id, name }) => [name, [zeile(id, "einnahmenSteuerpflichtig"), zeile(id, "vereinnahmteUst")]]));
  }

  return { firma, beleg, rechnung, korrektur, verrechne, zahle, steuer, kennzahlen, euer, einnahmen, genannt, steuerkonten };
}
