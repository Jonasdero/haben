import { addDays, type Cents, datumDeutsch, type Raster, rueckblick, type Rueckblick, type RueckblickGruppe } from "@haben/core";
import { checkBalanceContinuity } from "@haben/import";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { echterImport } from "../../db/bank-open.ts";
import { db, schema } from "../../db/index.ts";
import { abgerufeneZeitraeume, listAccounts } from "../bank/index.ts";
import { kontoStand } from "./konten.ts";

/*
 * Rückblick (#2539): eine Momentaufnahme gegen den tatsächlichen Verlauf derselben Konten. Der Stand an einem früheren Tag ist
 * der letzte bekannte minus die Umsätze danach. `kontoStandAm` (Bank) passt nicht: Es verlangt lückenlose Auszüge seit dem
 * ersten, eine alte Lücke nähme den ganzen Rückblick weg. Liest nur; die Aufnahmen schreibt `momentaufnahmen.ts`.
 */

/** Ohne Auswahl zeigt die Seite die jüngste Aufnahme, die so alt ist: genug abgeschlossene Wochen zum Vergleichen */
const VORAUSWAHL_TAGE = 28;

type Zuordnungsart = (typeof schema.allocationKindEnum.enumValues)[number];

/** Woran die Zahlung im Bankabgleich hängt, in den Gruppen des Rückblicks; „andere“ kennt die Vorschau nicht */
const GRUPPE_JE_ZUORDNUNG: Record<Zuordnungsart, RueckblickGruppe> = {
  invoice: "rechnungen",
  ueberzahlung: "rechnungen",
  mahnerloes: "rechnungen",
  document: "belege",
  mahngebuehrGezahlt: "belege",
  verzugszinsGezahlt: "belege",
  ustVorauszahlung: "steuern",
  sondervorauszahlung: "steuern",
  steuer: "steuern",
  lohn: "lohn",
  lohnsteuer: "lohn",
  sozialversicherung: "lohn",
  darlehen: "darlehen",
  privat: "andere",
  geldtransit: "andere",
  gebuehren: "andere",
  kursdifferenz: "andere",
  kapest: "andere",
  zinsertrag: "andere",
  kategorie: "andere",
  spende: "andere",
  aufladung: "andere",
};

export interface RueckblickBericht {
  /** Tage der vorhandenen Aufnahmen, die jüngste zuerst */
  aufnahmen: string[];
  /** null: noch keine Aufnahme */
  rueckblick: Rueckblick | null;
  hinweise: string[];
}

interface AufnahmeKonto {
  id: string;
  name: string;
  stand: Cents | null;
  /** So weit gehen die Umsätze im Stand; null: alle Umsätze zählen */
  standBis: string | null;
  /** So weit sind Umsätze bekannt: letzter Import oder letzter vollständiger Abruf (#4137), was später ist; null: das Konto begrenzt den Vergleich nicht */
  bekanntBis: string | null;
  privat: boolean;
  annahme: "ohneUmsaetze" | "restbetrag" | null;
}

/** `aufnahme` ist der Tag einer Aufnahme; gibt es sie nicht (mehr), gilt die Vorauswahl */
export async function liquiditaetsRueckblick(
  heute: string,
  { aufnahme, raster }: { aufnahme?: string | undefined; raster: Raster },
): Promise<RueckblickBericht> {
  const t = schema.liquiditySnapshots;
  const liste = await db.select({ id: t.id, datum: t.date }).from(t).orderBy(desc(t.date));
  const wahl = liste.find((a) => a.datum === aufnahme) ?? liste.find((a) => a.datum <= addDays(heute, -VORAUSWAHL_TAGE)) ?? liste.at(-1);
  if (!wahl) return { aufnahmen: [], rueckblick: null, hinweise: [] };
  const [zeile] = await db.select().from(t).where(eq(t.id, wahl.id));
  // Der stündliche Job kann sie zwischen beiden Abfragen gelöscht haben
  if (!zeile) return liquiditaetsRueckblick(heute, { raster });
  const { konten, fehlend } = await aufnahmeKonten(zeile.accountIds, heute);
  const ende = addDays(zeile.date, zeile.dailyBalances.length - 1);
  // Der laufende Tag zählt nicht: Seine Umsätze kommen noch
  const gestern = addDays(heute, -1);
  const moeglichBis = [gestern, ende].toSorted()[0]!;
  const vergleichbar = fehlend === 0 && konten.every((k) => k.stand !== null);
  const bekanntBis = konten.reduce((min, k) => (k.bekanntBis !== null && k.bekanntBis < min ? k.bekanntBis : min), moeglichBis);
  const { start, bewegungen } = vergleichbar ? await umsaetzeSeit(wahl.id, konten) : { start: null, bewegungen: [] };
  const ergebnis = rueckblick({
    aufnahme: { datum: zeile.date, start: zeile.startBalance, tage: zeile.dailyBalances, wochen: zeile.weeks },
    start,
    bewegungen,
    bekanntBis: vergleichbar ? bekanntBis : null,
    raster,
  });
  const hinweise = vergleichbar
    ? [...grenzeText(konten, ergebnis, moeglichBis), ...annahmeText(konten, ergebnis), ...(await luecken(konten, ergebnis))]
    : fehltText(konten, fehlend);
  return { aufnahmen: liste.map((a) => a.datum), rueckblick: ergebnis, hinweise };
}

