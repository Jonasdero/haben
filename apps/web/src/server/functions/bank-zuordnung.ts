import {
  type KontoArt,
  type Rechtsform,
  aufKontoAngeboten,
  direktBuchungenFuerKonto,
  directBookingLabel,
  direktKategorienFuerKonto,
  kategorienMitKonto,
  sphaerenAktiv,
} from "@haben/core";
import { auszugZumUmsatz, dauerbelegReiheZu, klaerungView, neutralizationView, type transactionDetail, vonHand } from "../modules/bank/index.ts";
import { ownAccountsOverview } from "../modules/eigene-konten/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { storePayoutView } from "../modules/stores/index.ts";
import { today } from "../today.ts";

/*
 * Auswahl für den Zuordnungsdialog im Bankabgleich: die Kategorien, die ohne Beleg gehen (#324), mit der Nummer
 * ihres Sachkontos, und die eigenen Aufwandskonten der Firma (#270). Die Aufwandskonten filtert das Feld.
 */
export async function zuordnungAuswahl(konto: KontoArt | null) {
  const company = await loadCompany();
  return {
    kategorien: kategorienMitKonto(direktKategorienFuerKonto(konto, sphaerenAktiv(company)), company.kontenrahmen),
    ownAccounts: (await ownAccountsOverview()).accounts,
  };
}

/** Dieselben Details und kontobezogenen Buchungsarten beim ersten Laden und beim Wechsel des Umsatzes. */
export async function umsatzZuordnung(detail: Awaited<ReturnType<typeof transactionDetail>>, konto: KontoArt, rechtsform: Rechtsform) {
  return {
    detail: detail
      ? {
          ...detail,
          neutralization: await neutralizationView(detail.transaction.id),
          storePayout: detail.duplicateReviews.every((review) => review.decision === "distinct") ? await storePayoutView(detail.transaction.id) : null,
          /** Bezug zu einem Umsatz aus der Klärung eines Konflikts im Abruf (#306) */
          klaerung: await klaerungView(detail.transaction.id),
          /** Von Hand eingetragen (#1867): Fundstelle und Storno */
          vonHand: await vonHand(detail.transaction.id),
          /** Kontoauszug als Datei, auf dem der Umsatz steht (#2546) */
          auszug: await auszugZumUmsatz(detail.transaction.id),
          /** Regelmäßige Abbuchung, zu der es noch keinen Dauerbeleg gibt (#4063) */
          abbuchungsreihe: await dauerbelegReiheZu(detail.transaction.id, today()),
        }
      : null,
    // Auf einem privaten Konto entfallen Angebote (#873), bei einem Zahlungsdienstleister bleiben die Gebühren (#2864)
    directKinds: direktBuchungenFuerKonto(rechtsform, konto).map((value) => ({ value, label: directBookingLabel(value, rechtsform) })),
    ueberzahlungAngeboten: aufKontoAngeboten("ueberzahlung", konto.purpose),
    ...(await zuordnungAuswahl(konto)),
  };
}
