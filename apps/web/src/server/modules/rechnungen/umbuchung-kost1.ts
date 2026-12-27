// KOST1 der Steuerumbuchungen einer korrigierten Rechnung (#3909)

import {
  type AdvanceVatChange,
  type BasisPoints,
  folgeKost1,
  type Kost1Betrag,
  type Kost1JeSatz,
  type Kost1Teil,
  kost1AlsGewichte,
  kost1Anteile,
  kost1DesBelegs,
  kost1Geteilt,
  kost1Negiert,
  kost1Summe,
  kost1WieRest,
  mitErloesOhneKost1,
  paidTaxShares,
  type TaxShare,
} from "@haben/core";
import { sql } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { advancePayments } from "./advance-payments.ts";
import type { Kette } from "./advance-vat-kette.ts";
import type { ManagedAdvancePlan } from "./advance-vat-plan.ts";
import { abgegrenzteAusbuchungen } from "./bilanz-kost1.ts";
import { einzelneUmbuchungen, gebuchteAusbuchungen } from "./kost1-gebucht.ts";
import { type Ausfall, ausbuchungKost1, erloeseJeKost1, gewichteNachVerrechnungen, traegtKost1, vonKorrektur } from "./rechnung-kost1.ts";
import { nettoErloesPositionen } from "./rechnungs-kostenstellen.ts";
import { paidByTarget } from "./zahlungsstand.ts";

/** Zu den Anteilen einer Umbuchung ihre KOST1, samt den Sätzen, die sie nur auf eine andere umhängt (umgehaengt) */
type Teilung = (stand: readonly TaxShare[], shares: TaxShare[]) => { shares: TaxShare[]; kost1?: Kost1JeSatz };

const minus = (stand: Kost1JeSatz) => kost1Negiert(stand)!;

/** Erlöse und Steuer eines Belegs aus seinen Positionen: Seine eigene Buchung folgt beim Festschreiben erst nach der Umbuchung */
async function eigeneErloese(q: Db | Tx, { totals, neu, invoices }: Kette, beleg: Kette["original"]): Promise<Kost1JeSatz> {
  const summen = totals.get(beleg.id)!;
  const positionen = await nettoErloesPositionen(q, beleg, summen, neu?.invoice.id === beleg.id ? neu.lines : undefined);
  return kost1DesBelegs(summen.taxes, erloeseJeKost1(positionen, summen.taxes) ?? new Map(), vonKorrektur(beleg, invoices));
}

/** Skonto und Forderungsausfall der Kette je KOST1 (19 %, 7 %), samt der Ausbuchung, deren Buchung erst nach der Umbuchung folgt */
async function ausbuchungen(q: Db | Tx, { invoices }: Kette): Promise<Kost1JeSatz> {
  const ids = invoices.map((i) => i.id);
  const offen = await q.execute<{ invoice_id: string; tax_shares: TaxShare[] | null; reverses_id: string | null }>(sql`
    select w.invoice_id, w.tax_shares, w.reverses_id from write_offs w
     where w.invoice_id in ${ids} and w.kind <> 'kursdifferenz'
       and not exists (select 1 from journal_entries e where e.source_type = 'ausbuchung' and e.source_id = w.id)`);
  const staende = [await gebuchteAusbuchungen(q, sql`invoice_id in ${ids}`)];
  for (const { invoice_id, tax_shares, reverses_id } of offen) {
    const teile = reverses_id
      ? minus(await gebuchteAusbuchungen(q, sql`id = ${reverses_id}`))
      : await ausbuchungKost1(q, invoice_id, [], tax_shares ?? [], false);
    if (teile) staende.push(teile);
  }
  return kost1Summe(...staende);
}

/** Die Ausbuchungen der Kette gerechnet statt aus dem Journal; bei EÜR und Ist räumt eine über den ganzen Rest (ausbuchungKost1) */
const gerechneteAusbuchungen = (q: Db | Tx, { abgegrenzt }: ManagedAdvancePlan, kette: Kette, belege: readonly Kost1JeSatz[], danach?: readonly TaxShare[]) =>
  abgegrenzteAusbuchungen(q, kette, belege, { danach, raeumt: !abgegrenzt && !kette.ausgefuehrtAm });

/** Zu 0 % hat eine Ausbuchung keine Steuerzeile mit KOST1; dieser Teil kommt darum aus gerechneteAusbuchungen (#4280) */
const mitNullsatz = (gebucht: Kost1JeSatz, gerechnet: Kost1JeSatz): Kost1JeSatz => new Map([...gebucht, ...[...gerechnet].filter(([rate]) => rate === 0)]);

