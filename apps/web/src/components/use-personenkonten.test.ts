import { describe, expect, it } from "vitest";
import { kontaktNummern } from "./use-personenkonten.ts";

describe("Nummern des Kontakts für den Vorschlag der Personenkonten (#4174)", () => {
  it("rechnet nur beim neuen Kontakt ohne Kundennummer mit der, die Haben beim Anlegen vergibt", () => {
    expect(kontaktNummern(true, "", "").kundennummerVergeben).toBe(true);
    // Beim Bearbeiten vergibt das Speichern keine Kundennummer
    expect(kontaktNummern(false, null, null).kundennummerVergeben).toBe(false);
    // Eine eigene, die nicht als Debitor passt, ist trotzdem eine
    expect(kontaktNummern(true, "K-0001", "")).toEqual({ kundennummer: "", lieferantennummer: "", kundennummerVergeben: false });
  });

  it("nennt nur Nummern, die im Bereich der Rolle liegen", () => {
    expect(kontaktNummern(false, "10023", "71234")).toMatchObject({ kundennummer: "10023", lieferantennummer: "71234" });
    expect(kontaktNummern(false, "71234", "10023")).toMatchObject({ kundennummer: "", lieferantennummer: "" });
  });
});
