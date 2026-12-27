import {
  naechstesPersonenkonto,
  PERSONENKONTO_BEREICH,
  PERSONENKONTO_LABEL,
  personenkontoAusNummer,
  personenkontoRolle,
  type PersonenkontoRolle,
} from "@haben/core";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { ContactError } from "./contact-feldpruefung.ts";
import { customerNumbering } from "./customer-numbers.ts";
import { lockLedgerAccounts, reservedLedgerAccount, reservedOwner, reserveLedgerAccounts, SAMMELKREDITOR_SOURCE } from "./reserved-ledger-accounts.ts";

/*
 * Fehlende DATEV-Personenkonten vergeben (#327): automatisch, wenn ein Kontakt für den Export einen Debitor bzw. Kreditor
 * braucht und keinen hat, und im Kontaktformular mit „Nummer vergeben“ (#1439). Die Sperre der Firmenzeile reiht
 * gleichzeitige Vergaben hintereinander, wie bei den Kundennummern (customer-numbers.ts); wer danach kommt, sieht die
 * Nummer schon am Kontakt. Wiederverwendet wird keine Nummer, die je an einem Kontakt stand (contact_versions) oder
 * exportiert wurde (datev_personenkonten), keine freigehaltene eines gelöschten Kontakts aus einem Umzug
 * (reserved_ledger_accounts) und keine, auf die Buchungen gehen (journal_lines, etwa aus einem Belegimport, #2777):
 * Unter ihr führt die Kanzlei schon einen Partner. Den Sammelkreditor des DATEV-Exports (#1439) überspringt die Vergabe
 * nur; nach ihm zählt sie nicht weiter, er stand an keinem Kontakt.
 *
 * Mit dem Schalter „aus Kunden- und Lieferantennummer“ (#4174) bekommt ein Kontakt seine fünfstellige Nummer, wenn sie frei
 * ist. Damit sie es bleibt, überspringt die fortlaufende Vergabe die passenden Nummern der anderen Kontakte.
 */

export const personenkontoKey = (contactId: string, rolle: PersonenkontoRolle) => `${contactId}:${rolle}`;

const COLUMN = { debitor: "debitor_nr", kreditor: "kreditor_nr" } as const;

async function vergebeneNummern(tx: Db | Tx, rolle: PersonenkontoRolle): Promise<Set<number>> {
  const column = sql.raw(COLUMN[rolle]);
  const rows = await tx.execute<{ nr: number }>(sql`
    select ${column} as nr from contacts where ${column} is not null
    union select (data->>${COLUMN[rolle]})::int from contact_versions where data->>${COLUMN[rolle]} is not null
    union select nummer from datev_personenkonten where rolle = ${rolle}
    union select number from reserved_ledger_accounts where role = ${rolle} and source <> ${SAMMELKREDITOR_SOURCE}`);
  return new Set([...rows.map((r) => Number(r.nr)), ...(await journalNummern(tx, rolle))]);
}

/** Jetziger und frühere Sammelkreditoren (#1439): freigehalten, die Vergabe überspringt sie */
async function sammelkreditoren(tx: Db | Tx, rolle: PersonenkontoRolle): Promise<number[]> {
  if (rolle !== "kreditor") return [];
  const rows = await tx
    .select({ number: schema.reservedLedgerAccounts.number })
    .from(schema.reservedLedgerAccounts)
    .where(and(eq(schema.reservedLedgerAccounts.role, "kreditor"), eq(schema.reservedLedgerAccounts.source, SAMMELKREDITOR_SOURCE)));
  return rows.map((r) => r.number);
}

/** Debitoren bzw. Kreditoren, auf die Buchungen gehen; Haben selbst bucht auf die Sammelkonten (personenkontoRolle) */
async function journalNummern(tx: Db | Tx, rolle: PersonenkontoRolle): Promise<number[]> {
  const konten = await tx.selectDistinct({ account: schema.journalLines.account }).from(schema.journalLines);
  return konten.flatMap(({ account }) => (personenkontoRolle(account) === rolle ? [Number(account)] : []));
}

/** Aus welchem Feld der Schalter (#4174) die Nummer nimmt und welche Rolle der Kontakt dafür hat */
const QUELLE = {
  debitor: { nummer: "kundennummer", istRolle: "isCustomer" },
  kreditor: { nummer: "lieferantennummer", istRolle: "isSupplier" },
} as const;

