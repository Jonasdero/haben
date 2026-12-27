import { ownAccountHinzurechnungKonflikt, ownAccountNumberReserved, type ExpenseCategory, type Kontenrahmen } from "@haben/core";
import { count, eq, sql } from "drizzle-orm";
import { abgleichAll, abweichungen, ohneUebernommeneZeilen, type AbgleichZeile } from "./abgleich.ts";
import { lastFileCheck, type FileCheck } from "./file-integrity.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { today } from "../../today.ts";
import { checkTriggerIntegrity, checkTriggerInventory, type InventoryChecksum } from "../../db/trigger-inventory.ts";

import { PRUEFUNG_ABGEBROCHEN } from "../../../lib/pruefbericht.ts";

export { formatPruefwert, parsePruefwert } from "../../../lib/pruefwert.ts";

/**
 * Manipulationserkennung (GoBD): Das Audit-Log ist eine Hash-Kette, festgeschriebene Datensätze tragen ein Siegel über
 * ihr Dokument. Berechnet und geprüft wird beides in der Datenbank (drizzle/0063_hash_kette_trigger.sql,
 * 0480_siegel_dokumente.sql). Wer die Datenbank
 * ändern kann, kann auch die Kette neu berechnen; aufgedeckt wird das erst mit einem Prüfwert von außerhalb des
 * Servers (Jahresarchiv, wöchentliche Mail), siehe checkPruefwert.
 */

/** Kopf der Kette: Nummer und Hash des letzten Eintrags */
export interface ChainHead {
  seq: number;
  hash: string;
  /** Zeitpunkt des letzten Eintrags */
  at: Date | null;
}

export interface IntegrityProblem {
  /**
   * kette: Audit-Log; kopf: Kettenkopf; siegel: Siegel gegen sein Dokument, festgeschriebener Datensatz oder Zeile einer
   * nur anhängbaren Tabelle (Abgleich mit dem Audit-Log); abgleich: Tabellen eines festgeschriebenen Datensatzes weichen
   * vom versiegelten Dokument ab, das Siegel selbst passt (0480); sperre: Trigger, Funktion oder Standardwert einer Spalte
   */
  art: "kette" | "kopf" | "siegel" | "abgleich" | "sperre";
  tabelle: string;
  zeile: string | null;
  seq: number | null;
  befund: string;
  /** Hash über den Stand des Datensatzes (haben_befund_stand); fehlt er, lässt sich der Befund nicht erklären (#2267) */
  stand?: string | null;
}

/** Vom Inhaber erklärter Befund: Der Datensatz ist seit dem Vermerk derselbe */
export interface ExplainedProblem extends IntegrityProblem {
  /** nr: Eintrag des Vermerks im Audit-Log, am: dessen Zeitpunkt */
  erklaerung: { begruendung: string; von: string; am: Date; nr: number };
}

export interface IntegrityReport {
  head: ChainHead | null;
  entries: number;
  seals: number;
  /** Neue Befunde; erklärte stehen getrennt */
  problems: IntegrityProblem[];
  erklaert: ExplainedProblem[];
  /** true, wenn eine Art von Befund mehr als die angezeigten hat */
  truncated: boolean;
  /**
   * Abgleich im Journal (abgleich.ts): Verprobung der Umsatzsteuer, gesendete Voranmeldungen, Rechnungen, Bank, EÜR und
   * Anzahlungsbestände; Abweichungen und was nicht verglichen werden konnte. Eine Abweichung ist kein Beweis für eine
   * Manipulation, aber ein Widerspruch in den Büchern, der zu klären ist.
   */
  abgleich: { abweichungen: AbgleichZeile[]; hinweise: string[] };
  /** Eigene Nummern, die eine spätere Version von Haben selbst nutzt; kein Beweis einer Manipulation. */
  /** `hinzurechnung`: Die Nummer zählt im Kontenrahmen zu einer Gruppe der Gewerbesteuer-Hinzurechnung, die Elternkategorie nicht (#1348) */
  accountCollisions: { kontenrahmen: Kontenrahmen; account: string; name: string; hinzurechnung: { gruppe: string; kategorie: string } | null }[];
  /** Zusätzliche Betreibertrigger sind Hinweise, keine Korruptionsbefunde; auf audit_log und audit_chain stehen sie unter den Befunden. */
  triggerHints: string[];
  /** Prüfsumme der Sperren: eigener Bestand und ausgelieferter Sollbestand (#1683) */
  inventoryChecksum: InventoryChecksum;
  /** Letzte Vollprüfung der Dateien im Dokumentenspeicher (file-integrity.ts); null, solange keine lief */
  files: FileCheck | null;
}

