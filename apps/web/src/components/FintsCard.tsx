import type { getEnableBankingSettings } from "../server/functions/bank.ts";
import { EinklappKarte } from "./EinklappKarte.tsx";
import { EnableBankingCard } from "./EnableBankingCard.tsx";
import { FINTS_ANLEITUNG } from "./FintsAbruf.tsx";

/**
 * Einstellungen › Bank: ob der Abruf über FinTS (#654) eingerichtet ist. Die Registrierungsnummer bringt das
 * offizielle Image mit (#2423) oder setzt der Betreiber (FINTS_PRODUKT_ID), deshalb gibt es hier kein Feld und die
 * Nummer erscheint nicht.
 */
export function FintsCard({ configured }: { configured: boolean }) {
  return (
    <section className="card" aria-labelledby="fints-heading">
      <EinklappKarte
        id="fints-heading"
        anker="fints"
        titel="Kontoabruf über FinTS"
        kurz={configured ? "Eingerichtet" : "Nicht eingerichtet"}
        hilfeName="Was ist der Kontoabruf über FinTS?"
        hilfe={
          <>
            Über FinTS (früher HBCI) holt Haben die Umsätze direkt bei deiner Bank, ohne Enable Banking. Die Registrierungsnummer der Deutschen Kreditwirtschaft
            dafür bringt das offizielle Image mit. Nur wer Haben selbst baut oder ändert, registriert sich selbst und trägt die Nummer als{" "}
            <code>FINTS_PRODUKT_ID</code> ein.{" "}
            <a href={FINTS_ANLEITUNG} target="_blank" rel="noreferrer">
              Anleitung
            </a>
          </>
        }
      >
        {configured ? (
          <div className="banner banner-ok" role="status">
            Eingerichtet. Unter Verbindungen verbindest du deine Bank mit „Konten hinzufügen › Bank hinzufügen“.
          </div>
        ) : (
          <div className="banner banner-info" role="status">
            <span>
              Nicht eingerichtet: Dieser Build bringt keine Registrierungsnummer mit, und <code>FINTS_PRODUKT_ID</code> ist nicht gesetzt.
            </span>
          </div>
        )}
      </EinklappKarte>
    </section>
  );
}

/** Einstellungen › Bank: die beiden Wege zum Kontoabruf, Enable Banking und FinTS */
export function KontoabrufKarten({ data }: { data: Awaited<ReturnType<typeof getEnableBankingSettings>> }) {
  return (
    <>
      <EnableBankingCard data={data} />
      <FintsCard configured={data.fints} />
    </>
  );
}
