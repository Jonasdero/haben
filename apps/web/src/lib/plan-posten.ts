import { planKostenartText, type PlanZeile } from "@haben/core";

/** Wie ein Posten der Planung (#1611) in Zeile, Knopf und Meldung heißt: nach seiner Quelle, ohne eigenen Namen nach der Kostenart */
export const postenName = ({ bezeichnung, kostenart }: Pick<PlanZeile, "bezeichnung" | "kostenart">): string => bezeichnung || planKostenartText(kostenart);