/** Lesezugriff auf die Datenbank: db selbst oder eine Transaktion */
type Reader = Pick<typeof db, "select" | "execute">;

export async function chainHead(reader: Reader = db): Promise<ChainHead | null> {
  const [head] = await reader
    .select({ seq: schema.auditChain.seq, hash: schema.auditChain.hash, at: schema.auditLog.at })
    .from(schema.auditChain)
    .leftJoin(schema.auditLog, eq(schema.auditLog.seq, schema.auditChain.seq));
  if (!head) return null;
  return { seq: head.seq, hash: head.hash.toString("hex"), at: head.at };
}

const MAX_ROWS = 100;

/** Zeile aus der Datenbank, mit dem Vermerk dazu, wenn es einen gibt */
type IntegrityRow = Omit<IntegrityProblem, "seq"> & {
  seq: string | null;
  vermerk?: string | null;
  begruendung?: string | null;
  von?: string | null;
  am?: string | null;
  nr?: string | null;
};

/**
 * Befunde von haben_integrity_problems. Bricht die Funktion ab, etwa weil sich der Standardwert einer Spalte, die ein
 * älteres Siegel nicht abdeckt, nicht auswerten lässt, oder weil sie fehlt, wird das ein Befund (#1604): Ein Savepoint
 * hält die Transaktion für die übrigen Prüfungen offen, und „Kette prüfen“ und die Prüfwert-Mail melden den Abbruch,
 * statt mit einem Fehler zu enden. Über Kette und Siegel sagt der Bericht dann nichts aus.
 * `limit` wächst mit den Vermerken, damit erklärte Befunde keinen neuen aus der Liste drängen (#2267).
 * Ein Vermerk zählt nur, wenn sein Eintrag im Audit-Log denselben Inhalt hat und von derselben Person stammt. Dessen
 * Nummer sagt haben_befund_stand, welche Siegelformate es damals gab; so bleibt der Stand nach einem Update vergleichbar.
 */
async function integrityRows(tx: Tx): Promise<{ rows: IntegrityRow[]; limit: number }> {
  try {
    return await tx.transaction(async (sp) => {
      const [vermerke] = await sp.select({ n: count() }).from(schema.integrityExplanations);
      const limit = MAX_ROWS + vermerke!.n;
      const rows = await sp.execute<IntegrityRow>(sql`
        select p.art, p.tabelle, p.zeile, p.seq, p.befund,
               coalesce(e.state_hash, haben_befund_stand(p.art, p.tabelle, p.zeile, p.seq, p.befund)) as stand,
               e.id as vermerk, e.reason as begruendung, coalesce(u.name, e.created_by) as von, e.at as am, e.nr
          from haben_integrity_problems(${limit}) p
          left join lateral (
            select x.id, x.reason, x.created_by, x.state_hash, a.at, a.seq as nr
              from integrity_explanations x
              join audit_log a on a.table_name = 'integrity_explanations' and a.row_id = x.id::text and a.action = 'INSERT'
               and a.actor = x.created_by and x is not distinct from haben_audit_zeile(null::integrity_explanations, a.new_value)
             where x.kind = p.art and x.table_name = p.tabelle and x.row_id = p.zeile
               and x.audit_seq is not distinct from p.seq and x.finding = p.befund
               and x.state_hash = haben_befund_stand(p.art, p.tabelle, p.zeile, p.seq, p.befund, a.seq)
             order by a.seq limit 1
          ) e on true
          left join "user" u on u.id = e.created_by`);
      return { rows: [...rows], limit };
    });
  } catch (error) {
    const befund = `${PRUEFUNG_ABGEBROCHEN}: ${fehlerGrund(error)}`;
    return { rows: [{ art: "sperre", tabelle: "haben_integrity_problems", zeile: null, seq: null, befund }], limit: MAX_ROWS };
  }
}

