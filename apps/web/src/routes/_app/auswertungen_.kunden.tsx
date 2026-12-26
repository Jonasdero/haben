import { tabTitel } from "../../lib/tab-titel.ts";
import { bwaZeitraumText, formatEuro, formatPercent, KUNDEN_STATUS, KUNDEN_STATUS_LABEL, type WirtschaftsjahrEinstellung } from "@haben/core";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Field } from "../../components/Field.tsx";
import { FreierZeitraum } from "../../components/FreierZeitraum.tsx";
import { KundenRangliste, ZahlLink } from "../../components/KundenRangliste.tsx";
import { KundenRechnungen } from "../../components/KundenRechnungen.tsx";
import { zeitraeume } from "../../components/Ledger.tsx";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "../../components/ListenFilter.tsx";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { bwaJahr } from "../../lib/bwa-auswahl.ts";
import { artZuCode, codeZuArt, HOECHSTENS_JAHRE, laufendesJahr, naheJahre, zeitraumSchritt } from "../../lib/jahre.ts";
import { gezeigteKunden, kundenExportAdresse, kundenSuche, kundenWahl, OHNE_KONTAKT, type KundenSuche, type KundenWahl } from "../../lib/kunden-auswahl.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { getKundenBericht, getKundenRechnungen } from "../../server/functions/reports.ts";
import type { KundenBericht, KundenZeile } from "../../server/modules/auswertungen/index.ts";
import styles from "../../styles/auswertungen.css?url";

/*
 * Auswertungen › Kunden (#1384, #3181): Umsatz je Kunde mit Anteil, Vorjahr und Status, Abhängigkeit von den größten Kunden
 * und Zahlungsdauer. Zeitraum (Jahr, Quartal, Monat, von–bis), Schwelle, Filter, Sortierung und die aufgeklappte Zahl stehen
 * in der Adresse (lib/kunden-auswahl.ts, auch für den Export).
 */

