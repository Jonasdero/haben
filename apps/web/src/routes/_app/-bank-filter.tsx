import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { FilterLeiste, FilterSuche, useTextInAdresse } from "../../components/ListenFilter.tsx";
import { ZeitraumPicker } from "../../components/ZeitraumPicker.tsx";
import { bankStand, type Data, gezeigteKonten, umsatzZaehler } from "./-bank-daten.ts";

const bankRoute = getRouteApi("/_app/bank");

/** Längste Suche, die `getBankOverview` annimmt; länger zeigte die Seite einen Fehler */
export const UMSATZ_SUCHE_MAX = 100;

const FILTER = ["alle", "offen", "zugeordnet", "vorschlag"] as const;

const BEWEGUNG = [
  { wert: undefined, label: "Alle" },
  { wert: "zugang", label: "Zugänge" },
  { wert: "abgang", label: "Abgänge" },
] as const;

/**
 * Filter über der Umsatzliste (DESIGN.md › Filter über Listen): Suche, Chips, Zeitraum (#2330) und rechts der Zähler. Sie steht in der Karte
 * der Liste unter Weg und Stand des Kontos, weil rechts daneben die Zuordnung steht. Ohne Umsätze fehlt sie.
 */
export function UmsatzFilter({ data, zeilen }: { data: Data; zeilen: number }) {
  const search = bankRoute.useSearch();
  const filter = search.filter ?? "offen";
  const konten = gezeigteKonten(data);
  const { offen, hatUmsaetze } = bankStand(konten);
  if (!hatUmsaetze) return null;
  // „Alle Konten“ zeigt die Umsätze aller Konten, etwa für „Alle anzeigen“ der Schnellsuche (#617)
  const konto = data.allAccounts ? ("alle" as const) : (data.accountId ?? undefined);
  return (
    <div className="tx-filter-zeile">
      <FilterLeiste label="Umsätze filtern" zaehler={umsatzZaehler(data, zeilen)}>
        {/* key: beim Kontowechsel leer neu aufsetzen, sonst trägt die Suche ins neue Konto */}
        <UmsatzSuche key={konto ?? ""} initial={search.suche ?? ""} />
        <UmsatzZeitraum />
        <div role="group" aria-label="Filter" className="chip-row">
          {FILTER.map((f) => (
            <Link
              key={f}
              to="/bank"
              search={{
                konto,
                filter: f,
                suche: search.suche,
                sort: search.sort,
                dir: search.dir,
                von: search.von,
                bis: search.bis,
                bewegung: search.bewegung,
                dublette: search.dublette,
              }}
              className={`chip${filter === f ? " active" : ""}`}
              aria-current={filter === f ? "page" : undefined}
            >
              {f === "alle" ? "Alle" : f === "offen" ? `Offen · ${offen}` : f === "zugeordnet" ? "Zugeordnet" : "Vorschlag"}
            </Link>
          ))}
        </div>
        <UmsatzBewegung konto={konto} />
      </FilterLeiste>
    </div>
  );
}

/** Der Server sucht nach der Tipp-Pause. Der Filterwechsel verwirft eine noch ausstehende Suche. */
function UmsatzSuche({ initial }: { initial: string }) {
  const navigate = useNavigate({ from: "/bank" });
  const [wert, setWert] = useTextInAdresse(
    initial,
    (neu) => void navigate({ search: (prev) => ({ ...prev, suche: neu, umsatz: undefined }), replace: true, resetScroll: false }),
  );
  return (
    <FilterSuche
      label="Umsätze durchsuchen"
      placeholder="Suchen: Name, Zweck oder Betrag"
      value={wert}
      onChange={(neu) => setWert(neu.slice(0, UMSATZ_SUCHE_MAX))}
    />
  );
}

/** Zeitraum nach Buchungsdatum (#2330); der gewählte Umsatz gehört dann vielleicht nicht mehr zur Liste */
function UmsatzZeitraum() {
  const { von, bis } = bankRoute.useSearch();
  const navigate = useNavigate({ from: "/bank" });
  return (
    <ZeitraumPicker
      zeitraum={{ von, bis }}
      onChange={(z) => void navigate({ search: (prev) => ({ ...prev, von: z.von, bis: z.bis, umsatz: undefined }), resetScroll: false })}
    />
  );
}

/**
 * Richtung und Duplikatsverdacht (#2589) als zweite Reihe Chips; sie behalten Suche, Zeitraum und Status. Der gewählte Umsatz
 * gehört danach vielleicht nicht mehr zur Liste und fällt aus der Adresse.
 */
function UmsatzBewegung({ konto }: { konto: "alle" | string | undefined }) {
  const search = bankRoute.useSearch();
  const ziel = (aenderung: { bewegung?: "zugang" | "abgang" | undefined; dublette?: true | undefined }) => ({
    konto,
    filter: search.filter,
    suche: search.suche,
    sort: search.sort,
    dir: search.dir,
    von: search.von,
    bis: search.bis,
    bewegung: search.bewegung,
    dublette: search.dublette,
    ...aenderung,
  });
  return (
    <div role="group" aria-label="Richtung und Duplikate" className="chip-row">
      {BEWEGUNG.map((b) => (
        <Link
          key={b.label}
          to="/bank"
          search={ziel({ bewegung: b.wert })}
          resetScroll={false}
          activeOptions={{ exact: true }}
          className={`chip${search.bewegung === b.wert ? " active" : ""}`}
          aria-current={search.bewegung === b.wert ? "page" : undefined}
        >
          {b.label}
        </Link>
      ))}
      <Link
        to="/bank"
        search={ziel({ dublette: search.dublette ? undefined : true })}
        resetScroll={false}
        className={`chip${search.dublette ? " active" : ""}`}
        aria-current={search.dublette ? "page" : undefined}
      >
        Duplikatsverdacht
      </Link>
    </div>
  );
}
