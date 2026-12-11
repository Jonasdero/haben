import { type AccountPurpose, type Rechtsform, direktBuchungenFuerKonto, directBookingLabel, direktKategorienFuerKonto, kategorienMitKonto } from "@haben/core";
import { klaerungView, neutralizationView, type transactionDetail, vonHand } from "../modules/bank/index.ts";
import { ownAccountsOverview } from "../modules/eigene-konten/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { storePayoutView } from "../modules/stores/index.ts";

/*
 * Auswahl für den Zuordnungsdialog im Bankabgleich: die Kategorien, die ohne Beleg gehen (#324), mit der Nummer
 * ihres Sachkontos, und die eigenen Aufwandskonten der Firma (#270). Gefiltert wird am Feld, nicht hier.
 */
export async function zuordnungAuswahl(zweck: AccountPurpose | null) {
  const { kontenrahmen } = await loadCompany();
  return {
    kategorien: kategorienMitKonto(direktKategorienFuerKonto(zweck), kontenrahmen),
    ownAccounts: (await ownAccountsOverview()).accounts,
  };
}

/** Dieselben Details und kontobezogenen Buchungsarten beim ersten Laden und beim Wechsel des Umsatzes. */
export async function umsatzZuordnung(detail: Awaited<ReturnType<typeof transactionDetail>>, zweck: AccountPurpose, rechtsform: Rechtsform) {
  return {
    detail: detail
      ? {
          ...detail,
          neutralization: await neutralizationView(detail.transaction.id),
          storePayout: detail.duplicateReviews.every((review) => review.decision === "distinct") ? await storePayoutView(detail.transaction.id) : null,
          klaerung: await klaerungView(detail.transaction.id),
          vonHand: await vonHand(detail.transaction.id),
        }
      : null,
    directKinds: direktBuchungenFuerKonto(rechtsform, zweck).map((value) => ({ value, label: directBookingLabel(value, rechtsform) })),
    ...(await zuordnungAuswahl(zweck)),
  };
}
