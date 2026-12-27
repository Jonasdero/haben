// Ergebnis eines Laufs der Automatik (auto-zuordnung.ts, auto-ruecklastschrift.ts, auto-geldtransit.ts, auto-gebuehren.ts)

import { formatDate } from "../../../lib/format.ts";

/** Was die Automatik zu einem Umsatz meldet, statt zu buchen */
export interface Meldung {
  umsatzId: string;
  text: string;
}

export interface AutoLauf {
  gebucht: number;
  meldungen: Meldung[];
}

/** Ein Umsatz, den die Automatik wegen seines schon gemeldeten Zeitraums einer Person lässt */
export function zeitraumGemeldet(umsatz: { id: string; bookingDate: string; counterpartyName: string }): Meldung {
  return {
    umsatzId: umsatz.id,
    text: `Automatische Zuordnung: Der Umsatz ${umsatz.counterpartyName || "ohne Gegenpartei"} vom ${formatDate(umsatz.bookingDate)} bleibt ein Vorschlag, sein Zeitraum ist schon gemeldet (Voranmeldung, Jahreserklärung oder abgeschlossenes Jahr). Ordne ihn von Hand zu, wenn er dorthin gehört.`,
  };
}