/**
 * Die KOST1-Teile des Rests, den derselbe Schritt gleich nach der Zahlung ausbucht. Bei Bilanzierung und zu 0 % stehen die früheren
 * Ausbuchungen, die er ausgleicht, ohne KOST1 im Journal; dann zählt er wie sie (abgegrenzteAusbuchungen).
 */
async function faelltAus(
  q: Db | Tx,
  plan: ManagedAdvancePlan,
  kette: Kette,
  belege: readonly Kost1JeSatz[],
  ausgebucht: Kost1JeSatz,
  ausfall?: Ausfall,
): Promise<Kost1JeSatz> {
  if (!ausfall?.kost1 || !kette.invoices.some(({ id }) => id === ausfall.invoiceId)) return new Map();
  const gerechnet = kost1Summe(await gerechneteAusbuchungen(q, plan, kette, belege, ausfall.shares), minus(ausgebucht));
  return plan.abgegrenzt ? gerechnet : mitNullsatz(ausfall.kost1, gerechnet);
}

/** Zahlungen samt Ausbuchungen je KOST1, je Beleg nach dessen Erlösen; was ein Storno erstattet, kommt von der stornierten Rechnung */
async function vereinnahmt(q: Db | Tx, { original, invoices }: Kette): Promise<Kost1JeSatz> {
  const zahlungen = await advancePayments(
    invoices.map((i) => i.id),
    q,
    "plan",
  );
  const belege = new Map(invoices.map((i) => [i.id, i]));
  // Ein Ersatz führt die Zahlungen der ersetzten Rechnung weiter (invoicePaymentGroups), und verrechnet wird mit ihm
  const ersetzt = new Set(invoices.map((i) => i.replacesInvoiceId));
  const rechnung = invoices.find((i) => i.kind === "rechnung" && !ersetzt.has(i.id)) ?? original;
  const empfaenger = (id: string) => (belege.get(id)?.kind === "rechnung" ? rechnung.id : id);
  const jeBeleg = new Map<string, Kost1JeSatz>();
  for (const beleg of [...invoices.filter((i) => i.kind !== "storno"), ...invoices.filter((i) => i.kind === "storno")]) {
    const shares = zahlungen.filter((z) => z.kind !== "settlement" && empfaenger(z.invoiceId) === beleg.id).flatMap((z) => z.shares);
    if (shares.length === 0) continue;
    const storniert = beleg.kind === "storno" && beleg.correctsId ? jeBeleg.get(empfaenger(beleg.correctsId)) : undefined;
    const gewichte = storniert ? kost1AlsGewichte(storniert) : await gewichteNachVerrechnungen(q, beleg.id);
    jeBeleg.set(beleg.id, kost1Geteilt(zusammen(shares), gewichte));
  }
  return kost1Summe(...jeBeleg.values());
}

/** Anteile je Satz zusammengezählt */
const zusammen = (shares: readonly TaxShare[]) =>
  kost1Anteile(kost1Summe(...shares.map(({ rate, base, tax }) => new Map([[rate, [{ kost1: null, base, tax }]]]))));

/** Je Satz nur die Teile, um die eine Korrektur das Entgelt mindert: Was sie zugleich bei einer anderen KOST1 berechnet, gilt sofort */
const gemindert = (korrektur: Kost1JeSatz): Kost1JeSatz =>
  new Map(kost1Anteile(korrektur).map(({ rate, base: summe }) => [rate, korrektur.get(rate)!.filter(({ base }) => Math.sign(base) === Math.sign(summe))]));

/**
 * Bis zur Rückzahlung gehaltene Steuer (heldUntilRefund in anzahlung-steuer.ts, dort die Quellen) je KOST1: Sie steht dort, wo die
 * gekennzeichneten Korrekturen das Entgelt mindern, je Korrektur nach dem Teil, der noch nicht erstattet oder verrechnet ist. Zu
 * einem Satz, dessen Korrekturen alle erledigt sind, zählen sie ganz: Der Plan hält je Satz nach allen Minderungen zusammen.
 */
