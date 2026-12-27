import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { formatDate } from "../lib/format.ts";
import type { DauerbelegPreis } from "../server/modules/bank/index.ts";

/**
 * Anders abgebucht als im Dauerbeleg (#4053): nennt beide Beträge und führt zum angelegten Beleg oder mit dem neuen Betrag
 * zum Dauerbeleg. Beides öffnet nur die Seite, geändert und gebucht wird dort. Kommen mehrere Dauerbelege in Frage, stehen
 * alle da; Haben wählt keinen aus. Bleibt nur ein Knopf, steht er rechts neben dem Text (DESIGN.md, „Hinweis mit Aktion“).
 */
export function DauerbelegPreisHinweis({ preise }: { preise: readonly DauerbelegPreis[] }) {
  const [erster] = preise;
  if (!erster) return null;
  // Trägt der Dauerbeleg den Betrag schon, weicht nur noch der Beleg ab
  const bereich = `Anderer Betrag als im ${erster.dauerbelegAngepasst ? "Beleg" : "Dauerbeleg"}`;
  const rechnung = <div className="small">Zum neuen Preis gehört in der Regel eine neue Rechnung.</div>;
  if (preise.length === 1 && !erster.uebernehmbar) {
    return (
      <section aria-label={bereich} className="banner banner-info banner-aktion">
        <div className="stack" style={{ gap: 8, overflowWrap: "anywhere" }}>
          <PreisText preis={erster} />
          {rechnung}
        </div>
        <BelegLink preis={erster} className="btn btn-sm" />
      </section>
    );
  }
  return (
    <section aria-label={bereich} className="banner banner-info" style={{ display: "grid", gap: 12 }}>
      {preise.length > 1 && <div>Mehrere Dauerbelege dieses Lieferanten kommen in Frage. Prüfe, welcher gemeint ist.</div>}
      {preise.map((p) => (
        <div key={p.belegId} className="stack" style={{ gap: 8, overflowWrap: "anywhere" }}>
          <PreisText preis={p} />
          <div className="actions">
            <BelegLink preis={p} className="btn" />
            {p.uebernehmbar && (
              <Link
                to="/dauerbelege/$id"
                params={{ id: p.dauerbelegId }}
                search={{ betrag: p.neu }}
                className="btn"
                aria-label={`Ab jetzt ${formatEuro(p.neu)}: ${p.name}`}
              >
                Ab jetzt {formatEuro(p.neu)}
              </Link>
            )}
          </div>
        </div>
      ))}
      {rechnung}
    </section>
  );
}

function PreisText({ preis: p }: { preis: DauerbelegPreis }) {
  return (
    <div>
      <strong>
        Dauerbeleg {p.name}: {formatEuro(p.neu)} statt {formatEuro(p.bisher)}
      </strong>
      <div className="small">
        Beleg vom {formatDate(p.termin)}, noch nicht gebucht.
        {p.dauerbelegAngepasst && " Der Dauerbeleg trägt den neuen Betrag schon, dieser Beleg noch nicht."}
      </div>
    </div>
  );
}

function BelegLink({ preis: p, className }: { preis: DauerbelegPreis; className: string }) {
  return (
    <Link to="/belege/$id" params={{ id: p.belegId }} className={className} aria-label={`Beleg prüfen: ${p.name}`}>
      Beleg prüfen
    </Link>
  );
}
