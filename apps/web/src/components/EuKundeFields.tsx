import { EU_SCHWELLE, type EuConsumerDetails, formatEuro, landName, type TaxTreatment } from "@haben/core";
import { Field } from "./Field.tsx";
import type { DetailsProps } from "./OutgoingTaxFields.tsx";
import { Select, type SelectOption } from "./Select.tsx";

const OFFEN = { value: "", label: "Noch nicht geklärt" };

const KUNDE: SelectOption[] = [
  OFFEN,
  {
    value: "privat",
    label: "Privatkunde",
    description:
      "Auch ein Verein oder eine Behörde ohne USt\u2011IdNr.; ebenso, wenn dir der Kunde bei Digitalem keine nennt, und bei Ware ein Kleinunternehmer.",
  },
  {
    value: "unternehmen",
    label: "Unternehmen",
    description: "Der Kunde kauft für sein Unternehmen und hat dir seine USt\u2011IdNr. genannt; bei Ware auch ohne, außer Kleinunternehmer.",
  },
];

const LEISTUNG: SelectOption[] = [
  OFFEN,
  {
    value: "electronic_or_distance",
    label: "Digital oder Versand",
    description: "Downloads, Software, Abos, aufgezeichnete Kurse und Telekommunikation; Ware, die du in ein anderes EU-Land schickst.",
  },
  { value: "virtual_event", label: "Live online", description: "Kurs, Vortrag oder Konzert, an dem der Kunde live über das Internet teilnimmt." },
  { value: "other_supply", label: "Andere Leistung", description: "Etwa Beratung, Gestaltung oder Reparatur; Ware, die der Kunde bei dir abholt." },
];

/** Womit die Antwort gesperrt wird; eine fremde Rechnung übernimmt man, statt sie festzuschreiben */
type Abschluss = "Festschreiben" | "Übernehmen";

/** Was die Antwort bewirkt; die Fundstellen stehen in packages/core/src/eu-schwelle.ts */
export function euKundeHinweis(antwort: EuConsumerDetails | undefined, abschluss: Abschluss = "Festschreiben"): { kunde: string; leistung: string } {
  const offen = `Nach dem ${abschluss} lässt sich die Antwort nicht mehr ändern; ohne Antwort zählt die Rechnung als ungeklärt.`;
  const kunde = !antwort
    ? offen
    : antwort.isPrivateCustomer
      ? "Die Art der Leistung entscheidet, in welchem Land die Umsatzsteuer anfällt."
      : "Zählt nicht zur Schwelle für Privatkunden in der EU.";
  switch (antwort?.supplyKind ?? null) {
    case "electronic_or_distance":
      return {
        kunde,
        leistung: `Zählt zur Schwelle von ${formatEuro(EU_SCHWELLE)} im Jahr für alle EU-Länder zusammen. Bis dahin gilt deutsche Umsatzsteuer, darüber die im Land des Kunden.`,
      };
    case "virtual_event":
      return {
        kunde,
        leistung:
          "Hier gilt ohne Schwelle die Umsatzsteuer im Land des Kunden. Haben rechnet ausländische Steuersätze noch nicht aus: Kläre die Rechnung mit deiner Steuerberatung.",
      };
    case "other_supply":
      return { kunde, leistung: "Zählt nicht zur Schwelle für Privatkunden in der EU." };
    case null:
      return { kunde, leistung: offen };
  }
}

/**
 * Privatkunde und Art der Leistung bei einem Kunden im EU-Ausland (#3656); `land` nennt euFrage. Die Antwort ist freiwillig,
 * damit eine offene Frage keine Rechnung aufhält. Bei „EU: Dienstleistung ohne Reverse Charge“ ist `land` der Leistungsort,
 * sobald er eingetragen ist, nicht das Land der Anschrift.
 */
export function EuKundeFields({
  land,
  treatment,
  abschluss,
  values,
  disabled,
  update,
}: DetailsProps & { land: string; treatment: TaxTreatment; abschluss?: Abschluss }) {
  const antwort = values.euConsumer;
  const hinweis = euKundeHinweis(antwort, abschluss);
  const amLeistungsort = treatment === "eu_sonstige" && values.foreignPlace?.country;
  const waehleKunde = (wahl: string) => update({ euConsumer: wahl === "" ? undefined : { isPrivateCustomer: wahl === "privat", supplyKind: null } });
  return (
    <>
      <Field label={amLeistungsort ? `Kunde (Leistungsort ${landName(land)})` : `Kunde in ${landName(land)}`} hint={hinweis.kunde} announceHint>
        {(control) => (
          <Select
            {...control}
            name="euKunde"
            value={!antwort ? "" : antwort.isPrivateCustomer ? "privat" : "unternehmen"}
            options={KUNDE}
            disabled={disabled}
            onChange={waehleKunde}
          />
        )}
      </Field>
      {antwort?.isPrivateCustomer && (
        <Field label="Art der Leistung" hint={hinweis.leistung} announceHint>
          {(control) => (
            <Select
              {...control}
              name="euLeistung"
              value={antwort.supplyKind ?? ""}
              options={LEISTUNG}
              disabled={disabled}
              onChange={(wahl) => update({ euConsumer: { isPrivateCustomer: true, supplyKind: (wahl || null) as EuConsumerDetails["supplyKind"] } })}
            />
          )}
        </Field>
      )}
    </>
  );
}
