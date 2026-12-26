import {
  HORIZONTE,
  LIQUIDITAET_QUELLEN,
  MONTHS,
  SICHERHEITEN,
  formatEuro,
  formatPercent,
  quellePfad,
  unterschreitung,
  wirkung,
  type LiquiditaetsPosten,
  type Vorschau,
  type ZeitraumStand,
  kalenderjahr,
} from "@haben/core";
import { Link, linkOptions } from "@tanstack/react-router";
import { formatDate } from "../lib/format.ts";
import { darf, siehtSeite } from "../lib/rollen.ts";
import { Icon } from "./Icon.tsx";
import { ScrollTable } from "./ScrollTable.tsx";
import { Status, Trait } from "./Status.tsx";

/*
 * Tabelle der Liquiditätsvorschau (#1381): je Woche bzw. Monat Anfang, Eingänge, Ausgänge, Ende und tiefster Stand; der
 * Zeitraum mit dem Tiefpunkt ist hervorgehoben, der erste unter dem Mindestbestand trägt einen Status. Ein Zeitraum klappt
 * seine Posten auf, mit Sicherheit und Link zur Quelle. Die Tabelle trägt alles, was die Kurve zeigt, damit die Seite ohne
 * Diagramm bedienbar ist. Am Handy stehen die Beträge unter ihrem Namen (data-label) statt in Spalten (liquiditaet.css).
 */

const kurz = (datum: string) => formatDate(datum).slice(0, 6);

/** „12 Tage später“, „3 Tage früher“ */
export function zahlungsverhaltenText(tage: number): string {
  const n = Math.abs(tage);
  return `${n} ${n === 1 ? "Tag" : "Tage"} ${tage > 0 ? "später" : "früher"}`;
}

/** „20.11.–22.11.“ je Woche, „Dezember 2026“ für einen ganzen Monat, angeschnitten „20.11.–30.11.2026“ */
export function zeitraumText({ von, bis }: Pick<ZeitraumStand, "von" | "bis">, raster: "woche" | "monat"): string {
  const monatsende = new Date(Date.UTC(kalenderjahr(bis), Number(bis.slice(5, 7)), 0)).getUTCDate() === Number(bis.slice(8));
  if (raster === "monat" && von.endsWith("-01") && monatsende) return `${MONTHS[Number(von.slice(5, 7)) - 1]} ${kalenderjahr(von)}`;
  return raster === "woche" ? `${kurz(von)}–${kurz(bis)}` : `${kurz(von)}–${formatDate(bis)}`;
}

/** Betrag, negativ in der Farbe für Gefahr */
function Betrag({ cent }: { cent: number }) {
  return <span className={cent < 0 ? "betrag-negativ" : undefined}>{formatEuro(cent)}</span>;
}

/** Ziel des Links zur Quelle, dieselben Seiten wie `quellePfad` (MCP-Werkzeug), aber mit den Routen typgeprüft */
function quelleZiel({ art, id }: LiquiditaetsPosten["quelle"]) {
  // Eine leere ID bei Lohn, Lohnsteuer und Sozialversicherung: das, was aus früheren Zeiträumen offen ist
  const monat = id ? { jahr: kalenderjahr(id), monat: Number(id.slice(5, 7)) } : undefined;
  switch (art) {
    case "rechnung":
      return linkOptions({ to: "/rechnungen/$id", params: { id } });
    case "beleg":
      return linkOptions({ to: "/belege/$id", params: { id } });
    case "dauerbeleg":
      return linkOptions({ to: "/dauerbelege/$id", params: { id } });
    case "wiederkehrend":
      return linkOptions({ to: "/rechnungen/wiederkehrend/$id", params: { id } });
    case "voranmeldung":
    case "umsatzsteuer":
      return linkOptions({ to: "/umsatzsteuer/$zeitraum", params: { zeitraum: id } });
    case "sondervorauszahlung":
      return linkOptions({ to: "/umsatzsteuer" });
    case "lohn":
      return linkOptions({ to: "/lohn", search: monat });
    case "lohnsteuer":
      return id ? linkOptions({ to: "/lohn/anmeldung/$zeitraum", params: { zeitraum: id } }) : linkOptions({ to: "/lohn/anmeldung" });
    case "sozialversicherung":
      return linkOptions({ to: "/sv-meldeportal", search: monat });
    case "abschlag":
      return linkOptions({ to: "/angebote/$id", params: { id } });
    case "nachzahlung": {
      // „ust-2025“: die Jahreserklärung; „kst-2025“, „gewst-2025“: der Abschluss mit der Steuerberechnung
      const jahr = id.slice(id.indexOf("-") + 1);
      return id.startsWith("ust-")
        ? linkOptions({ to: "/jahreserklaerung/$jahr", params: { jahr } })
        : linkOptions({ to: "/abschluss/$jahr", params: { jahr } });
    }
    case "darlehen":
      return linkOptions({ to: "/darlehen" });
    case "vorauszahlung":
      return linkOptions({ to: "/bank", search: { umsatz: id, konto: "alle", filter: "alle" } });
    case "planposten":
      // Dieselbe Seite mit derselben Ansicht, dazu der Dialog
      return linkOptions({ from: "/auswertungen/liquiditaet", to: ".", search: (s) => ({ ...s, planposten: id }), replace: true, resetScroll: false });
  }
}

