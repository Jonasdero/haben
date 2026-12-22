import type { KontaktSteuer } from "@haben/core";
import { type Dispatch, type SetStateAction, useState } from "react";
import { steuerBeiKundenwechsel } from "../lib/invoice.ts";
import { steuerVorgabeHinweis } from "./ContactSteuerVorgabe.tsx";
import type { FormState } from "./RecurringFormParts.tsx";
import type { LineState } from "./RecurringLines.tsx";

/**
 * Umsatzsteuer einer Vorlage beim Kundenwechsel (#2512), wie im Rechnungseditor: In einer neuen Vorlage folgt sie der Vorgabe
 * des Kunden; selbst gewählt oder schon an der gespeicherten Vorlage bleibt sie. `setAbschnitte` ersetzt `set` für die
 * Abschnitte, damit eine Änderung an Umsatzsteuer, Vorschrift oder Hinweis sie festhält
 */
export function useVorlageSteuer({
  gespeichert,
  contacts,
  kleinunternehmer,
  v,
  set,
  setLines,
}: {
  /** Die Vorlage hat schon einen Kunden, ist also gespeichert */
  gespeichert: boolean;
  contacts: readonly ({ id: string } & Partial<KontaktSteuer>)[];
  kleinunternehmer: boolean;
  v: FormState;
  set: (patch: Partial<FormState>) => void;
  setLines: Dispatch<SetStateAction<LineState[]>>;
}) {
  const [steuerFest, setSteuerFest] = useState(gespeichert);

  function setAbschnitte(patch: Partial<FormState>) {
    if ("taxTreatment" in patch || "taxDetails" in patch || "exemptionReason" in patch) setSteuerFest(true);
    set(patch);
  }

  function chooseContact(contactId: string, chosen: Partial<KontaktSteuer> | undefined = contacts.find((c) => c.id === contactId)) {
    if (contactId === v.contactId || steuerFest) return set({ contactId });
    const { lines: _lines, ...steuer } = steuerBeiKundenwechsel(chosen, kleinunternehmer, v.taxTreatment, []);
    set({ contactId, ...steuer });
    setLines((prev) => steuerBeiKundenwechsel(chosen, kleinunternehmer, v.taxTreatment, prev).lines);
  }

  /** Unter „Kunde“: Die Vorgabe passt nicht mehr zur Kleinunternehmerregelung (#3502); nicht, wenn die Umsatzsteuer feststeht */
  const vorgabeHinweis = steuerFest ? undefined : steuerVorgabeHinweis(contacts.find((c) => c.id === v.contactId)?.taxTreatment, kleinunternehmer);

  return { setAbschnitte, chooseContact, vorgabeHinweis };
}
