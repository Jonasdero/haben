import { readFileSync } from "node:fs";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { sperrtest } from "../../testdaten/test-banksperren.ts";

/*
 * Markenprofile (#245): je Marke eigene Gestaltung, Logo, Briefpapier, Kontaktangaben und Zahlungskonto. Ohne Angabe gilt
 * das Standardprofil; ein gelöschtes Profil fällt auf den Standard zurück.
 */

describe.skipIf(!testDatabaseUrl)("Markenprofile (Postgres, #245)", () => {
  let sql: postgres.Sql;
  let markenprofile: typeof import("./markenprofile.ts");
  let letterhead: typeof import("./letterhead.ts");
  let logo: typeof import("./logo.ts");
  let contacts: typeof import("./contacts.ts");
  let db: typeof import("../../db/index.ts").db;
  const actor = "test-user";
  const png = new Uint8Array(readFileSync(new URL("../../../../public/icon-192.png", import.meta.url)));
  const profil = (extra: Record<string, unknown> = {}) => ({
    name: "Studio",
    brand: "Muster Studio",
    email: "hallo@studio.example",
    phone: "+49 341 1234",
    website: "studio.example",
    bankverbindungId: null,
    ...extra,
  });
  const kontakt = (extra: Record<string, unknown> = {}) => ({
    kundennummer: "",
    name: "Nordwerk GmbH",
    strasse: "",
    plz: "",
    ort: "",
    land: "DE",
    email: "",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
    ...extra,
  });

  beforeAll(async () => {
    sql = await setupTestDb();
    markenprofile = await import("./markenprofile.ts");
    letterhead = await import("./letterhead.ts");
    logo = await import("./logo.ts");
    contacts = await import("./contacts.ts");
    ({ db } = await import("../../db/index.ts"));
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate letterhead_profiles, contact_versions, contacts, bankverbindungen, company cascade`;
    await sql`insert into company (id, name, email, telefon) values (1, 'Testfirma', 'info@testfirma.example', '+49 40 1')`;
  });

  it("legt ein Profil mit der Gestaltung des Standardprofils an, das Standardprofil zuerst", async () => {
    await letterhead.saveAccentColor(actor, "#0055AA");
    const id = await markenprofile.markenprofilAnlegen(actor, profil());

    const liste = await markenprofile.listMarkenprofile();
    expect(liste.map((p) => [p.name, p.isDefault])).toEqual([
      ["Standard", true],
      ["Studio", false],
    ]);
    expect(liste[1]).toMatchObject({ id, brand: "Muster Studio", email: "hallo@studio.example", accent: "#0055AA", logo: null });
  });

  it("ein neues Profil beginnt ohne Briefpapier, also ohne dessen Ränder und mit Fußzeile (#665)", async () => {
    await letterhead.saveDesign(actor, { accent: "#0055AA", footerHidden: true, backgroundMarginLeft: 15, backgroundMarginRight: 55 });
    const id = await markenprofile.markenprofilAnlegen(actor, profil());
    expect(await letterhead.loadDesign(db, id)).toMatchObject({
      accent: "#0055AA",
      footerHidden: false,
      backgroundMarginLeft: null,
      backgroundMarginRight: null,
    });
    expect(await letterhead.loadDesign()).toMatchObject({ footerHidden: true, backgroundMarginLeft: 15, backgroundMarginRight: 55 });
  });

  it("Ränder neben dem Briefpapier gelten je Profil, der Editor kennt das Briefpapier (#665)", async () => {
    const id = await markenprofile.markenprofilAnlegen(actor, profil());
    const { saveBackground } = await import("./background.ts");
    const papier = new Uint8Array(readFileSync(new URL("./test-fixtures/briefpapier-a4.pdf", import.meta.url)));
    await saveBackground(actor, papier, false, id);
    await letterhead.saveDesign(actor, { backgroundMarginRight: 55 }, id);

    expect((await letterhead.loadLetterhead(db, id)).options).toMatchObject({ backgroundMarginLeft: null, backgroundMarginRight: 55 });
    expect((await letterhead.loadLetterhead()).options).toMatchObject({ backgroundMarginLeft: null, backgroundMarginRight: null });
    const editor = await markenprofile.markenprofileFuerEditor();
    expect(editor.map((p) => [p.name, p.background !== null, p.design.backgroundMarginRight])).toEqual([
      ["Standard", false, null],
      ["Studio", true, 55],
    ]);
  });

  it("legt ohne gespeicherte Gestaltung zuerst das Standardprofil an", async () => {
    await markenprofile.markenprofilAnlegen(actor, profil());

    expect((await markenprofile.listMarkenprofile()).map((p) => p.name)).toEqual(["Standard", "Studio"]);
  });

  it("meldet ohne gespeicherte Gestaltung ein erstes Profil namens Standard als doppelten Namen", async () => {
    await expect(markenprofile.markenprofilAnlegen(actor, profil({ name: "standard" }))).rejects.toThrow("Ein Markenprofil „standard“ gibt es schon.");
  });

  it("lehnt doppelte Namen, ungültige E-Mail, unbekannte Konten und mehr als zehn Profile ab", async () => {
    await markenprofile.markenprofilAnlegen(actor, profil());

    await expect(markenprofile.markenprofilAnlegen(actor, profil({ name: "STUDIO" }))).rejects.toThrow("Ein Markenprofil „STUDIO“ gibt es schon.");
    await expect(markenprofile.markenprofilAnlegen(actor, profil({ name: "B", email: "keine" }))).rejects.toThrow("Keine gültige E-Mail-Adresse");
    await expect(markenprofile.markenprofilAnlegen(actor, profil({ name: "C", bankverbindungId: "6c2d1e0f-7a8b-4c9d-8e0f-1a2b3c4d5e6f" }))).rejects.toThrow(
      /Zahlungskonto/,
    );
    for (let i = 3; i <= markenprofile.MAX_MARKENPROFILE; i++) await markenprofile.markenprofilAnlegen(actor, profil({ name: `Marke ${i}` }));
    await expect(markenprofile.markenprofilAnlegen(actor, profil({ name: "Elfte" }))).rejects.toThrow("Mehr als 10 Markenprofile gehen nicht.");
  });

  it("hält Farbe und Logo je Profil getrennt", async () => {
    const id = await markenprofile.markenprofilAnlegen(actor, profil());

    await letterhead.saveAccentColor(actor, "#aa3355", id);
    await logo.saveLogo(actor, png, id);

    expect((await letterhead.loadLetterhead(undefined, id)).accent).toBe("#AA3355");
    expect((await letterhead.loadLetterhead(undefined, id)).logo?.format).toBe("png");
    expect((await letterhead.loadLetterhead()).accent).toBe("#1F6F5C");
    expect(await logo.loadLogo()).toBeUndefined();
  });

  it("nimmt das Zahlungskonto und ändert Kontaktangaben, ohne die Gestaltung anzufassen", async () => {
    const [konto] = await sql`insert into bankverbindungen (bezeichnung, iban) values ('Studio-Konto', 'DE02120300000000202051') returning id`;
    const id = await markenprofile.markenprofilAnlegen(actor, profil());
    await letterhead.saveAccentColor(actor, "#AA3355", id);

    await markenprofile.markenprofilAendern(actor, id, profil({ brand: "Studio Nord", bankverbindungId: konto!.id }));

    expect(await markenprofile.markenprofilFuerBeleg(db, id)).toEqual({
      id,
      name: "Studio",
      brand: "Studio Nord",
      email: "hallo@studio.example",
      phone: "+49 341 1234",
      website: "studio.example",
      bankverbindungId: konto!.id,
    });
    const [geaendert] = (await markenprofile.listMarkenprofile()).filter((p) => p.id === id);
    expect(geaendert).toMatchObject({ brand: "Studio Nord", bankverbindungId: konto!.id, accent: "#AA3355" });
  });

  it("ordnet ein Layout nur dem gewählten Profil zu", async () => {
    const layouts = await import("./layouts.ts");
    const id = await markenprofile.markenprofilAnlegen(actor, profil());

    await layouts.assignLayout(actor, "rechnung", { kind: "eingebaut", id: "atelier" }, id);

    expect((await letterhead.loadDesign(undefined, id)).layouts.rechnung).toEqual({ kind: "eingebaut", id: "atelier" });
    expect((await letterhead.loadDesign()).layouts.rechnung).toEqual({ kind: "eingebaut", id: "klar" });
  });

  it("ein Beleg des Profils erscheint im Layout dieses Profils", async () => {
    const layouts = await import("./layouts.ts");
    const id = await markenprofile.markenprofilAnlegen(actor, profil());
    await sql`update letterhead_profiles set settings = jsonb_set(settings, '{layouts,rechnung}', '{"kind":"eingebaut","id":"atelier"}') where id = ${id}`;

    expect((await layouts.mitEingebautemLayout("rechnung", await letterhead.loadLetterhead(undefined, id))).layout?.id).toBe("atelier");
    expect((await layouts.mitEingebautemLayout("rechnung", await letterhead.loadLetterhead())).layout?.id).toBe("klar");
  });

  it("wechselt das Standardprofil", async () => {
    const id = await markenprofile.markenprofilAnlegen(actor, profil());

    await markenprofile.markenprofilAlsStandard(actor, id);

    expect((await markenprofile.listMarkenprofile()).map((p) => [p.name, p.isDefault])).toEqual([
      ["Studio", true],
      ["Standard", false],
    ]);
  });

  it("löscht nie das Standardprofil; Kontakte und Belege mit einem gelöschten Profil nutzen den Standard", async () => {
    const id = await markenprofile.markenprofilAnlegen(actor, profil());
    await letterhead.saveAccentColor(actor, "#AA3355", id);
    const nordwerk = await contacts.createContact(actor, kontakt({ letterheadProfileId: id }));
    const [standard] = await markenprofile.listMarkenprofile();

    await expect(markenprofile.markenprofilLoeschen(actor, standard!.id)).rejects.toThrow("Das Standardprofil lässt sich nicht löschen.");
    await markenprofile.markenprofilLoeschen(actor, id);

    expect(await markenprofile.kontaktMarkenprofil(db, nordwerk.id)).toBeNull();
    expect((await letterhead.loadLetterhead(undefined, id)).accent).toBe("#1F6F5C");
    expect((await markenprofile.markenprofilFuerBeleg(db, id))?.id).toBe(standard!.id);
  });

  it("speichert das Profil am Kontakt und lehnt ein unbekanntes ab", async () => {
    const id = await markenprofile.markenprofilAnlegen(actor, profil());

    const nordwerk = await contacts.createContact(actor, kontakt({ letterheadProfileId: id }));
    expect(nordwerk.letterheadProfileId).toBe(id);
    // Fehlt die Angabe, bleibt die Wahl; null heißt Standardprofil
    expect((await contacts.updateContact(actor, nordwerk.id, kontakt())).letterheadProfileId).toBe(id);
    expect((await contacts.updateContact(actor, nordwerk.id, kontakt({ letterheadProfileId: null }))).letterheadProfileId).toBeNull();
    await expect(contacts.createContact(actor, kontakt({ name: "B", letterheadProfileId: "6c2d1e0f-7a8b-4c9d-8e0f-1a2b3c4d5e6f" }))).rejects.toThrow(
      "Das gewählte Markenprofil gibt es nicht mehr.",
    );
  });

  it("Kostenstellen: je Feld nur eine aktive; eine gewählte bleibt nach dem Archivieren, gibt aber nichts mehr vor", async () => {
    const { createCostCenter, setCostCenterArchived } = await import("../kostenstellen/index.ts");
    await leeren(sql)`truncate cost_centers cascade`;
    const kost1 = await createCostCenter(actor, { dimension: "kost1", code: "STUDIO", name: "Marke Studio" });
    const kost2 = await createCostCenter(actor, { dimension: "kost2", code: "NORD", name: "Standort Nord" });
    const beide = { defaultKost1Id: kost1, defaultKost2Id: kost2 };
    const keine = { defaultKost1Id: null, defaultKost2Id: null };
    await expect(markenprofile.markenprofilAnlegen(actor, profil({ defaultKost1Id: kost2 }))).rejects.toThrow("gehört zu KOST2");
    await expect(markenprofile.markenprofilAnlegen(actor, profil({ defaultKost2Id: kost1 }))).rejects.toThrow("gehört zu KOST1");
    await expect(markenprofile.markenprofilAnlegen(actor, profil({ defaultKost2Id: crypto.randomUUID() }))).rejects.toThrow("nicht gefunden");
    const id = await markenprofile.markenprofilAnlegen(actor, profil(beide));
    const gespeichert = async () => (await markenprofile.listMarkenprofile()).find((p) => p.id === id);
    const imEditor = async () => (await markenprofile.markenprofileFuerEditor()).find((p) => p.id === id);
    expect(await gespeichert()).toMatchObject(beide);
    expect(await imEditor()).toMatchObject(beide);
    expect(await markenprofile.markenprofilKostenstellen(db, id)).toEqual({ ...beide, gewaehlteKost1Id: kost1, gewaehlteKost2Id: kost2 });
    expect(await markenprofile.markenprofilKostenstellen(db, null)).toEqual({ ...keine, gewaehlteKost1Id: null, gewaehlteKost2Id: null });

    await setCostCenterArchived(actor, kost2, true);
    await markenprofile.markenprofilAendern(actor, id, profil({ ...beide, phone: "" }));
    expect(await gespeichert()).toMatchObject(beide);
    const archiviert = { defaultKost1Id: kost1, defaultKost2Id: null, gewaehlteKost1Id: kost1, gewaehlteKost2Id: kost2 };
    expect(await imEditor()).toMatchObject(archiviert);
    expect(await markenprofile.markenprofilKostenstellen(db, id)).toEqual(archiviert);
    // Ein Formular von vor den Feldern nennt sie nicht und ändert sie nicht
    await markenprofile.markenprofilAendern(actor, id, profil());
    expect(await gespeichert()).toMatchObject(beide);
    await markenprofile.markenprofilAendern(actor, id, profil(keine));
    expect(await gespeichert()).toMatchObject(keine);
    await expect(markenprofile.markenprofilAendern(actor, id, profil({ defaultKost2Id: kost2 }))).rejects.toThrow("archiviert");
  });

  it("Löschen mit eigenem Standard-Textbaustein verklemmt sich nicht mit einer Änderung am Kontakt, der das Profil nutzt (#4049)", async () => {
    const id = await markenprofile.markenprofilAnlegen(actor, profil());
    const kunde = await contacts.createContact(actor, kontakt({ letterheadProfileId: id }));
    await sql`insert into text_blocks (name, text, kind, standard_fuer, letterhead_profile_id) values ('Fuß', 'Danke', 'fuss', 'rechnung', ${id})`;
    const { gleichzeitig, protokoll } = sperrtest(sql);
    const fehler = await gleichzeitig(
      protokoll,
      () => markenprofile.markenprofilLoeschen(actor, id),
      () => contacts.updateContact(actor, kunde.id, kontakt({ ort: "Hamburg" })),
    );
    expect(fehler).toEqual([]);
    expect(await sql`select ort, letterhead_profile_id from contacts`).toEqual([{ ort: "Hamburg", letterhead_profile_id: null }]);
  });
});
