import {
  ACCOUNTS,
  euerZuordnung,
  hoechstens,
  isExternalSettlementPayment,
  isPrivateAccount,
  istDatevSteuerkonto,
  istForderungskonto,
  istImportGeldkonto,
  kalenderjahr,
  kalenderjahrZeitraum,
  kontoart,
  vorgetrageneRechnung,
  type Cents,
  type Kontenrahmen,
} from "@haben/core";
import { and, eq, inArray, isNotNull, lt, notInArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { rechnungsAnteile } from "./euer-journal-anteile.ts";
import { offenerSaldo } from "./euer-journal-stand.ts";
import {
  anhaengen,
  bloecke,
  buchungen,
  offenerPosten,
  ohneVorgetrageneUst,
  type Buchung,
  type Zeile,
  zwischenkontoAlsVorsteuer,
} from "./euer-journal-buchungen.ts";

/*
 * Umsatz- und Vorsteuer in den Buchungen eines übernommenen Journals. Vereinnahmte Umsatzsteuer zählt mit der Zahlung des Kunden (§ 11
 * Abs. 1 Satz 1 EStG, Anleitung zur Anlage EÜR 2026, Zeile 17); wann und wohin eine Kanzlei sie umbucht, ändert nichts.
 */

const saldo = (zeilen: readonly Zeile[]): Cents => zeilen.reduce((summe, z) => summe + z.debit - z.credit, 0);

const mitEuerZeile = (kr: Kontenrahmen, z: Zeile, herkunft: "importZahlung" | "sonst") => euerZuordnung(kr, z.account, herkunft, false, z.taxCode) !== null;

/** Ob sich die Steuerkonten mit einer Zeile in der EÜR gegenseitig aufheben, wie bei „nicht fällig“ (1760, 3810) an „Umsatzsteuer 19 %“ (1776, 3806) */
const nurUmgebucht = ({ kontenrahmen: kr, zeilen }: Buchung): boolean =>
  saldo(zwischenkontoAlsVorsteuer(kr, zeilen).filter((z) => istDatevSteuerkonto(kr, z.account) && mitEuerZeile(kr, z, "importZahlung"))) === 0;

/** Eigene Buchung, die nur Steuer umbucht. Auch eine Zahlung kann ihre Steuer umbuchen, zählt aber als Zahlung */
const istUmbuchung = (b: Buchung): boolean => !b.zeilen.some((z) => offenerPosten(b.kontenrahmen, z)) && nurUmgebucht(b);

/** Erlös, Aufwand oder ein Weg, auf dem Geld fließt: Geldkonto, Geldtransit, Privatkonto */
const erfolgOderZahlung = (kr: Kontenrahmen, account: string): boolean =>
  kontoart(kr, account) !== "bestand" || istImportGeldkonto(kr, account) || account === ACCOUNTS[kr].geldtransit || isPrivateAccount(kr, account);

/**
 * Ob in einer importierten Buchung jedes Steuerkonto zählt: wenn auf den Geldkonten etwas ein- oder ausgeht, wenn Erlös, Aufwand und
 * Zahlung sich nicht ausgleichen, die Steuer also zu ihnen gehört (etwa beim Verkauf über Geldtransit), und wenn sie nur umgebucht wird,
 * denn dann heben sich beide Seiten auf. Sonst wandert sie in der Bilanz weiter, etwa auf „Verbindlichkeiten aus Steuern“ (1736, 3700),
 * ohne dass etwas gezahlt ist; dann zählen nur die Konten, die auch ohne Zahlung zählen.
 */
export function jedesSteuerkontoZaehlt(b: Buchung): boolean {
  const saldoAuf = (gehoert: typeof erfolgOderZahlung) => saldo(b.zeilen.filter((z) => gehoert(b.kontenrahmen, z.account)));
  return nurUmgebucht(b) || saldoAuf(istImportGeldkonto) !== 0 || saldoAuf(erfolgOderZahlung) !== 0;
}

/** Saldenvortrag mit Umsatzsteuer, die erst eine Umbuchung zählt, und das Jahr, ab dem er bezahlt ist */
interface Vortrag {
  jahr?: number;
}

/** Ein Steuerkonto beim Lesen des Journals von vorn, Beträge im Haben positiv */
interface Kontostand {
  jahr: number;
  stand: Cents;
  /** Stand am Ende des Vorjahres, soweit ihn in diesem Jahr noch keine Eröffnung wiederholt hat */
  wiederholbar: Cents;
  /** Vorgetragene Steuer mit dem Jahr, ab dem eine Umbuchung sie auflösen kann */
  vorgetragen: { jahr: number; betrag: Cents }[];
  aufgeloest: Cents;
  /** Steuer, die mit einer Zahlung an diesem Tag zählt; ihre Umbuchung löst keinen Vortrag auf */
  mitZahlung: { datum: string; betrag: Cents }[];
  verbraucht: Cents;
  /** Steuer im Jahr gebuchter Rechnungen, auf die keine Zahlung verweist: Eine Eröffnung wiederholt sie, ohne dass sie ein Vortrag wird */
  unbezahlt: Cents;
  /** Vor der Zahlung umgebuchte Steuer mit dem Tag dieser Zahlung; ohne Tag gehört sie zu `unbezahlt` */
  vorab: { datum?: string; betrag: Cents }[];
}

/** Zahlungen mit Zahlungsbezug je ursprünglicher Buchung, die älteste zuerst */
async function zahlungenMitBezug(q: Db | Tx, entryIds: string[]): Promise<Map<string, Buchung[]>> {
  const s = schema.externalImportSettlements;
  const original = alias(schema.externalImports, "original_import");
  const zahlung = alias(schema.externalImports, "zahlung_import");
  const originalVon = new Map<string, string>();
  for (const block of bloecke(entryIds))
    for (const r of await q
      .select({ original: original.entryId, zahlung: zahlung.entryId })
      .from(s)
      .innerJoin(original, eq(original.id, s.originalImportId))
      .innerJoin(zahlung, eq(zahlung.id, s.paymentImportId))
      .where(inArray(original.entryId, block)))
      originalVon.set(r.zahlung!, r.original!);
  const result = new Map<string, Buchung[]>();
  for (const block of bloecke([...originalVon.keys()]))
    for (const b of await buchungen(q, inArray(schema.journalEntries.id, block))) anhaengen(result, originalVon.get(b.id)!, b);
  return result;
}

/** Anteile einer Zeile der Rechnung, die mit ihren Zahlungen zählen, gerundet wie dort (euer-import.ts), im Haben positiv */
function jeZahlung(rechnung: Buchung, zeile: Zeile, zahlungen: readonly Buchung[]): Kontostand["mitZahlung"] {
  const kr = rechnung.kontenrahmen;
  const zeilen = rechnung.zeilen.filter((z) => !offenerPosten(kr, z));
  const anteile = rechnungsAnteile(kr, zeilen, offenerSaldo(rechnung), [...zahlungen]);
  return zahlungen.map((b) => ({ datum: b.date, betrag: -anteile.get(b.id)![zeilen.indexOf(zeile)]! }));
}

const summe = (liste: readonly { betrag: Cents }[]): Cents => liste.reduce((s, x) => s + x.betrag, 0);

/** Buchungen, die ein Konto berühren; über den Index der Konten, nicht über das ganze Journal */
const mitKonto = (q: Db | Tx, konten: string[]) =>
  inArray(
    schema.journalEntries.id,
    q.select({ id: schema.journalLines.entryId }).from(schema.journalLines).where(inArray(schema.journalLines.account, konten)),
  );

const importiert = eq(schema.journalEntries.sourceType, "import");

/** Zahlungen ohne Zahlungsbezug auf diese Forderungen, die älteste zuerst */
async function zahlungenOhneBezug(q: Db | Tx, forderungen: string[]): Promise<Buchung[]> {
  if (forderungen.length === 0) return [];
  const i = schema.externalImports;
  const s = schema.externalImportSettlements;
  const mitBezug = q.select({ id: i.entryId }).from(s).innerJoin(i, eq(i.id, s.paymentImportId)).where(isNotNull(i.entryId));
  const ohneBezug = await buchungen(q, and(importiert, mitKonto(q, [...new Set(forderungen)]), notInArray(schema.journalEntries.id, mitBezug)));
  return ohneBezug.filter((b) => isExternalSettlementPayment(b.kontenrahmen, b.zeilen));
}

const SALDENVORTRAG = Array.from({ length: 10 }, (_, i) => `900${i}`);

/** Importierte Buchungen gegen den Saldenvortrag, über alle Jahre */
export const gegenSaldenvortrag = (q: Db | Tx): Promise<Buchung[]> => buchungen(q, and(importiert, mitKonto(q, SALDENVORTRAG)));

/**
 * Saldenvorträge mit Umsatzsteuer auf Konten, die nur mit der Zahlung zählen, je Buchung, und diese Konten. Mit der Forderung vorgetragen
 * gilt die Steuer ab deren erster Zahlung als bezahlt; nennt keine Zahlung den Vortrag, ab der ersten ohne Zahlungsbezug auf dasselbe
 * Konto. Als Saldo des Steuerkontos allein vorgetragen gilt sie sofort als bezahlt: Das Journal sagt nicht, zu welcher Rechnung sie gehört.
 * Ergibt sich die Rechnung aus dem Vortrag, zählt die Steuer schon mit jeder Zahlung, die ihn nennt, und das Jahr fehlt.
 */
async function vortraegeMitSteuer(q: Db | Tx): Promise<{ vortraege: Map<string, Vortrag>; konten: string[] }> {
  const gefunden = (await gegenSaldenvortrag(q)).flatMap((b) => {
    const kr = b.kontenrahmen;
    const zaehlt = ohneVorgetrageneUst(b);
    const steuer = b.zeilen.filter((z) => !zaehlt.includes(z) && !mitEuerZeile(kr, z, "sonst") && mitEuerZeile(kr, z, "importZahlung"));
    const forderungen = b.zeilen.map((z) => z.account).filter((account) => istForderungskonto(kr, account));
    return steuer.length > 0 ? [{ b, konten: steuer.map((z) => z.account), forderungen }] : [];
  });
  const bezahlt = await zahlungenMitBezug(
    q,
    gefunden.map((v) => v.b.id),
  );
  const ohneBezug = await zahlungenOhneBezug(
    q,
    gefunden.filter((v) => !bezahlt.has(v.b.id)).flatMap((v) => v.forderungen),
  );
  const vortraege = gefunden.map(({ b, forderungen }): [string, Vortrag] => {
    if (bezahlt.has(b.id) && vorgetrageneRechnung(b.kontenrahmen, b.zeilen)) return [b.id, {}];
    const ohne = forderungen.length === 0 ? b : ohneBezug.find((zahlung) => zahlung.zeilen.some((z) => forderungen.includes(z.account)));
    const erste = bezahlt.get(b.id)?.[0] ?? ohne;
    return [b.id, { jahr: erste && kalenderjahr(erste.date) }];
  });
  return { vortraege: new Map(vortraege), konten: [...new Set(gefunden.flatMap((v) => v.konten))] };
}

function kontostand(staende: Map<string, Kontostand>, b: Buchung, account: string): Kontostand {
  const konto = `${b.kontenrahmen}|${account}`;
  const jahr = kalenderjahr(b.date);
  const k = staende.get(konto) ?? { jahr, stand: 0, wiederholbar: 0, vorgetragen: [], aufgeloest: 0, mitZahlung: [], verbraucht: 0, unbezahlt: 0, vorab: [] };
  if (k.jahr !== jahr) Object.assign(k, { jahr, wiederholbar: k.stand });
  staende.set(konto, k);
  return k;
}

/**
 * Steuerzeile einer Buchung gegen den Saldenvortrag. Eine Eröffnung wiederholt den Stand vom Ende des Vorjahres, neu ist nur, was darüber
 * hinausgeht, und was davon weder zu einem früheren Vortrag noch zu einer Rechnung des Journals gehört, etwa der Rest einer
 * vorgetragenen Rechnung, deren weitere Zahlung nur die Eröffnung nennt. Im Soll ist es eine Gutschrift oder der Abschluss: Was er
 * ausbucht, ist mit der nächsten Eröffnung wieder neu.
 */
function vortragen(k: Kontostand, { jahr }: Vortrag, betrag: Cents) {
  const wiederholt = hoechstens(betrag, k.wiederholbar);
  k.wiederholbar -= wiederholt;
  const bekannt = summe(k.vorgetragen) - k.aufgeloest + summe(k.mitZahlung) - k.verbraucht + k.unbezahlt - summe(k.vorab);
  const neu = betrag - wiederholt + hoechstens(wiederholt, k.stand - bekannt);
  if (jahr !== undefined) k.vorgetragen.push({ jahr, betrag: neu });
  k.stand += betrag - wiederholt;
}

/** Der Rest einer Umbuchung gehört zu Rechnungen, deren Zahlung erst kommt oder fehlt. Eine Rücknahme gibt zuerst diese Steuer wieder frei */
function bucheVorab(k: Kontostand, datum: string, betrag: Cents) {
  // let: was noch zu keiner Rechnung gehört
  let rest = betrag;
  for (const v of k.vorab) {
    const zurueck = hoechstens(rest, -v.betrag);
    v.betrag += zurueck;
    rest -= zurueck;
  }
  const tage = [...new Set(k.mitZahlung.map((z) => z.datum).filter((tag) => tag > datum))].sort();
  for (const tag of [...tage, undefined]) {
    const steuer = tag === undefined ? k.unbezahlt : summe(k.mitZahlung.filter((z) => z.datum === tag));
    const teil = hoechstens(rest, steuer - summe(k.vorab.filter((v) => v.datum === tag)));
    if (teil !== 0) k.vorab.push({ datum: tag, betrag: teil });
    rest -= teil;
  }
}

/**
 * Löst vorgetragene Steuer auf, höchstens den offenen Teil, der bis zum Ende des Jahres bezahlt ist: So ändert eine spätere Zahlung kein
 * früheres Jahr. Zuerst gehört die Umbuchung zu Steuer, die bis dahin schon mit einer Zahlung zählt, außer nur ein Vortrag hat genau ihre
 * Höhe.
 */
function aufloesen(k: Kontostand, datum: string, imSoll: Cents): Cents {
  const bezahlt = summe(k.vorgetragen.filter((v) => v.jahr <= k.jahr)) - k.aufgeloest;
  const bisher = (z: { datum?: string }) => z.datum !== undefined && z.datum <= datum;
  const gezaehlt = summe(k.mitZahlung.filter(bisher)) - summe(k.vorab.filter(bisher)) - k.verbraucht;
  const nurVortrag = k.vorgetragen.some((v) => v.betrag === imSoll) && !k.mitZahlung.some((z) => z.betrag === imSoll);
  const schonGezaehlt = hoechstens(nurVortrag ? imSoll - hoechstens(imSoll, bezahlt) : imSoll, gezaehlt);
  const betrag = hoechstens(imSoll - schonGezaehlt, bezahlt);
  k.verbraucht += schonGezaehlt;
  k.aufgeloest += betrag;
  const frei = hoechstens(imSoll - schonGezaehlt - betrag, -k.verbraucht);
  k.verbraucht += frei;
  bucheVorab(k, datum, imSoll - schonGezaehlt - betrag - frei);
  return betrag;
}

/**
 * Steuer aus dem Saldenvortrag, die eine Umbuchung in die EÜR bringt, je Buchung als Gegenzeile auf dem vorgetragenen Konto. Lässt der
 * Vortrag die Rechnung nicht erkennen oder nennt die Zahlung ihn nicht, zählt die Zahlung nicht (euer-import.ts). Bucht die Kanzlei den
 * Erlös nach und die Steuer auf „Umsatzsteuer 19 %“ um, zählt sie deshalb erst dort, nicht schon mit der Zahlung wie sonst.
 *
 * Eine zurückgenommene Umbuchung ändert nichts: Die Steuer ist vereinnahmt.
 */
export async function umgebuchteVortragssteuer(q: Db | Tx, year: number): Promise<Map<string, Zeile[]>> {
  const result = new Map<string, Zeile[]>();
  const { vortraege, konten } = await vortraegeMitSteuer(q);
  if (konten.length === 0) return result;
  const staende = new Map<string, Kontostand>();
  const aufKonten = await buchungen(q, and(importiert, lt(schema.journalEntries.date, kalenderjahrZeitraum(year + 1).von), mitKonto(q, konten)));
  const rechnungen = aufKonten.filter((b) => b.zeilen.some((z) => offenerPosten(b.kontenrahmen, z)) && vortraege.get(b.id)?.jahr === undefined);
  const zahlungen = await zahlungenMitBezug(
    q,
    rechnungen.map((b) => b.id),
  );
  const gezaehlt = new Set([...zahlungen.values()].flat().map((b) => b.id));
  // Am selben Tag gibt die Quelle keine Reihenfolge vor: erst die Steuer, dann ihre Umbuchung, am 31.12. zuletzt der Abschluss
  const rang = (b: Buchung) => (vortraege.has(b.id) && b.date === kalenderjahrZeitraum(kalenderjahr(b.date)).bis ? 2 : Number(istUmbuchung(b)));
  const nachTag = [...aufKonten].sort((x, y) => x.date.localeCompare(y.date) || rang(x) - rang(y));
  for (const b of nachTag) {
    const vortrag = vortraege.get(b.id);
    const mitOffenemPosten = b.zeilen.some((z) => offenerPosten(b.kontenrahmen, z));
    const umgebucht = istUmbuchung(b);
    const sofort = !vortrag && !mitOffenemPosten && !umgebucht && jedesSteuerkontoZaehlt(b);
    for (const z of b.zeilen.filter((zeile) => konten.includes(zeile.account))) {
      const k = kontostand(staende, b, z.account);
      const anteile = jeZahlung(b, z, zahlungen.get(b.id) ?? []);
      k.mitZahlung.push(...anteile);
      if (vortrag) {
        vortragen(k, vortrag, z.credit - z.debit);
        continue;
      }
      k.stand += z.credit - z.debit;
      // Eine Zahlung kann die Steuer selbst umbuchen; dann ist sie schon verbraucht
      if (sofort || gezaehlt.has(b.id)) k.mitZahlung.push({ datum: b.date, betrag: z.credit - z.debit });
      else if (mitOffenemPosten) k.unbezahlt += z.credit - z.debit - summe(anteile);
      const betrag = umgebucht ? aufloesen(k, b.date, z.debit - z.credit) : 0;
      if (betrag === 0) continue;
      const gegenzeile = { account: z.account, debit: Math.max(-betrag, 0), credit: Math.max(betrag, 0), taxCode: z.taxCode };
      result.set(b.id, [...(result.get(b.id) ?? []), gegenzeile]);
    }
  }
  return result;
}
