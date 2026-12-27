import { useRef, useState } from "react";
import { readForeignInvoice } from "../server/functions/fremdrechnung.ts";
import { ActionBar } from "./ActionBar.tsx";
import { type DocumentPreview, PreviewLayout } from "./DocumentPreview.tsx";
import { Field } from "./Field.tsx";
import { ActionBarPreviewButton, PreviewButton } from "./PreviewButton.tsx";
import { FilePicker } from "./FilePicker.tsx";
import { ForeignCancellationForm } from "./ForeignCancellationForm.tsx";
import { ForeignCorrectionForm } from "./ForeignCorrectionForm.tsx";
import { ForeignCorrectionBeforeStartForm } from "./ForeignCorrectionBeforeStartForm.tsx";
import { ForeignInvoiceForm } from "./ForeignInvoiceForm.tsx";
import { HOECHSTENS_AUSGANGSRECHNUNGEN } from "../lib/ausgang-hochladen.ts";
import { useErsterPlatz } from "../lib/use-erster-platz.ts";
import { FehlerBanner } from "./ForeignInvoiceParts.tsx";
import { MehrereHochgeladen } from "./MehrereHochgeladen.tsx";
import { useMehrereHochladen } from "./use-mehrere-hochladen.ts";
import { UebernahmeAnsicht, useUebernahmeVorschau } from "./UebernahmeVorschau.tsx";

export type Read = Awaited<ReturnType<typeof readForeignInvoice>>;

/**
 * Rechnung aus einem Fremdsystem übernehmen (#660): Original-PDF wählen, die Angaben prüfen (bei einer E-Rechnung kommen sie
 * aus der Datei) und übernehmen. Nummer und PDF bleiben, gebucht wird wie beim Festschreiben einer eigenen Rechnung.
 * Mehrere Dateien auf einmal legt sie ohne Formular unter „Zu übernehmen“ (#4170).
 */
export function ForeignInvoiceImport({
  onClose,
  onAdopted,
  vorgabe,
  platz,
  onEingeliefert,
}: {
  onClose: () => void;
  /** Statt zur Rechnung zu springen: etwa zur nächsten wartenden Rechnung unter „Zu übernehmen“ */
  onAdopted?: () => void;
  /** Eine wartende Datei aus Postfach oder REST-API; `quelle` sagt, wie sie kam, etwa „Per E-Mail von Webshop“ */
  vorgabe?: { file: File; data: Read; postfach: string; quelle: string };
  /** Ob diese Karte ihr PDF neben das Formular heftet; ohne Angabe entscheidet sie selbst (lib/use-erster-platz.ts) */
  platz?: boolean;
  /** Nach dem Hochladen mehrerer Dateien: „Zu übernehmen“ neu laden */
  onEingeliefert?: () => void;
}) {
  const [read, setRead] = useState<{ file: File; data: Read } | null>(vorgabe ?? null);
  const [error, setError] = useState<string | null>(null);
  // Nach dem Ablegen im Archiv gibt es nichts mehr zu wählen
  const [abgelegt, setAbgelegt] = useState(false);
  // Einmal mit Datei, behält die Karte ihren Platz, auch während die nächste Datei gelesen wird
  const [belegt, setBelegt] = useState(false);
  const mehrere = useMehrereHochladen(onEingeliefert);

  // Zählt die Auswahlen: Was für eine frühere noch eintrifft, zählt nicht mehr
  const auswahl = useRef(0);

  async function choose(files: File[]) {
    const diese = ++auswahl.current;
    setRead(null);
    setError(null);
    mehrere.leeren();
    if (files.length > 1) {
      setBelegt(false);
      return mehrere.starten(files);
    }
    const file = files[0];
    if (!file) return setBelegt(false);
    const form = new FormData();
    form.set("file", file);
    try {
      const data = await readForeignInvoice({ data: form });
      if (diese !== auswahl.current) return;
      setRead({ file, data });
      setBelegt(true);
    } catch (e) {
      if (diese !== auswahl.current) return;
      setBelegt(false);
      setError(e instanceof Error ? e.message : "Die Datei lässt sich nicht lesen.");
    }
  }

  // Die Karte „Zu übernehmen“ hält ihren Platz selbst: Dieses Formular beginnt dort je Eintrag neu
  const eigener = useErsterPlatz(vorgabe === undefined && belegt);
  const preview = useUebernahmeVorschau(platz ?? eigener);

  return (
    <PreviewLayout
      preview={preview}
      file
      label="Beleg"
      caption={read?.file.name}
      sheet={read ? <UebernahmeAnsicht key={read.file.name + read.file.size + read.file.lastModified} file={read.file} /> : null}
    >
      <section className="card form-card" aria-labelledby="fremdrechnung-heading">
        <KartenKopf preview={read && !preview.pinned ? preview : null} />
        {!abgelegt && (
          <div className="form-section">
            <FehlerBanner text={error} />
            {vorgabe ? (
              <p className="muted" style={{ margin: 0 }}>
                {vorgabe.quelle}: <span className="mono small">{vorgabe.file.name}</span>
              </p>
            ) : (
              <Dateiauswahl
                disabled={mehrere.stand?.busy ?? false}
                onWahl={(files) => void choose(files)}
                onFehler={(text) => {
                  // Formular und Liste der vorigen Auswahl gehen mit, sonst bucht „Übernehmen“ die alte Datei
                  void choose([]);
                  setError(text);
                }}
              />
            )}
          </div>
        )}
        {mehrere.stand ? (
          <MehrereHochgeladen stand={mehrere.stand} onClose={onClose} />
        ) : (
          <Formular read={read} postfach={vorgabe?.postfach} onAdopted={onAdopted} onArchiviert={() => setAbgelegt(true)} onClose={onClose} />
        )}
        {read && !preview.pinned && (
          <ActionBar>
            <ActionBarPreviewButton preview={preview} text="Beleg" />
          </ActionBar>
        )}
      </section>
    </PreviewLayout>
  );
}

