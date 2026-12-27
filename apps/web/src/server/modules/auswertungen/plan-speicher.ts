import {
  inBasisPoints,
  inCents,
  PLAN_HERKUENFTE,
  PLAN_KOSTENARTEN,
  planMonate,
  planWerte,
  planZeileSchluessel,
  wirtschaftsjahr,
  wirtschaftsjahrZu,
  type PlanWertMitHerkunft,
  type PlanZeile,
  type Wirtschaftsjahr,
} from "@haben/core";
import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { today } from "../../today.ts";
import { loadCompany, wirtschaftsjahrEinstellung, type Company } from "../stammdaten/index.ts";

/*
 * Plan für die BWA speichern (#1611): einer je Wirtschaftsjahr, mit Beträgen je Kostenart, Herkunft und Monat
 * (packages/core/src/bwa-plan-zeilen.ts). Bucht nichts; deshalb lässt er sich ändern und löschen.
 */

export class PlanError extends UserError {}

const GEAENDERT = "Der Plan wurde zwischenzeitlich geändert oder gelöscht. Lade die Seite neu; was du hier noch nicht gespeichert hast, geht dabei verloren.";

const cents = inCents(z.number().int());
/** −100 % streicht eine Kostenart, weniger drehte ihr Vorzeichen um */
const regler = inBasisPoints(z.number().int().min(-10_000, "Weniger als −100 % geht nicht.").max(100_000, "Mehr als +1.000 % geht nicht."));

const zeileSchema = z
  .object({
    kostenart: z.enum(PLAN_KOSTENARTEN),
    herkunft: z.enum(PLAN_HERKUENFTE),
    herkunftId: z.uuid().nullable(),
    bezeichnung: z.string().trim().max(200),
    basis: z.array(cents).nullable(),
    betraege: z.array(cents.nullable()),
    ausgenommen: z.string().trim().min(1).max(200).nullable(),
  })
  .refine((zeile) => zeile.herkunft === "hand" || zeile.betraege.every((betrag) => betrag !== null), "Nur bei Beträgen von Hand darf ein Monat leer sein.")
  .refine((zeile) => zeile.herkunft !== "hand" || zeile.herkunftId === null, "Ein Betrag von Hand hat keine Quelle.");

export const planSchema = z.object({
  basis: z.object({ von: z.iso.date(), bis: z.iso.date() }).refine(({ von, bis }) => von <= bis, "Der Zeitraum der Vorbelegung endet vor seinem Beginn."),
  verteilung: z.enum(["saisonal", "gleichmaessig"]),
  regler,
  reglerJeKostenart: z.partialRecord(z.enum(PLAN_KOSTENARTEN), regler),
  zeilen: z.array(zeileSchema).max(2000),
});
export type PlanEingabe = z.input<typeof planSchema>;

export interface Plan extends z.output<typeof planSchema> {
  id: string;
  version: number;
  jahr: number;
  /** Das Wirtschaftsjahr, für das er gespeichert ist, mit seinen Monaten */
  zeitraum: { von: string; bis: string };
  monate: string[];
  werte: PlanWertMitHerkunft[];
  /** Das Wirtschaftsjahr hat inzwischen andere Tage, etwa nach einer Umstellung: Die Monate passen nicht mehr */
  zeitraumGeaendert: boolean;
}

type Firma = Pick<Company, "wirtschaftsjahrBeginn" | "foundedOn">;

/** Das Wirtschaftsjahr eines Plans, im Rumpfjahr ab der Gründung; null, wenn es davor endet */
const planjahr = (company: Firma, jahr: number) => wirtschaftsjahr(jahr, { ...wirtschaftsjahrEinstellung(company), gruendung: company.foundedOn });

/** Wirtschaftsjahre, für die sich ein Plan anlegen lässt: das letzte, das laufende und das nächste, keines vor der Gründung */
export function planbareJahre(company: Firma, heute: string): Wirtschaftsjahr[] {
  const { jahr } = wirtschaftsjahrZu(heute, wirtschaftsjahrEinstellung(company));
  return [jahr - 1, jahr, jahr + 1].flatMap((j) => planjahr(company, j) ?? []);
}

export async function planLaden(jahr: number, q: Db | Tx = db): Promise<Plan | null> {
  const [kopf] = await q.select().from(schema.businessPlans).where(eq(schema.businessPlans.fiscalYear, jahr));
  if (!kopf) return null;
  const { businessPlanValues: v } = schema;
  const rows = await q.select().from(v).where(eq(v.planId, kopf.id)).orderBy(asc(v.costType), asc(v.source), asc(v.label), asc(v.id));
  const zeitraum = { von: kopf.periodFrom, bis: kopf.periodTo };
  const heutiges = planjahr(await loadCompany(q), jahr);
  const monate = planMonate(zeitraum);
  const zeilen = rows.map(alsZeile);
  return {
    id: kopf.id,
    version: kopf.version,
    jahr,
    zeitraum,
    monate,
    basis: { von: kopf.basisFrom, bis: kopf.basisTo },
    verteilung: kopf.distribution,
    regler: kopf.adjustment,
    reglerJeKostenart: kopf.adjustments,
    zeilen,
    werte: planWerte(zeilen, monate),
    zeitraumGeaendert: heutiges?.von !== zeitraum.von || heutiges.bis !== zeitraum.bis,
  };
}