async function ausNummerAn(tx: Db | Tx): Promise<boolean> {
  const { company } = schema;
  const [row] = await tx.select({ an: company.datevPersonenkontoAusNummer }).from(company).where(eq(company.id, 1));
  return row?.an ?? false;
}

/**
 * Passende Kunden- bzw. Lieferantennummer je Kontakt ohne Personenkonto. `auch`: Kontakte, die ein Vorgang in dieser Rolle
 * nennt; sie zählen, auch wenn der Haken am Kontakt inzwischen fehlt.
 */
async function kontaktNummern(tx: Db | Tx, rolle: PersonenkontoRolle, auch: readonly string[]): Promise<Map<string, number>> {
  const { contacts } = schema;
  const { nummer, istRolle } = QUELLE[rolle];
  const rows = await tx
    .select({ id: contacts.id, nummer: contacts[nummer] })
    .from(contacts)
    .where(and(or(eq(contacts[istRolle], true), inArray(contacts.id, [...auch])), isNull(contacts[`${rolle}Nr`]), isNotNull(contacts[nummer])));
  return new Map(
    rows.flatMap((row) => {
      const nr = personenkontoAusNummer(rolle, row.nummer);
      return nr === null ? [] : [[row.id, nr] as const];
    }),
  );
}

/**
 * Was die Vergabe einer Rolle wissen muss, einmal gelesen: `eigene` nimmt die Nummer aus dem Kontakt, wenn sie frei ist
 * (sonst null), `naechste` die fortlaufende nach der Regel aus core. Beide merken sich nichts, das tut `vergeben.add`.
 */
async function vergabeStand(tx: Db | Tx, rolle: PersonenkontoRolle, auch: readonly string[] = []) {
  const vergeben = await vergebeneNummern(tx, rolle);
  const sammel = await sammelkreditoren(tx, rolle);
  const an = await ausNummerAn(tx);
  const jeKontakt = an ? await kontaktNummern(tx, rolle, auch) : new Map<string, number>();
  const frei = (nr: number | null) => (nr === null || vergeben.has(nr) || sammel.includes(nr) ? null : nr);
  return {
    an,
    vergeben,
    jeKontakt,
    eigene: frei,
    // Ist außer den Nummern anderer Kontakte nichts mehr frei, geht auch eine von ihnen
    naechste: () => naechstesPersonenkonto(rolle, vergeben, [...sammel, ...jeKontakt.values()]) ?? naechstesPersonenkonto(rolle, vergeben, sammel),
  };
}

type Kontaktnummern = { kundennummer?: string | null | undefined; lieferantennummer?: string | null | undefined };

/** Die Nummer für einen einzelnen Kontakt: seine eigene, wenn der Schalter an und sie frei ist, sonst die nächste */
async function naechsteFuer(tx: Db | Tx, rolle: PersonenkontoRolle, kontakt: Kontaktnummern): Promise<number | null> {
  const stand = await vergabeStand(tx, rolle);
  const wunsch = stand.an ? personenkontoAusNummer(rolle, kontakt[QUELLE[rolle].nummer]) : null;
  return stand.eigene(wunsch) ?? stand.naechste();
}

const keineFreieNummer = (rolle: PersonenkontoRolle) => {
  const { von, bis } = PERSONENKONTO_BEREICH[rolle];
  return new ContactError(`Keine freie ${PERSONENKONTO_LABEL[rolle]}nummer mehr (${von} bis ${bis}).`, { felder: [`${rolle}Nr`] });
};

/**
 * Die Nummern, die ein Kontakt als Nächstes bekäme, für das Kontaktformular (#1439); null = Bereich voll. Nur ein Vorschlag
 * ohne Sperre: Fest vergibt erst das Speichern (personenkontenVergeben). `kundennummerVergeben`: neuer Kontakt ohne eigene
 * Kundennummer; dann zählt die, die er beim Anlegen bekommt (takeCustomerNumber).
 */
export async function naechstePersonenkonten({
  kundennummerVergeben = false,
  ...nummern
}: Kontaktnummern & { kundennummerVergeben?: boolean | undefined } = {}): Promise<Record<PersonenkontoRolle, number | null>> {
  const kontakt = kundennummerVergeben ? { ...nummern, kundennummer: (await customerNumbering()).preview } : nummern;
  const [debitor, kreditor] = await Promise.all([naechsteFuer(db, "debitor", kontakt), naechsteFuer(db, "kreditor", kontakt)]);
  return { debitor, kreditor };
}

