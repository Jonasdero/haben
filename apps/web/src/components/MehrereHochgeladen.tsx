import { doppelteNummern, ergebnisText, hinweisOf } from "./ausgang-hochladen-helfer.ts";
import { FehlerBanner } from "./ForeignInvoiceParts.tsx";
import { Status } from "./Status.tsx";
import type { MehrereStand } from "./use-mehrere-hochladen.ts";

/** Liste nach dem Hochladen mehrerer Ausgangsrechnungen (#4170): je Datei Name, Nummer aus der E-Rechnung und Hinweis */
export function MehrereHochgeladen({ stand, onClose }: { stand: MehrereStand; onClose: () => void }) {
  const { gesamt, liste, busy, error } = stand;
  const doppelt = doppelteNummern(liste);
  return (
    <>
      <div className="form-section">
        <FehlerBanner text={error} />
        <p role="status" style={{ margin: 0 }}>
          {busy ? `Wird hochgeladen: ${liste.length} von ${gesamt} …` : liste.length > 0 && ergebnisText(liste, gesamt)}
        </p>
        {liste.length > 0 && (
          <div className="table">
            <div className="table-row head upload-zeile">
              <div>Datei</div>
              <div>Nummer</div>
              <div>Hinweis</div>
            </div>
            {liste.map((eintrag, i) => {
              const { text, ...look } = hinweisOf(eintrag, doppelt);
              return (
                <div key={i} className="table-row upload-zeile">
                  <div className="small upload-datei">{eintrag.filename}</div>
                  <div className="mono small">{eintrag.nummer ?? "–"}</div>
                  <Status {...look}>{text}</Status>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="actions form-footer">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Schließen
        </button>
      </div>
    </>
  );
}