/** Eine oder mehrere Dateien, über den Knopf oder hineingezogen */
function Dateiauswahl({ disabled, onWahl, onFehler }: { disabled: boolean; onWahl: (files: File[]) => void; onFehler: (text: string) => void }) {
  // Beim Ziehen gilt `accept` nicht; mehrere prüft der Server je Datei und nennt den Grund in der Liste
  const abgelegt = (files: File[]) => {
    const [einzige] = files;
    if (files.length === 1 && einzige && !/\.pdf$/i.test(einzige.name)) return onFehler(`${einzige.name}: Ausgangsrechnungen übernimmt Haben nur als PDF.`);
    onWahl(files);
  };
  return (
    <Field
      label="Original der Rechnung, des Stornos oder der Korrektur (PDF, auch ZUGFeRD)"
      hint={`Mehrere auf einmal, auch hineingezogen: höchstens ${HOECHSTENS_AUSGANGSRECHNUNGEN}. Sie warten dann unter „Zu übernehmen“.`}
    >
      {(control) => (
        <FilePicker
          {...control}
          multiple
          disabled={disabled}
          accept="application/pdf,.pdf"
          onChange={(e) => onWahl([...(e.target.files ?? [])])}
          onAblegen={abgelegt}
        />
      )}
    </Field>
  );
}

function KartenKopf({ preview }: { preview: DocumentPreview | null }) {
  return (
    <div className="form-card-head">
      <div className="uebernahme-kopf">
        <h2 id="fremdrechnung-heading">Ausgangsrechnung hochladen</h2>
        {preview && (
          <div className="actions">
            <PreviewButton preview={preview} />
          </div>
        )}
      </div>
      <p className="muted">
        Für Rechnungen, die ein anderes Programm geschrieben und verschickt hat, und deren Stornos und Korrekturen. Auch eine Gutschrift, die dein Kunde für
        dich ausgestellt hat (Gutschriftverfahren), übernimmst du hier. Nummer und PDF bleiben unverändert, die Rechnung wird wie eine eigene gebucht und läuft
        danach durch Bankabgleich und Mahnwesen.
      </p>
    </div>
  );
}

/** Welches Formular zur gelesenen Datei gehört; ohne Datei nur „Abbrechen“ */
function Formular({
  read,
  postfach,
  onAdopted,
  onArchiviert,
  onClose,
}: {
  read: { file: File; data: Read } | null;
  postfach: string | undefined;
  onAdopted: (() => void) | undefined;
  onArchiviert: () => void;
  onClose: () => void;
}) {
  if (!read) {
    return (
      <div className="actions form-footer">
        <button type="button" className="btn" onClick={onClose}>
          Abbrechen
        </button>
      </div>
    );
  }
  const { file, data } = read;
  const { proposal } = data;
  const gemeinsam = { file, postfach, onAdopted, onClose };
  // Mit neuer Datei beginnt das Formular neu
  const key = file.name + file.size + file.lastModified;
  if (proposal.cancels) return <ForeignCancellationForm key={key} {...gemeinsam} proposal={proposal} cancels={proposal.cancels} />;
  if (proposal.korrigiert) return <ForeignCorrectionForm key={key} {...gemeinsam} proposal={proposal} korrigiert={proposal.korrigiert} />;
  if (proposal.vorStart) {
    return <ForeignCorrectionBeforeStartForm key={key} {...gemeinsam} read={data} vorStart={proposal.vorStart} onArchiviert={onArchiviert} />;
  }
  return <ForeignInvoiceForm key={key} {...gemeinsam} read={data} />;
}
