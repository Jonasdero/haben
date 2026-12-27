import { ACCOUNTS } from "@haben/core";
import { beforeAll, beforeEach } from "vitest";
import { leeren } from "../../test-db.ts";
import { actor, type Umgebung, type Zeile } from "./test-korrektur-ausbuchung.ts";
import { neuerSatz } from "./test-neuer-satz.ts";

/*
 * Umgebung der Tests zur EÜR je Betrieb, wenn eine Korrektur Umsatz nur auf eine andere KOST1 umhängt: Rechnung über 1.000,00 € „PV“
 * und 100,00 € ohne KOST1 zu 19 %, dazu 100,00 € „PV“ zu 7 % (1.416,00 €). Die Korrektur gibt den 100,00 € die KOST1 „LEHRE“ und
 * mindert die 7 % um 50,00 € (−53,50 €). Ohne KOST1 zählt Umsatz beim Rückfall-Betrieb „PV“.
 */
type Name = "PV" | "LEHRE";

export const FAELLE = [
  { kontenrahmen: "SKR03", versteuerung: "ist", leistung: "ohne Leistungsdatum", mitLeistung: false },
  { kontenrahmen: "SKR04", versteuerung: "soll", leistung: "ohne Leistungsdatum", mitLeistung: false },
  { kontenrahmen: "SKR04", versteuerung: "ist", leistung: "mit Leistungsdatum", mitLeistung: true },
  { kontenrahmen: "SKR03", versteuerung: "soll", leistung: "mit Leistungsdatum", mitLeistung: true },
] as const;
export const [SKR03_IST, SKR04_SOLL] = FAELLE;

export function umgehaengtJeBetrieb(u: Umgebung) {
  const { beleg, verrechne, zahle, einnahmen } = neuerSatz(u);
  const betrieb = new Map<Name, string>();
  const kost1 = new Map<Name, string>();

  // Einmal für alle Tests: Die Umgebung leert Betriebe und Kostenstellen nicht, und ihr Leeren nähme das Bankkonto mit
  beforeAll(async () => {
    await leeren(u.sql)`truncate cost_centers, betriebe cascade`;
    for (const name of ["PV", "LEHRE"] as const) {
      const [b] = await u.sql<{ id: string }[]>`insert into betriebe (name, einkunftsart, is_fallback, created_by)
        values (${name}, ${name === "PV" ? "gewerbe" : "selbstaendig"}, ${name === "PV"}, 'test') returning id`;
      const [k] = await u.sql<{ id: string }[]>`insert into cost_centers (dimension, code, name, betrieb_id, created_by)
        values ('kost1', ${name}, ${name}, ${b!.id}, 'test') returning id`;
      betrieb.set(name, b!.id);
      kost1.set(name, k!.id);
    }
  });
  beforeEach(() => u.sql`update company set mehrere_betriebe = true`);

  const position = (netto: number, satz: Zeile["satz"], name?: Name): Zeile => ({ netto, satz, ...(name ? { kost1Id: kost1.get(name)! } : {}) });

  /** Rechnung und Korrektur; mit Leistungsdatum steht die Umsatzsteuer zuerst auf „nicht fällig“ */
  async function umgehaengt(mitLeistung: boolean, { jahr = 2026, neu = 10_000, gemindert = 5_000 } = {}) {
    const angaben = mitLeistung ? { serviceFrom: `${jahr}-09-01` } : {};
    const rechnung = [position(100_000, 1900, "PV"), position(10_000, 1900), position(10_000, 700, "PV")];
    const id = await beleg(rechnung, `${jahr}-09-01`, undefined, angaben);
    const umhaengung = [position(-10_000, 1900), position(neu, 1900, "LEHRE"), position(-gemindert, 700, "PV")];
    return { id, korrektur: await beleg(umhaengung, `${jahr}-09-10`, id, angaben) };
  }

  /** Entgelt und Umsatzsteuer der Einnahmen je Betrieb */
  async function jeBetrieb(jahr = 2026) {
    const { euerJeBetrieb } = await import("./betriebe-euer.ts");
    const { je } = (await euerJeBetrieb(jahr))!;
    const werte = (name: Name) => {
      const zeilen = je.get(betrieb.get(name)!)!.euer.einnahmen;
      const betrag = (key: string) => zeilen.find((z) => z.key === key)?.amount ?? 0;
      return { entgelt: betrag("einnahmenSteuerpflichtig"), steuer: betrag("vereinnahmteUst") };
    };
    return { PV: werte("PV"), LEHRE: werte("LEHRE") };
  }
  const entgelt = async (jahr?: number) => {
    const { PV, LEHRE } = await jeBetrieb(jahr);
    return { PV: PV.entgelt, LEHRE: LEHRE.entgelt };
  };
  const hebeAuf = (verrechnung: string, date: string) => u.invoices.reverseInvoiceSettlement(actor, verrechnung, date, "doch erstattet");
  /** Hebt die Zuordnung einer Zahlung auf; frühestens zu ihrem eigenen Tag */
  async function hebeZahlungAuf(umsatz: string, date: string) {
    const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${umsatz} and reverses_id is null`;
    await u.bank.reverseAllocation(actor, zuordnung!.id, date);
  }
  const bucheAus = (id: string, kind: "skonto" | "forderungsausfall", amount: number, date: string) =>
    u.bank.writeOff(actor, { kind, invoiceId: id, amount, date });

  /** Umsatzsteuer im Journal mit der KOST1 „LEHRE“ */
  async function gebuchteSteuer() {
    const { ust, ustNichtFaellig } = ACCOUNTS[u.kr];
    const [zeile] = await u.sql<{ saldo: number }[]>`select coalesce(sum(credit - debit), 0)::int as saldo from journal_lines
      where kost1 = 'LEHRE' and account in ${u.sql([...Object.values(ust), ...Object.values(ustNichtFaellig)])}`;
    return zeile!.saldo;
  }

  return { beleg, verrechne, zahle, einnahmen, position, umgehaengt, jeBetrieb, entgelt, hebeAuf, hebeZahlungAuf, bucheAus, gebuchteSteuer };
}
