import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { ContactInput } from "./contact-input.ts";

const kunde: ContactInput = {
  kundennummer: "",
  name: "Zimmerei Beispiel",
  strasse: "Hauptstraße 1",
  plz: "72072",
  ort: "Tübingen",
  land: "DE",
  ustId: "",
  iban: "",
  leitwegId: "",
  defaultFormat: null,
};

describe.skipIf(!testDatabaseUrl)("mit Postgres", () => {
  let sql: Awaited<ReturnType<typeof setupTestDb>>;
  let contacts: typeof import("./contacts.ts");
  beforeAll(async () => {
    sql = await setupTestDb();
    contacts = await import("./contacts.ts");
  });
  afterAll(() => sql.end());

  it("die Umsatzsteuer-Vorgabe am Kontakt wird gespeichert, geändert und wieder entfernt (#2512)", async () => {
    const { createContact, updateContact } = contacts;
    const neu = await createContact("test", { ...kunde, taxTreatment: "bauleistung_13b" });
    expect(neu).toMatchObject({ taxTreatment: "bauleistung_13b", taxExemption: null });

    // Ohne die Felder bleibt die Vorgabe, wie Skonto und Zahlungskonto
    expect(await updateContact("test", neu.id, { ...kunde, name: "Zimmerei Beispiel GmbH" })).toMatchObject({ taxTreatment: "bauleistung_13b" });

    const frei = await updateContact("test", neu.id, { ...kunde, taxTreatment: "steuerfrei", taxExemption: { number: "21", letter: null } });
    expect(frei).toMatchObject({ taxTreatment: "steuerfrei", taxExemption: { number: "21", letter: null } });

    // Die Vorschrift gehört nur zu steuerfreien Leistungen; mit einer anderen Behandlung fällt sie weg
    const rc = await updateContact("test", neu.id, { ...kunde, taxTreatment: "reverse_charge", taxExemption: { number: "21", letter: null } });
    expect(rc).toMatchObject({ taxTreatment: "reverse_charge", taxExemption: null });

    expect(await updateContact("test", neu.id, { ...kunde, taxTreatment: null })).toMatchObject({ taxTreatment: null, taxExemption: null });
  });
});

it("lehnt unbekannte Behandlungen und Vorschriften ab", async () => {
  const { contactSchema } = await import("./contact-input.ts");
  expect(contactSchema.safeParse({ ...kunde, taxTreatment: "erfunden" }).success).toBe(false);
  expect(contactSchema.safeParse({ ...kunde, taxTreatment: "steuerfrei", taxExemption: { number: "99" } }).success).toBe(false);
  expect(contactSchema.safeParse({ ...kunde, taxTreatment: "steuerfrei", taxExemption: { number: "14", letter: "a" } }).success).toBe(true);
});
