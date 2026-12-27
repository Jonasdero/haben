import { billableMinutes, billingPreview, formatDuration, formatEuro, germanDay } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { errorMessage, formatDate } from "../lib/format.ts";
import { billManyEntries, type getServiceEntries } from "../server/functions/leistungen.ts";
import type { ServiceEntryRow } from "./ServiceEntryForm.tsx";
import { ServiceBillingForm } from "./ServiceBillingForm.tsx";
import { AlleWaehlen, type ServiceEntrySearch, type useAbrechnenAuswahl } from "./ServiceEntryList.tsx";

type Customers = Awaited<ReturnType<typeof getServiceEntries>>["customers"];
type Result = Awaited<ReturnType<typeof billManyEntries>>[number];

/** Erster und letzter Tag des Monats vor `today` (JJJJ-MM-TT) */
export function vormonat(today: string): { von: string; bis: string } {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const tag = (d: Date) => d.toISOString().slice(0, 10);
  return { von: tag(new Date(Date.UTC(y, m - 2, 1))), bis: tag(new Date(Date.UTC(y, m - 1, 0))) };
}

/** Abrechnen: ohne Kunden im Filter die Übersicht aller Kunden (#2552), mit Kunde die angehakten Einträge (#1933) */
export function Abrechnen({
  auswahl,
  search,
  entries,
  customers,
  articles,
  filter,
  schliessen,
}: {
  articles: Awaited<ReturnType<typeof getServiceEntries>>["articles"];
  auswahl: ReturnType<typeof useAbrechnenAuswahl>;
  search: ServiceEntrySearch;
  entries: ServiceEntryRow[];
  customers: Customers;
  filter: (patch: Partial<ServiceEntrySearch>) => void;
  schliessen: () => void;
}) {
  if (search.kunde) {
    const { kunde, kandidaten, gewaehlt } = auswahl;
    return (
      <ServiceBillingForm
        customer={kunde ?? null}
        candidates={kandidaten.length}
        entryIds={gewaehlt.map((e) => e.id)}
        articles={articles}
        onClose={schliessen}
      />
    );
  }
  // Nur offene, abrechenbare: Die Adresse verliert „stand=offen“ etwa, wenn die Schnellsuche auf die Seite führt
  const offen = entries.filter((e) => !e.nonBillable && e.invoiceId === null);
  return <ServiceBillingOverview entries={offen} customers={customers} search={search} filter={filter} onClose={schliessen} />;
}

/**
 * Abrechnen ohne gewählten Kunden (#2552): je Kunde mit offenen, abrechenbaren Einträgen im Filter eine Zeile mit Anzahl,
 * Stunden und Netto, wie Abrechnen je Kunde sie anlegen würde. Die angehakten werden je ein Entwurf. `entries` sind die
 * offenen, abrechenbaren der Liste darunter, also genau das, was Abrechnen je Kunde zur Wahl stellt.
 */
