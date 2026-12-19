import { BUNDESLAENDER, type Bundesland } from "@haben/core";
import { land } from "../../lib/land.ts";
import type { ChangeEvent } from "react";
import type { loadCompany } from "../../server/modules/stammdaten/index.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { EinklappAbschnitt } from "./EinklappAbschnitt.tsx";
import { elsterHinweis } from "./ElsterLuecken.tsx";

type Firma = Awaited<ReturnType<typeof loadCompany>>;

export function Unternehmen({
  company,
  eingetragen = false,
  email,
  onEmail,
  error,
  elsterLeer,
}: {
  company: Firma;
  eingetragen?: boolean;
  email: string;
  onEmail: (email: string) => void;
  error: (name: "email") => string | undefined;
  /** Das Feld braucht ELSTER und ist leer (useLeereElsterFelder) */
  elsterLeer: (name: string) => boolean;
}) {
  return (
    <section className="form-section" aria-labelledby="company-basics">
      <h3 id="company-basics">Unternehmen</h3>
      <div className="form-row cols-2">
        <Field
          label={eingetragen ? "Firma laut Handelsregister" : "Name"}
          hint={elsterHinweis(
            elsterLeer("name"),
            eingetragen ? "Vollständiger eingetragener Wortlaut einschließlich e.K., e.Kfm. oder e.Kfr.; wird unverändert ausgegeben." : undefined,
          )}
        >
          {(control) => <input {...control} name="name" defaultValue={company.name} autoComplete="organization" />}
        </Field>
        <Field label="Art des Betriebs" hint={elsterHinweis(elsterLeer("taetigkeit"), "Für die Anlage EÜR, bei GmbH und UG der Gegenstand des Unternehmens")}>
          {(control) => <input {...control} name="taetigkeit" defaultValue={company.taetigkeit} placeholder="z. B. Softwareentwicklung" maxLength={100} />}
        </Field>
      </div>
      <div className="form-row cols-2">
        <Field label="E-Mail" error={error("email")}>
          {(control) => <input {...control} name="email" type="email" value={email} onChange={(e) => onEmail(e.target.value)} autoComplete="email" />}
        </Field>
        <Field label="Telefon" hint="Pflicht für XRechnung">
          {(control) => <input {...control} name="telefon" type="tel" defaultValue={company.telefon} autoComplete="tel" />}
        </Field>
      </div>
      <Field
        label="WEEE-Reg.-Nr."
        hint="Registrierung bei der Stiftung ear (§ 6 ElektroG), falls du Elektrogeräte in Verkehr bringst. Steht im Fuß der Belege und in der E-Rechnung."
      >
        {(control) => <input {...control} name="weeeNummer" defaultValue={company.weeeNummer} placeholder="DE 12345678" maxLength={40} />}
      </Field>
      <Field
        label="Gründungsdatum"
        hint="Datum, an dem du deine unternehmerische Tätigkeit aufgenommen hast. War eine GmbH oder UG als Vorgesellschaft schon ab der Beurkundung nach außen tätig, der Tag der Beurkundung."
      >
        {(control) => <DatumFeld {...control} name="foundedOn" min="0001-01-01" defaultValue={company.foundedOn ?? ""} />}
      </Field>
    </section>
  );
}