/** Der spätere Tag aus letztem Import und Abruf; ein Abruf, der erst nach einer Lücke zum Import beginnt, zählt nicht */
function bekanntBis(datum: string | null, abruf: { von: string; bis: string } | undefined): string | null {
  if (!abruf || (datum && (abruf.bis <= datum || abruf.von > addDays(datum, 1)))) return datum;
  return abruf.bis;
}

/** Die Konten im Startstand mit ihrem heutigen Stand; `fehlend` zählt die inzwischen ausgeschlossenen */
async function aufnahmeKonten(ids: readonly string[], heute: string): Promise<{ konten: AufnahmeKonto[]; fehlend: number }> {
  const abgerufen = await abgerufeneZeitraeume();
  const konten = (await listAccounts())
    .filter((a) => ids.includes(a.id))
    .map((a): AufnahmeKonto => {
      const { stand, datum } = kontoStand(a);
      const bekannt = bekanntBis(datum, abgerufen.get(a.id));
      const ausAuszug = a.purpose !== "zahlungsdienstleister" && a.lastImport?.closingBalance != null;
      // Nach der Stilllegung kommt nichts mehr: Der letzte Stand gilt weiter
      const stillgelegt = a.closedOn !== null && a.closedOn < heute;
      // Ohne Anfangsbestand ist der Stand eines Dienstleisters nur die Summe seiner Umsätze
      const nurSumme = a.providerBalanceSince !== null;
      return {
        id: a.id,
        name: a.name,
        stand,
        standBis: ausAuszug ? datum : null,
        bekanntBis: stillgelegt ? null : bekannt,
        privat: a.purpose === "privat",
        annahme: !stand || nurSumme ? null : stillgelegt ? "restbetrag" : bekannt === null ? "ohneUmsaetze" : null,
      };
    });
  return { konten, fehlend: ids.length - konten.length };
}

/**
 * Umsätze ab dem Tag der Aufnahme je Tag und Gruppe und der Stand davor. Was am Tag der Aufnahme schon importiert war,
 * steckt in ihrem Startstand und zählt nicht noch einmal. Eine aufgehobene Zuordnung hebt ihre Gegenzeile auf.
 * Umsätze eines seitdem privaten Kontos ordnet niemand zu.
 */
async function umsaetzeSeit(aufnahmeId: string, konten: readonly AufnahmeKonto[]) {
  const auswahl = JSON.stringify(konten.map((k) => ({ id: k.id, bis: k.standBis, privat: k.privat })));
  const rows = await db.execute<{ datum: string; art: Zuordnungsart | "verrechnet" | "offen"; betrag: string }>(sql`
    with neu as (
      select t.id, t.booking_date, t.amount, k.privat or haben_bank_neutralized(t.id) as verrechnet
      from liquidity_snapshots s
      cross join jsonb_to_recordset(${auswahl}::jsonb) as k(id uuid, bis date, privat boolean)
      join bank_transactions t on t.bank_account_id = k.id
      where s.id = ${aufnahmeId} and t.booking_date >= s.date and (k.bis is null or t.booking_date <= k.bis)
        and not (t.booking_date = s.date and t.created_at < s.created_at)
        and not haben_bank_duplicate(t.id)
    ), teile as (
      select neu.booking_date, a.kind::text as art, a.amount from neu join allocations a on a.transaction_id = neu.id
      union all
      select neu.booking_date, case when neu.verrechnet then 'verrechnet' else 'offen' end,
        neu.amount - coalesce((select sum(a.amount) from allocations a where a.transaction_id = neu.id), 0)
      from neu
    )
    select booking_date::text as datum, art, sum(amount)::bigint as betrag from teile group by booking_date, art having sum(amount) <> 0`);
  const bewegungen = [...rows].map(({ datum, art, betrag }) => ({
    datum,
    gruppe: art === "offen" ? art : art === "verrechnet" ? ("andere" as const) : GRUPPE_JE_ZUORDNUNG[art],
    betrag: Number(betrag),
  }));
  const heutigerStand = konten.reduce((s, k) => s + (k.stand ?? 0), 0);
  return { start: heutigerStand - bewegungen.reduce((s, b) => s + b.betrag, 0), bewegungen };
}

const namen = (konten: readonly Pick<AufnahmeKonto, "name">[]) => new Intl.ListFormat("de").format(konten.map((k) => k.name));