function ServiceBillingOverview({
  entries,
  customers,
  search,
  filter,
  onClose,
}: {
  entries: ServiceEntryRow[];
  customers: Customers;
  search: ServiceEntrySearch;
  filter: (patch: Partial<ServiceEntrySearch>) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const bill = useServerFn(billManyEntries);
  const [abgewaehlt, setAbgewaehlt] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const names = new Map(customers.map((c) => [c.id, c.name]));

  const zeilen = customers.flatMap((c) => {
    const eigene = entries.filter((e) => e.contactId === c.id);
    return eigene.length === 0
      ? []
      : [
          {
            id: c.id,
            name: c.name,
            inactive: c.inactive,
            entryIds: eigene.map((e) => e.id),
            minutes: eigene.reduce((sum, e) => sum + billableMinutes(e), 0),
            preview: billingPreview(eigene),
          },
        ];
  });
  const waehlbar = zeilen.filter((z) => !z.inactive);
  const gewaehlt = waehlbar.filter((z) => !abgewaehlt.has(z.id));

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (gewaehlt.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      setResults(await bill({ data: { kunden: gewaehlt.map((z) => ({ contactId: z.id, entryIds: z.entryIds })) } }));
      setAbgewaehlt(new Set());
      await router.invalidate();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const umschalten = (id: string) => setAbgewaehlt((prev) => (prev.has(id) ? new Set([...prev].filter((x) => x !== id)) : new Set(prev).add(id)));
  const vm = vormonat(germanDay(new Date()));
  const istVormonat = search.von === vm.von && search.bis === vm.bis;
  return (
    <form className="card stack" aria-label="Leistungen abrechnen" onSubmit={onSubmit} noValidate>
      <h2 style={{ margin: 0 }}>Leistungen abrechnen</h2>
      <p className="muted small" style={{ margin: 0, maxWidth: 680 }}>
        Je angehaktem Kunden wird aus seinen offenen, abrechenbaren Einträgen im Filter unten ein Rechnungsentwurf, wie beim Abrechnen eines einzelnen Kunden.
        Einzelne Einträge wählst du, wenn du unten den Kunden wählst. Gebucht wird erst, wenn du eine Rechnung festschreibst.
      </p>
      <div className="actions" style={{ alignItems: "center" }}>
        <span>
          Zeitraum:{" "}
          {search.von || search.bis ? `${search.von ? formatDate(search.von) : "…"} bis ${search.bis ? formatDate(search.bis) : "…"}` : "alle offenen Einträge"}
        </span>
        {!istVormonat && (
          <button type="button" className="btn btn-sm" onClick={() => filter(vm)}>
            Vormonat
          </button>
        )}
      </div>
      {results.length > 0 && (
        <section className="stack" style={{ gap: 4 }} aria-label="Ergebnis" aria-live="polite">
          <strong>
            {results.filter((r) => "invoiceId" in r).length} von {results.length} Entwürfen angelegt
          </strong>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {results.map((r) => (
              <li key={r.contactId}>
                {names.get(r.contactId) ?? "Kunde"}:{" "}
                {"invoiceId" in r ? (
                  <Link to="/rechnungen/$id" params={{ id: r.invoiceId }}>
                    Rechnungsentwurf öffnen
                  </Link>
                ) : (
                  <span className="field-error">nicht angelegt. {r.error}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {zeilen.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Für diesen Filter gibt es keine offenen, abrechenbaren Einträge.
        </p>
      ) : (
        <>
          <AlleWaehlen
            gewaehlt={gewaehlt.length}
            gesamt={waehlbar.length}
            onChange={(alle) => setAbgewaehlt(alle ? new Set() : new Set(waehlbar.map((z) => z.id)))}
            was={["Kunde", "Kunden", "Kunden"]}
          />
          <div className="table">
            <div className="table-row head billing-overview-cols">
              <div />
              <div>Kunde</div>
              <div className="num">Einträge</div>
              <div className="num">Stunden</div>
              <div className="num">Netto</div>
            </div>
            {zeilen.map((z) => (
              <div key={z.id} className="table-row billing-overview-cols">
                <div>
                  {!z.inactive && (
                    <input
                      type="checkbox"
                      className="row-check"
                      checked={!abgewaehlt.has(z.id)}
                      onChange={() => umschalten(z.id)}
                      aria-label={`${z.name} abrechnen`}
                    />
                  )}
                </div>
                <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                  <span style={{ fontWeight: 500 }}>{z.name}</span>
                  {z.inactive && <div className="small muted">Archiviert oder kein Kunde mehr: lässt sich nicht abrechnen.</div>}
                  {!z.inactive && z.preview.withoutRate > 0 && (
                    <div className="small muted">
                      Bei {z.preview.withoutRate} {z.preview.withoutRate === 1 ? "Eintrag fehlt" : "Einträgen fehlt"} der Stundensatz
                    </div>
                  )}
                </div>
                <div className="num">
                  {z.entryIds.length} {z.entryIds.length === 1 ? "Eintrag" : "Einträge"}
                </div>
                <div className="num">{formatDuration(z.minutes)} Std.</div>
                <div className="num">{formatEuro(z.preview.net)}</div>
              </div>
            ))}
          </div>
        </>
      )}
      {error && (
        <div className="banner banner-danger" role="alert">
          {error}
        </div>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>
          Abbrechen
        </button>
        {/* Gesperrt, solange nichts angehakt ist (der Zähler darüber sagt es) oder der Lauf läuft */}
        <button type="submit" className="btn btn-primary" disabled={busy || gewaehlt.length === 0}>
          Entwürfe anlegen
        </button>
      </div>
    </form>
  );
}
