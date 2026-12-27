import { vatTerritoriesFor, vatTerritory, type VatTerritory } from "@haben/core";
import { useEffect, useId, useRef, useState } from "react";
import { searchOptions } from "../lib/combobox.ts";
import { orteZuPlz } from "../lib/plz-orte.ts";
import type { Contact, ContactInput } from "../server/modules/stammdaten/index.ts";
import { Combobox } from "./Combobox.tsx";
import { Field, type FieldControlProps } from "./Field.tsx";
import { LandCombobox } from "./LandCombobox.tsx";
import { VatTerritoryField } from "./VatTerritoryField.tsx";
import { VatTerritoryHint } from "./VatTerritoryHint.tsx";

export function useContactAddress(initial: ContactInput, contact: Contact | null, onLandChange: () => void) {
  const [plz, setPlz] = useState(initial.plz);
  const [land, setLand] = useState(initial.land);
  const [gebiet, setGebiet] = useState<VatTerritory | null>(initial.vatTerritory ?? null);
  const [bestaetigt, setBestaetigt] = useState(Boolean(contact?.vatTerritory));
  const adresseGeaendert = () => setBestaetigt(false);
  return {
    plz,
    land,
    gebiet,
    bestaetigt,
    setBestaetigt,
    adresseGeaendert,
    bestaetigungsProblem: gebiet && !bestaetigt ? "Bestätige die Zuordnung zum Sondergebiet oder entferne die Angabe." : null,
    waehleGebiet(value: VatTerritory | null) {
      setGebiet(value);
      adresseGeaendert();
    },
    waehleLand(value: string) {
      if (value === land) return;
      setLand(value);
      if (gebiet && !vatTerritoriesFor(value).includes(gebiet)) setGebiet(null);
      adresseGeaendert();
      onLandChange();
    },
    aenderePlz(value: string) {
      setPlz(value);
      adresseGeaendert();
    },
  };
}

/**
 * Anschrift mit PLZ-Hinweis und manueller Gebietsangabe, auch im Dialog für einen neuen Kontakt.
 * `autoComplete="off"`: Der Browser füllte sonst die eigene Anschrift ein (#2108).
 */
export function ContactAddressFields({
  initial,
  address,
  onOrt,
  plzFehler,
  bestaetigungsFehler,
}: {
  initial: { adresszusatz?: string; strasse: string; ort: string };
  address: ReturnType<typeof useContactAddress>;
  onOrt: (ort: string) => void;
  plzFehler: string | undefined;
  bestaetigungsFehler: string | undefined;
}) {
  const hintId = useId();
  const { land, plz, gebiet, bestaetigt, adresseGeaendert, waehleLand, aenderePlz, waehleGebiet, setBestaetigt } = address;
  const confirmed = bestaetigt ? gebiet : null;
  const describedBy = vatTerritory(land, plz, confirmed) ? hintId : undefined;
  const [ort, setOrt] = useState(initial.ort);
  const ortSetzen = (wert: string) => {
    setOrt(wert);
    if (wert !== ort) adresseGeaendert();
    onOrt(wert);
  };
  return (
    <section className="form-section" aria-labelledby="contact-address">
      <h2 id="contact-address">Anschrift</h2>
      <Field label="Adresszusatz" hint="c/o, Gebäude, Stockwerk">
        {(control) => (
          <input {...control} name="adresszusatz" defaultValue={initial.adresszusatz ?? ""} maxLength={100} autoComplete="off" onChange={adresseGeaendert} />
        )}
      </Field>
      <Field label="Straße und Hausnummer">
        {(control) => <input {...control} name="strasse" defaultValue={initial.strasse} autoComplete="off" onChange={adresseGeaendert} />}
      </Field>
      <div className="form-row cols-address">
        <Field label="PLZ" describedBy={describedBy} error={plzFehler}>
          {(control) => (
            <input
              {...control}
              name="plz"
              value={plz}
              onChange={(event) => aenderePlz(event.target.value)}
              autoComplete="off"
              // Ziffernblock nur für deutsche PLZ; britische und niederländische haben Buchstaben
              inputMode={land === "DE" ? "numeric" : "text"}
            />
          )}
        </Field>
        <Field label="Ort">
          {(control) =>
            land === "DE" ? (
              <OrtCombobox {...control} plz={plz} value={ort} onOrt={ortSetzen} />
            ) : (
              <input {...control} name="ort" value={ort} onChange={(event) => ortSetzen(event.target.value)} autoComplete="off" />
            )
          }
        </Field>
        <Field label="Land" describedBy={describedBy}>
          {(control) => <LandCombobox {...control} name="land" value={land} onChoose={waehleLand} />}
        </Field>
      </div>
      <VatTerritoryHint id={hintId} country={land} postalCode={plz} confirmed={confirmed} />
      <VatTerritoryField country={land} value={gebiet} onChange={waehleGebiet} />
      {gebiet && (
        <Field label="Sondergebiet bestätigen" error={bestaetigungsFehler}>
          {(control) => (
            <select
              {...control}
              name="vatTerritoryConfirmed"
              value={bestaetigt ? "ja" : ""}
              onChange={(event) => setBestaetigt(event.target.value === "ja")}
              aria-required="true"
            >
              <option value="">Noch nicht bestätigt</option>
              <option value="ja">Anschrift liegt im Sondergebiet</option>
            </select>
          )}
        </Field>
      )}
    </section>
  );
}