async function gehalten(q: Db | Tx, kette: Kette): Promise<Kost1JeSatz> {
  const gekennzeichnet = kette.korrekturen.filter((k) => k.reductionRule === "rueckgewaehr");
  const bezahlt = await paidByTarget(
    "invoice_id",
    gekennzeichnet.map((k) => k.id),
    q,
  );
  const ganz: Kost1JeSatz[] = [];
  const offen: Kost1JeSatz[] = [];
  for (const korrektur of gekennzeichnet) {
    const totals = kette.totals.get(korrektur.id)!;
    const rest = paidTaxShares(totals, totals.gross - (bezahlt.get(korrektur.id) ?? 0));
    const gewichte = kost1AlsGewichte(gemindert(await eigeneErloese(q, kette, korrektur)));
    ganz.push(kost1Geteilt(totals.taxes, gewichte));
    offen.push(kost1Geteilt(rest, gewichte));
  }
  const gewichte = new Map([...kost1Summe(...ganz), ...[...kost1Summe(...offen)].filter(([, teile]) => teile.length > 0)]);
  return kost1Geteilt(zusammen(kette.gehalten.flatMap((change) => change.shares)), kost1AlsGewichte(gewichte));
}

/**
 * Was die Umbuchungen je KOST1 zusammen gemeldet haben sollen: bei Ist und solange keine Leistung gebucht ist die Zahlungen, sonst
 * die Erlöse der Rechnung samt Korrekturen und die bis zur Rückzahlung gehaltene Steuer, beides nach den Ausbuchungen. Soll bucht
 * die Leistung schon beim Festschreiben zum Leistungsdatum voraus. Ist alles bezahlt, sind es auch bei Ist die Erlöse: Eine
 * Zahlung kann vor der Verrechnung gekommen sein und noch nach den alten geteilt sein. Bucht derselbe Schritt den Rest gleich nach
 * der Zahlung aus (`rest`), ist mit ihr schon alles bezahlt, was danach vom Entgelt bleibt (#4180).
 * Sonderumsätze mit eigener Rechnung im Plan (ManagedAdvancePlan.postingChanges) sind Anzahlungen und tragen keine KOST1.
 */
async function ziel(
  q: Db | Tx,
  plan: ManagedAdvancePlan,
  kette: Kette,
  belege: readonly Kost1JeSatz[],
  ausgebucht: Kost1JeSatz,
  rest: Kost1JeSatz,
): Promise<Kost1JeSatz> {
  if (plan.kind === "refund") return gehalten(q, kette);
  const entgelt = kost1Summe(...belege, minus(ausgebucht));
  if (kette.ausgefuehrtAm) return kost1Summe(entgelt, await gehalten(q, kette));
  const bezahlt = kost1Summe(await vereinnahmt(q, kette), minus(ausgebucht));
  // Ohne Zahlung ist je KOST1 nichts zu melden, auch wenn sich das Entgelt selbst aufhebt (Storno der Rechnung vor dem der Korrektur)
  const [nichts, etwas] = [true, false].map((leer) => kost1Anteile(bezahlt).filter(({ base, tax }) => (base === 0 && tax === 0) === leer));
  return new Map([...bezahlt, ...kost1WieRest(etwas!, kost1Summe(entgelt, minus(rest))), ...nichts!.map(({ rate }) => [rate, []] as const)]);
}

type Betraege = Pick<TaxShare, "base" | "tax">;
const NICHTS: Betraege = { base: 0, tax: 0 };
const plus = (a: Betraege, b: Betraege): Betraege => ({ base: a.base + b.base, tax: a.tax + b.tax });
const istNull = ({ base, tax }: Betraege) => base === 0 && tax === 0;
const ohneKost1 = (rate: BasisPoints, { base, tax }: Betraege): [BasisPoints, Kost1Teil[]] => [rate, [{ kost1: null, base, tax }]];
const zumSatz = (anteile: readonly TaxShare[], rate: BasisPoints) => anteile.filter((a) => a.rate === rate).reduce<Betraege>(plus, NICHTS);

/**
 * Was eine Änderung vom Altbestand eines Satzes übrig lässt: Nimmt sie etwas zurück, geht es zuerst von ihm ab, Entgelt und Steuer je
 * für sich. Steht der Satz danach (`stand`) auf null, bleibt auch vom Alten nichts.
 */
function altesNach(alt: Betraege, aenderung: Betraege, stand: Betraege): Betraege {
  if (istNull(stand)) return NICHTS;
  const rest = (offen: number, betrag: number) => (offen * betrag >= 0 ? offen : Math.abs(betrag) >= Math.abs(offen) ? 0 : offen + betrag);
  return { base: rest(alt.base, aenderung.base), tax: rest(alt.tax, aenderung.tax) };
}

/**
 * Was bei Bilanzierung von Umbuchungen ohne KOST1 aus der Zeit vor #4242 noch steht. Trägt jeder Erlös des Satzes eine KOST1, ist
 * es alles ohne. Sonst kann auch Neues ohne sein: Dann zählen die Buchungen ganz ohne, abzüglich was spätere davon zurücknahmen.
 */
