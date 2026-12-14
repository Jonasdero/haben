import { landName, plzProblem } from "@haben/core";
import { useId } from "react";
import { lieferVorgabe } from "../lib/invoice.ts";
import type { DraftInput } from "../server/modules/rechnungen/index.ts";
import type { Lieferanschrift } from "../server/modules/stammdaten/index.ts";
import { Field } from "./Field.tsx";
import { LandCombobox } from "./LandCombobox.tsx";
import { Optionsfelder } from "./Optionsfelder.tsx";
import { Select } from "./Select.tsx";

/**
 * Lieferanschrift am Beleg (#913): „Wie Rechnungsanschrift“, eine gespeicherte des Kunden oder eine nur für diesen Beleg,
 * in Rechnung und Angebot. Der Beleg speichert immer eine Kopie; welche Art gewählt ist, ergibt sich beim Öffnen daraus,
 * ob die Kopie einer gespeicherten gleicht. Im PDF steht sie im Kopfblock, in der E-Rechnung als BT-70 und BG-15. Die
 * Umsatzsteuer richtet sich weiter nach dem Kunden; liegt die Lieferanschrift in einem anderen Land, sagt das nur ein Hinweis.
 */
export interface AnschriftWerte {
  name: string;
  adresszusatz: string;
  strasse: string;
  plz: string;
  ort: string;
  land: string;
}

export type DeliveryArt = "kunde" | "gespeichert" | "abweichend";

export interface DeliveryValues extends AnschriftWerte {
  art: DeliveryArt;
}

type DeliveryAddress = NonNullable<DraftInput["deliveryAddress"]>;

export function anschriftWerte(address: Partial<AnschriftWerte> | null | undefined): AnschriftWerte {
  return {
    name: address?.name ?? "",
    adresszusatz: address?.adresszusatz ?? "",
    strasse: address?.strasse ?? "",
    plz: address?.plz ?? "",
    ort: address?.ort ?? "",
    land: address?.land ?? "DE",
  };
}

const FELDER = ["name", "adresszusatz", "strasse", "plz", "ort", "land"] as const;

/** Index der gespeicherten Lieferanschrift, die dieser gleicht, sonst -1 */
export function gespeicherteIndex(werte: AnschriftWerte, saved: readonly Lieferanschrift[]): number {
  const a = anschriftWerte(werte);
  return saved.findIndex((s) => FELDER.every((feld) => anschriftWerte(s)[feld] === a[feld]));
}

/** Werte beim Öffnen: gleicht die Kopie am Beleg einer gespeicherten des Kunden, gilt sie als gespeicherte */
export function deliveryValues(address: DeliveryAddress | null | undefined, saved: readonly Lieferanschrift[] = []): DeliveryValues {
  const werte = anschriftWerte(address);
  if (!address) return { art: "kunde", ...werte };
  return { art: gespeicherteIndex(werte, saved) >= 0 ? "gespeichert" : "abweichend", ...werte };
}

/** Vorgabe beim Wählen des Kunden: seine gespeicherte Vorgabe, sonst „Wie Rechnungsanschrift“ */
export function deliveryVorgabe(saved: readonly Lieferanschrift[] | undefined): DeliveryValues {
  return deliveryValues(lieferVorgabe(saved), saved);
}

/**
 * Lieferanschrift nach dem Wechsel zu einem anderen Kunden: seine Vorgabe; ohne Vorgabe fällt nur eine gespeicherte des
 * bisherigen weg, eine nur für diesen Beleg eingetippte bleibt. Rechnungseditor und freier Lieferschein (#390)
 */
export function deliveryNachKundenwechsel(bisher: DeliveryValues, saved: readonly Lieferanschrift[] | undefined): DeliveryValues {
  const vorgabe = deliveryVorgabe(saved);
  return vorgabe.art === "gespeichert" || bisher.art === "gespeichert" ? vorgabe : bisher;
}

/** Was der Entwurf speichert; „Wie Rechnungsanschrift“ ist null, die eingegebenen Felder bleiben im Editor stehen */
export function deliveryAddressInput(value: DeliveryValues): DeliveryAddress | null {
  if (value.art === "kunde") return null;
  const { art: _art, ...address } = value;
  return address;
}

