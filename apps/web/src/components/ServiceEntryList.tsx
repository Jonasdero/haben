import { billableAmount, billableMinutes, formatDuration, formatEuro } from "@haben/core";
import { WorkDay } from "./WorkDay.tsx";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { serviceEntryDay, serviceEntryNote } from "../lib/zeiteintrag.ts";
import type { getServiceEntries } from "../server/functions/leistungen.ts";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "./ListenFilter.tsx";
import { ZeitraumPicker } from "./ZeitraumPicker.tsx";
import { Field } from "./Field.tsx";
import type { ServiceEntryRow } from "./ServiceEntryForm.tsx";
import { useVertrieb } from "../lib/use-rolle.tsx";

type Customers = Awaited<ReturnType<typeof getServiceEntries>>["customers"];
type Articles = Awaited<ReturnType<typeof getServiceEntries>>["articles"];

/** Der Filter der Liste, wie er in der Adresse steht */
export type ServiceEntrySearch = {
  kunde?: string | undefined;
  artikel?: string | undefined;
  von?: string | undefined;
  bis?: string | undefined;
  stand?: "offen" | "abgerechnet" | "nicht-abrechenbar" | undefined;
  projekt?: string | undefined;
  taetigkeit?: string | undefined;
};

/** Filter der Liste nach Kunde, Stand, Zeitraum, Projekt und Tätigkeit; sie stehen in der Adresse. Beim Abrechnen ist der Stand fest „offen“. */
export function LeistungsFilter({
  search,
  customers,
  articles,
  filter,
  standFest,
  gezeigt,
}: {
  search: ServiceEntrySearch;
  articles: Articles;
  customers: Customers;
  filter: (patch: Partial<ServiceEntrySearch>, replace?: boolean) => void;
  standFest: boolean;
  gezeigt: number;
}) {
  const [projekt, setProjekt] = useTextInAdresse(search.projekt, (projekt) => filter({ projekt }, true), "projekt");
  const [taetigkeit, setTaetigkeit] = useTextInAdresse(search.taetigkeit, (taetigkeit) => filter({ taetigkeit }, true), "taetigkeit");
  const gesamt = customers.reduce((summe, kunde) => summe + kunde.eintraege, 0);
  if (!gesamt) return null;
  return (
    <FilterLeiste label="Zeiteinträge filtern" zaehler={zaehlerText(gezeigt, gesamt, ["Zeiteintrag", "Zeiteinträge", "Zeiteinträgen"])}>
      <FilterSuche label="Tätigkeit" placeholder="Suchen: Tätigkeit" value={taetigkeit} onChange={setTaetigkeit} maxLength={200} />
      <ZeitraumPicker zeitraum={search} onChange={({ von, bis }) => filter({ von, bis })} />
      <div className="chip-row" role="group" aria-label="Stand">
        {(
          [
            [undefined, "Alle"],
            ["offen", "Offen"],
            ["abgerechnet", "Abgerechnet"],
            ["nicht-abrechenbar", "Nicht abrechenbar"],
          ] as const
        ).map(([stand, label]) =>
          standFest ? (
            <button type="button" key={label} disabled aria-pressed={search.stand === stand} className={search.stand === stand ? "chip active" : "chip"}>
              {label}
            </button>
          ) : (
            <Link
              key={label}
              to="/leistungen"
              search={{ ...search, projekt: projekt || undefined, taetigkeit: taetigkeit || undefined, stand }}
              activeOptions={{ exact: true }}
              activeProps={{}}
              className={search.stand === stand ? "chip active" : "chip"}
              aria-current={search.stand === stand ? "page" : undefined}
              resetScroll={false}
            >
              {label}
            </Link>
          ),
        )}
      </div>
      <Field label="Kunde" hideLabel className="filter-halb">
        {(control) => (
          <select {...control} value={search.kunde ?? ""} onChange={(e) => filter({ kunde: e.target.value || undefined })}>
            <option value="">Alle Kunden</option>
            {customers
              .filter((kunde) => kunde.eintraege > 0 || kunde.id === search.kunde)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.inactive ? `${c.name} (inaktiv)` : c.name}
                </option>
              ))}
          </select>
        )}
      </Field>
      {articles.length > 0 && (
        <Field label="Artikel" hideLabel className="filter-halb">
          {(control) => (
            <select {...control} value={search.artikel ?? ""} onChange={(e) => filter({ artikel: e.target.value || undefined })}>
              <option value="">Alle Artikel</option>
              {articles.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.description}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <Field label="Projekt" hideLabel className="filter-halb">
        {(control) => <input {...control} type="search" placeholder="Projekt" value={projekt} onChange={(e) => setProjekt(e.target.value)} maxLength={200} />}
      </Field>
    </FilterLeiste>
  );
}

/**
 * Beim Abrechnen (#1933): Die Liste mit einem aktiven Kunden und Stand „offen“ zeigt genau die Kandidaten, alle zunächst
 * gewählt. `abgewaehlt` sind die, deren Kästchen jemand abgehakt hat; `zuruecksetzen` wählt wieder alle (neuer Filter).
 */
export function useAbrechnenAuswahl(billing: boolean, stand: ServiceEntrySearch["stand"], kunde: Customers[number] | undefined, entries: ServiceEntryRow[]) {
  const [abgewaehlt, setAbgewaehlt] = useState<ReadonlySet<string>>(new Set());
  const waehlbar = billing && stand === "offen" && kunde !== undefined && !kunde.inactive;
  const kandidaten = waehlbar ? entries : [];
  return {
    kunde,
    waehlbar,
    kandidaten,
    gewaehlt: kandidaten.filter((e) => !abgewaehlt.has(e.id)),
    abgewaehlt,
    zuruecksetzen: () => setAbgewaehlt(new Set()),
    alle: (an: boolean) => setAbgewaehlt(an ? new Set() : new Set(kandidaten.map((e) => e.id))),
    umschalten: (id: string) => setAbgewaehlt((prev) => (prev.has(id) ? new Set([...prev].filter((x) => x !== id)) : new Set(prev).add(id))),
  };
}

/** Kästchen „alle wählen“ über der Liste beim Abrechnen; teilweise gewählt zeigt es den Zwischenzustand. `was`: Einzahl, Mehrzahl im Nominativ und Dativ */
export function AlleWaehlen({
  gewaehlt,
  gesamt,
  onChange,
  was = ["Eintrag", "Einträge", "Einträgen"],
}: {
  gewaehlt: number;
  gesamt: number;
  onChange: (alle: boolean) => void;
  was?: [string, string, string];
}) {
  return (
    <label className="checkbox">
      <input
        type="checkbox"
        ref={(el) => {
          if (el) el.indeterminate = gewaehlt > 0 && gewaehlt < gesamt;
        }}
        checked={gesamt > 0 && gewaehlt === gesamt}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {gewaehlt === gesamt ? (gesamt === 1 ? `1 ${was[0]} gewählt` : `Alle ${gesamt} ${was[1]} gewählt`) : `${gewaehlt} von ${gesamt} ${was[2]} gewählt`}
      </span>
    </label>
  );
}

/** Kopfzeile der Liste; `wahl` lässt vorn Platz für die Kästchen */
export function LeistungsKopf({ wahl }: { wahl: boolean }) {
  return (
    <div className={wahl ? "table-row head service-cols service-pick" : "table-row head service-cols"}>
      {wahl && <div />}
      <div>Tag</div>
      <div>Kunde und Tätigkeit</div>
      <div className="num">Dauer</div>
      <div className="num">Satz</div>
      <div className="num">Betrag</div>
      <div />
    </div>
  );
}

/** Ein Zeiteintrag; auf einer Rechnung lässt er sich weder bearbeiten noch löschen, die Knöpfe fehlen dann. `wahl` zeigt vorn das Kästchen zum Abrechnen. */
export function LeistungsZeile({
  e,
  kunde,
  bearbeiten,
  loeschen,
  wahl,
}: {
  e: ServiceEntryRow;
  kunde: string;
  bearbeiten: () => void;
  loeschen: () => void;
  wahl?: { gewaehlt: boolean; onChange: () => void };
}) {
  // Einträge anlegen und ändern darf „vertrieb“ nicht, nur abrechnen (#607)
  const vertrieb = useVertrieb();
  return (
    <div className={wahl ? "table-row service-cols service-pick" : "table-row service-cols"}>
      {wahl && (
        <div>
          <input
            type="checkbox"
            className="row-check"
            checked={wahl.gewaehlt}
            onChange={wahl.onChange}
            aria-label={`Eintrag vom ${serviceEntryDay(e)} abrechnen`}
          />
        </div>
      )}
      <WorkDay entry={e} />
      <div style={{ minWidth: 0 }}>
        <div style={{ overflowWrap: "anywhere" }}>
          <span style={{ fontWeight: 500 }}>{kunde}</span>
          {e.description && <span className="muted"> · {e.description}</span>}
        </div>
        {serviceEntryNote(e) && (
          <div className="small muted" style={{ overflowWrap: "anywhere" }}>
            {serviceEntryNote(e)}
          </div>
        )}
        {/* Auf einer Rechnung fehlen Bearbeiten und Löschen; die Zeile sagt, wo es weitergeht (DESIGN.md › Gesperrte Knöpfe) */}
        {e.invoiceId && (
          <div className="small">
            <Link to="/rechnungen/$id" params={{ id: e.invoiceId }}>
              {e.invoiceNumber ? `Rechnung ${e.invoiceNumber}` : "Rechnungsentwurf"}
            </Link>
            <span className="muted">{e.invoiceNumber ? ": zum Ändern die Rechnung stornieren" : ": zum Ändern den Entwurf löschen"}</span>
          </div>
        )}
      </div>
      <div className="num">
        {formatDuration(e.minutes)} Std.
        {!e.nonBillable && e.billableMinutes !== null && (
          <div className="small muted">
            <abbr title="abrechenbar">abr.</abbr> {formatDuration(e.billableMinutes)}
          </div>
        )}
      </div>
      <div className="num">{e.hourlyRateCents === null ? <span className="muted">fehlt</span> : formatEuro(e.hourlyRateCents)}</div>
      <div className="num">{e.hourlyRateCents === null || e.nonBillable ? "" : formatEuro(billableAmount(e))}</div>
      <div className="actions" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
        {e.invoiceId === null && !vertrieb && (
          <>
            <button type="button" className="btn btn-sm" aria-label={`Eintrag vom ${serviceEntryDay(e)} bearbeiten`} onClick={bearbeiten}>
              Bearbeiten
            </button>
            <button type="button" className="btn btn-sm btn-danger" aria-label={`Eintrag vom ${serviceEntryDay(e)} löschen`} onClick={loeschen}>
              Löschen
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Summe der gezeigten Einträge: Dauer, davon abrechenbar und Betrag; Einträge ohne Stundensatz zählen beim Betrag nicht */
export function LeistungsSumme({ entries }: { entries: ServiceEntryRow[] }) {
  const totalMinutes = entries.reduce((sum, e) => sum + e.minutes, 0);
  const totalBillable = entries.reduce((sum, e) => sum + billableMinutes(e), 0);
  const totalCents = entries.reduce((sum, e) => sum + billableAmount(e), 0);
  const withoutRate = entries.filter((e) => e.hourlyRateCents === null && !e.nonBillable).length;
  return (
    <p className="muted small" style={{ margin: 0 }}>
      {entries.length} {entries.length === 1 ? "Eintrag" : "Einträge"}, {formatDuration(totalMinutes)} Std., davon abrechenbar {formatDuration(totalBillable)}{" "}
      Std. mit {formatEuro(totalCents)}
      {withoutRate > 0 && ` (${withoutRate} ohne Stundensatz nicht gerechnet)`}.
    </p>
  );
}
