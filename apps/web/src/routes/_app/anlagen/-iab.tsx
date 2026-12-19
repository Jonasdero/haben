import { formatEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { Erklaerung } from "../../../components/Erklaerung.tsx";
import { EinklappAbschnitt } from "../../../components/firma/EinklappAbschnitt.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Status, Tag } from "../../../components/Status.tsx";
import { jahrText, laufendesJahr } from "../../../lib/jahre.ts";
import { useAction } from "../../../lib/use-action.ts";
import { assignIabFn, correctIabFn, type getIabFn, saveIabFn, undoIabFn } from "../../../server/functions/assets.ts";
import { type IabErfassung, IabErfassungsformular } from "./-iab-erfassen.tsx";
import { IabZuordnungsformular } from "./-iab-zuordnen.tsx";

type IabDaten = Awaited<ReturnType<typeof getIabFn>>;
export type Position = IabDaten["bestand"][number];
type Zuordnung = IabDaten["zuordnungen"][number];
export type Anlage = { id: string; name: string; acquisitionDate: string; openingDate: string | null; bookedYears: number[] };

const fristAbgelaufen = (row: Position, beginnMonat: number) => row.jahr + 3 < laufendesJahr(beginnMonat);

export function IabAnlagen({
  daten,
  anlagen,
  jahr,
  kapitalgesellschaft,
  beginnMonat,
}: {
  daten: IabDaten;
  anlagen: Anlage[];
  jahr: number;
  kapitalgesellschaft: boolean;
  beginnMonat: number;
}) {
  const router = useRouter();
  const zuordnen = useServerFn(assignIabFn);
  const { busy, notice, run } = useAction();
  const ids = useId();
  const [entwurf, setEntwurf] = useState<Position | null>(null);
  const [erfassenOffen, setErfassenOffen] = useState(false);
  const [zuordnenOffen, setZuordnenOffen] = useState(false);
  const verfuegbar = daten.bestand.filter((row) => row.geprueft && row.offen > 0);

  function aendern(aktion: () => Promise<unknown>, meldung: string, fertig?: () => void) {
    void run(async () => {
      await aktion();
      fertig?.();
      await router.invalidate();
    }, meldung);
  }

  return (
    <section className="card stack" aria-labelledby={`${ids}-titel`}>
      <div className="titel-mit-erklaerung">
        <h2 id={`${ids}-titel`}>Investitionsabzugsbeträge</h2>
        <Erklaerung name="Was ist ein Investitionsabzugsbetrag?">
          Für eine geplante Anschaffung ziehst du bis zu 50 % der Kosten schon in den Jahren davor vom Gewinn ab (Investitionsabzugsbetrag, IAB, § 7g EStG).
          Wird angeschafft, ordnest du den Betrag der Anlage zu; sonst nimmst du ihn im Abzugsjahr zurück.
        </Erklaerung>
      </div>
      <NoticeBanner notice={notice} />
      <IabAbzuege
        bestand={daten.bestand}
        busy={busy}
        beginnMonat={beginnMonat}
        ergaenzen={(row) => {
          setEntwurf(row);
          setErfassenOffen(true);
        }}
        aendern={aendern}
      />
      <IabZuordnungen zuordnungen={daten.zuordnungen} busy={busy} aendern={aendern} />
      <IabErfassen
        id={`${ids}-erfassen`}
        jahr={jahr}
        beginnMonat={beginnMonat}
        busy={busy}
        entwurf={entwurf}
        setEntwurf={setEntwurf}
        offen={erfassenOffen}
        setOffen={setErfassenOffen}
        aendern={aendern}
      />
      {verfuegbar.length > 0 && (
        <EinklappAbschnitt id={`${ids}-zuordnen`} titel="IAB einer Anlage zuordnen" offen={zuordnenOffen} onOffen={setZuordnenOffen}>
          <IabZuordnungsformular
            verfuegbar={verfuegbar}
            anlagen={anlagen}
            kapitalgesellschaft={kapitalgesellschaft}
            busy={busy}
            speichern={(eingabe, fertig) => aendern(() => zuordnen({ data: eingabe }), "IAB zugeordnet.", fertig)}
          />
        </EinklappAbschnitt>
      )}
    </section>
  );
}

type Aendern = (aktion: () => Promise<unknown>, meldung: string, fertig?: () => void) => void;

/** Je Abzug eine Zeile: Jahr und Betrag, der Stand als Status in der letzten Spalte, danach der Knopf, der ihn löst (DESIGN.md › Status) */
function IabAbzuege({
  bestand,
  busy,
  beginnMonat,
  ergaenzen,
  aendern,
}: {
  bestand: Position[];
  busy: boolean;
  beginnMonat: number;
  ergaenzen: (row: Position) => void;
  aendern: Aendern;
}) {
  const [rest, setRest] = useState<Position | null>(null);
  if (bestand.length === 0) {
    return (
      <p className="muted" style={{ margin: 0 }}>
        Noch keine Investitionsabzugsbeträge. Neue erfasst du unter „IAB erfassen“.
      </p>
    );
  }
  return (
    <>
      <table className="report-table stack-table iab-abzuege" aria-label="Abzüge">
        <thead>
          <tr>
            <th scope="col">Abzugsjahr</th>
            <th scope="col" className="num" style={{ width: 130 }}>
              Betrag
            </th>
            <th scope="col" className="iab-status" style={{ width: 200 }}>
              Status
            </th>
            <th scope="col" style={{ width: 180 }}>
              <span className="visually-hidden">Aktion</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {bestand.map((row) => (
            <tr key={row.id}>
              <td data-label="Abzugsjahr">
                {row.jahr} {row.art === "altbestand" && <Tag>Altbestand</Tag>}
                {row.korrektur > 0 && <div className="small muted">zurückgenommen {formatEuro(row.korrektur)}</div>}
              </td>
              <td data-label="Betrag" className="num">
                {formatEuro(row.betrag)}
              </td>
              <td data-label="Status" className="iab-status">
                <IabStatus row={row} beginnMonat={beginnMonat} />
              </td>
              <td className="iab-aktion">
                {!row.geprueft && (
                  <button type="button" className="btn btn-sm" onClick={() => ergaenzen(row)} aria-label={`Angaben ergänzen, Abzug ${row.jahr}`}>
                    Angaben ergänzen
                  </button>
                )}
                {row.geprueft && row.offen > 0 && (
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setRest(row)} aria-label={`Rest zurücknehmen, Abzug ${row.jahr}`}>
                    Rest zurücknehmen
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <RestZuruecknehmen rest={rest} beginnMonat={beginnMonat} schliessen={() => setRest(null)} aendern={aendern} />
    </>
  );
}

/** Neuen IAB erfassen oder einen aus der Übernahme ergänzen (`entwurf`) */
function IabErfassen({
  id,
  jahr,
  beginnMonat,
  busy,
  entwurf,
  setEntwurf,
  offen,
  setOffen,
  aendern,
}: {
  id: string;
  jahr: number;
  beginnMonat: number;
  busy: boolean;
  entwurf: Position | null;
  setEntwurf: (row: Position | null) => void;
  offen: boolean;
  setOffen: (offen: boolean) => void;
  aendern: Aendern;
}) {
  const speichern = useServerFn(saveIabFn);
  return (
    <EinklappAbschnitt
      id={id}
      titel={entwurf ? `IAB ${jahrText(entwurf.jahr, beginnMonat)} ergänzen` : "IAB erfassen"}
      offen={offen}
      onOffen={(offen) => {
        setOffen(offen);
        if (!offen) setEntwurf(null);
      }}
    >
      <IabErfassungsformular
        key={entwurf?.id ?? String(jahr)}
        entwurf={entwurf}
        jahr={jahr}
        busy={busy}
        speichern={(eingabe: IabErfassung, fertig) =>
          aendern(
            () => speichern({ data: { eingabe, entwurfId: entwurf?.id } }),
            "IAB gespeichert.",
            () => {
              setEntwurf(null);
              fertig();
            },
          )
        }
        abbrechen={() => {
          setEntwurf(null);
          setOffen(false);
        }}
      />
    </EinklappAbschnitt>
  );
}

/** Rückfrage, bevor der offene Rest eines Abzugs zurückgenommen wird */
function RestZuruecknehmen({
  rest,
  beginnMonat,
  schliessen,
  aendern,
}: {
  rest: Position | null;
  beginnMonat: number;
  schliessen: () => void;
  aendern: Aendern;
}) {
  const korrigieren = useServerFn(correctIabFn);
  const abzugsjahr = rest ? jahrText(rest.jahr, beginnMonat) : "";
  return (
    <ConfirmDialog
      open={rest !== null}
      title={`IAB ${abzugsjahr} zurücknehmen?`}
      confirmLabel="Rest zurücknehmen"
      danger
      facts={
        rest
          ? [
              { label: "Abzugsjahr", value: abzugsjahr },
              { label: "Zurückgenommen", value: formatEuro(rest.offen), strong: true },
            ]
          : undefined
      }
      onConfirm={() => {
        if (rest) aendern(() => korrigieren({ data: rest.id }), `IAB-Rest für ${abzugsjahr} korrigiert.`);
      }}
      onClose={schliessen}
    >
      <p>
        Der offene Rest erhöht den Gewinn im Abzugsjahr {abzugsjahr}. Ist dessen Erklärung schon abgegeben, musst du sie berichtigen. Einer Anlage lässt sich
        der Rest danach nicht mehr zuordnen.
      </p>
    </ConfirmDialog>
  );
}

function IabStatus({ row, beginnMonat }: { row: Position; beginnMonat: number }) {
  if (!row.geprueft) {
    return (
      <Status tone="warn" emphasis="notice" detail="Angaben fehlen">
        Zu prüfen
      </Status>
    );
  }
  if (row.offen <= 0) {
    return <Status tone="ok">Erledigt</Status>;
  }
  if (fristAbgelaufen(row, beginnMonat)) {
    return (
      <Status tone="warn" emphasis="urgent" detail={`${formatEuro(row.offen)} offen`}>
        Frist abgelaufen
      </Status>
    );
  }
  return <Status detail={`${formatEuro(row.offen)} · bis ${row.jahr + 3}`}>Offen</Status>;
}

/** Zugeordnete Anlagen; Zurücknehmen löscht die Zuordnung und bucht eine Korrektur, deshalb erst nach Rückfrage */
function IabZuordnungen({ zuordnungen, busy, aendern }: { zuordnungen: Zuordnung[]; busy: boolean; aendern: Aendern }) {
  const ids = useId();
  const zuruecknehmen = useServerFn(undoIabFn);
  const [gewaehlt, setGewaehlt] = useState<Zuordnung | null>(null);
  if (zuordnungen.length === 0) return null;
  return (
    <div>
      <h3 id={`${ids}-titel`} style={{ margin: "0 0 8px", fontSize: 14 }}>
        Zugeordnete Anlagen
      </h3>
      <table className="report-table stack-table" aria-labelledby={`${ids}-titel`}>
        <thead>
          <tr>
            <th scope="col">Anlage</th>
            <th scope="col" className="num" style={{ width: 130 }}>
              Hinzurechnung
            </th>
            <th scope="col" className="num" style={{ width: 200 }}>
              Herabsetzung
            </th>
            <th scope="col" style={{ width: 180 }}>
              <span className="visually-hidden">Aktion</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {zuordnungen.map((row) => (
            <tr key={`${row.assetId}-${row.iabId}`}>
              <td data-label="Anlage">{row.name}</td>
              <td data-label="Hinzurechnung" className="num">
                {formatEuro(row.hinzurechnung)}
              </td>
              <td data-label="Herabsetzung" className="num">
                {formatEuro(row.herabsetzung)}
              </td>
              <td className="iab-aktion">
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => setGewaehlt(row)}
                  aria-label={`Zuordnung zurücknehmen, ${row.name}`}
                >
                  Zuordnung zurücknehmen
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ConfirmDialog
        open={gewaehlt !== null}
        title={`Zuordnung von ${gewaehlt?.name ?? ""} zurücknehmen?`}
        confirmLabel="Zuordnung zurücknehmen"
        danger
        facts={
          gewaehlt
            ? [
                { label: "Hinzurechnung", value: formatEuro(gewaehlt.hinzurechnung) },
                { label: "Herabsetzung", value: formatEuro(gewaehlt.herabsetzung) },
              ]
            : undefined
        }
        onConfirm={() => {
          if (gewaehlt) aendern(() => zuruecknehmen({ data: { assetId: gewaehlt.assetId, iabId: gewaehlt.iabId } }), "Zuordnung zurückgenommen.");
        }}
        onClose={() => setGewaehlt(null)}
      >
        <p>
          Der Betrag ist danach wieder offen. Eine Herabsetzung fällt weg. Bereits gebuchte AfA berichtigt Haben im Einzelunternehmen und in der GbR mit einer
          Differenzbuchung in den offenen Jahren; bei GmbH und UG ändert sich der steuerliche Abschreibungsplan.
        </p>
      </ConfirmDialog>
    </div>
  );
}
