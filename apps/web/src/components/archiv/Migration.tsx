import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Field } from "../Field.tsx";
import { Icon } from "../Icon.tsx";
import { Select } from "../Select.tsx";
import { Anfangsbestaende } from "./Anfangsbestaende.tsx";
import { ArchiveUpload } from "./ArchiveUpload.tsx";
import { auftragsarchivText } from "./auftragsarchiv-text.ts";
import { FastbillDatev } from "./FastbillDatev.tsx";
import { YearCheck } from "./MigrationJahre.tsx";
import { MigrationCards } from "./MigrationKarten.tsx";
import { OpenItems } from "./OpenItems.tsx";
import { SevdeskAssets } from "./SevdeskAssets.tsx";
import { ALL_SOURCES, type MigrationData, type Source } from "./migration-quellen.ts";

const SOURCE_OPTIONS = (Object.keys(ALL_SOURCES) as Source[]).map((s) => ({ value: s, label: ALL_SOURCES[s].product }));

/** Die zuletzt genutzte Quelle, sonst Lexware Office */
function startSource(data: MigrationData): Source {
  if (data.connection || data.lastImport) return "lexoffice";
  if (data.sevdeskConnection || data.sevdeskImport || data.sevdeskExportImport) return "sevdesk";
  if (data.fastbillConnection || data.fastbillImport) return "fastbill";
  if (data.mocoConnection || data.mocoImport) return "moco";
  if (data.accountableImport) return "accountable";
  if (data.bbImport) return "buchhaltungsbutler";
  if (data.wisoImport) return "wiso";
  if (data.papierkramExportImport) return "papierkram-export";
  return "lexoffice";
}

export function Migration({ data }: { data: MigrationData }) {
  const ready = data.years.length > 0 && data.years.every((y) => y.ready) && data.orderArchive.withoutPdf === 0;
  const [source, setSource] = useState<Source>(() => startSource(data));
  const config = ALL_SOURCES[source];
  // Das Anlagenverzeichnis liefert nur die API von sevDesk
  const assets = source === "sevdesk" && Boolean(data.sevdeskConnection);
  return (
    <div className="stack">
      {data.externalImports.length > 0 && (
        <p className="banner banner-info" role="status">
          Geprüfte JSON-Pakete übernommen: {data.externalImports.map((entry) => `${entry.source} (${entry.count} Vorgänge)`).join(", ")}. Originale stehen unter
          Belege und Auftragsdokumente. Offene Posten werden unten am Stichtag geprüft.
        </p>
      )}
      {data.orderArchive.count > 0 && (
        <p className="banner banner-info" role="status">
          {auftragsarchivText(data.orderArchive.count, data.orderArchive.withoutPdf)}{" "}
          <Link to="/archiv" search={{ ansicht: "auftraege" }}>
            Auftragsdokumente ansehen
          </Link>
        </p>
      )}
      <div className="banner banner-info" role="note">
        Haben übernimmt alle Jahre aus {config.product}, damit du nach der Kündigung jede Frage des Finanzamts aus Haben beantworten kannst. Kündige erst, wenn
        der Abgleich unten für jedes Jahr aufgeht. Alles, was hier landet, ist danach unveränderlich.
      </div>
      {/* Auswahl statt Optionsfeldern: Die Quellen sind viele und werden mehr (DESIGN.md › Felder) */}
      <Field label="Bisherige Buchhaltung" style={{ maxWidth: 280 }}>
        {(control) => <Select {...control} value={source} options={SOURCE_OPTIONS} onChange={(s) => setSource(s as Source)} />}
      </Field>
      <MigrationCards source={source} data={data} />
      <OpenItems
        items={data.openItems}
        cutoff={data.cutoff}
        cutoffError={data.cutoffError}
        imported={Boolean(
          data.lastImport ||
            data.sevdeskImport ||
            data.sevdeskExportImport ||
            data.fastbillImport ||
            data.mocoImport ||
            data.accountableImport ||
            data.bbImport ||
            data.wisoImport ||
            data.papierkramExportImport ||
            data.externalImports.length,
        )}
      />
      {/* Ein anderer Stichtag der offenen Posten ändert die Vorschläge: neu abrufen */}
      {assets && <SevdeskAssets key={data.cutoff.date} cutoff={data.cutoff} />}
      <section className="card stack" aria-labelledby="upload-heading">
        <div className="step-head">
          <span className="step-num">{assets ? 5 : 4}</span>
          <h2 id="upload-heading" style={{ margin: 0 }}>
            Exporte ablegen
          </h2>
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          {config.exportsHelp} Die Dateien bleiben unverändert und mit Prüfsumme im Archiv; den Buchungsstapel liest Haben zusätzlich zeilenweise ein.
        </p>
        {source === "fastbill" && <FastbillDatev years={data.fastbillDatevYears} />}
        {/* Je Quelle neu: Die Meldungen eines Uploads gehören zur Quelle, für die er war */}
        <ArchiveUpload key={source} kinds={data.kinds} />
      </section>
      <section className="stack" aria-labelledby="check-heading">
        <div className="card stack">
          <div className="step-head">
            <span className="step-num">{assets ? 6 : 5}</span>
            <h2 id="check-heading" style={{ margin: 0 }}>
              Abgleich je Jahr
            </h2>
          </div>
          {data.years.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              Noch nichts übernommen. Der Abgleich erscheint, sobald die ersten Daten aus Schritt 2 oder {assets ? 5 : 4} da sind.
            </p>
          ) : (
            <div className={ready ? "banner banner-ok" : "banner banner-info"} role="status">
              {ready
                ? `Alle Prüfungen sind erfüllt. Vergleiche noch die Summen und die Umsatzsteuer je Monat mit ${config.product}, dann kannst du kündigen.`
                : "Noch nicht alles beisammen. Offene Punkte stehen bei den Jahren unten."}
            </div>
          )}
          {data.versteuerungHinweis && (
            // Verfälscht den Monatsvergleich der Umsatzsteuer, sperrt aber nichts: eigener Hinweis mit Ton Warnung (DESIGN.md)
            <div className="banner banner-aktion" role="status">
              <Icon name="alert" />
              <span>{data.versteuerungHinweis}</span>
              <Link to="/einrichtung" className="btn btn-sm">
                Zur Einrichtung
              </Link>
            </div>
          )}
        </div>
        {source === "sevdesk" && <Anfangsbestaende bestaende={data.openingBalances} gmbh={data.kapitalgesellschaft} />}
        {data.years.map((year) => (
          <YearCheck key={year.year} year={year} versteuerung={data.versteuerung} product={config.product} />
        ))}
      </section>
    </div>
  );
}