export const Route = createFileRoute("/_app/auswertungen_/kunden")({
  validateSearch: kundenSuche,
  // Filter und Sortierung ändern nur die Anzeige: kein neuer Aufruf
  loaderDeps: ({ search: { status: _status, suche: _suche, sort: _sort, dir: _dir, ...deps } }) => deps,
  loader: async ({ deps, context }) => {
    const { zeitraum, schwelle } = kundenWahl(deps, context.wirtschaftsjahrBeginn);
    const [bericht, rechnungen] = await Promise.all([
      getKundenBericht({ data: { zeitraum, schwelle } }),
      deps.kunde && deps.zahl ? getKundenRechnungen({ data: { zeitraum, kunde: deps.kunde, zahl: deps.zahl } }) : null,
    ]);
    return { bericht, rechnungen };
  },
  head: () => ({ meta: [{ title: tabTitel("Kunden") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: KundenPage,
});

const SCHWELLEN = [1, 2, 3, 4, 6, 9, 12, 18, 24];

type Neu = (s: Partial<KundenSuche>) => void;

function ZeitraumImKopf({ wahl: { jahr, art, zeitraum }, wj, suche, neu }: { wahl: KundenWahl; wj: WirtschaftsjahrEinstellung; suche: KundenSuche; neu: Neu }) {
  const frei = art === "frei";
  const ziel = (schritt: 1 | -1) => {
    const s = frei ? null : zeitraumSchritt({ jahr, code: artZuCode(art) }, schritt, wj);
    const search = s && { ...suche, jahr: s.ziel.jahr, zeitraum: codeZuArt(s.ziel.code), kunde: undefined, zahl: undefined };
    return s && search ? { label: s.label, link: { to: "/auswertungen/kunden" as const, search } } : null;
  };
  return (
    <Zeitraumwahl label="Zeitraum wählen" zurueck={ziel(-1)} vor={ziel(1)}>
      <ZeitraumAuswahl
        label="Zeitraum"
        wert={art}
        optionen={[...zeitraeume(jahr, wj.beginnMonat), { value: "frei", label: "Von–bis" }]}
        onWahl={(wert) => neu({ jahr, zeitraum: wert, von: wert === "frei" ? zeitraum.von : undefined, bis: wert === "frei" ? zeitraum.bis : undefined })}
      />
      <JahrAuswahl jahr={jahr} jahre={naheJahre(jahr, laufendesJahr(wj.beginnMonat))} wj={wj} disabled={frei} onWahl={(j) => neu({ jahr: j, zeitraum: art })} />
    </Zeitraumwahl>
  );
}

/** Steht im Kopf statt in der Filterleiste: Sie filtert nicht, sondern ändert, wer als eingeschlafen gilt */
function SchwelleAuswahl({ schwelle, neu }: { schwelle: number; neu: Neu }) {
  const werte = SCHWELLEN.includes(schwelle) ? SCHWELLEN : [...SCHWELLEN, schwelle].sort((a, b) => a - b);
  return (
    <Field label="Eingeschlafen nach" hideLabel className="kopf-auswahl">
      {(control) => (
        <select {...control} value={schwelle} onChange={(e) => neu({ schwelle: Number(e.target.value) })}>
          {werte.map((n) => (
            <option key={n} value={n}>
              Eingeschlafen nach {n} {n === 1 ? "Monat" : "Monaten"}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function StatusFilter({ suche }: { suche: KundenSuche }) {
  return (
    <nav aria-label="Status" className="chip-row">
      {[undefined, ...KUNDEN_STATUS].map((status) => (
        <Link
          key={status ?? "alle"}
          from="/auswertungen/kunden"
          to="/auswertungen/kunden"
          activeOptions={{ explicitUndefined: true }}
          search={(prev) => ({ ...prev, status })}
          resetScroll={false}
          className={suche.status === status ? "chip active" : "chip"}
          aria-current={suche.status === status ? "page" : undefined}
        >
          {status ? KUNDEN_STATUS_LABEL[status] : "Alle"}
        </Link>
      ))}
    </nav>
  );
}

interface RanglisteProps {
  bericht: KundenBericht;
  gezeigt: KundenZeile[];
  suche: KundenSuche;
  rolle: string;
  /** Leert das Suchfeld, auch noch nicht übernommenen Text */
  onZuruecksetzen: () => void;
}

function Rangliste({ bericht: { zeilen, netto, ohneKontakt }, gezeigt, suche, rolle, onZuruecksetzen }: RanglisteProps) {
  return (
    <section className="card" aria-labelledby="kunden-rangliste">
      <h2 id="kunden-rangliste">Rangliste</h2>
      {zeilen.length === 0 ? (
        <p className="muted">Keine Rechnungen mit Kontakt in diesem Zeitraum.</p>
      ) : gezeigt.length === 0 ? (
        <p className="muted">
          Kein Kunde passt zu den Filtern.{" "}
          <Link
            from="/auswertungen/kunden"
            to="/auswertungen/kunden"
            search={(prev) => ({ ...prev, status: undefined, suche: undefined })}
            onClick={(event) => {
              if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onZuruecksetzen();
            }}
          >
            Filter zurücksetzen
          </Link>
        </p>
      ) : (
        <KundenRangliste zeilen={gezeigt} suche={suche} rolle={rolle} />
      )}
      {gezeigt.length > 0 && gezeigt.length < zeilen.length && (
        <p className="small muted">
          Gezeigte Kunden: {formatEuro(gezeigt.reduce((s, z) => s + z.netto, 0))} von {formatEuro(netto)} Gesamtumsatz netto.
        </p>
      )}
      {ohneKontakt.anzahlRechnungen > 0 && (
        <p className="small muted">
          Ohne Kontakt, nicht in der Rangliste:{" "}
          <ZahlLink kunde={OHNE_KONTAKT} zahl="umsatz" suche={suche} leer={false}>
            {ohneKontakt.anzahlRechnungen} {ohneKontakt.anzahlRechnungen === 1 ? "Rechnung" : "Rechnungen"} über {formatEuro(ohneKontakt.netto)} netto
          </ZahlLink>
          .
        </p>
      )}
    </section>
  );
}

function KundenPage() {
  const { bericht, rechnungen } = Route.useLoaderData();
  const { user, wirtschaftsjahrBeginn, wirtschaftsjahr } = Route.useRouteContext();
  const suche = Route.useSearch();
  const navigate = Route.useNavigate();
  const wahl = kundenWahl(suche, wirtschaftsjahrBeginn);
  // Die aufgeklappte Zahl gehört zum alten Zeitraum
  const neu: Neu = (s) => void navigate({ search: (prev) => ({ ...prev, kunde: undefined, zahl: undefined, ...s }) });
  const [query, setQuery] = useTextInAdresse(
    suche.suche,
    (text) => void navigate({ search: (prev) => ({ ...prev, suche: text }), replace: true, resetScroll: false }),
    "suche",
    100,
  );
  const filter = { ...suche, suche: query || undefined };
  const gezeigt = gezeigteKunden(bericht.zeilen, filter);
  const { abhaengigkeit } = bericht;
  const zeitraumText = bwaZeitraumText(bericht.zeitraum);
  // Blendet der Filter den Kunden aus, gehen seine Rechnungen mit: Der Link, der sie schließt, steht in seiner Zeile
  const offen = suche.kunde === OHNE_KONTAKT ? { name: null } : gezeigt.find((z) => z.contactId === suche.kunde);
  const zaehler = zaehlerText(gezeigt.length, bericht.zeilen.length, ["Kunde", "Kunden", "Kunden"]);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/auswertungen", user.role === "inhaber")}</div>
          <h1>Kunden {zeitraumText}</h1>
        </div>
        <div className="actions">
          <ZeitraumImKopf wahl={wahl} wj={wirtschaftsjahr} suche={suche} neu={neu} />
          <SchwelleAuswahl schwelle={wahl.schwelle} neu={neu} />
          <a className="btn" href={kundenExportAdresse(wahl, filter)} download>
            CSV
          </a>
        </div>
      </div>
      {wahl.art === "frei" && (
        <FreierZeitraum
          zeitraum={wahl.zeitraum}
          hoechstensJahre={HOECHSTENS_JAHRE}
          folgtAdresse
          onChange={(z) => neu({ ...z, zeitraum: "frei", jahr: bwaJahr(z.bis, wirtschaftsjahrBeginn) })}
        />
      )}
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Netto aller festgeschriebenen Rechnungen nach Rechnungsdatum, Stornos und Korrekturen verrechnet. Die Zahlungsdauer rechnet aus den bezahlten Rechnungen
        des Zeitraums; Teilzahlungen zählen nach Betrag.
      </p>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Neu ist, wer im Zeitraum die erste Rechnung bekam. Wiederkehrend ist, wer regelmäßig Rechnungen bekommt (in mindestens drei Monaten eines Jahres),
        eingeschlafen, wer sie regelmäßig bekam und seit mehr als {bericht.schwelle} {bericht.schwelle === 1 ? "Monat" : "Monaten"} keine mehr. Aktiv sind alle
        übrigen.
      </p>

      <section className="card" aria-labelledby="kunden-abhaengigkeit">
        <h2 id="kunden-abhaengigkeit">Abhängigkeit</h2>
        <p>
          Der größte Kunde bringt {formatPercent(abhaengigkeit.top1Bp)} des Umsatzes, die drei größten {formatPercent(abhaengigkeit.top3Bp)}, die fünf größten{" "}
          {formatPercent(abhaengigkeit.top5Bp)}. Gesamtumsatz {formatEuro(bericht.netto)} netto.
        </p>
      </section>

      {bericht.zeilen.length > 0 && (
        <FilterLeiste label="Kunden filtern" zaehler={suche.sort ? zaehler : `${zaehler}, nach Umsatz absteigend`}>
          <FilterSuche label="Kunden durchsuchen" placeholder="Suchen: Name" value={query} onChange={setQuery} maxLength={100} />
          <StatusFilter suche={suche} />
        </FilterLeiste>
      )}
      <Rangliste bericht={bericht} gezeigt={gezeigt} suche={suche} rolle={user.role} onZuruecksetzen={() => setQuery("")} />
      {rechnungen && offen && suche.zahl && (
        <KundenRechnungen
          kunde={offen.name}
          zahl={suche.zahl}
          zeitraumText={bwaZeitraumText(suche.zahl === "vorjahr" ? bericht.vorjahr : bericht.zeitraum)}
          rechnungen={rechnungen}
        />
      )}
    </>
  );
}
