import { MAX_MAIL_SIGNATURE } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { hatSignatur } from "../lib/marken-versand.ts";
import { useAction } from "../lib/use-action.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { useJeMarke } from "../lib/use-je-marke.ts";
import { type getMailSettings, saveMailSignatureFn } from "../server/functions/mail.ts";
import { Field } from "./Field.tsx";
import { type MarkenprofilOption, MarkenprofilWahl } from "./MarkenprofilWahl.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";

type Settings = Awaited<ReturnType<typeof getMailSettings>>["settings"];
type Markenprofil = MarkenprofilOption & { mailSignature: string; logo: string | null };

interface Props {
  markenprofile: Markenprofil[];
  /** Haben setzt die Pflichtangaben der Firma selbst darunter (§ 35a GmbHG) */
  pflichtangaben: boolean;
}

/**
 * Signatur unter Mails an Kunden (#4021): reiner Text, auf Wunsch mit dem Logo aus der Beleggestaltung. Ein Markenprofil
 * (#245) kann eine eigene haben. Speichert für sich, ohne den Zugang.
 */
export function SignaturCard({ settings, ...props }: Props & { settings: Settings }) {
  return (
    <section className="card" aria-labelledby="signatur-heading">
      <h2 id="signatur-heading">Signatur</h2>
      {settings ? (
        <SignaturForm stored={settings} {...props} />
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          Richte zuerst den E-Mail-Versand ein; dann lässt sich hier die Signatur unter E-Mails an Kunden festlegen.
        </p>
      )}
    </section>
  );
}

function SignaturForm({ stored, markenprofile, pflichtangaben }: Props & { stored: NonNullable<Settings> }) {
  const router = useRouter();
  const save = useServerFn(saveMailSignatureFn);
  const [signature, setSignature] = useState(stored.signature);
  const [signatureLogo, setSignatureLogo] = useState(stored.signatureLogo);
  const marke = useJeMarke(markenprofile, (p) => p.mailSignature, hatSignatur);
  const { busy, notice, setNotice, run } = useAction();
  useFokusNachSperre(busy);

  const mehrere = markenprofile.length > 1;
  // Ohne Empfänger gibt es keine Test-Mail, und die des Zugangs zeigt nie die eigene Signatur eines Profils
  const testMailHinweis =
    stored.reminderTo && (mehrere || !marke.waehlbar) ? ` Wie sie ankommt, zeigt die Test-Mail oben${mehrere ? " beim jeweiligen Profil" : ""}.` : "";

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await save({ data: { signature, signatureLogo, marken: marke.geaendert.map(({ id, wert }) => ({ id, signature: wert })) } });
      setNotice({ tone: "ok", text: `Signatur gespeichert.${testMailHinweis}` });
      await router.invalidate();
    });
  }

  return (
    <form className="stack" style={{ gap: 12 }} onSubmit={onSubmit} noValidate aria-label="Signatur">
      <p className="small muted" style={{ margin: 0 }}>
        Steht unter jeder E-Mail mit Rechnung, Angebot oder Mahnung. Was du hier einträgst, nimm aus den E-Mail-Vorlagen heraus, sonst steht es doppelt da. Auch
        der Standardtext endet mit dem Firmennamen.
        {pflichtangaben && " Die Pflichtangaben der Firma (Sitz, Register) setzt Haben weiter selbst darunter."}
      </p>
      {marke.waehlbar && (
        <MarkenprofilWahl
          profile={markenprofile}
          value={marke.profil}
          onChange={marke.setProfil}
          hint={marke.profil ? "Gilt nur für dieses Profil" : "Gilt für jedes Profil ohne eigene Signatur"}
          eigenes={(id) => (markenprofile.some((p) => p.id === id && hatSignatur(p)) ? "eigene Signatur" : undefined)}
        />
      )}
      <Field label="Text" hint={marke.wert === null ? "Leer: keine Signatur" : "Leer: Signatur für alle Marken"}>
        {(control) => (
          <textarea
            {...control}
            value={marke.wert ?? signature}
            onChange={(e) => (marke.wert === null ? setSignature : marke.setWert)(e.target.value)}
            rows={6}
            maxLength={MAX_MAIL_SIGNATURE}
            placeholder={(marke.wert !== null && signature) || BEISPIEL}
          />
        )}
      </Field>
      <div className="checkbox-hinted">
        <label className="checkbox">
          <input type="checkbox" checked={signatureLogo} onChange={(e) => setSignatureLogo(e.target.checked)} aria-describedby="signatur-logo-hint" />
          Logo in der Signatur zeigen
        </label>
        <span id="signatur-logo-hint" className="field-hint">
          <LogoHinweis markenprofile={markenprofile} />
        </span>
      </div>
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Signatur speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}

const BEISPIEL = "Max Mustermann\nMusterberatung\nwww.example.com";

/** Woher das Logo kommt und welchem Profil es fehlt; der Schalter gilt für alle Marken */
function LogoHinweis({ markenprofile }: { markenprofile: Markenprofil[] }) {
  const ohne = markenprofile.filter((p) => !p.logo);
  const gestaltung = (
    <Link to="/einstellungen" search={{ bereich: "gestaltung" }}>
      Beleggestaltung
    </Link>
  );
  if (ohne.length === markenprofile.length) return <>In der {gestaltung} liegt noch kein Logo. Bis dahin geht die E-Mail ohne Bild hinaus.</>;
  if (markenprofile.length === 1) return <>Über dem Text steht das Logo aus der {gestaltung}.</>;
  return (
    <>
      Gilt für alle Marken: Über dem Text steht das Logo der Marke aus der {gestaltung}.
      {ohne.length > 0 && ` Ohne Logo: ${ohne.map((p) => p.name).join(", ")}.`}
    </>
  );
}
