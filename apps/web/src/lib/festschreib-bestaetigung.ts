import type { Cents } from "@haben/core";
import type { UmsatzgrenzeBestaetigung } from "./kleinunternehmer.ts";

/** Zählende Umsätze an Privatkunden im EU-Ausland (#3656), wie die Rückfrage sie genannt hat */
export type EuSchwelleBestaetigung = { vorjahr: Cents; laufend: Cents; rechnung: Cents };

/** Was die Person vor dem Festschreiben in einer Rückfrage bestätigt hat: Umsatzgrenze (§ 19 UStG), 0 % auf „Regulär“, Schwelle für Privatkunden in der EU */
export type FestschreibBestaetigung = { umsatzgrenze?: UmsatzgrenzeBestaetigung; nullsatz?: boolean; euSchwelle?: EuSchwelleBestaetigung };