/** Fehler der Felder einer Anschrift; Ort und PLZ verlangt die XRechnung (BR-DE-10, BR-DE-11) */
export function anschriftFehler(value: AnschriftWerte) {
  const fehlt = (text: string, satz: string) => (text.trim() ? null : satz);
  return {
    deliveryName: fehlt(value.name, "Trag ein, an wen geliefert wird."),
    deliveryStrasse: fehlt(value.strasse, "Trag Straße und Hausnummer der Lieferanschrift ein."),
    deliveryPlz: fehlt(value.plz, "Trag die PLZ der Lieferanschrift ein.") ?? plzProblem(value.land, value.plz),
    deliveryOrt: fehlt(value.ort, "Trag den Ort der Lieferanschrift ein."),
  };
}

/** Fehler vor dem Speichern: an den Feldern nur für diesen Beleg, bei einer gespeicherten an deren Auswahl */
export function deliveryErrors(value: DeliveryValues) {
  const felder = anschriftFehler(value);
  const keine = { deliveryName: null, deliveryStrasse: null, deliveryPlz: null, deliveryOrt: null };
  const unvollstaendig = Object.values(felder).some(Boolean);
  return {
    ...(value.art === "abweichend" ? felder : keine),
    deliveryGespeichert:
      value.art === "gespeichert" && unvollstaendig
        ? "Die gespeicherte Lieferanschrift ist unvollständig. Ergänze sie am Kontakt oder wähle „Nur für diesen Beleg“."
        : null,
  };
}

/** Eine Zeile wie im Briefkopf, ohne Empfänger: „Lagerweg 7, 80331 München, Deutschland“ */
export function anschriftZeile(a: AnschriftWerte): string {
  return [a.adresszusatz, a.strasse, `${a.plz} ${a.ort}`.trim(), a.land === "DE" ? "" : landName(a.land)].filter(Boolean).join(", ");
}

type FehlerSchluessel = keyof ReturnType<typeof anschriftFehler>;

/** Empfänger, Adresszusatz, Straße, PLZ, Ort und Land; im Editor und in der Karte am Kontakt. „Empfänger“ heißt `deliveryAddress` wie der Pfad eines Fehlers vom Server: Dorthin setzt der Editor den Fokus */
export function AnschriftFelder({
  value,
  onChange,
  error,
  landDescribedBy,
  autoFocus = false,
}: {
  value: AnschriftWerte;
  onChange: (patch: Partial<AnschriftWerte>) => void;
  error: (key: FehlerSchluessel) => string | undefined;
  landDescribedBy?: string | undefined;
  /** In der Karte am Kontakt: Öffnen setzt den Fokus in „Empfänger“ */
  autoFocus?: boolean;
}) {
  const text = (key: "name" | "adresszusatz" | "strasse" | "plz" | "ort") => ({
    value: value[key],
    onChange: (e: { target: { value: string } }) => onChange({ [key]: e.target.value }),
    autoComplete: "off",
  });
  return (
    <>
      <Field
        label="Empfänger"
        hint="Firma oder Name am Lieferort, etwa „Musterbau GmbH, Lager Süd“"
        error={error("deliveryName")}
        style={{ gridColumn: "1 / -1" }}
      >
        {(control) => <input {...control} {...text("name")} name="deliveryAddress" maxLength={200} autoFocus={autoFocus} />}
      </Field>
      <Field label="Adresszusatz (optional)" hint="Abteilung, c/o, Tor, Gebäude" style={{ gridColumn: "1 / -1" }}>
        {(control) => <input {...control} {...text("adresszusatz")} maxLength={100} />}
      </Field>
      <Field label="Straße und Hausnummer" error={error("deliveryStrasse")} style={{ gridColumn: "1 / -1" }}>
        {(control) => <input {...control} {...text("strasse")} maxLength={200} />}
      </Field>
      <div className="form-row cols-address" style={{ gridColumn: "1 / -1" }}>
        <Field label="PLZ" error={error("deliveryPlz")}>
          {(control) => <input {...control} {...text("plz")} maxLength={10} inputMode={value.land === "DE" ? "numeric" : "text"} />}
        </Field>
        <Field label="Ort" error={error("deliveryOrt")}>
          {(control) => <input {...control} {...text("ort")} maxLength={100} />}
        </Field>
        <Field label="Land" describedBy={landDescribedBy}>
          {(control) => <LandCombobox {...control} name="deliveryLand" value={value.land} onChoose={(land) => onChange({ land })} />}
        </Field>
      </div>
    </>
  );
}

