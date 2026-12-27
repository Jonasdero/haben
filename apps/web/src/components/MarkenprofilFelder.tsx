import { type Dispatch, type Ref, type SetStateAction, useId } from "react";
import { Field } from "./Field.tsx";
import { kostenstellenEintraege, type KostenstellenWahlwert } from "./KostenstelleWahl.tsx";
import type { MarkenprofilZeile } from "./MarkenprofileCard.tsx";
import { Select } from "./Select.tsx";

export type MarkenprofilEingabe = Omit<MarkenprofilZeile, "id" | "isDefault">;

/** Name, Marke, Kontaktangaben, Zahlungskonto und Kostenstellen eines Profils */
export function MarkenprofilFelder({
  namensfeld,
  eingabe,
  setEingabe,
  error,
  bankverbindungen,
  kostenstellen,
}: {
  namensfeld: Ref<HTMLInputElement>;
  eingabe: MarkenprofilEingabe;
  setEingabe: Dispatch<SetStateAction<MarkenprofilEingabe>>;
  error: (feld: "name" | "email") => string | undefined;
  bankverbindungen: { id: string; bezeichnung: string }[];
  kostenstellen: readonly KostenstellenWahlwert[];
}) {
  const setze = (feld: keyof MarkenprofilEingabe) => (value: string) => setEingabe((e) => ({ ...e, [feld]: value }));
  return (
    <>
      <div className="form-row cols-2">
        <Field label="Name" hint="Für die Auswahl, steht nicht auf dem Beleg" error={error("name")}>
          {(control) => <input {...control} ref={namensfeld} value={eingabe.name} maxLength={60} onChange={(e) => setze("name")(e.target.value)} />}
        </Field>
        <Field label="Marke" hint="Für die Fußzeile ({marke}) und eigene Layouts; leer = keine">
          {(control) => <input {...control} value={eingabe.brand} maxLength={120} onChange={(e) => setze("brand")(e.target.value)} />}
        </Field>
      </div>
      <div className="form-row cols-2">
        <Field label="E-Mail" hint="Statt der aus den Firmendaten, auch in der E-Rechnung" error={error("email")}>
          {(control) => (
            <input {...control} type="email" value={eingabe.email} maxLength={320} autoCapitalize="off" onChange={(e) => setze("email")(e.target.value)} />
          )}
        </Field>
        <Field label="Telefon" hint="Statt der aus den Firmendaten">
          {(control) => <input {...control} type="tel" value={eingabe.phone} maxLength={40} onChange={(e) => setze("phone")(e.target.value)} />}
        </Field>
      </div>
      <div className="form-row cols-2">
        <Field label="Website" hint="Für die Fußzeile ({website}) und eigene Layouts">
          {(control) => <input {...control} value={eingabe.website} maxLength={200} autoCapitalize="off" onChange={(e) => setze("website")(e.target.value)} />}
        </Field>
        <Field label="Zahlungskonto" hint="Gilt, wenn am Beleg keins gewählt ist">
          {(control) => (
            <Select
              {...control}
              value={eingabe.bankverbindungId ?? ""}
              options={[{ value: "", label: "Standard aus den Firmendaten" }, ...bankverbindungen.map((b) => ({ value: b.id, label: b.bezeichnung }))]}
              onChange={(value) => setEingabe((alt) => ({ ...alt, bankverbindungId: value || null }))}
            />
          )}
        </Field>
      </div>
      <ProfilKostenstellen eingabe={eingabe} setEingabe={setEingabe} kostenstellen={kostenstellen} />
    </>
  );
}

const KOSTENFELDER = [
  { dimension: "kost1", feld: "defaultKost1Id" },
  { dimension: "kost2", feld: "defaultKost2Id" },
] as const;

/** KOST1 und KOST2 des Profils, beide freiwillig; ein Feld steht da, sobald es dafür eine Kostenstelle gibt */
function ProfilKostenstellen({
  eingabe,
  setEingabe,
  kostenstellen,
}: {
  eingabe: MarkenprofilEingabe;
  setEingabe: Dispatch<SetStateAction<MarkenprofilEingabe>>;
  kostenstellen: readonly KostenstellenWahlwert[];
}) {
  const hinweis = useId();
  const felder = KOSTENFELDER.map(({ dimension, feld }) => {
    const value = eingabe[feld] ?? "";
    return { dimension, feld, value, options: kostenstellenEintraege(kostenstellen, value, dimension) };
  }).filter(({ options }) => options.length > 1);
  if (felder.length === 0) return null;
  const archiviert = felder.some(({ value }) => kostenstellen.some((k) => k.id === value && k.archivedAt));
  return (
    <div className="field-group">
      <div className="form-row cols-2">
        {felder.map(({ dimension, feld, value, options }) => (
          <Field key={feld} label={`Kostenstelle (${dimension.toUpperCase()})`} describedBy={hinweis}>
            {(control) => <Select {...control} value={value} options={options} onChange={(id) => setEingabe((alt) => ({ ...alt, [feld]: id || null }))} />}
          </Field>
        ))}
      </div>
      <p id={hinweis} className="field-hint">
        Vorgabe für neue Rechnungspositionen. Den Umsatz der Marke zeigt Auswertungen › Kostenstellen.
        {archiviert && " Eine archivierte Kostenstelle wird nicht mehr vorgegeben."}
      </p>
    </div>
  );
}