/** Trennt erklärte Befunde von neuen */
function trenneErklaerte(rows: IntegrityRow[]): { problems: IntegrityProblem[]; erklaert: ExplainedProblem[] } {
  const problems: IntegrityProblem[] = [];
  const erklaert: ExplainedProblem[] = [];
  for (const { vermerk, begruendung, von, am, nr, seq, ...rest } of rows) {
    const problem = { ...rest, seq: seq === null ? null : Number(seq) };
    if (vermerk) erklaert.push({ ...problem, erklaerung: { begruendung: begruendung!, von: von!, am: new Date(am!), nr: Number(nr) } });
    else problems.push(problem);
  }
  return { problems, erklaert };
}

/** Neue und erklärte Befunde zu Kette und Siegeln in einer laufenden Transaktion */
export async function chainProblems(tx: Tx) {
  return trenneErklaerte((await integrityRows(tx)).rows);
}

/** Meldung eines Fehlers für Befunde; bei einer gescheiterten Abfrage die der Datenbank statt „Failed query: …“ */
export function fehlerGrund(error: unknown): string {
  if (error instanceof Error && error.cause instanceof Error) return error.cause.message;
  return error instanceof Error ? error.message : String(error);
}

/**
 * Befunde, Kopf, Anzahlen und Abgleich aus einem Stand der Datenbank. Einzeln gelesen verschob ein Eintrag, der
 * dazwischen hinzukam, Anzahl und Kopf gegeneinander, und der Abgleich sah eine Buchung nebenher nur auf einer Seite.
 * REPEATABLE READ hält den Stand über alle Abfragen der Transaktion fest.
 */