export function DeliveryAddressFields({
  value,
  onChange,
  customerLand,
  saved,
  error,
  disabled = false,
}: {
  value: DeliveryValues;
  onChange: (value: DeliveryValues) => void;
  /** Land des Kunden; weicht das der Lieferanschrift ab, erscheint der Hinweis zur Umsatzsteuer */
  customerLand: string | undefined;
  /** Gespeicherte Lieferanschriften des Kunden (#913); ohne fehlt die Art „Gespeicherte Anschrift“ */
  saved: readonly Lieferanschrift[];
  error: (key: keyof ReturnType<typeof deliveryErrors>) => string | undefined;
  disabled?: boolean;
}) {
  const hintId = useId();
  const set = (patch: Partial<DeliveryValues>) => onChange({ ...value, ...patch });
  const anderesLand = value.art !== "kunde" && customerLand !== undefined && value.land !== customerLand;
  const gewaehlt = gespeicherteIndex(value, saved);
  const arten: { value: DeliveryArt; label: string }[] = [
    { value: "kunde", label: "Wie Rechnungsanschrift" },
    ...(saved.length > 0 || value.art === "gespeichert" ? [{ value: "gespeichert" as const, label: "Gespeicherte Anschrift" }] : []),
    { value: "abweichend", label: "Nur für diesen Beleg" },
  ];

  function waehleArt(art: DeliveryArt) {
    // Eine gespeicherte übernimmt die Vorgabe, sonst die erste; „Nur für diesen Beleg“ behält, was dasteht, zum Ändern
    if (art === "gespeichert" && gewaehlt < 0 && saved.length > 0) onChange({ art, ...anschriftWerte(saved.find((s) => s.vorgabe) ?? saved[0]) });
    else set({ art });
  }

  return (
    <fieldset className="fieldset-plain form-grid delivery-address" disabled={disabled} style={{ gridColumn: "1 / -1" }}>
      <div style={{ gridColumn: "1 / -1" }}>
        <Optionsfelder label="Lieferanschrift" options={arten} value={value.art} onChange={waehleArt} />
      </div>
      {value.art === "gespeichert" && (
        <Field
          label="Gespeicherte Lieferanschrift"
          hint={gewaehlt >= 0 ? anschriftZeile(value) : "Am Kontakt angelegt; der Beleg speichert eine Kopie."}
          error={error("deliveryGespeichert")}
          describedBy={anderesLand ? hintId : undefined}
          style={{ gridColumn: "1 / -1" }}
        >
          {(control) => (
            <Select
              {...control}
              value={gewaehlt >= 0 ? String(gewaehlt) : null}
              placeholder="Lieferanschrift wählen"
              disabled={disabled}
              options={saved.map((s, i) => ({
                value: String(i),
                // Nur der Empfänger: am Handy schnitte ein längeres Label gerade den Ort ab, die Zeile darunter nennt ihn
                label: s.name,
                description: [anschriftZeile(anschriftWerte(s)), s.vorgabe ? "Vorgabe" : ""].filter(Boolean).join(" · "),
              }))}
              onChange={(i) => onChange({ art: "gespeichert", ...anschriftWerte(saved[Number(i)]) })}
            />
          )}
        </Field>
      )}
      {value.art === "abweichend" && <AnschriftFelder value={value} onChange={set} error={error} landDescribedBy={anderesLand ? hintId : undefined} />}
      {anderesLand && (
        <p id={hintId} className="field-hint" style={{ gridColumn: "1 / -1", margin: 0 }}>
          Die Lieferung geht nach {landName(value.land)}, der Kunde sitzt in {landName(customerLand)}. Die Umsatzsteuer richtet sich weiter nach dem Kunden;
          prüfe, ob die gewählte Umsatzsteuer passt.
        </p>
      )}
    </fieldset>
  );
}
