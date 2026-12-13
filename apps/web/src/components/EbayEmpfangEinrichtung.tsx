import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { useAction } from "../lib/use-action.ts";
import { saveEbayEmpfangsverbindung, type getEbayLoeschmeldungen } from "../server/functions/ebay-loeschung.ts";
import { Field } from "./Field.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Select } from "./Select.tsx";
import { Status } from "./Status.tsx";
import { nachPruefung } from "../lib/felder-pruefen.ts";

type Stand = Awaited<ReturnType<typeof getEbayLoeschmeldungen>>;

export function EbayEmpfangEinrichtung({ stand }: { stand: Stand }) {
  return (
    <div className="stack">
      <p>
        <Status tone={stand.eingerichtet ? "ok" : "warn"}>{stand.eingerichtet ? "Empfang eingerichtet" : "Einrichtung unvollständig"}</Status>
      </p>
      <p>{empfangHinweis(stand)}</p>
      {stand.verbindungName && (
        <p>
          Empfangszugang: <strong>{stand.verbindungName}</strong>
          {stand.automatisch ? " · automatisch zugeordnet" : ""}
        </p>
      )}
      {stand.serverVorgabe ? (
        <p className="muted">
          Die Zuordnung ist über EBAY_DELETION_CONNECTION_ID in der Serverkonfiguration festgelegt. Entferne die Vorgabe dort, um die Verbindung hier
          auszuwählen.
        </p>
      ) : (
        (stand.verbindungen.length > 1 || (!stand.automatisch && stand.verbindungen.length > 0)) && <Empfangsauswahl key={stand.verbindungId} stand={stand} />
      )}
      <p className="muted">
        Die Verbindung muss zu derselben eBay-Entwickler-App und Umgebung wie die Meldestelle gehören. Prüfe den Empfang anschließend mit einer Testmeldung im
        eBay Developer Portal.
      </p>
    </div>
  );
}

function empfangHinweis(stand: Stand) {
  if (stand.adresseFehlt) return "Für den öffentlichen Empfang fehlen Serverangaben. Setze EBAY_DELETION_URL und EBAY_DELETION_TOKEN und starte Haben neu.";
  if (stand.einrichtungsmodus)
    return "Die Bestätigung der Meldestelle ist möglich; Meldungen werden noch nicht angenommen. Verbinde das eBay-Konto und entferne danach EBAY_DELETION_SETUP aus der Serverkonfiguration. Anschließend Haben neu starten.";
  if (!stand.verbindungId) {
    if (stand.serverVorgabe) return "Die in der Serverkonfiguration festgelegte eBay-Verbindung wurde nicht gefunden. Prüfe die Vorgabe auf dem Server.";
    return stand.verbindungen.length
      ? "Wähle die Verbindung, deren Zugang Haben zum Prüfen der eBay-Signaturen verwenden soll."
      : "Verbinde zuerst ein eBay-Konto. Eine einzelne Verbindung ordnet Haben automatisch zu.";
  }
  return "Haben kann signierte Kontolöschungs-Meldungen annehmen. Die Bestätigung der Meldestelle im eBay Developer Portal allein ersetzt nicht die Einrichtung des Empfangs.";
}

function Empfangsauswahl({ stand }: { stand: Stand }) {
  const [id, setId] = useState(stand.verbindungId);
  const save = useServerFn(saveEbayEmpfangsverbindung);
  const router = useRouter();
  const { busy, notice, run } = useAction();
  return (
    <form
      noValidate
      className="stack"
      aria-label="eBay-Empfangszugang"
      onSubmit={nachPruefung((event) => {
        event.preventDefault();
        if (id)
          void run(async () => {
            await save({ data: id });
            await router.invalidate();
          }, "Empfangszugang gespeichert.");
      })}
    >
      <Field label="Verbindung für den Empfang">
        {(control) => (
          <Select
            {...control}
            value={id}
            onChange={setId}
            disabled={busy}
            placeholder="eBay-Verbindung wählen"
            options={stand.verbindungen.map((v) => ({ value: v.id, label: v.name, description: v.sandbox ? "Sandbox" : "Production" }))}
          />
        )}
      </Field>
      <div>
        <button className="btn btn-primary" type="submit" disabled={busy || !id || id === stand.verbindungId}>
          {busy ? "Wird gespeichert …" : "Empfangszugang speichern"}
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}
