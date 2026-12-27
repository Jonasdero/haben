import { and, desc, eq, gt, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { BEGRUENDUNG_MAX_ZEICHEN } from "../../../lib/pruefbericht.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { chainProblems, type IntegrityProblem } from "./integrity.ts";

/** Vermerk „erklärt“ zu einem Befund der Kettenprüfung (#2267); der Befund bleibt sichtbar, aber getrennt von neuen */

/** Der Befund genau so, wie ihn die Prüfung gezeigt hat, und die Begründung dazu */
export const explainFindingSchema = z.object({
  art: z.enum(["kette", "siegel", "abgleich"]),
  tabelle: z.string().max(100),
  zeile: z.string().max(500),
  seq: z.number().int().nullable(),
  befund: z.string().max(1000),
  stand: z.string().regex(/^[0-9a-f]{64}$/),
  begruendung: z
    .string()
    .trim()
    .min(1, "Gib eine Begründung ein.")
    // Postgres speichert kein NUL-Zeichen
    .refine((text) => !text.includes("\u0000"), "Die Begründung enthält ein ungültiges Zeichen.")
    .max(BEGRUENDUNG_MAX_ZEICHEN, `Die Begründung hat höchstens ${BEGRUENDUNG_MAX_ZEICHEN} Zeichen.`),
});

const VERALTET = "Diesen Befund gibt es so nicht mehr. Prüfe die Kette noch einmal.";

/**
 * Vermerke nach einem Eintrag im Audit-Log, die neuesten zuerst. Gelesen aus dem Protokoll selbst: Auch einer, zu dem gerade
 * kein Befund passt oder den eine abgebrochene Prüfung nicht liefert, steht so in der nächsten Mail.
 */
export async function vermerkeSeit(seq: number) {
  const feld = (name: string) => sql<string>`coalesce(${schema.auditLog.newValue} ->> ${sql.raw(`'${name}'`)}, '')`;
  const rows = await db
    .select({
      nr: schema.auditLog.seq,
      am: schema.auditLog.at,
      von: sql<string>`coalesce(${schema.user.name}, ${schema.auditLog.actor}, 'unbekannt')`,
      art: feld("kind") as SQL<IntegrityProblem["art"]>,
      tabelle: feld("table_name"),
      zeile: feld("row_id"),
      seq: sql<string | null>`${schema.auditLog.newValue} ->> 'audit_seq'`,
      befund: feld("finding"),
      begruendung: feld("reason"),
    })
    .from(schema.auditLog)
    .leftJoin(schema.user, eq(schema.user.id, schema.auditLog.actor))
    .where(and(eq(schema.auditLog.tableName, "integrity_explanations"), eq(schema.auditLog.action, "INSERT"), gt(schema.auditLog.seq, seq)))
    .orderBy(desc(schema.auditLog.seq));
  return rows.map(({ nr, am, von, begruendung, seq: eintrag, ...rest }) => ({
    ...rest,
    seq: eintrag === null ? null : Number(eintrag),
    erklaerung: { begruendung, von, am, nr },
  }));
}

/**
 * Hängt den Vermerk an. Vorher prüft Haben noch einmal: Erklären lässt sich nur ein Befund, den es gerade gibt, im Stand,
 * den der Inhaber gesehen hat. Ist er schon erklärt, bleibt es beim ersten Vermerk.
 */
export async function explainFinding(actor: string, input: z.input<typeof explainFindingSchema>): Promise<void> {
  const parsed = explainFindingSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new UserError(issue.path[0] === "begruendung" ? issue.message : VERALTET);
  }
  const { begruendung, ...gesehen } = parsed.data;
  await withActor(actor, async (tx) => {
    // Zwei Vermerke zugleich: Der zweite wartet und sieht den ersten
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('haben.befund-erklaeren'))`);
    const { problems, erklaert } = await chainProblems(tx);
    const gleich = (p: IntegrityProblem) =>
      p.art === gesehen.art &&
      p.tabelle === gesehen.tabelle &&
      p.zeile === gesehen.zeile &&
      p.seq === gesehen.seq &&
      p.befund === gesehen.befund &&
      p.stand === gesehen.stand;
    if (erklaert.some(gleich)) return;
    if (!problems.some(gleich)) throw new UserError(VERALTET);
    await tx.insert(schema.integrityExplanations).values({
      kind: gesehen.art,
      tableName: gesehen.tabelle,
      rowId: gesehen.zeile,
      auditSeq: gesehen.seq,
      finding: gesehen.befund,
      stateHash: gesehen.stand,
      reason: begruendung,
      createdBy: actor,
    });
  });
}
