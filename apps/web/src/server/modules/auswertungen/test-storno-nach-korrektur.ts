import { expect } from "vitest";
import { tamper } from "./test-anhaengbar.ts";
import { kost1Korrektur, type Fall, type Kost1, type Position } from "./test-kost1-korrektur.ts";
import { actor, type umgebung } from "./test-korrektur-ausbuchung.ts";

/*
 * Abläufe für Kz 43 und 48 je Betrieb nach Storno und Korrektur (#4266): eine steuerfreie Rechnung über „PV“ 200,00 € und „LEHRE“
 * 100,00 € vom 01.09.2026, dazu Schritt für Schritt Zahlungen, Korrekturen und Stornos. Erwartete Werte von Hand aus den Beträgen
 * der Belege, in Cent je Monat von September bis Dezember, dazu die Voranmeldung als Gegenprobe.
 */

type Grundbeleg = "Rechnung" | "Korrektur 1" | "Korrektur 2" | "Anzahlung" | "Anzahlungskorrektur";
type Beleg = Grundbeleg | `Storno der ${Grundbeleg}`;
export type Schritt =
  | { zahlung: Beleg; betrag: number; tag: string }
  | { verrechnung: Beleg; betrag: number; tag: string }
  | { korrektur: Position[]; tag: string }
  | { anzahlungskorrektur: number; tag: string }
  | { storno: string }
  | { stornoDerAnzahlung: string }
  /** Wie vor #1771 festgeschrieben: Die Anzahlung zählt mit ihrer Zahlung */
  | { ohneKennzeichen: "Anzahlung" }
  | { neueSchlussrechnung: string; leistung?: string; storniertAm?: string };
/** Je Gruppe September bis Dezember 2026 */
type JeMonat = [number, number, number, number];
type Erwartet = { PV: JeMonat; LEHRE: JeMonat; "Ohne KOST1"?: JeMonat };
type Kennzahl = "kz43" | "kz48";

export const frei = (netto: number, kost1?: Kost1): Position => ({ netto, satz: 0, ...(kost1 && { kost1 }) });
export const zahlung = (tag: string, beleg: Beleg, betrag: number): Schritt => ({ zahlung: beleg, betrag, tag });
export const korrektur = (tag: string, ...positionen: Position[]): Schritt => ({ korrektur: positionen, tag });
export const STORNO: Schritt = { storno: "2026-10-10" };

export const SKR03_IST: Fall = { kontenrahmen: "SKR03", versteuerung: "ist", leistung: null };
export const SKR03_SOLL: Fall = { kontenrahmen: "SKR03", versteuerung: "soll", leistung: null };
export const SKR04_IST: Fall = { kontenrahmen: "SKR04", versteuerung: "ist", leistung: "2026-09-01" };
export const SKR04_SOLL: Fall = { kontenrahmen: "SKR04", versteuerung: "soll", leistung: "2026-09-01" };

const POSITIONEN = [frei(20_000, "PV"), frei(10_000, "LEHRE")];
const STEUERFREI = {
  kz48: { taxTreatment: "steuerfrei", exemptionReason: "Steuerfrei nach § 4 Nr. 14 UStG" },
  kz43: { taxTreatment: "steuerfrei_vorsteuer", exemptionReason: "Steuerfrei nach § 4 Nr. 3 UStG" },
} as const;

