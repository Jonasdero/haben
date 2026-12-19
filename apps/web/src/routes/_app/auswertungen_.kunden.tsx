import { tabTitel } from "../../lib/tab-titel.ts";
import { bwaZeitraumText, formatEuro, formatPercent } from "@haben/core";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod/mini";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { zeitraeume } from "../../components/Ledger.tsx";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { artZuCode, codeZuArt, ERSTES_JAHR, laufendesJahr, LETZTES_JAHR, naheJahre, tageZuArt, zeitraumSchritt } from "../../lib/jahre.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { siehtSeite } from "../../lib/rollen.ts";
import { getKundenBericht } from "../../server/functions/reports.ts";
import styles from "../../styles/auswertungen.css?url";

/*
 * Auswertungen › Kunden (#1384): Umsatz je Kunde mit Anteil und Vorjahr, Abhängigkeit von den größten Kunden und
 * Zahlungsdauer. Zeitraum (Jahr, Quartal, Monat) wie die Saldenliste, in der Adresse.
 */

export const Route = createFileRoute("/_app/auswertungen_/kunden")({
  validateSearch: z.object({
    jahr: z.optional(z.int().check(z.minimum(ERSTES_JAHR), z.maximum(LETZTES_JAHR))),
    zeitraum: z.optional(z.string().check(z.regex(/^(jahr|q[1-4]|m([1-9]|1[0-2]))$/))),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps, context }) =>
    getKundenBericht({
      data: {
        zeitraum: tageZuArt(deps.jahr ?? laufendesJahr(context.wirtschaftsjahrBeginn), deps.zeitraum ?? "jahr", { beginnMonat: context.wirtschaftsjahrBeginn }),
      },
    }),
  head: () => ({ meta: [{ title: tabTitel("Kunden") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: KundenPage,
});

function ZeitraumImKopf({ jahr, art, beginnMonat }: { jahr: number; art: string; beginnMonat: number }) {
  const navigate = useNavigate();
  const jetzt = { jahr, code: artZuCode(art) };
  const ziel = (schritt: 1 | -1) => {
    const s = zeitraumSchritt(jetzt, schritt, beginnMonat);
    return s ? { label: s.label, link: { to: "/auswertungen/kunden" as const, search: { jahr: s.ziel.jahr, zeitraum: codeZuArt(s.ziel.code) } } } : null;
  };
  return (
    <Zeitraumwahl label="Zeitraum wählen" zurueck={ziel(-1)} vor={ziel(1)}>
      <ZeitraumAuswahl
        label="Zeitraum"
        wert={art}
        optionen={zeitraeume(jahr, beginnMonat)}
        onWahl={(z) => void navigate({ to: "/auswertungen/kunden", search: { jahr, zeitraum: z } })}
      />
      <JahrAuswahl
        jahr={jahr}
        jahre={naheJahre(jahr, laufendesJahr(beginnMonat))}
        beginnMonat={beginnMonat}
        onWahl={(j) => void navigate({ to: "/auswertungen/kunden", search: { jahr: j, zeitraum: art } })}
      />
    </Zeitraumwahl>
  );
}

function Tage({ tage }: { tage: number }) {
  return <>{`${tage} ${Math.abs(tage) === 1 ? "Tag" : "Tage"}`}</>;
}

function KundenPage() {
  const bericht = Route.useLoaderData();
  const { user, wirtschaftsjahrBeginn } = Route.useRouteContext();
  const suche = Route.useSearch();
  const jahr = suche.jahr ?? laufendesJahr(wirtschaftsjahrBeginn);
  const art = suche.zeitraum ?? "jahr";
  const { abhaengigkeit } = bericht;
  const zeitraumText = bwaZeitraumText(bericht.zeitraum);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/auswertungen", user.role === "inhaber")}</div>
          <h1>Kunden {zeitraumText}</h1>
        </div>
        <div className="actions">
          <ZeitraumImKopf jahr={jahr} art={art} beginnMonat={wirtschaftsjahrBeginn} />
        </div>
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Netto aller festgeschriebenen Rechnungen nach Rechnungsdatum, Stornos und Korrekturen verrechnet. Die Zahlungsdauer rechnet aus den bezahlten Rechnungen
        des Zeitraums; Teilzahlungen zählen nach Betrag.
      </p>

      <section className="card" aria-labelledby="kunden-abhaengigkeit">
        <h2 id="kunden-abhaengigkeit">Abhängigkeit</h2>
        <p>
          Der größte Kunde bringt {formatPercent(abhaengigkeit.top1Bp)} des Umsatzes, die drei größten {formatPercent(abhaengigkeit.top3Bp)}, die fünf größten{" "}
          {formatPercent(abhaengigkeit.top5Bp)}. Gesamtumsatz {formatEuro(bericht.netto)} netto.
        </p>
      </section>

      <section className="card" aria-labelledby="kunden-rangliste">
        <h2 id="kunden-rangliste">Rangliste</h2>
        {bericht.zeilen.length === 0 ? (
          <p className="muted">Keine Rechnungen mit Kontakt in diesem Zeitraum.</p>
        ) : (
          <ScrollTable className="report-table">
            <thead>
              <tr>
                <th scope="col">Kunde</th>
                <th scope="col" className="amount">
                  Umsatz netto
                </th>
                <th scope="col" className="amount">
                  Anteil
                </th>
                <th scope="col" className="amount">
                  Vorjahreszeitraum
                </th>
                <th scope="col" className="amount">
                  Rechnungen
                </th>
                <th scope="col" className="amount">
                  Zahlung nach
                </th>
                <th scope="col" className="amount">
                  Über Fälligkeit
                </th>
                <th scope="col" className="amount">
                  Pünktlich
                </th>
                <th scope="col" className="amount">
                  Mahnungen
                </th>
                <th scope="col" className="amount">
                  Ausgebucht
                </th>
              </tr>
            </thead>
            <tbody>
              {bericht.zeilen.map((z) => (
                <tr key={z.contactId}>
                  <td>
                    {siehtSeite(user.role, `/kontakte/${z.contactId}`) ? (
                      <Link to="/kontakte/$id" params={{ id: z.contactId }}>
                        {z.name}
                      </Link>
                    ) : (
                      z.name
                    )}
                  </td>
                  <td className="amount">{formatEuro(z.netto)}</td>
                  <td className="amount">{formatPercent(z.anteilBp)}</td>
                  <td className="amount">{formatEuro(z.vorjahrNetto)}</td>
                  <td className="amount">{z.anzahlRechnungen}</td>
                  <td className="amount">{z.dauer ? <Tage tage={z.dauer.durchschnittBisZahlung} /> : "–"}</td>
                  <td className="amount">{z.dauer ? <Tage tage={z.dauer.durchschnittUeberFaelligkeit} /> : "–"}</td>
                  <td className="amount">{z.dauer ? formatPercent(z.dauer.puenktlichBp) : "–"}</td>
                  <td className="amount">{z.mahnungen}</td>
                  <td className="amount">{z.ausgebucht.anzahl > 0 ? `${z.ausgebucht.anzahl} · ${formatEuro(z.ausgebucht.betrag)}` : "–"}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        )}
        {bericht.ohneKontakt.anzahlRechnungen > 0 && (
          <p className="small muted">
            Ohne Kontakt, nicht in der Rangliste: {bericht.ohneKontakt.anzahlRechnungen}{" "}
            {bericht.ohneKontakt.anzahlRechnungen === 1 ? "Rechnung" : "Rechnungen"} über {formatEuro(bericht.ohneKontakt.netto)} netto.
          </p>
        )}
      </section>
    </>
  );
}
