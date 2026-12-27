import {
  EU_SUPPLY_KINDS,
  mitEuFrage,
  section4Note,
  section4ProvisionSchema,
  TAX_TREATMENTS,
  VAT_TERRITORIES,
  vatTerritoriesFor,
  type OutgoingTaxDetails,
  type TaxTreatment,
  type VatTerritory,
} from "@haben/core";
import { LAENDERCODES } from "@haben/dokumente";
import { z } from "zod";

/** Antwort zu einem Kunden im EU-Ausland (#3656); auch in den Angaben zu einer Fremdrechnung */
export const euConsumerSchema = z
  .strictObject({ isPrivateCustomer: z.boolean(), supplyKind: z.enum(EU_SUPPLY_KINDS).nullable() })
  .refine(({ isPrivateCustomer, supplyKind }) => isPrivateCustomer || supplyKind === null, {
    path: ["supplyKind"],
    message: "Die Art der Leistung gehört nur zu einem Privatkunden.",
  })
  .describe("Kunde im EU-Ausland ohne Reverse Charge: Privatkunde und Art der Leistung, für die Schwelle von 10.000 €; ohne Angabe ungeklärt");

/** Keine Auswertung des bisherigen Freitexts; null bleibt eine ungeklärte Zuordnung. */
export const outgoingTaxDetailsSchema = z
  .object({
    exemption: section4ProvisionSchema.nullable(),
    ancillary: z.boolean().nullable(),
    foreignPlace: z
      .object({
        country: z.string().refine((value) => LAENDERCODES.has(value), "Leistungsort: gültigen Ländercode wählen"),
        postalCode: z.string().trim().max(20).optional(),
        vatTerritory: z.enum(Object.keys(VAT_TERRITORIES) as VatTerritory[]).optional(),
        noForeignVat: z.boolean(),
      })
      .refine(({ country, vatTerritory }) => !vatTerritory || vatTerritoriesFor(country).includes(vatTerritory), {
        path: ["vatTerritory"],
        message: "Das Umsatzsteuer-Sondergebiet passt nicht zum Land des Leistungsorts.",
      })
      .nullable(),
    assetDisposal: z.boolean(),
    euConsumer: euConsumerSchema.optional(),
  })
  .nullable()
  .default(null)
  .describe("Ausdrücklich zugeordnete Befreiung und tatsächlicher Leistungsort; null = ungeklärt, keine Auswertung des freien Hinweises");

/** Die Angaben zum Privatkunden in der EU gehören zu Behandlungen, die sie abfragen; ein Wechsel etwa zu Reverse Charge klärt sie */
function ohneUeberfluessigeEuAngabe(treatment: TaxTreatment, details: OutgoingTaxDetails | null): OutgoingTaxDetails | null {
  if (!details || mitEuFrage(treatment)) return details;
  const { euConsumer: _euConsumer, ...rest } = details;
  return rest;
}

/**
 * Steuerangaben zum Vergleich zweier Belege; fehlende gelten wie leere. Ohne die Angabe zum Privatkunden im EU-Ausland
 * (#3656): Sie steht nicht auf der Rechnung und fehlt an älteren Belegen
 */
export function vergleichbareSteuerangaben(taxDetails: OutgoingTaxDetails | null): string {
  const { euConsumer: _euConsumer, ...rest } = taxDetails ?? {};
  return JSON.stringify({ exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false, ...rest });
}

/** Der gespeicherte Hinweis führt die ausdrücklich gewählte Vorschrift; alte Texte bleiben unangetastet. */
export function outgoingTaxColumns(input: { taxTreatment?: TaxTreatment; exemptionReason?: string; taxDetails?: OutgoingTaxDetails | null }) {
  const taxTreatment = input.taxTreatment ?? "regulaer";
  const taxDetails = ohneUeberfluessigeEuAngabe(taxTreatment, outgoingTaxDetailsSchema.parse(input.taxDetails));
  return {
    taxTreatment,
    taxDetails,
    exemptionReason:
      TAX_TREATMENTS[taxTreatment].note === null
        ? ""
        : (taxTreatment === "steuerfrei" && section4Note(taxDetails?.exemption)) || (input.exemptionReason ?? "").trim(),
  };
}
