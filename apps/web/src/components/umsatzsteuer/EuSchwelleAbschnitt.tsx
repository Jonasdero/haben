import { EU_SCHWELLE, type EuRechnung, type EuSchwellenStand, formatEuro, landName } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { euErgebnis, euHinweisNoetig } from "../../lib/eu-kunde.ts";
import type { EuSchwellenStandMitRechnungen } from "../../server/modules/rechnungen/index.ts";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { ScrollTable } from "../ScrollTable.tsx";
import { EuSchwelleRechnungen } from "./EuSchwelleRechnungen.tsx";

type Einordnung = EuSchwellenStand["laender"][number]["einordnung"];

const GRUPPEN: { einordnung: Einordnung; titel: string }[] = [
  { einordnung: "schwelle", titel: `Zählt zur Schwelle von ${formatEuro(EU_SCHWELLE)}` },
  { einordnung: "ohne_schwelle", titel: "Live online, ohne Schwelle" },
  { einordnung: "ungeklaert", titel: "Ungeklärt, noch nicht mitgezählt" },
];

/** Anker der Überschrift; die Hinweise der Übersicht springen hierher */
export const EU_SCHWELLE_ID = "eu-schwelle";

/**
 * Umsätze an Privatkunden im EU-Ausland auf der Seite Umsatzsteuer (#3656): das Ergebnis in der Überschrift, darunter die
 * Summen je Land und die Rechnungen dahinter. Offen, sobald es etwas zu tun gibt; `stand` ist null bei Kleinunternehmern.
 */
export function EuSchwelleAbschnitt({ stand }: { stand: EuSchwellenStandMitRechnungen | null }) {
  const [offen, setOffen] = useState(Boolean(stand && euHinweisNoetig(stand)));
  const ungeklaert = stand?.rechnungen.filter((r) => r.einordnung === "ungeklaert") ?? [];
  return (
    <EinklappAbschnitt
      id={EU_SCHWELLE_ID}
      titel="Privatkunden in anderen EU-Ländern"
      kurz={stand ? euErgebnis(stand, ungeklaert.length) : "Für Kleinunternehmer nicht unterstützt"}
      offen={offen}
      onOffen={setOffen}
    >
      {stand ? <Stand stand={stand} ungeklaert={ungeklaert} /> : <Kleinunternehmer />}
    </EinklappAbschnitt>
  );
}

function Kleinunternehmer() {
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Haben rechnet die Schwelle für Privatkunden in anderen EU-Ländern bei Kleinunternehmern noch nicht. Verkaufst du dorthin Digitales oder Ware oder gibst du
      Live-Kurse online, kläre die Umsatzsteuer mit deiner Steuerberatung.
    </p>
  );
}

function Stand({ stand, ungeklaert }: { stand: EuSchwellenStandMitRechnungen; ungeklaert: EuRechnung[] }) {
  return (
    <div className="card">
      <p className="small muted" style={{ margin: 0 }}>
        Verkaufst du Digitales oder Ware an Privatkunden in anderen EU-Ländern, gilt bis {formatEuro(EU_SCHWELLE)} netto im Jahr deutsche Umsatzsteuer, für alle
        Länder zusammen. Darüber und im ganzen Jahr danach gilt die Umsatzsteuer im Land des Kunden. Es zählt der Tag der Leistung.
      </p>
      {stand.laender.length > 0 && <Laender stand={stand} />}
      {ungeklaert.length > 0 && <Vorlaeufig stand={stand} ungeklaert={ungeklaert} />}
      <p className="small muted" style={{ margin: 0 }}>
        Verkäufe ohne Rechnung in Haben fehlen hier, etwa aus Kasse, Marktplatz oder der Zeit vor dem Umzug. Ausländische Steuersätze rechnet Haben noch nicht
        aus.
      </p>
      {stand.rechnungen.length > 0 && <EuSchwelleRechnungen stand={stand} />}
    </div>
  );
}