/** Kontakt (ID), der die Nummer jetzt trägt, für den Link an der Meldung „hat schon“; null = keiner */
export async function personenkontoInhaber(rolle: PersonenkontoRolle, nr: number): Promise<string | null> {
  const column = rolle === "debitor" ? schema.contacts.debitorNr : schema.contacts.kreditorNr;
  const [row] = await db.select({ id: schema.contacts.id }).from(schema.contacts).where(eq(column, nr));
  return row?.id ?? null;
}

/**
 * „Nummer vergeben“ im Kontaktformular (#1439): je Rolle die nächste freie Nummer, in der Transaktion, die den Kontakt
 * speichert, und unter derselben Sperre wie der Export. Hat der Kontakt inzwischen eine, etwa durch einen Export seit dem
 * Öffnen des Formulars, bleibt sie. `contactId` null = neuer Kontakt. Vor dem ersten Schreiben aufrufen (lockLedgerAccounts);
 * hält die Transaktion die Firmenzeile schon, wie beim Anlegen nach der Kundennummer, darf sie geschrieben haben.
 */
export async function personenkontenVergeben(
  tx: Tx,
  contactId: string | null,
  rollen: readonly PersonenkontoRolle[],
  kontakt: { isCustomer: boolean; isSupplier: boolean } & Kontaktnummern,
): Promise<{ debitorNr?: number; kreditorNr?: number }> {
  if (rollen.length === 0) return {};
  if (rollen.includes("debitor") && !kontakt.isCustomer)
    throw new ContactError("Einen Debitor bekommt nur ein Kunde. Setze beim Kontakt den Haken „Kunde“.", { felder: ["debitorNr"] });
  if (rollen.includes("kreditor") && !kontakt.isSupplier)
    throw new ContactError("Einen Kreditor bekommt nur ein Lieferant. Setze beim Kontakt den Haken „Lieferant“.", { felder: ["kreditorNr"] });
  await lockLedgerAccounts(tx);
  const { debitorNr, kreditorNr } = schema.contacts;
  const [current] = contactId ? await tx.select({ debitorNr, kreditorNr }).from(schema.contacts).where(eq(schema.contacts.id, contactId)) : [];
  const nummer = async (rolle: PersonenkontoRolle) => {
    const nr = current?.[`${rolle}Nr`] ?? (await naechsteFuer(tx, rolle, kontakt));
    if (nr === null) throw keineFreieNummer(rolle);
    return nr;
  };
  return {
    ...(rollen.includes("debitor") ? { debitorNr: await nummer("debitor") } : {}),
    ...(rollen.includes("kreditor") ? { kreditorNr: await nummer("kreditor") } : {}),
  };
}

/** Kontakt außer `contactId`, der die Nummer trägt, früher trug oder mit ihr exportiert wurde; null = keiner */
export async function personenkontoKontakt(tx: Tx, rolle: PersonenkontoRolle, nr: number, contactId: string | null): Promise<string | null> {
  const column = sql.raw(COLUMN[rolle]);
  const [row] = await tx.execute<{ name: string }>(sql`
    select c.name from contacts c where c.id is distinct from ${contactId} and (c.${column} = ${nr}
      or exists (select 1 from contact_versions v where v.contact_id = c.id and (v.data->>${COLUMN[rolle]})::int = ${nr})
      or exists (select 1 from datev_personenkonten p where p.contact_id = c.id and p.rolle = ${rolle} and p.nummer = ${nr}))
    limit 1`);
  return row?.name ?? null;
}

/**
 * Wie `personenkontoKontakt`, dazu der gelöschte Kontakt, für den die Nummer freigehalten ist; null = frei. Dieselben
 * Quellen wie `vergebeneNummern` außer dem Journal, für eine einzelne Nummer, etwa aus einem Umzug: Wer eine Nummer
 * einträgt oder importiert, auf die Buchungen gehen, meint den Partner dieser Buchungen; seine Belege sollen dorthin.
 */
export async function personenkontoBelegtVon(tx: Tx, rolle: PersonenkontoRolle, nr: number, contactId: string | null): Promise<string | null> {
  const kontakt = await personenkontoKontakt(tx, rolle, nr, contactId);
  if (kontakt) return kontakt;
  const reserved = await reservedLedgerAccount(tx, rolle, nr);
  return reserved && reservedOwner(reserved);
}

