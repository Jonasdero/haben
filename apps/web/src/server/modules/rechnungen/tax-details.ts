import {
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
  })
  .nullable()
  .default(null)
  .describe("Ausdrücklich zugeordnete Befreiung und tatsächlicher Leistungsort; null = ungeklärt, keine Auswertung des freien Hinweises");

/** Der gespeicherte Hinweis führt die ausdrücklich gewählte Vorschrift; alte Texte bleiben unangetastet. */
export function outgoingTaxColumns(input: { taxTreatment?: TaxTreatment; exemptionReason?: string; taxDetails?: OutgoingTaxDetails | null }) {
  const taxTreatment = input.taxTreatment ?? "regulaer";
  const taxDetails = outgoingTaxDetailsSchema.parse(input.taxDetails);
  return {
    taxTreatment,
    taxDetails,
    exemptionReason:
      TAX_TREATMENTS[taxTreatment].note === null
        ? ""
        : (taxTreatment === "steuerfrei" && section4Note(taxDetails?.exemption)) || (input.exemptionReason ?? "").trim(),
  };
}
