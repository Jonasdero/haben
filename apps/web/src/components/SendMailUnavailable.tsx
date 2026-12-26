import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

/** Solange der Entwurf fehlt: Er lädt noch, ließ sich nicht laden, oder es gibt keinen E-Mail-Zugang */
export function FormUnavailable({ loading, error, onCancel }: { loading: boolean; error: string | null; onCancel: (() => void) | undefined }) {
  if (loading && !error)
    return (
      <p className="small muted" style={{ margin: 0 }}>
        Lädt …
      </p>
    );
  return (
    <>
      {error ? (
        <div className="banner banner-danger" role="alert">
          {error}
        </div>
      ) : (
        <p className="small" style={{ margin: 0 }}>
          Für den Versand fehlt noch der E-Mail-Zugang:{" "}
          <Link to="/einstellungen" search={{ bereich: "email" }}>
            Einstellungen › E-Mail
          </Link>
          .
        </p>
      )}
      {onCancel && <CancelButton onCancel={onCancel} />}
    </>
  );
}

/** Nimmt den Fokus: Der Knopf, der das Formular geöffnet hat, ist nicht mehr da */
function CancelButton({ onCancel }: { onCancel: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  return (
    <div className="actions">
      <button type="button" className="btn" ref={button} onClick={onCancel}>
        Abbrechen
      </button>
    </div>
  );
}