/**
 * Ort mit Vorschlägen zur deutschen PLZ (#2393): freier Text bleibt gültig, gewählt wird nur ausdrücklich, über Pfeile
 * und Enter, Tab oder Klick. Ohne Netz: Die Vorschläge lesen die Liste `plz-orte-de.json` (GeoNames, CC BY 4.0), der
 * Browser ruft nichts nach außen auf.
 */
function OrtCombobox({ plz, value, onOrt, ...control }: FieldControlProps & { plz: string; value: string; onOrt: (ort: string) => void }) {
  const orte = useOrteZuPlz(plz);
  // Eine korrigierte PLZ schlägt ihre Orte vor, auch wenn im Feld noch der alte steht: Dann filtert die Liste nicht nach ihm
  const letztePlz = useRef(plz);
  const [alleOrte, setAlleOrte] = useState(false);
  useEffect(() => {
    if (letztePlz.current === plz) return;
    letztePlz.current = plz;
    setAlleOrte(true);
  }, [plz]);
  const waehlen = (ort: string) => {
    setAlleOrte(false);
    onOrt(ort);
  };
  return (
    <>
      <Combobox
        {...control}
        freeText
        commitOnTab
        // Die Orte sind nur Vorschläge: kein Pfeil wie bei der Auswahl „Land“, ein getippter Ort gilt ebenso
        className="combobox-no-arrow"
        value={value}
        onInput={(text) => {
          setAlleOrte(false);
          onOrt(text);
        }}
        search={() => searchOptions(orte, alleOrte ? "" : value, (ort) => [ort])}
        describe={(ort: string) => ({ key: ort, label: ort })}
        onPick={waehlen}
      />
      {/* Der getippte oder gewählte Ort, wie das Formular ihn aus FormData liest */}
      <input type="hidden" name="ort" value={value} />
    </>
  );
}

/** Die Orte zur PLZ, sobald die Liste geladen ist; bis dahin und für eine andere PLZ keine */
function useOrteZuPlz(plz: string): readonly string[] {
  const [gefunden, setGefunden] = useState<{ plz: string; orte: readonly string[] }>({ plz: "", orte: [] });
  useEffect(() => {
    let aktuell = true;
    void orteZuPlz(plz).then((orte) => {
      if (aktuell) setGefunden({ plz, orte });
    });
    return () => {
      aktuell = false;
    };
  }, [plz]);
  return gefunden.plz === plz ? gefunden.orte : [];
}
