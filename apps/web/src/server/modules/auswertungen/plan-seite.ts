import { gewinnermittlungImZeitraum, wirtschaftsjahrZu, type BwaForm, type PlanVorgaben } from "@haben/core";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { today } from "../../today.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { planbareJahre, planLaden, type Plan } from "./plan-speicher.ts";
import { planVorschlagen, type PlanVorschlag } from "./plan-vorbelegung.ts";

/*
 * Planungsseite (#1611): der gespeicherte Plan eines Wirtschaftsjahres, sonst der Vorschlag aus der Vorbelegung zum Anlegen.
 */

export interface PlanSeite {
  jahr: number;
  /** Jahre, für die es einen Plan gibt oder sich einer anlegen lässt */
  jahre: number[];
  /** In welchen Zeilen die BWA dieses Jahr zeigt */
  form: BwaForm;
  /** Ob sich für dieses Jahr noch ein Plan anlegen lässt: Sonst ist ein gelöschter endgültig weg */
  planbar: boolean;
  plan: Plan | null;
  /** Nur ohne Plan, nur in einem planbaren Jahr und nur für wen ihn anlegen darf: Er nennt auch Beträge aus Entwürfen */
  vorschlag: PlanVorschlag | null;
}

/** Wirtschaftsjahre, die einen Plan haben oder für die sich einer anlegen lässt */
export async function planJahre(company: Parameters<typeof planbareJahre>[0], q: Db | Tx = db): Promise<number[]> {
  const geplant = await q.select({ jahr: schema.businessPlans.fiscalYear }).from(schema.businessPlans);
  return [...new Set([...planbareJahre(company, today()), ...geplant].map((w) => w.jahr))].sort((a, b) => a - b);
}

export async function planSeite(
  gewaehlt: number | undefined,
  vorgaben: Pick<PlanVorgaben, "verteilung" | "regler" | "reglerJeKostenart">,
  mitVorschlag: boolean,
  q: Db | Tx = db,
): Promise<PlanSeite> {
  const company = await loadCompany(q);
  const jahr = gewaehlt ?? wirtschaftsjahrZu(today(), wirtschaftsjahrEinstellung(company)).jahr;
  const plan = await planLaden(jahr, q);
  const planjahr = planbareJahre(company, today()).find((w) => w.jahr === jahr);
  const zeitraum = plan?.zeitraum ?? planjahr;
  return {
    jahr,
    jahre: await planJahre(company, q),
    form: zeitraum && gewinnermittlungImZeitraum(company, zeitraum.von, zeitraum.bis) === "bilanz" ? "form01" : "form43",
    planbar: planjahr !== undefined,
    plan,
    vorschlag: mitVorschlag && !plan && zeitraum ? await planVorschlagen(jahr, vorgaben, q) : null,
  };
}