/** `ausSteuernummer`: Die Steuernummer gilt nur in diesem Land, das Feld ist dann gesperrt */
export function Anschrift({
  company,
  bundesland,
  onBundesland,
  ausSteuernummer,
  elsterLeer,
}: {
  company: Firma;
  bundesland: Bundesland | null;
  onBundesland: (land: Bundesland | null) => void;
  ausSteuernummer: boolean;
  elsterLeer: (name: string) => boolean;
}) {
  return (
    <section className="form-section" aria-labelledby="company-address">
      <h3 id="company-address">Anschrift</h3>
      <Field label="Straße und Hausnummer" hint={elsterHinweis(elsterLeer("strasse"))}>
        {(control) => <input {...control} name="strasse" defaultValue={company.strasse} autoComplete="street-address" />}
      </Field>
      <div className="form-row cols-place">
        <Field label="PLZ" hint={elsterHinweis(elsterLeer("plz"))}>
          {(control) => <input {...control} name="plz" defaultValue={company.plz} inputMode="numeric" autoComplete="postal-code" />}
        </Field>
        <Field label="Ort" hint={elsterHinweis(elsterLeer("ort"))}>
          {(control) => <input {...control} name="ort" defaultValue={company.ort} autoComplete="address-level2" />}
        </Field>
        <Field label="Bundesland" hint={ausSteuernummer ? "Aus der Steuernummer" : elsterHinweis(elsterLeer("bundesland"))}>
          {(control) => (
            <>
              {ausSteuernummer && <input type="hidden" name="bundesland" value={bundesland ?? ""} />}
              <select
                {...control}
                name={ausSteuernummer ? undefined : "bundesland"}
                value={bundesland ?? ""}
                onChange={(e) => onBundesland((e.target.value || null) as Bundesland | null)}
                disabled={ausSteuernummer}
              >
                <option value="">Bitte wählen</option>
                {Object.entries(BUNDESLAENDER).map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </>
          )}
        </Field>
      </div>
    </section>
  );
}

export type PostanschriftWerte = Record<"adresszusatz" | "strasse" | "plz" | "ort", string>;

export const postanschriftAus = (company: Firma): PostanschriftWerte => ({
  adresszusatz: company.postanschriftAdresszusatz,
  strasse: company.postanschriftStrasse,
  plz: company.postanschriftPlz,
  ort: company.postanschriftOrt,
});

/** Halbe Postanschrift: Straße, PLZ und Ort nur zusammen, wie der Server und CHECK company_postanschrift_ganz (#923) */
export function postanschriftFehler(werte: PostanschriftWerte): Record<"postanschrift-strasse" | "postanschrift-plz", string | null> {
  const teile = [werte.strasse, werte.plz, werte.ort].map((teil) => teil.trim() !== "");
  return {
    "postanschrift-strasse": new Set(teile).size > 1 ? "Straße, PLZ und Ort angeben oder alle drei leer lassen." : null,
    "postanschrift-plz": land.firmenPlz.muster.test(werte.plz.trim()) ? null : `${land.firmenPlz.meldung}.`,
  };
}

/** Wie die Absenderzeile der Belege: Name · Zusatz · Straße · PLZ Ort; ohne eigene Straße die Anschrift oben */
export function absenderzeile(name: string, werte: PostanschriftWerte, firma: { strasse: string; plz: string; ort: string }): string {
  const eigene = werte.strasse.trim() !== "";
  const strasse = eigene ? werte.strasse : firma.strasse;
  const ort = [eigene ? werte.plz : firma.plz, eigene ? werte.ort : firma.ort]
    .map((teil) => teil.trim())
    .filter(Boolean)
    .join(" ");
  return [name, werte.adresszusatz, strasse, ort]
    .map((teil) => teil.trim())
    .filter(Boolean)
    .join(" · ");
}

/**
 * Abweichende Postanschrift (#923): eingeklappt unter der Anschrift, die Felder in der Reihenfolge des Belegs. Sie steht auf
 * Rechnung, Angebot, Auftragsbestätigung, Lieferschein und Mahnung; ELSTER, Lohn und Bescheinigungen nehmen die Anschrift oben.
 */
export function Postanschrift({
  company,
  werte,
  onWerte,
  error,
  offen,
  onOffen,
}: {
  company: Firma;
  werte: PostanschriftWerte;
  onWerte: (werte: PostanschriftWerte) => void;
  error: (name: "postanschrift-strasse" | "postanschrift-plz") => string | undefined;
  offen: boolean;
  onOffen: (offen: boolean) => void;
}) {
  const setze = (feld: keyof PostanschriftWerte) => (event: ChangeEvent<HTMLInputElement>) => onWerte({ ...werte, [feld]: event.target.value });
  const eigene = [werte.adresszusatz, werte.strasse].some((teil) => teil.trim() !== "");
  const kurz = eigene
    ? [werte.adresszusatz, werte.strasse, [werte.plz, werte.ort].join(" ")]
        .map((t) => t.trim())
        .filter(Boolean)
        .join(" · ")
    : "keine";
  return (
    <EinklappAbschnitt id="company-postanschrift" titel="Abweichende Postanschrift" kurz={kurz} offen={offen} onOffen={onOffen}>
      <p className="field-hint">
        Für Rechnung, Angebot, Auftragsbestätigung, Lieferschein und Mahnung, etwa „c/o“ bei einem Dienstleister oder ein Postfach. Leer steht dort die
        Anschrift oben; ELSTER, Lohn und Bescheinigungen nehmen immer die Anschrift oben.
      </p>
      <Field label="Adresszusatz">
        {(control) => (
          <input
            {...control}
            name="postanschriftAdresszusatz"
            value={werte.adresszusatz}
            onChange={setze("adresszusatz")}
            maxLength={100}
            autoComplete="section-post address-line2"
          />
        )}
      </Field>
      <Field label="Straße und Hausnummer oder Postfach" error={error("postanschrift-strasse")}>
        {(control) => (
          <input
            {...control}
            name="postanschriftStrasse"
            value={werte.strasse}
            onChange={setze("strasse")}
            maxLength={200}
            autoComplete="section-post address-line1"
          />
        )}
      </Field>
      <div className="form-row cols-place">
        <Field label="PLZ" error={error("postanschrift-plz")}>
          {(control) => (
            <input {...control} name="postanschriftPlz" value={werte.plz} onChange={setze("plz")} inputMode="numeric" autoComplete="section-post postal-code" />
          )}
        </Field>
        <Field label="Ort">
          {(control) => (
            <input {...control} name="postanschriftOrt" value={werte.ort} onChange={setze("ort")} maxLength={100} autoComplete="section-post address-level2" />
          )}
        </Field>
      </div>
      <p className="field-hint">Absenderzeile auf den Belegen: {absenderzeile(company.name, werte, company)}</p>
    </EinklappAbschnitt>
  );
}