function altbestand(umbuchungen: readonly Kost1JeSatz[], gewichte: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>): Kost1JeSatz {
  return new Map(
    [...gewichte].map(([rate, erloese]) => {
      const buchungen = umbuchungen.map((umbuchung) => umbuchung.get(rate) ?? []);
      if (erloese.every(({ kost1 }) => kost1)) return [rate, buchungen.flat().filter(({ kost1 }) => !kost1)];
      const { alt } = buchungen.reduce(
        ({ alt, stand }, teile) => {
          const summe = teile.reduce<Betraege>(plus, NICHTS);
          const danach = plus(stand, summe);
          return { alt: teile.some(({ kost1 }) => kost1) ? altesNach(alt, summe, danach) : plus(alt, summe), stand: danach };
        },
        { alt: NICHTS, stand: NICHTS },
      );
      return ohneKost1(rate, alt);
    }),
  );
}

/**
 * Was vom Altbestand nach allen Änderungen bleibt. Es zählt ihre Summe: Eine Zahlung vor der Leistung zieht die Steuer nur vor und
 * nimmt nichts zurück. `plan` ist der Stand danach.
 */
const bleibtVomAlten = (alt: Kost1JeSatz, plan: ManagedAdvancePlan, changes: readonly AdvanceVatChange[]): Kost1JeSatz => {
  const [aenderungen, danach] = [changes, plan.postingChanges].map((alle) => alle.flatMap(({ shares }) => shares));
  return new Map(
    kost1Anteile(alt).map((offen) => {
      const betroffen = aenderungen!.some(({ rate }) => rate === offen.rate);
      return ohneKost1(offen.rate, betroffen ? altesNach(offen, zumSatz(aenderungen!, offen.rate), zumSatz(danach!, offen.rate)) : offen);
    }),
  );
};

/**
 * Bucht ohne KOST1 zurück, was vom Alten abgeht (`alt` bis `bleibt`), mit der letzten Änderung des Satzes. Den Rest teilt `teilung`,
 * als gäbe es das Alte nicht; ist er null, bucht sie zu dem Satz nichts.
 */
function altesZuerst(alt: Kost1JeSatz, bleibt: Kost1JeSatz, changes: readonly AdvanceVatChange[], teilung: Teilung): Teilung {
  const zurueck = kost1Anteile(kost1Summe(bleibt, minus(alt))).filter((anteil) => !istNull(anteil));
  if (alt.size === 0) return teilung;
  const letzte = new Map(changes.flatMap(({ shares }) => shares).map((share) => [share.rate, share]));
  return (stand, shares) => {
    const altes = zurueck.filter(({ rate }) => shares.includes(letzte.get(rate)!));
    const rest = shares.map((share) => {
      const { base, tax } = zumSatz(altes, share.rate);
      return { ...share, base: share.base - base, tax: share.tax - tax };
    });
    const neu = teilung([...stand, ...kost1Anteile(minus(alt))], rest);
    const nurAltes = new Set(rest.filter((r) => istNull(r) && altes.some(({ rate }) => rate === r.rate)).map(({ rate }) => rate));
    const kost1 = neu.kost1 && new Map([...neu.kost1].filter(([rate]) => !nurAltes.has(rate)));
    return { shares: [...shares, ...neu.shares.slice(shares.length)], kost1: kost1 && kost1Summe(kost1, new Map(altes.map((a) => ohneKost1(a.rate, a)))) };
  };
}

/** Sätze ohne Änderung im Plan, deren Umsatz eine Korrektur aber auf eine andere KOST1 umgehängt hat: Es fehlt zusammen nichts, je KOST1 schon */
const umgehaengt = (fehlt: Kost1JeSatz, shares: readonly TaxShare[]) =>
  kost1Anteile(fehlt).filter(({ rate, base, tax }) => base === 0 && tax === 0 && fehlt.get(rate)!.length > 0 && !shares.some((s) => s.rate === rate));

/**
 * Die Änderungen des Plans, dazu ein Tag ohne Anteile für jede neue Korrektur, an deren Tag er sich nicht ändert: Auch dann kann sie
 * Umsatz umgehängt haben. Vor der Leistung ist noch nichts nach dem Entgelt versteuert, darum frühestens deren Tag; bei Ist folgt
 * die KOST1 wie ohne Leistungsdatum erst der nächsten Zahlung.
 */