/** Link auf die Quelle eines Postens; was die Rolle nicht öffnen kann, steht als Text */
function QuelleLink({ posten, rolle }: { posten: LiquiditaetsPosten; rolle: string }) {
  // Einen Planposten öffnet nur, wer ihn ändern darf: Mehr als hier steht dort nicht
  if (posten.quelle.art === "planposten" ? !darf(rolle, "inhaber") : !siehtSeite(rolle, quellePfad(posten.quelle))) return posten.text;
  return <Link {...quelleZiel(posten.quelle)}>{posten.text}</Link>;
}

function PostenListe({ zeitraum, raster, rolle }: { zeitraum: ZeitraumStand; raster: "woche" | "monat"; rolle: string }) {
  return (
    <ScrollTable className="report-table liq-posten">
      <caption className="visually-hidden">Posten {zeitraumText(zeitraum, raster)}</caption>
      <thead>
        <tr>
          <th scope="col">Datum</th>
          <th scope="col">Posten</th>
          <th scope="col">Sicherheit</th>
          <th scope="col" className="num">
            Betrag
          </th>
        </tr>
      </thead>
      <tbody>
        {zeitraum.posten.map((p, i) => (
          <tr key={`${p.quelle.art}-${p.quelle.id}-${p.datum}-${i}`}>
            <td>{formatDate(p.datum)}</td>
            <td>
              <span className="small muted">{LIQUIDITAET_QUELLEN[p.quelle.art]}</span> <QuelleLink posten={p} rolle={rolle} />
            </td>
            <td>
              <Trait>{SICHERHEITEN[p.sicherheit]}</Trait>
              {p.privat && (
                <>
                  {" "}
                  <Trait>privat</Trait>
                </>
              )}
              {p.zahlungsverhalten && (
                <>
                  {" "}
                  <span className="small muted">
                    fällig {formatDate(p.zahlungsverhalten.faellig)}, Kunde zahlt im Schnitt {zahlungsverhaltenText(p.zahlungsverhalten.tage)}
                  </span>
                </>
              )}
              {p.skonto && (
                <>
                  {" "}
                  <span className="small muted">
                    fällig {formatDate(p.skonto.faellig)}, {formatPercent(p.skonto.prozent)} Skonto ({formatEuro(-p.skonto.abzug)})
                  </span>
                </>
              )}
              {p.ueberfaellig && (
                <>
                  {" "}
                  {/* Termin vor heute, noch nicht gezahlt: dringend wie eine überschrittene Frist (DESIGN.md › Status) */}
                  <Status tone="warn" emphasis="urgent" inline detail={p.faellig ? `fällig ${formatDate(p.faellig)}` : undefined}>
                    Überfällig
                  </Status>
                </>
              )}
            </td>
            <td className="num liq-betrag">
              <Betrag cent={wirkung(p)} />
            </td>
          </tr>
        ))}
      </tbody>
    </ScrollTable>
  );
}

/** Stand ohne Szenario unter dem mit Szenario (#2539), nur wo beide sich unterscheiden */
function OhneSzenario({ cent, mit }: { cent: number | undefined; mit: number }) {
  if (cent === undefined || cent === mit) return null;
  return <div className="small muted">ohne Szenario {formatEuro(cent)}</div>;
}

interface ZeitraumProps {
  z: ZeitraumStand;
  /** Stand am Ende des Zeitraums ohne Szenario; undefined ohne Szenario */
  endeOhne: number | undefined;
  raster: "woche" | "monat";
  offen: boolean;
  tiefpunkt: boolean;
  /** Tag, an dem der Stand zum ersten Mal unter dem Mindestbestand liegt; undefined in allen anderen Zeiträumen */
  unterMindestbestand: string | undefined;
}