function fehltText(konten: readonly AufnahmeKonto[], fehlend: number): string[] {
  const ohneStand = konten.filter((k) => k.stand === null);
  return [
    ...(fehlend === 1
      ? ["Ein Konto der Aufnahme ist inzwischen ausgeschlossen. Ohne seinen Stand lässt sich diese Aufnahme nicht vergleichen; nimm es unter Bank wieder auf."]
      : []),
    ...(fehlend > 1
      ? [
          `${fehlend} Konten der Aufnahme sind inzwischen ausgeschlossen. Ohne ihren Stand lässt sich diese Aufnahme nicht vergleichen; nimm sie unter Bank wieder auf.`,
        ]
      : []),
    ...(ohneStand.length > 0 ? [`Für ${namen(ohneStand)} kennt Haben keinen Kontostand mehr. Ohne ihn lässt sich diese Aufnahme nicht vergleichen.`] : []),
  ];
}

/** Nennt die Konten, deren Umsätze den Vergleich früher enden lassen als gestern bzw. am Ende der Aufnahme */
function grenzeText(konten: readonly AufnahmeKonto[], { datum, bekanntBis }: Rueckblick, moeglichBis: string): string[] {
  if (moeglichBis < datum) return ["Die Aufnahme ist von heute. Der Vergleich beginnt morgen, wenn der erste Tag vorbei ist."];
  if (bekanntBis === null) {
    const ohne = konten.filter((k) => k.bekanntBis !== null && k.bekanntBis < datum);
    return [`Seit der Aufnahme hat Haben noch keine Umsätze von ${namen(ohne)}; danach steht hier der Vergleich.`];
  }
  if (bekanntBis >= moeglichBis) return [];
  return [`Der Vergleich reicht bis ${datumDeutsch(bekanntBis)}, so weit gehen die Umsätze von ${namen(konten.filter((k) => k.bekanntBis === bekanntBis))}.`];
}

/**
 * Konten, deren Stand der Vergleich nur annehmen kann: Von einem fehlen alle Umsätze, auf einem stillgelegten steht noch ein Betrag,
 * weil die letzte Umbuchung fehlt.
 */
function annahmeText(konten: readonly AufnahmeKonto[], { bekanntBis }: Rueckblick): string[] {
  if (bekanntBis === null) return [];
  return konten.flatMap((k) =>
    k.annahme === "ohneUmsaetze"
      ? [`Von ${k.name} hat Haben noch keine Umsätze. Der Vergleich nimmt an, dass sich der Stand dort nicht geändert hat.`]
      : k.annahme === "restbetrag"
        ? [`${k.name} ist stillgelegt, hat in Haben aber noch einen Kontostand. Bis der letzte Auszug importiert ist, kann der tatsächliche Stand falsch sein.`]
        : [],
  );
}

/**
 * Auszüge seit der Aufnahme, deren Anfangssaldo nicht zum Endsaldo davor passt (dieselbe Prüfung wie beim Import). Auch nach dem
 * Ende des Vergleichs: Der tatsächliche Stand ist vom letzten Auszug aus zurückgerechnet.
 */
async function luecken(konten: readonly AufnahmeKonto[], { datum, bekanntBis }: Rueckblick): Promise<string[]> {
  if (bekanntBis === null) return [];
  const i = schema.bankImports;
  // Ein leerer Auszug mit Kontostand hat nur ein Enddatum; er beginnt und endet damit, wie beim Import
  const von = sql<string>`coalesce(${i.periodFrom}, ${i.periodTo})`;
  const auszuege = await db
    .select({ konto: i.bankAccountId, von, bis: i.periodTo, anfang: i.openingBalance, ende: i.closingBalance })
    .from(i)
    .where(
      and(
        inArray(
          i.bankAccountId,
          konten.map((k) => k.id),
        ),
        echterImport,
        isNotNull(i.periodTo),
      ),
    )
    // Bei gleichem Beginn der längste zuerst: Ein leerer Auszug von diesem Tag liegt in ihm
    .orderBy(von, desc(i.periodTo), i.createdAt);
  return konten.flatMap((k) => {
    const eigene = auszuege.filter((a) => a.konto === k.id);
    return eigene.flatMap((a, n) => {
      if (n === 0 || a.von <= datum) return [];
      const davor = eigene.slice(0, n).reduce((letzter, b) => (b.bis! >= letzter.bis! ? b : letzter));
      const { ok } = checkBalanceContinuity(
        { closingBalance: davor.ende ?? undefined, periodTo: davor.bis! },
        { openingBalance: a.anfang ?? undefined, periodFrom: a.von, periodTo: a.bis! },
      );
      if (ok) return [];
      return [
        `Die Kontoauszüge von ${k.name} schließen vor dem ${datumDeutsch(a.von)} nicht aneinander an, vermutlich fehlen Umsätze. Der tatsächliche Stand davor kann falsch sein.`,
      ];
    });
  });
}
