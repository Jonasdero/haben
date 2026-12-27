import { formatEuro } from "@haben/core";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod/mini";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { Field } from "../../../components/Field.tsx";
import { FestschreibenHinweise } from "../../../components/FestschreibenHinweise.tsx";
import { FreigabeFortschritt, FreigabeGruende, FreigabeNachsenden, FreigabeSumme, FreigabeTabelle, offeneZeilen } from "../../../components/FreigabeTeile.tsx";
import { LetterIssuesBanner } from "../../../components/InvoiceEditorHead.tsx";
import { FINALIZE_DIALOG_TEXT } from "../../../components/InvoiceEditorHinweise.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Select } from "../../../components/Select.tsx";
import { useFreigabe } from "../../../components/use-freigabe.ts";
import { type FreigabeDaten, type LaufDaten, laufName, zusammen } from "../../../lib/freigabe.ts";
import { isoDatum } from "../../../lib/listen-zeitraum.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { getFreigabe } from "../../../server/functions/entwuerfe-freigeben.ts";
import styles from "../../../styles/freigabe.css?url";

export const Route = createFileRoute("/_app/rechnungen/freigeben")({
  validateSearch: z.object({ quelle: z.optional(z.string()), datum: z.optional(isoDatum) }),
  loaderDeps: ({ search: { quelle, datum } }) => ({ quelle, datum }),
  loader: async ({ deps }) => {
    const daten = await getFreigabe({ data: deps });
    // Der gezeigte Lauf steht immer in der Adresse: Nach dem Festschreiben fiele die Wahl sonst auf den nächsten, ohne das Ergebnis
    if (daten.lauf && !(deps.quelle && deps.datum)) {
      throw redirect({ to: "/rechnungen/freigeben", search: { quelle: daten.lauf.quelle, datum: daten.lauf.datum }, replace: true });
    }
    return daten;
  },
  head: () => ({ meta: [{ title: tabTitel("Entwürfe freigeben") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: FreigabePage,
});

const schluessel = ({ quelle, datum }: { quelle: string; datum: string }) => `${datum} ${quelle}`;

function FreigabePage() {
  const { laeufe, lauf, mailBereit, letterIssues } = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/rechnungen">Rechnungen</Link> › Freigeben
          </div>
          <h1>Entwürfe freigeben</h1>
        </div>
      </div>
      <LetterIssuesBanner issues={letterIssues} />
      {lauf ? (
        // Je Lauf ein eigener Zustand: Ein Wechsel verwirft Prüfung und Auswahl
        <LaufSeite key={schluessel(lauf)} lauf={lauf} laeufe={laeufe} mailBereit={mailBereit} />
      ) : (
        <section className="card" aria-label="Läufe">
          <p className="muted" style={{ margin: 0 }}>
            Hier prüfst du Rechnungsentwürfe, die ein Fremdsystem über die REST-API angelegt hat, und schreibst sie gemeinsam fest. Zurzeit wartet keiner.
          </p>
        </section>
      )}
    </>
  );
}

function LaufWahl({ lauf, laeufe, busy }: { lauf: LaufDaten; laeufe: FreigabeDaten["laeufe"]; busy: boolean }) {
  const navigate = Route.useNavigate();
  const aktuell = { quelle: lauf.quelle, datum: lauf.datum, entwuerfe: lauf.entwuerfe.length, fehlgeschlagen: 0 };
  // Ein fertiger Lauf steht nicht mehr in der Liste, bleibt aber gewählt, solange die Seite ihn zeigt
  const alle = laeufe.some((l) => schluessel(l) === schluessel(lauf)) ? laeufe : [aktuell, ...laeufe];
  return (
    <Field label="Quelle und Rechnungsdatum">
      {(control) => (
        <Select
          {...control}
          value={schluessel(lauf)}
          disabled={busy}
          options={alle.map((l) => ({ value: schluessel(l), label: laufName(l) }))}
          onChange={(wert) => {
            const ziel = alle.find((l) => schluessel(l) === wert);
            if (ziel) void navigate({ search: { quelle: ziel.quelle, datum: ziel.datum }, resetScroll: false });
          }}
        />
      )}
    </Field>
  );
}

function LaufSeite({ lauf, laeufe, mailBereit }: { lauf: LaufDaten; laeufe: FreigabeDaten["laeufe"]; mailBereit: boolean }) {
  const f = useFreigabe(lauf, mailBereit);
  const busy = f.fortschritt !== null;
  // Solange etwas läuft, steht nur der Fortschritt da, nicht eine Liste, an der sich nichts mehr ändern lässt
  const fertigGeprueft = f.geprueft && !busy;
  const offen = offeneZeilen(f.ergebnis);
  return (
    <>
      <section className="card" aria-label="Lauf">
        <LaufWahl lauf={lauf} laeufe={laeufe} busy={busy} />
        {lauf.entwuerfe.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            In diesem Lauf ist kein Entwurf mehr offen.
          </p>
        ) : (
          <div className="actions">
            <button type="button" className={f.geprueft ? "btn" : "btn btn-primary"} disabled={busy} onClick={() => void f.onPruefen()}>
              {f.geprueft ? "Noch einmal prüfen" : `${lauf.entwuerfe.length === 1 ? "Entwurf" : `${lauf.entwuerfe.length} Entwürfe`} prüfen`}
            </button>
          </div>
        )}
      </section>
      <NoticeBanner notice={f.notice} />
      {f.fortschritt && <FreigabeFortschritt stand={f.fortschritt} onAnhalten={f.anhalten} />}
      {offen.length > 0 && (
        <section className="card" aria-labelledby="freigabe-offen">
          <h2 id="freigabe-offen">Nicht freigegeben ({offen.length})</h2>
          <FreigabeGruende zeilen={offen} />
        </section>
      )}
      {fertigGeprueft && f.ausgeschlossen.length > 0 && (
        <section className="card" aria-labelledby="freigabe-ausgeschlossen">
          <h2 id="freigabe-ausgeschlossen">Nicht dabei ({f.ausgeschlossen.length})</h2>
          <FreigabeGruende zeilen={f.ausgeschlossen.map((e) => ({ id: e.id, kunde: e.kunde, zeile: e.kennung, grund: e.grund }))} />
        </section>
      )}
      {fertigGeprueft && <Auswahl freigabe={f} lauf={lauf} mailBereit={mailBereit} />}
      <FreigabeNachsenden titel="E-Mail gescheitert" rechnungen={f.ohneMail.gescheitert} mailBereit={mailBereit} busy={busy} onSenden={f.onNachholen}>
        <p>Der letzte Versuch ist gescheitert, die Gründe stehen an den Rechnungen.</p>
      </FreigabeNachsenden>
      <FreigabeNachsenden titel="Nicht per E-Mail gesendet" rechnungen={f.ohneMail.nieGesendet} mailBereit={mailBereit} busy={busy} onSenden={f.onNachholen}>
        <p>Diese Rechnungen hat Haben noch nie per E-Mail gesendet. Hat ein Kunde seine schon auf anderem Weg bekommen, erhält er sie doppelt.</p>
      </FreigabeNachsenden>
    </>
  );
}

/** Wählbare Entwürfe mit Übersicht, Versand und Rückfrage */
function Auswahl({ freigabe: f, lauf, mailBereit }: { freigabe: ReturnType<typeof useFreigabe>; lauf: LaufDaten; mailBereit: boolean }) {
  const [frage, setFrage] = useState(false);
  const summe = zusammen(f.auswahl);
  const aktion = f.senden ? "festschreiben und senden" : "festschreiben";
  const rechnungen = summe.anzahl === 1 ? "Eine Rechnung" : `${summe.anzahl} Rechnungen`;
  return (
    <section className="card" aria-labelledby="freigabe-auswahl">
      <h2 id="freigabe-auswahl">Bereit zum Festschreiben ({f.waehlbar.length})</h2>
      <label className="checkbox">
        <input type="checkbox" checked={f.senden} disabled={!mailBereit} onChange={(e) => f.setSenden(e.target.checked)} />
        <span>Danach mit der Vorlage per E-Mail an die Kunden senden</span>
      </label>
      {!mailBereit && (
        <p className="small muted" style={{ margin: 0 }}>
          Zum Senden fehlt ein E-Mail-Zugang (Einstellungen › E-Mail-Versand).
        </p>
      )}
      {f.waehlbar.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Kein Entwurf ist bereit. Die Gründe stehen oben.
        </p>
      ) : (
        <>
          <FreigabeSumme summe={summe} />
          {/* Über der Tabelle: Darunter läge er bei einem Lauf mit hunderten Zeilen weit unten */}
          <div className="actions">
            <button type="button" className="btn btn-primary" disabled={summe.anzahl === 0} onClick={() => setFrage(true)}>
              {rechnungen} {aktion}
            </button>
          </div>
          <FreigabeTabelle entwuerfe={f.waehlbar} gewaehlt={new Set(f.auswahl.map((e) => e.id))} onAlle={f.alle} onUmschalten={f.umschalten} />
        </>
      )}
      <ConfirmDialog
        open={frage}
        title={`${rechnungen} ${aktion}?`}
        confirmLabel={f.senden ? "Festschreiben und senden" : "Festschreiben"}
        facts={[
          { label: "Netto", value: formatEuro(summe.net) },
          { label: "Umsatzsteuer", value: formatEuro(summe.tax) },
          { label: "Zahlungsarten", value: summe.zahlungsarten },
          { label: "Brutto", value: formatEuro(summe.gross), strong: true },
        ]}
        onConfirm={() => void f.onFreigeben()}
        onClose={() => setFrage(false)}
      >
        <FestschreibenHinweise open={frage} earlierThanLast={lauf.spaeter} numberDate={lauf.datum} ustId={null} euKunde={null} />
        <p>Für jede Rechnung: {FINALIZE_DIALOG_TEXT} Gebucht wird wie beim einzelnen Festschreiben.</p>
        {f.senden && <p>Danach geht jede Rechnung mit der Vorlage an die E-Mail-Adresse ihres Kunden.</p>}
        <p>Festgeschriebene Rechnungen sind nicht mehr änderbar; Korrekturen laufen über Storno oder Rechnungskorrektur.</p>
      </ConfirmDialog>
    </section>
  );
}