export function stornoNachKorrektur(u: ReturnType<typeof umgebung>) {
  const { firma, beleg, zahle, verrechne } = kost1Korrektur(u);

  /**
   * `anzahlung`: vorab berechnet, im August bezahlt und von der Rechnung abgezogen, mit `teilleistung` als eigene Leistung im August;
   * `vorab`: Schritte vor der Rechnung
   */
  async function pruefe(
    fall: Fall,
    schritte: Schritt[],
    erwartet: Erwartet,
    {
      kennzahl = "kz48",
      anzahlung,
      teilleistung = false,
      vorab = [],
    }: { kennzahl?: Kennzahl; anzahlung?: number; teilleistung?: boolean; vorab?: Schritt[] } = {},
  ) {
    await firma(fall);
    const steuerfrei = STEUERFREI[kennzahl];
    const ids = new Map<Beleg, string>();
    /** Haben storniert die Korrekturen eines Belegs mit; ein Storno findet sich über seinen Beleg */
    async function idVon(name: Beleg): Promise<string> {
      const id = ids.get(name);
      if (id) return id;
      const von = await idVon(name.replace("Storno der ", "") as Grundbeleg);
      const [storno] = await u.sql<{ id: string }[]>`select id from invoices where corrects_id = ${von} and kind = 'storno'`;
      return storno!.id;
    }
    const art = async () => (anzahlung ? { ...steuerfrei, variant: "schluss" as const, deducts: [await idVon("Anzahlung")] } : steuerfrei);

    async function ausfuehren(s: Schritt) {
      if ("zahlung" in s) await zahle(await idVon(s.zahlung), s.betrag, s.tag);
      else if ("verrechnung" in s) await verrechne(await idVon("Rechnung"), await idVon(s.verrechnung), s.betrag, s.tag);
      else if ("korrektur" in s) {
        const name = ids.has("Korrektur 1") ? "Korrektur 2" : "Korrektur 1";
        ids.set(name, await beleg(s.korrektur, s.tag, await idVon("Rechnung"), steuerfrei));
      } else if ("anzahlungskorrektur" in s) {
        const angaben = { ...steuerfrei, serviceFrom: null };
        ids.set("Anzahlungskorrektur", await beleg([frei(-s.anzahlungskorrektur)], s.tag, await idVon("Anzahlung"), angaben));
      } else if ("storno" in s) await u.invoices.cancelInvoice(actor, await idVon("Rechnung"), s.storno);
      else if ("ohneKennzeichen" in s) {
        const id = await idVon(s.ohneKennzeichen);
        await u.sql.begin((tx) => tamper(tx, () => tx`update invoices set exempt_rule = null where id = ${id}`));
      } else if ("stornoDerAnzahlung" in s) await u.invoices.cancelInvoice(actor, await idVon("Anzahlung"), s.stornoDerAnzahlung);
      else {
        const neu = await beleg(POSITIONEN, s.neueSchlussrechnung, undefined, { ...(await art()), serviceFrom: s.leistung ?? s.neueSchlussrechnung });
        if (s.storniertAm) await u.invoices.cancelInvoice(actor, neu, s.storniertAm);
      }
    }

    if (anzahlung) {
      const abschlag = teilleistung
        ? ({ advanceType: "teilleistung", serviceFrom: "2026-08-20" } as const)
        : ({ advanceType: "anzahlung", serviceFrom: null } as const);
      const angaben = { ...steuerfrei, variant: "abschlag", ...abschlag } as const;
      ids.set("Anzahlung", await beleg([frei(anzahlung)], "2026-08-20", undefined, angaben));
      await zahle(await idVon("Anzahlung"), anzahlung, "2026-08-25");
    }
    for (const s of vorab) await ausfuehren(s);
    ids.set("Rechnung", await beleg(POSITIONEN, "2026-09-01", undefined, await art()));
    for (const s of schritte) await ausfuehren(s);

    const nichts: JeMonat = [0, 0, 0, 0];
    const alle = { "Ohne KOST1": nichts, ...erwartet };
    expect(await jeMonat(kennzahl)).toEqual({ ...alle, Voranmeldung: nichts.map((_, m) => alle.PV[m]! + alle.LEHRE[m]! + alle["Ohne KOST1"][m]!) });
  }

  return { pruefe };
}

async function jeMonat(kennzahl: Kennzahl) {
  const { betriebeUmsatzsteuer } = await import("./betriebe-umsatzsteuer.ts");
  const { computeVatFigures } = await import("../umsatzsteuer/index.ts");
  const stand: Record<string, number[]> = {};
  const dazu = (name: string, betrag: number) => {
    stand[name] = [...(stand[name] ?? []), betrag];
  };
  for (const month of [9, 10, 11, 12]) {
    for (const { name, kennzahlen } of (await betriebeUmsatzsteuer({ year: 2026, month }))!.gruppen) dazu(name, kennzahlen[kennzahl]);
    dazu("Voranmeldung", (await computeVatFigures({ year: 2026, month }))[kennzahl]);
  }
  return stand;
}
