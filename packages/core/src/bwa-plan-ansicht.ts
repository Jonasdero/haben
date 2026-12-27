import { ergebnisOhneUst, FORM43, form43KostenartZeile } from "./bwa.ts";
import { FORM01, form01KostenartZeile } from "./bwa-form01.ts";
import type { BwaForm } from "./bwa-kennzahlen.ts";
import { istPlanbar, planForm01, planForm43, type PlanKostenart } from "./bwa-plan.ts";
import { planWerte, type PlanHerkunft, type PlanZeile } from "./bwa-plan-zeilen.ts";
import type { Cents } from "./money.ts";

/*
 * Was die Planungsseite zeigt (#1611): der Plan in den Zeilen der BWA, je Monat und im Jahr, und woraus eine Zeile besteht.
 * Gerechnet mit demselben Weg wie der Vergleich (planForm43, planForm01), damit beide dieselben Zahlen zeigen.
 */

export interface PlanAnsichtZeile {
  key: string;
  label: string;
  art: "zeile" | "summe" | "ergebnis";
  jahr: Cents;
  monate: Cents[];
  /** Woher die geltenden Beträge kommen; leer bei Summen */
  herkuenfte: PlanHerkunft[];
}

/** Ergebnis der Form 43 ohne Umsatz- und Vorsteuer: Die plant man nicht, sie folgen aus den Umsätzen */
const ERGEBNIS_43 = { key: "ergebnis", label: "Ergebnis ohne Umsatzsteuer", art: "ergebnis" } as const;

const zeileDer = (form: BwaForm, kostenart: PlanKostenart): string => (form === "form43" ? form43KostenartZeile(kostenart) : form01KostenartZeile(kostenart));

/** Die planbaren Zeilen der Form in ihrer Reihenfolge; Zeilen ohne Planbetrag fehlen, Summen und Ergebnis stehen immer */
export function planAnsicht(form: BwaForm, zeilen: readonly PlanZeile[], monate: readonly string[]): PlanAnsichtZeile[] {
  const werte = planWerte(zeilen, monate);
  const betraege = (von: string, bis: string): Record<string, Cents> => {
    if (form === "form01") return planForm01(werte, { von, bis });
    const w = planForm43(werte, { von, bis });
    return { ...w, ergebnis: ergebnisOhneUst(w) };
  };
  const jahr = betraege(monate[0]!, monate.at(-1)!);
  const jeMonat = monate.map((monat) => betraege(monat, monat));
  const definitionen = form === "form43" ? [...FORM43.filter((d) => istPlanbar(form, d.key)), ERGEBNIS_43] : FORM01.filter((d) => istPlanbar(form, d.key));
  return definitionen.flatMap(({ key, label, art }) => {
    const geplant = werte.filter((w) => zeileDer(form, w.kostenart) === key);
    if (art === "zeile" && geplant.length === 0) return [];
    return [{ key, label, art, jahr: jahr[key]!, monate: jeMonat.map((m) => m[key]!), herkuenfte: [...new Set(geplant.flatMap((w) => w.herkuenfte))] }];
  });
}

export interface PlanBestandteil {
  zeile: PlanZeile;
  /** Betrag im Jahr mit dem Vorzeichen der Zeile der BWA */
  jahr: Cents;
}

const imJahr = (form: BwaForm, zeile: PlanZeile): Cents => {
  const summe = zeile.betraege.reduce<Cents>((s, b) => s + (b ?? 0), 0);
  // Form 43 mindert mit den verrechneten kalkulatorischen Kosten die verschiedenen Kosten (planForm43)
  return form === "form43" && zeile.kostenart === "kalkulatorisch" ? 0 - summe : summe;
};

const nachBetrag = (a: PlanBestandteil, b: PlanBestandteil) => Math.abs(b.jahr) - Math.abs(a.jahr);

/** Woraus eine Zeile der BWA im Plan besteht, die größten zuerst */
export function planBestandteile(form: BwaForm, zeilen: readonly PlanZeile[], key: string): PlanBestandteil[] {
  return zeilen
    .filter((z) => z.ausgenommen === null && zeileDer(form, z.kostenart) === key)
    .map((zeile) => ({ zeile, jahr: imJahr(form, zeile) }))
    .sort(nachBetrag);
}

/** Was nicht zählt, mit der Zeile der BWA, in der es stünde, die größten zuerst */
export function planAusgenommen(form: BwaForm, zeilen: readonly PlanZeile[]): (PlanBestandteil & { label: string })[] {
  const labels = new Map<string, string>((form === "form43" ? FORM43 : FORM01).map((d) => [d.key, d.label]));
  return zeilen
    .filter((z) => z.ausgenommen !== null)
    .map((zeile) => ({ zeile, jahr: imJahr(form, zeile), label: labels.get(zeileDer(form, zeile.kostenart))! }))
    .sort(nachBetrag);
}

/** Name einer Kostenart, um die Bestandteile einer Zeile zu unterscheiden; Form 01 trennt alle außer den Fremdleistungen */
export const planKostenartText = (kostenart: PlanKostenart): string =>
  kostenart === "fremdleistungen" ? "Fremdleistungen" : FORM01.find((d) => d.key === form01KostenartZeile(kostenart))!.label;

/** Schlüssel einer Planzeile: Je Kostenart und Herkunft gibt es jede Quelle nur einmal */
export const planZeileSchluessel = ({ kostenart, herkunft, herkunftId }: Pick<PlanZeile, "kostenart" | "herkunft" | "herkunftId">): string =>
  `${kostenart}|${herkunft}|${herkunftId ?? ""}`;

/** Grund an einer Zeile, die jemand selbst aus dem Plan genommen hat */
export const VON_HAND_AUSGENOMMEN = "Von Hand ausgenommen";

/**
 * Ob eine zählende Zeile aus „Nicht eingeplant“ übernommen ist und sich wieder ausnehmen lässt: Einmaliges mit seinem Partner,
 * Betriebs- und Periodenfremdes und Beendetes, das als einzige Quelle einen Betrag des Vorjahres trägt. Der Rest des Vorjahres nicht.
 */
export function einzelnUebernommen({ kostenart, herkunft, herkunftId, basis, ausgenommen }: PlanZeile): boolean {
  if (ausgenommen !== null || herkunft === "hand") return false;
  if (herkunft !== "vorjahr") return basis !== null;
  return herkunftId !== null || kostenart === "neutralAufwand" || kostenart === "neutralErtrag";
}