/**
 * Warum eine Nummer nicht Sammelkreditor des DATEV-Exports (#1439) werden kann, als Satz; null = sie geht. Dieselben Quellen
 * wie die Vergabe (vergebeneNummern), denn ein Kontakt bekommt sie danach nie: Kontakte und ihre früheren Stände,
 * exportierte, freigehaltene und gebuchte Nummern. Ein früherer Sammelkreditor geht wieder, er stand an keinem Kontakt.
 * Der Aufrufer hält die Sperre der Firmenzeile (lockLedgerAccounts) bis zum Freihalten.
 */
export async function sammelkreditorVergeben(tx: Tx, nr: number): Promise<string | null> {
  const reserved = await reservedLedgerAccount(tx, "kreditor", nr);
  if (reserved?.source === SAMMELKREDITOR_SOURCE) return null;
  const kontakt = await personenkontoKontakt(tx, "kreditor", nr, null);
  if (kontakt) return `Kreditor ${nr} gehört in Haben schon zu „${kontakt}“.`;
  if (reserved) return `Kreditor ${nr} gehört in Haben schon zu ${reservedOwner(reserved)}.`;
  // personenkontoKontakt kennt nur bestehende Kontakte; die Versionen eines gelöschten (#3830) bleiben. Exportierte Nummern
  // hängen per Fremdschlüssel an einem bestehenden Kontakt, mehr Quellen hat vergebeneNummern nicht.
  const [geloescht] = await tx.execute<{ name: string }>(sql`
    select v.data->>'name' as name from contact_versions v where (v.data->>${COLUMN.kreditor})::int = ${nr} order by v.created_at desc, v.version desc limit 1`);
  if (geloescht) return `Kreditor ${nr} stand in Haben schon an dem gelöschten Kontakt „${geloescht.name}“.`;
  return (await journalNummern(tx, "kreditor")).includes(nr) ? `Auf Kreditor ${nr} gehen schon Buchungen im Journal, etwa aus einem Belegimport.` : null;
}

/** Hält die Nummer als Sammelkreditor frei; danach bekommt sie kein Kontakt, auch nach einer Änderung der Einstellung */
export async function sammelkreditorFreihalten(tx: Tx, nr: number): Promise<void> {
  await reserveLedgerAccounts(tx, [{ role: "kreditor", number: nr, source: SAMMELKREDITOR_SOURCE, partnerName: null }]);
}

/** Nummer je Kontakt und Rolle (Schlüssel personenkontoKey): die vorhandene, sonst eine neu vergebene */
export async function vergibPersonenkonten(actor: string, wanted: readonly { contactId: string; rolle: PersonenkontoRolle }[]): Promise<Map<string, number>> {
  return withActor(actor, async (tx) => {
    await lockLedgerAccounts(
      tx,
      wanted.map((w) => w.contactId),
    );
    const result = new Map<string, number>();
    for (const rolle of ["debitor", "kreditor"] as const) {
      const ids = [...new Set(wanted.filter((w) => w.rolle === rolle).map((w) => w.contactId))];
      if (ids.length === 0) continue;
      const column = rolle === "debitor" ? schema.contacts.debitorNr : schema.contacts.kreditorNr;
      const current = new Map(
        (await tx.select({ id: schema.contacts.id, nr: column }).from(schema.contacts).where(inArray(schema.contacts.id, ids))).map((c) => [c.id, c.nr]),
      );
      const stand = await vergabeStand(tx, rolle, ids);
      const vergib = async (id: string, nr: number) => {
        stand.vergeben.add(nr);
        await tx
          .update(schema.contacts)
          .set(rolle === "debitor" ? { debitorNr: nr } : { kreditorNr: nr })
          .where(eq(schema.contacts.id, id));
        result.set(personenkontoKey(id, rolle), nr);
      };
      const offen: string[] = [];
      // Erst die Nummern aus den Kontakten, damit die fortlaufende Vergabe keine davon vorwegnimmt
      for (const id of ids.filter((i) => current.has(i))) {
        const vorhanden = current.get(id) ?? null;
        const eigene = stand.eigene(stand.jeKontakt.get(id) ?? null);
        if (vorhanden !== null) result.set(personenkontoKey(id, rolle), vorhanden);
        else if (eigene !== null) await vergib(id, eigene);
        else offen.push(id);
      }
      for (const id of offen) {
        const nr = stand.naechste();
        if (nr === null) throw keineFreieNummer(rolle);
        await vergib(id, nr);
      }
    }
    return result;
  });
}