export async function planAnlegen(actor: string, jahr: number, eingabe: PlanEingabe): Promise<{ id: string; version: number }> {
  const plan = planSchema.parse(eingabe);
  return withActor(actor, async (tx) => {
    const wj = planbareJahre(await loadCompany(tx), today()).find((w) => w.jahr === jahr);
    if (!wj) throw new PlanError("Einen Plan gibt es nur für das letzte, das laufende und das nächste Wirtschaftsjahr.");
    pruefeZeilen(plan.zeilen, planMonate(wj).length);
    const [kopf] = await tx
      .insert(schema.businessPlans)
      .values({ fiscalYear: jahr, periodFrom: wj.von, periodTo: wj.bis, ...kopfWerte(plan) })
      .onConflictDoNothing()
      .returning({ id: schema.businessPlans.id, version: schema.businessPlans.version });
    if (!kopf) throw new PlanError("Für dieses Wirtschaftsjahr gibt es schon einen Plan. Lade die Seite neu.");
    if (plan.zeilen.length > 0) await tx.insert(schema.businessPlanValues).values(plan.zeilen.map((zeile) => alsRow(kopf.id, zeile)));
    return kopf;
  });
}

/** Ersetzt den Plan durch die Eingabe; geschrieben werden nur geänderte Zeilen, damit das Audit-Log die Änderung zeigt */
export async function planAendern(actor: string, id: string, version: number, eingabe: PlanEingabe): Promise<{ version: number }> {
  const plan = planSchema.parse(eingabe);
  return withActor(actor, async (tx) => {
    const kopf = await sperren(tx, id, version);
    pruefeZeilen(plan.zeilen, planMonate({ von: kopf.periodFrom, bis: kopf.periodTo }).length);
    const v = schema.businessPlanValues;
    const bisher = new Map((await tx.select().from(v).where(eq(v.planId, id))).map((row) => [planZeileSchluessel(alsZeile(row)), row]));
    const neu = new Map(plan.zeilen.map((zeile) => [planZeileSchluessel(zeile), zeile]));
    const entfallen = [...bisher].flatMap(([key, row]) => (neu.has(key) ? [] : [row.id]));
    if (entfallen.length > 0) await tx.delete(v).where(inArray(v.id, entfallen));
    const dazu = [...neu].flatMap(([key, zeile]) => (bisher.has(key) ? [] : [alsRow(id, zeile)]));
    if (dazu.length > 0) await tx.insert(v).values(dazu);
    for (const [key, zeile] of neu) {
      const row = bisher.get(key);
      if (row && !gleich(alsZeile(row), zeile)) await tx.update(v).set(alsRow(id, zeile)).where(eq(v.id, row.id));
    }
    const naechste = kopf.version + 1;
    await tx
      .update(schema.businessPlans)
      .set({ ...kopfWerte(plan), version: naechste, updatedAt: new Date() })
      .where(eq(schema.businessPlans.id, id));
    return { version: naechste };
  });
}

export async function planLoeschen(actor: string, id: string, version: number): Promise<void> {
  await withActor(actor, async (tx) => {
    await sperren(tx, id, version);
    await tx.delete(schema.businessPlanValues).where(eq(schema.businessPlanValues.planId, id));
    await tx.delete(schema.businessPlans).where(eq(schema.businessPlans.id, id));
  });
}

async function sperren(tx: Tx, id: string, version: number) {
  const [kopf] = await tx.select().from(schema.businessPlans).where(eq(schema.businessPlans.id, id)).for("update");
  if (kopf?.version !== version) throw new PlanError(GEAENDERT);
  return kopf;
}

function pruefeZeilen(zeilen: readonly PlanZeile[], monate: number): void {
  if (zeilen.some(({ basis, betraege }) => betraege.length !== monate || (basis && basis.length !== monate))) {
    throw new PlanError(`Jede Zeile braucht einen Betrag für jeden der ${monate} Monate des Wirtschaftsjahres.`);
  }
  if (new Set(zeilen.map(planZeileSchluessel)).size !== zeilen.length) throw new PlanError("Eine Kostenart steht mit derselben Herkunft doppelt im Plan.");
}

function gleich(a: PlanZeile, b: PlanZeile): boolean {
  const inhalt = ({ bezeichnung, basis, betraege, ausgenommen }: PlanZeile) => JSON.stringify([bezeichnung, basis, betraege, ausgenommen]);
  return inhalt(a) === inhalt(b);
}

const kopfWerte = ({ basis, verteilung, regler, reglerJeKostenart }: z.output<typeof planSchema>) => ({
  basisFrom: basis.von,
  basisTo: basis.bis,
  distribution: verteilung,
  adjustment: regler,
  adjustments: reglerJeKostenart,
});

const alsRow = (planId: string, zeile: PlanZeile) => ({
  planId,
  costType: zeile.kostenart,
  source: zeile.herkunft,
  sourceId: zeile.herkunftId,
  label: zeile.bezeichnung,
  baseAmounts: zeile.basis,
  amounts: zeile.betraege,
  excludedReason: zeile.ausgenommen,
});

const alsZeile = (row: typeof schema.businessPlanValues.$inferSelect): PlanZeile => ({
  kostenart: row.costType,
  herkunft: row.source,
  herkunftId: row.sourceId,
  bezeichnung: row.label,
  basis: row.baseAmounts,
  betraege: row.amounts,
  ausgenommen: row.excludedReason,
});
