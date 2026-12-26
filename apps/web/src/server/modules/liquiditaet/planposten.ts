import {
  inCents,
  PLANPOSTEN_BETRAG_MAX,
  PLANPOSTEN_DATUM_MAX,
  PLANPOSTEN_DATUM_MIN,
  PLANPOSTEN_RHYTHMEN,
  PLANPOSTEN_TEXT_MAX,
  planpostenAbgelaufenAm,
  planpostenPosten,
  type LiquiditaetsPosten,
  type Planposten,
} from "@haben/core";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import type { Kontext } from "./kontext.ts";

/* Planposten (#2760): von Hand eingetragene erwartete Zahlungen. Der Inhaber pflegt sie, die Vorschau liest sie. */

const t = schema.liquidityPlanItems;

const gleicherStand = ({ id, version }: { id: string; version: number }) => and(eq(t.id, id), eq(t.version, version));

const termin = z.iso.date().refine((tag) => tag >= PLANPOSTEN_DATUM_MIN && tag <= PLANPOSTEN_DATUM_MAX, "Prüfe das Jahr.");

/** Ein Planposten mit der Version, die auf der Seite stand */
export const planpostenVersionSchema = z.object({ id: z.uuid(), version: z.number().int().min(1) });
type PlanpostenVersion = z.output<typeof planpostenVersionSchema>;

export const planpostenSchema = z
  .object({
    /** Den geänderten mit der Version, die im Dialog stand; null legt einen neuen an */
    bestehend: planpostenVersionSchema.nullable(),
    text: z.string().trim().min(1).max(PLANPOSTEN_TEXT_MAX),
    richtung: z.enum(["ein", "aus"]),
    betrag: inCents(z.number().int().min(1).max(PLANPOSTEN_BETRAG_MAX)),
    ersterTermin: termin,
    rhythmus: z.enum(PLANPOSTEN_RHYTHMEN).nullable(),
    ende: termin.nullable(),
    sicherheit: z.enum(["fest", "erwartet", "geschaetzt"]),
  })
  .refine((p) => p.ende === null || (p.rhythmus !== null && p.ende >= p.ersterTermin), { path: ["ende"], error: "Das Ende liegt vor dem ersten Termin." });

const GEAENDERT = "Der Planposten wurde zwischenzeitlich geändert oder gelöscht. Lade die Seite neu und versuch es noch einmal.";

/** Alle Planposten, auch abgelaufene, nach dem ersten Termin */
export async function listPlanposten(): Promise<(Planposten & PlanpostenVersion)[]> {
  const rows = await db.select().from(t).orderBy(asc(t.firstDate), asc(t.text), asc(t.id));
  return rows.map((r) => ({
    id: r.id,
    version: r.version,
    text: r.text,
    richtung: r.direction,
    betrag: r.amount,
    ersterTermin: r.firstDate,
    rhythmus: r.recurrence,
    ende: r.endDate,
    sicherheit: r.certainty,
  }));
}

/** Legt an oder ändert; liefert die ID */
export async function savePlanposten(actor: string, input: z.input<typeof planpostenSchema>): Promise<string> {
  const { bestehend, text, richtung, betrag, ersterTermin, rhythmus, ende, sicherheit } = planpostenSchema.parse(input);
  const werte = { text, direction: richtung, amount: betrag, firstDate: ersterTermin, recurrence: rhythmus, endDate: ende, certainty: sicherheit };
  return withActor(actor, async (tx) => {
    const [row] = bestehend
      ? await tx
          .update(t)
          .set({ ...werte, version: bestehend.version + 1 })
          .where(gleicherStand(bestehend))
          .returning({ id: t.id })
      : await tx.insert(t).values(werte).returning({ id: t.id });
    if (!row) throw new UserError(GEAENDERT);
    return row.id;
  });
}

/** Schon gelöscht, etwa in einem zweiten Fenster, ist kein Fehler; geändert schon: Die Rückfrage zeigte den alten Betrag */
export async function deletePlanposten(actor: string, stand: PlanpostenVersion): Promise<void> {
  await withActor(actor, async (tx) => {
    const geloescht = await tx.delete(t).where(gleicherStand(stand)).returning({ id: t.id });
    if (geloescht.length === 0 && (await tx.$count(t, eq(t.id, stand.id))) > 0) throw new UserError(GEAENDERT);
  });
}

export type PlanpostenStand = Planposten & {
  version: number;
  /** Tag des letzten Termins, wenn keiner mehr kommt */
  abgelaufenAm: string | null;
  /** Hat Termine in der gerechneten Vorschau; nur dann ändert es etwas, ihn im Szenario wegzulassen */
  inVorschau: boolean;
};

export async function planpostenLaden(k: Pick<Kontext, "heute" | "bis">): Promise<{ posten: LiquiditaetsPosten[]; planposten: PlanpostenStand[] }> {
  const alle = (await listPlanposten()).map((p) => ({ p, posten: planpostenPosten(p, k) }));
  return {
    posten: alle.flatMap(({ posten }) => posten),
    planposten: alle.map(({ p, posten }) => ({ ...p, abgelaufenAm: planpostenAbgelaufenAm(p, k.heute), inVorschau: posten.length > 0 })),
  };
}