export function mitNeuerKorrektur(changes: AdvanceVatChange[], davor: Kette | undefined, danach: Kette | undefined): AdvanceVatChange[] {
  const leistung = danach?.ausgefuehrtAm;
  if (!leistung) return changes;
  const neue = danach.korrekturen.filter(({ id }) => !davor?.korrekturen.some((k) => k.id === id));
  const tage = new Set(neue.map(({ issueDate }) => [issueDate, leistung].toSorted().at(-1)!));
  const fehlend = [...tage].filter((tag) => !changes.some(({ date }) => date === tag));
  return [...changes, ...fehlend.map((date) => ({ date, shares: [] }))].toSorted((a, b) => a.date.localeCompare(b.date));
}

/**
 * Wie sich die Umbuchungen auf KOST1 verteilen: ohne Korrektur nach den Erlösen der Rechnung (folgeKost1). Mit Korrektur stimmen
 * deren Anteile nicht mehr mit den früheren Umbuchungen überein; die letzte Umbuchung je Satz trägt darum je KOST1, was zum Ziel
 * fehlt. Passt die Summe nicht (Umbuchungen vor einer Berichtigung des Plans), bleibt es bei den Erlösen.
 */
export async function umbuchungKost1(
  q: Db | Tx,
  plan: ManagedAdvancePlan,
  gewichte: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>,
  changes: readonly AdvanceVatChange[],
  ausfall?: Ausfall,
): Promise<Teilung> {
  const { kette, original } = plan;
  const umbuchungen = await einzelneUmbuchungen(q, [original.id]);
  const altesZu = (saetze: ReadonlyMap<BasisPoints, readonly Kost1Betrag[]>): Kost1JeSatz => (plan.abgegrenzt ? altbestand(umbuchungen, saetze) : new Map());
  if (!kette?.korrekturen.some((k) => k.kind === "korrektur")) {
    const alt = altesZu(gewichte);
    const nachErloesen: Teilung = (stand, shares) => ({ shares, kost1: gewichte.size === 0 ? undefined : folgeKost1(gewichte, stand, shares) });
    return altesZuerst(alt, bleibtVomAlten(alt, plan, changes), changes, nachErloesen);
  }
  const belege = await Promise.all([kette.original, ...kette.korrekturen].map((beleg) => eigeneErloese(q, kette, beleg)));
  if (!belege.some(traegtKost1)) return (_, shares) => ({ shares });
  const gerechnet = await gerechneteAusbuchungen(q, plan, kette, belege);
  const ausgebucht = plan.abgegrenzt ? gerechnet : mitNullsatz(await ausbuchungen(q, kette), gerechnet);
  const mitAltem = await ziel(q, plan, kette, belege, ausgebucht, await faelltAus(q, plan, kette, belege, ausgebucht, ausfall));
  // Bei Bilanzierung auch die Sätze, die erst eine Korrektur bringt: Was zu ihnen früher ohne KOST1 gebucht ist, baut altesZuerst ab
  const zuordenbar = mitErloesOhneKost1(plan.abgegrenzt ? kost1AlsGewichte(kost1Summe(...belege)).entgelt : gewichte, belege);
  // Zu einem Satz mit einem Erlös ohne KOST1 gleicht schon das Ziel aus, was früher ohne sie gebucht ist
  const alt = altesZu(new Map([...zuordenbar].filter(([, erloese]) => erloese.every(({ kost1 }) => kost1))));
  const bleibt = bleibtVomAlten(alt, plan, changes);
  const gebucht = [...umbuchungen, minus(alt)];
  // Auch das Ziel zählt ohne das Alte: Sonst fehlte je KOST1, was dort schon ohne sie steht. Bei Ist sind das Zahlungen und folgen
  // den Erlösen, bei Soll nach der Leistung Ausbuchungen
  const anteilig = kette.ausgefuehrtAm ? kost1AlsGewichte(ausgebucht) : { entgelt: gewichte, steuer: gewichte };
  const fertig = kost1Summe(mitAltem, minus(kost1Geteilt(kost1Anteile(bleibt), anteilig)));
  return altesZuerst(alt, bleibt, changes, (stand, shares) => {
    const fehlt = kost1Summe(fertig, ...gebucht.map(minus));
    const alle = [...shares, ...umgehaengt(fehlt, shares)];
    const kost1: Kost1JeSatz = new Map([...folgeKost1(gewichte, stand, shares), ...kost1WieRest(alle, fehlt, zuordenbar)]);
    gebucht.push(kost1);
    return { shares: alle, kost1 };
  });
}