function readSnapshot(now: string) {
  return db.transaction(
    async (tx) => {
      // Vor haben_integrity_problems: Den Suchpfad liest die Prüfung so, wie die Prüffunktionen ihn vorfinden. Eine fremde
      // Funktion, die sie aufrufen, könnte ihn bis zum Ende der Transaktion ändern.
      const triggers = await checkTriggerInventory(tx);
      const { rows, limit } = await integrityRows(tx);
      const head = await chainHead(tx);
      const [entries] = await tx.select({ n: count() }).from(schema.auditLog);
      const [seals] = await tx.select({ n: count() }).from(schema.seals);
      const abgleich = await abgleichAll(now, tx);
      // #787: Auch archivierte Konten und frühere Kontenrahmen bestimmen weiterhin die Bedeutung alter Buchungen.
      // https://github.com/Speicherstadt/haben/issues/787#issuecomment-6840030954
      const ownAccounts = await tx
        .select({
          kontenrahmen: schema.ownAccounts.kontenrahmen,
          account: schema.ownAccounts.account,
          name: schema.ownAccounts.name,
          parentCategory: schema.ownAccounts.parentCategory,
        })
        .from(schema.ownAccounts)
        .orderBy(schema.ownAccounts.kontenrahmen, schema.ownAccounts.account);
      // Dieselbe Regel wie beim Anlegen: Eine gesperrte Nummer, die wie das Konto der Elternkategorie zählt, ist keine Kollision (#2363)
      const accountCollisions = ownAccounts
        .filter((a) => ownAccountNumberReserved(a.kontenrahmen, a.account, a.parentCategory as ExpenseCategory))
        .map(({ kontenrahmen, account, name, parentCategory }) => ({
          kontenrahmen,
          account,
          name,
          hinzurechnung: ownAccountHinzurechnungKonflikt(kontenrahmen, account, parentCategory as ExpenseCategory),
        }));
      return {
        rows: [...rows, ...triggers.problems],
        limit,
        triggerHints: triggers.hints,
        inventoryChecksum: triggers.checksum,
        head,
        entries: entries!.n,
        seals: seals!.n,
        abgleich,
        accountCollisions,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/**
 * Prüft die ganze Kette, alle Siegel und gleicht Journal und Steuerwerte ab. Dauert bei großen Datenbanken einige Sekunden.
 * `zusatz`: weitere Zeilen des Abgleichs aus Modulen über auswertungen (übermittelte Jahreserklärungen, erklaerteAbweichungsZeilen).
 */
export async function checkIntegrity(now = today(), zusatz: () => Promise<AbgleichZeile[]> = async () => []): Promise<IntegrityReport> {
  // Mit Buchungen liest der Abgleich die Firmendaten. Fehlen sie, legt loadCompany sie an; das ist ein Schreibzugriff
  // und geht in der Transaktion mit festem Stand nicht. Ohne Buchungen bleibt die Prüfung ohne jeden Schreibzugriff.
  const [booking] = await db.select({ id: schema.journalEntries.id }).from(schema.journalEntries).limit(1);
  if (booking) await loadCompany();
  const { rows, limit, triggerHints, inventoryChecksum, head, entries, seals, abgleich, accountCollisions } = await readSnapshot(now);
  const weitere = await ohneUebernommeneZeilen(await zusatz());
  const files = await lastFileCheck();
  const perKind = new Map<string, number>();
  for (const p of rows) perKind.set(`${p.art}:${p.tabelle}`, (perKind.get(`${p.art}:${p.tabelle}`) ?? 0) + 1);
  return {
    head,
    entries,
    seals,
    ...trenneErklaerte(rows),
    truncated: [...perKind.values()].some((n) => n >= limit),
    abgleich: { abweichungen: abweichungen([...abgleich.zeilen, ...weitere.zeilen]), hinweise: abgleich.hinweise },
    accountCollisions,
    triggerHints,
    inventoryChecksum,
    files,
  };
}

export type PruefwertResult =
  /** Eintrag vorhanden, Hash stimmt und die Kette bis dahin ist nachgerechnet lückenlos: bis hierhin unverändert */
  | { status: "ok"; seq: number }
  /** Hash stimmt, aber ein früherer Eintrag passt nicht mehr zur Kette (bei abgeschalteten Triggern geändert) */
  | { status: "beschaedigt"; seq: number; first: number; befund: string }
  /**
   * Hash stimmt und die Kette scheint lückenlos, aber Trigger, Funktionen oder andere Objekte der Datenbank weichen vom
   * Sollbestand ab (checkTriggerIntegrity), oder das Nachrechnen der Kette ist abgebrochen. Wer sie ändern kann, kann auch
   * das Nachrechnen der Kette fälschen.
   */
  | { status: "unbestaetigt"; seq: number; befunde: string[] }
  /** Eintrag vorhanden, Hash anders: die Kette wurde bis zu diesem Eintrag neu berechnet */
  | { status: "abweichend"; seq: number; expected: string; actual: string }
  /** Kein Eintrag mit dieser Nummer: Einträge gelöscht oder ein älteres Backup eingespielt */
  | { status: "fehlt"; seq: number; head: number | null };

/**
 * Vergleicht einen Prüfwert von außerhalb (Mail, Jahresarchiv) mit dem Eintrag dieser Nummer und rechnet die Kette
 * bis dorthin nach. Erst beides zusammen zeigt, dass kein Eintrag bis zu dieser Nummer verändert wurde, und nur, solange
 * Trigger und Funktionen dem Sollbestand entsprechen: Das Nachrechnen läuft über haben_audit_hash in derselben Datenbank.
 */
export async function checkPruefwert(seq: number, hash: string): Promise<PruefwertResult> {
  return db.transaction(
    async (tx): Promise<PruefwertResult> => {
      const [row] = await tx.select({ hash: schema.auditLog.rowHash }).from(schema.auditLog).where(eq(schema.auditLog.seq, seq));
      if (!row) return { status: "fehlt", seq, head: (await chainHead(tx))?.seq ?? null };
      const actual = row.hash.toString("hex");
      if (actual !== hash.toLowerCase()) return { status: "abweichend", seq, expected: hash.toLowerCase(), actual };
      // Zuerst der Katalog: Weicht er ab, ist auch das Nachrechnen der Kette nicht verlässlich
      const catalog = await checkTriggerIntegrity(tx);
      const befunde = catalog.problems.map((p) => `${p.tabelle}: ${p.befund}`);
      // Im Savepoint wie in integrityRows: Bricht die Prüffunktion ab oder fehlt sie, ist der Prüfwert unbestätigt, nie „ok“ (#1716)
      let broken: { seq: string; befund: string } | undefined;
      try {
        [broken] = await tx.transaction((sp) =>
          sp.execute<{ seq: string; befund: string }>(
            sql`select seq, befund from haben_integrity_problems(1) where art = 'kette' and seq <= ${seq} order by seq limit 1`,
          ),
        );
      } catch (error) {
        befunde.push(`haben_integrity_problems: ${PRUEFUNG_ABGEBROCHEN}: ${fehlerGrund(error)}`);
      }
      if (broken) return { status: "beschaedigt", seq, first: Number(broken.seq), befund: broken.befund };
      if (befunde.length > 0) return { status: "unbestaetigt", seq, befunde };
      return { status: "ok", seq };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