/** Was ungeklärte Rechnungen höchstens ausmachen, für beide Jahre: Auch ein Vorjahr über der Schwelle entscheidet */
function Vorlaeufig({ stand: { jahr, vorjahr, laufend }, ungeklaert }: { stand: EuSchwellenStand; ungeklaert: EuRechnung[] }) {
  const [erste, ...weitere] = ungeklaert;
  const hoechstens = (summe: EuSchwellenStand["laufend"]) => formatEuro(summe.schwelle + summe.ungeklaert);
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Das Ergebnis ist vorläufig: Bei{" "}
      {weitere.length === 0 ? (
        <>
          Rechnung{" "}
          <Link to="/rechnungen/$id" params={{ id: erste!.id }}>
            {erste!.nummer}
          </Link>
        </>
      ) : (
        `${ungeklaert.length} Rechnungen`
      )}{" "}
      ist nicht geklärt, ob ein Privatkunde sie bekommen hat und wofür. {weitere.length === 0 ? "Zählte sie" : "Zählten alle"} mit, wären es {jahr - 1}{" "}
      {hoechstens(vorjahr)} und {jahr} {hoechstens(laufend)}. {nachholen(ungeklaert)}
    </p>
  );
}

const OHNE_ERSATZ: [grund: EuRechnung["ohneErsatz"], rechnungen: string][] = [
  ["kleinunternehmer", "Rechnungen aus deiner Zeit als Kleinunternehmer (§\u00a019\u00a0UStG)"],
  ["korrektur", "Rechnungen mit Rechnungskorrektur"],
  ["abschlag", "Abschlags- und Schlussrechnungen"],
];

/** Der Rat zur Ersatzrechnung nur, wo sie hilft; sonst wäre das Storno umsonst */
function nachholen(ungeklaert: EuRechnung[]): string {
  const gibt = (grund: EuRechnung["ohneErsatz"]) => ungeklaert.some((r) => r.ohneErsatz === grund);
  const ohne = OHNE_ERSATZ.filter(([grund]) => gibt(grund)).map(([, rechnungen]) => rechnungen);
  return [
    gibt(null) && "Nachholen lässt sich die Antwort nur mit einer Ersatzrechnung.",
    ohne.length > 0 &&
      `Bei ${new Intl.ListFormat("de").format(ohne)} lässt sich die Antwort auch mit einer Ersatzrechnung nicht nachholen. Rechne Digitales und Ware an Privatkunden daraus selbst dazu.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Je Gruppe ein eigener Tabellenteil: `scope="rowgroup"` gilt sonst für alle Zeilen darunter, auch die der nächsten Gruppe */
function Laender({ stand }: { stand: EuSchwellenStand }) {
  return (
    <ScrollTable className="report-table" style={{ maxWidth: 640 }}>
      <caption className="visually-hidden">Umsätze je Land, netto</caption>
      <thead>
        <tr>
          <th scope="col">Land</th>
          <th scope="col" className="num">
            {stand.jahr - 1}
          </th>
          <th scope="col" className="num">
            {stand.jahr}
          </th>
        </tr>
      </thead>
      {GRUPPEN.map(({ einordnung, titel }) => {
        const laender = stand.laender.filter((l) => l.einordnung === einordnung);
        if (laender.length === 0) return null;
        return (
          <tbody key={einordnung}>
            <tr className="group-row">
              <th scope="rowgroup" colSpan={3}>
                {titel}
              </th>
            </tr>
            {laender.map((l) => (
              <tr key={l.land}>
                <th scope="row">{landName(l.land)}</th>
                <td className="num">{formatEuro(l.vorjahr)}</td>
                <td className="num">{formatEuro(l.laufend)}</td>
              </tr>
            ))}
            {laender.length > 1 && (
              <tr className="subtotal-row">
                <th scope="row">Zusammen</th>
                <td className="num">{formatEuro(stand.vorjahr[einordnung])}</td>
                <td className="num">{formatEuro(stand.laufend[einordnung])}</td>
              </tr>
            )}
          </tbody>
        );
      })}
    </ScrollTable>
  );
}
