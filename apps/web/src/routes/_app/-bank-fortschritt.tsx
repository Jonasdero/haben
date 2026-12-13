import { getRouteApi, Link } from "@tanstack/react-router";
import {
  bankStand,
  type Data,
  filterGesetzt,
  fortschrittArt,
  fortschrittText,
  gezeigteKonten,
  leereListeText,
  naechsteSchritte,
  naechstenOffenenZiel,
  nextOpenAfter,
} from "./-bank-daten.ts";

const bankRoute = getRouteApi("/_app/bank");

/**
 * Fortschritt über der Umsatzliste (#1253), `sichtbar` die Umsätze der Zeilen (ohne Gebühr einer Zahlung): wie viele
 * Umsätze noch offen sind (nicht im Filter „Offen“, dort stehen sie im Chip und im Zähler, #1974) und „Nächsten offenen“;
 * sind alle zugeordnet, der nächste Schritt.
 */
export function Fortschritt({ data, sichtbar, selectedId }: { data: Data; sichtbar: Data["transactions"]; selectedId: string | undefined }) {
  const search = bankRoute.useSearch();
  const { offen, hatUmsaetze } = bankStand(gezeigteKonten(data));
  const art = fortschrittArt(offen, hatUmsaetze);
  if (art === "keine") return null;
  if (art === "fertig") {
    const schritte = naechsteSchritte(data.kleinunternehmer);
    return (
      <p className="tx-fortschritt small" role="status">
        <span>
          Alles zugeordnet. Als Nächstes{" "}
          <Link to="/belege" search={{ status: "pruefen" }}>
            Belege prüfen
          </Link>
          {schritte.includes("voranmeldung") && (
            <>
              {" "}
              oder <Link to="/umsatzsteuer">Voranmeldung prüfen</Link>
            </>
          )}
          .
        </span>
      </p>
    );
  }
  const naechster = nextOpenAfter(sichtbar, selectedId);
  const ziel = naechstenOffenenZiel(naechster, search.filter, search.suche, search);
  const text = fortschrittText(search.filter, offen);
  if (!text && !ziel) return null;
  return (
    <div className="tx-fortschritt" role="status">
      {text && <span className="small">{text}</span>}
      {ziel && (
        <Link to="/bank" search={{ ...search, ...ziel }} replace className="btn btn-sm" onClick={() => document.getElementById(`tx-${naechster}`)?.focus()}>
          Nächsten offenen
        </Link>
      )}
    </div>
  );
}

/** Text der leeren Liste; passt nach Filter oder Suche nichts, mit „Filter zurücksetzen“ (DESIGN.md › Filter über Listen) */
export function LeereListe({ data }: { data: Data }) {
  const search = bankRoute.useSearch();
  const filter = search.filter ?? "offen";
  const { offen, hatUmsaetze } = bankStand(gezeigteKonten(data));
  const text = leereListeText(filter, data.transactions.length, offen, hatUmsaetze);
  return (
    text && (
      <p className="muted" style={{ margin: 0, padding: "16px var(--card-pad)" }}>
        {text}
        {hatUmsaetze && filterGesetzt(search.filter, search.suche, search) && (
          <>
            {" "}
            <Link
              to="/bank"
              search={{
                ...search,
                filter: undefined,
                suche: undefined,
                von: undefined,
                bis: undefined,
                bewegung: undefined,
                dublette: undefined,
                umsatz: undefined,
              }}
            >
              Filter zurücksetzen
            </Link>
          </>
        )}
      </p>
    )
  );
}