function ZeitraumZeile({ z, endeOhne, raster, offen, tiefpunkt, unterMindestbestand }: ZeitraumProps) {
  const text = zeitraumText(z, raster);
  return (
    <tr className={[tiefpunkt && "liq-tief", z.posten.length === 0 && "liq-ohne-posten"].filter(Boolean).join(" ") || undefined}>
      <th scope="row">
        {z.posten.length > 0 ? (
          <Link
            from="/auswertungen/liquiditaet"
            search={(s) => ({ ...s, zeitraum: offen ? undefined : z.von })}
            hash={offen ? undefined : `posten-${z.von}`}
            aria-expanded={offen}
            className="liq-umschalter"
          >
            <Icon name={offen ? "chevron-down" : "chevron-right"} size={16} />
            {text}
            <span className="small muted">{z.posten.length} Posten</span>
          </Link>
        ) : (
          <span className="liq-ohne">{text}</span>
        )}
        {unterMindestbestand && (
          <div className="liq-unter">
            <Status tone="warn" emphasis="notice" inline detail={`erstmals am ${kurz(unterMindestbestand)}`}>
              Unter Mindestbestand
            </Status>
          </div>
        )}
      </th>
      <td className="num" data-label="Anfang">
        <Betrag cent={z.anfang} />
      </td>
      <td className="num" data-label="Eingänge">
        {z.eingaenge === 0 ? "–" : formatEuro(z.eingaenge)}
      </td>
      <td className="num" data-label="Ausgänge">
        {z.ausgaenge === 0 ? "–" : formatEuro(-z.ausgaenge)}
      </td>
      <td className="num" data-label="Ende">
        <Betrag cent={z.ende} />
        <OhneSzenario cent={endeOhne} mit={z.ende} />
      </td>
      <td className="num" data-label="Tiefster Stand">
        {tiefpunkt && <Trait>Tiefpunkt</Trait>} <Betrag cent={z.tiefpunkt.stand} />
        <div className="small muted">am {kurz(z.tiefpunkt.datum)}</div>
      </td>
    </tr>
  );
}

/** Verlauf je Woche bzw. Monat; `offen` ist der Beginn des aufgeklappten Zeitraums, `ohneSzenario` die Vorschau zum Vergleich */
export function LiquiditaetVerlauf({
  vorschau,
  ohneSzenario,
  offen,
  rolle,
  mindestbestand = null,
}: {
  vorschau: Vorschau;
  ohneSzenario?: Vorschau | undefined;
  offen: string | undefined;
  rolle: string;
  /** null: nichts markieren */
  mindestbestand?: number | null | undefined;
}) {
  const raster = HORIZONTE[vorschau.horizont].raster;
  const tief = vorschau.zeitraeume.find((z) => z.von <= vorschau.tiefpunkt.datum && vorschau.tiefpunkt.datum <= z.bis);
  const darunter = mindestbestand === null ? undefined : unterschreitung(vorschau, mindestbestand)?.datum;
  return (
    <ScrollTable className="report-table liq-table">
      <caption className="visually-hidden">Liquiditätsvorschau {HORIZONTE[vorschau.horizont].label}</caption>
      <thead>
        <tr>
          <th scope="col">{raster === "woche" ? "Woche" : "Monat"}</th>
          <th scope="col" className="num">
            Anfang
          </th>
          <th scope="col" className="num">
            Eingänge
          </th>
          <th scope="col" className="num">
            Ausgänge
          </th>
          <th scope="col" className="num">
            Ende
          </th>
          <th scope="col" className="num">
            Tiefster Stand
          </th>
        </tr>
      </thead>
      <tbody>
        {vorschau.zeitraeume.map((z, i) => (
          <ZeitraumBlock
            key={z.von}
            z={z}
            endeOhne={ohneSzenario?.zeitraeume[i]?.ende}
            raster={raster}
            offen={offen === z.von}
            tiefpunkt={z === tief}
            unterMindestbestand={darunter && z.von <= darunter && darunter <= z.bis ? darunter : undefined}
            rolle={rolle}
          />
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Gesamt</th>
          <td className="num" data-label="Anfang">
            <Betrag cent={vorschau.start} />
          </td>
          <td className="num" data-label="Eingänge">
            {formatEuro(vorschau.eingaenge)}
          </td>
          <td className="num" data-label="Ausgänge">
            {formatEuro(-vorschau.ausgaenge)}
          </td>
          <td className="num" data-label="Ende">
            <Betrag cent={vorschau.ende} />
            <OhneSzenario cent={ohneSzenario?.ende} mit={vorschau.ende} />
          </td>
          <td className="num" data-label="Tiefster Stand">
            <Betrag cent={vorschau.tiefpunkt.stand} />
          </td>
        </tr>
      </tfoot>
    </ScrollTable>
  );
}

function ZeitraumBlock({ rolle, ...zeile }: ZeitraumProps & { rolle: string }) {
  const { z, raster, offen } = zeile;
  return (
    <>
      <ZeitraumZeile {...zeile} />
      {offen && (
        <tr className="liq-aufgeklappt">
          <td colSpan={6} id={`posten-${z.von}`}>
            <PostenListe zeitraum={z} raster={raster} rolle={rolle} />
          </td>
        </tr>
      )}
    </>
  );
}
