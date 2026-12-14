import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  deliveryAddressInput,
  DeliveryAddressFields,
  deliveryErrors,
  deliveryNachKundenwechsel,
  deliveryValues,
  deliveryVorgabe,
  gespeicherteIndex,
} from "./DeliveryAddressFields.tsx";

/* Lieferanschrift im Editor (#913): Art aus der Kopie am Beleg, Vorgabe des Kunden, Fehler je Art */

const LAGER = { name: "Lager Süd", strasse: "Lagerweg 7", plz: "80331", ort: "München", land: "DE" };
const BAUSTELLE = { name: "Baustelle", adresszusatz: "Tor 3", strasse: "Kaiserkai 1", plz: "20457", ort: "Hamburg", land: "DE" };
const SAVED = [
  { ...LAGER, vorgabe: false },
  { ...BAUSTELLE, vorgabe: true },
];

describe("deliveryValues", () => {
  it("erkennt die Art an der Kopie: keine, gleich einer gespeicherten oder nur für diesen Beleg", () => {
    expect(deliveryValues(null, SAVED).art).toBe("kunde");
    expect(deliveryValues(LAGER, SAVED).art).toBe("gespeichert");
    // Ein fehlender und ein leerer Adresszusatz sind dasselbe
    expect(deliveryValues({ ...LAGER, adresszusatz: "" }, SAVED).art).toBe("gespeichert");
    expect(deliveryValues({ ...LAGER, strasse: "Lagerweg 8" }, SAVED).art).toBe("abweichend");
    expect(deliveryValues(LAGER).art).toBe("abweichend");
  });
});

describe("deliveryVorgabe", () => {
  it("nimmt die Vorgabe des Kunden, ohne sie „Wie Rechnungsanschrift“", () => {
    const vorgabe = deliveryVorgabe(SAVED);
    expect(vorgabe).toMatchObject({ art: "gespeichert", strasse: "Kaiserkai 1" });
    expect(gespeicherteIndex(vorgabe, SAVED)).toBe(1);
    expect(deliveryVorgabe([{ ...LAGER, vorgabe: false }]).art).toBe("kunde");
    expect(deliveryVorgabe(undefined).art).toBe("kunde");
  });
});

describe("deliveryNachKundenwechsel", () => {
  it("nimmt die Vorgabe des neuen Kunden; ohne sie fällt nur eine gespeicherte des bisherigen weg, eine eigene bleibt", () => {
    const gespeichert = deliveryValues(LAGER, SAVED);
    const eigene = deliveryValues({ ...LAGER, strasse: "Lagerweg 8" }, SAVED);
    expect(deliveryNachKundenwechsel(deliveryValues(null), SAVED)).toMatchObject({ art: "gespeichert", strasse: "Kaiserkai 1" });
    expect(deliveryNachKundenwechsel(gespeichert, undefined).art).toBe("kunde");
    expect(deliveryNachKundenwechsel(eigene, [])).toBe(eigene);
    expect(deliveryNachKundenwechsel(eigene, SAVED)).toMatchObject({ art: "gespeichert", strasse: "Kaiserkai 1" });
  });
});

describe("deliveryAddressInput und deliveryErrors", () => {
  it("speichert bei gespeicherter und eigener eine Kopie, sonst null", () => {
    expect(deliveryAddressInput({ ...deliveryValues(LAGER, SAVED), art: "kunde" })).toBeNull();
    expect(deliveryAddressInput(deliveryValues(LAGER, SAVED))).toEqual({ ...LAGER, adresszusatz: "" });
  });

  it("meldet Fehler an den Feldern nur für diesen Beleg, bei einer gespeicherten an der Auswahl", () => {
    const leer = { ...deliveryValues(LAGER), ort: "" };
    expect(deliveryErrors(leer)).toMatchObject({ deliveryOrt: expect.any(String), deliveryGespeichert: null });
    expect(deliveryErrors({ ...leer, art: "gespeichert" })).toMatchObject({ deliveryOrt: null, deliveryGespeichert: expect.stringMatching(/unvollständig/) });
    expect(Object.values(deliveryErrors({ ...leer, art: "kunde" })).every((e) => e === null)).toBe(true);
  });
});

describe("DeliveryAddressFields: Fokus bei einem Fehler vom Server (#2457)", () => {
  it("benennt das erste Feld `deliveryAddress`, wie der Server den Pfad des Fehlers nennt, damit der Fokus dorthin springt", () => {
    const html = renderToStaticMarkup(
      createElement(DeliveryAddressFields, { value: deliveryValues(LAGER), onChange: () => {}, customerLand: "DE", saved: [], error: () => undefined }),
    );
    expect(html.match(/<input[^>]*value="Lager Süd"[^>]*>/)?.[0]).toContain('name="deliveryAddress"');
    expect(html.match(/name="deliveryAddress"/g)).toHaveLength(1);
  });
});
