import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { DocumentInput } from "./beleg-schema.ts";

/*
 * Angaben zur Bewirtung am Beleg (#4055) mit Postgres: Fassungen nur anhängen, bestätigen vor und nach dem Buchen, ohne die
 * Buchung oder ihr Siegel zu ändern, dazu das Trinkgeld als Position ohne Vorsteuer. Alle Namen und Beträge sind erfunden.
 */

const KONTEN = {
  SKR03: { bewirtung: "4650", vorsteuer7: "1571", vorsteuer19: "1576", verbindlichkeiten: "1600" },
  SKR04: { bewirtung: "6640", vorsteuer7: "1401", vorsteuer19: "1406", verbindlichkeiten: "3300" },
} as const;

const ANGABEN = {
  occasion: "Abstimmung zum Relaunch der Website",
  participants: ["Max Mustermann", "Erika Beispiel, Beispiel GmbH"],
  place: "Gasthaus Zur Linde",
  day: "2026-09-10",
};
const TRINKGELD = { category: "bewirtung", taxRate: 0, net: 600, description: "Trinkgeld" } as const;

describe.skipIf(!testDatabaseUrl)("Angaben zur Bewirtung (Postgres, #4055)", () => {
  let belege: typeof import("./index.ts");
  let vat: typeof import("../umsatzsteuer/vat-figures.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let integrity: typeof import("../auswertungen/integrity.ts");
  let freigabe: typeof import("./beleg-freigabe.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let fileSeq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    belege = await import("./index.ts");
    vat = await import("../umsatzsteuer/vat-figures.ts");
    reports = await import("../auswertungen/reports.ts");
    integrity = await import("../auswertungen/integrity.ts");
    freigabe = await import("./beleg-freigabe.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await firma("SKR03", "ist");
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll") {
    await leeren(
      sql,
    )`truncate audit_log, audit_chain, seals, document_hospitality, document_cancellations, vat_returns, write_offs, allocations, bank_transactions, bank_imports,
      bank_accounts, cash_entries, journal_lines, journal_entries, document_splits, document_amounts, documents, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer)
      values (1, 'Mustermann IT', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${versteuerung}, ${kontenrahmen}, false)`;
    await sql`insert into "user" (id, name, email, email_verified, created_at, updated_at) values (${actor}, 'Max Mustermann', 'max@example.com', true, now(), now())
      on conflict (id) do nothing`;
  }

  const eingabe = (mehr: Partial<DocumentInput> = {}): DocumentInput =>
    ({
      supplierName: "Gasthaus Zur Linde",
      supplierUstId: "",
      invoiceNumber: "2026-1187",
      documentDate: "2026-09-10",
      dueDate: null,
      payment: "bank",
      note: "",
      amounts: [],
      positions: [
        { category: "bewirtung", taxRate: 700, net: 5_794, description: "Speisen" },
        { category: "bewirtung", taxRate: 1900, net: 1_849, description: "Getränke" },
      ],
      statedGross: 8_400,
      ...mehr,
    }) as DocumentInput;

  async function entwurf(mehr: Partial<DocumentInput> = {}) {
    fileSeq++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, fileSeq % 256, Math.floor(fileSeq / 256), 55]);
    const { id } = await belege.uploadDocument(actor, { bytes, filename: `bewirtung-${fileSeq}.jpg` });
    await belege.updateDocument(actor, id, eingabe(mehr));
    return id;
  }

  const version = async (id: string) => (await belege.getDocument(id))!.document.updatedAt.toISOString();
  const gesehen = async (id: string) => ({ version: await version(id), gesehen: (await belege.hospitalityVersions(id))[0]?.id ?? null });
  const bestaetigen = async (id: string, angaben = ANGABEN) => belege.confirmHospitality(actor, id, { ...angaben, ...(await gesehen(id)) });
  const mitTrinkgeld = () => ({ positions: [...eingabe().positions!, TRINKGELD] }) as Partial<DocumentInput>;
  const zeilen = (id: string) =>
    sql`select l.account, l.debit, l.credit from journal_lines l join journal_entries e on e.id = l.entry_id
      where e.source_type = 'document' and e.source_id = ${id} and e.reverses_id is null order by l.account, l.debit`;
  const siegel = (id: string) => sql`select * from seals where row_id = ${id} order by id`;

  describe.each([
    ["SKR03", "ist"],
    ["SKR03", "soll"],
    ["SKR04", "ist"],
    ["SKR04", "soll"],
  ] as const)("Trinkgeld in %s bei %s", (kontenrahmen, versteuerung) => {
    it("zählt zur Bewirtung, ohne Vorsteuer und mit 70 % in der EÜR", async () => {
      await firma(kontenrahmen, versteuerung);
      const k = KONTEN[kontenrahmen];
      const id = await entwurf({ ...mitTrinkgeld(), payment: "privat" });
      await belege.bookDocument(actor, id);

      const summe = new Map<string, number>();
      for (const z of await zeilen(id)) summe.set(z.account, (summe.get(z.account) ?? 0) + z.debit - z.credit);
      expect(summe.get(k.bewirtung)).toBe(5_794 + 1_849 + 600);
      expect(summe.get(k.vorsteuer7)).toBe(406);
      expect(summe.get(k.vorsteuer19)).toBe(351);
      expect((await vat.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(406 + 351);

      const euer = await reports.euerForYear(2026);
      expect(euer.ausgaben.find((z) => z.key === "ausgabe:bewirtung")?.amount).toBe(5_770);
      expect(euer.bewirtungNichtAbziehbar).toBe(5_794 + 1_849 + 600 - 5_770);
    });
  });

  it("weicht mit Trinkgeld neben der Rechnung nicht vom Gesamt laut Beleg ab, auch nicht über die REST-API", async () => {
    const id = await entwurf(mitTrinkgeld());
    expect(await freigabe.belegBuchungsvorschau(id)).toHaveProperty("buchungen");
    const zuViel = await entwurf({ ...mitTrinkgeld(), statedGross: 8_300, invoiceNumber: "2026-1188" });
    expect(await freigabe.belegBuchungsvorschau(zuViel)).toMatchObject({ problem: expect.stringContaining("zu viel verteilt") });
    expect(await freigabe.belegMitVersionBuchen(actor, id, await version(id), {})).toEqual({ ok: true, gebucht: true });
  });

  it.each([{}, { currency: "CHF", exchangeRate: "0,95" }])("rechnet Trinkgeld mit Privatanteil in der REST-API wie im Formular: %o", async (waehrung) => {
    const positions = [
      ...eingabe().positions!,
      { ...TRINKGELD, net: 300 },
      { category: "privatentnahme", taxRate: 0, net: 300, description: "", parentId: 3 },
    ] as DocumentInput["positions"];
    expect(await freigabe.belegBuchungsvorschau(await entwurf({ positions, ...waehrung }))).not.toHaveProperty("problem");
  });

  it("nennt in der Buchungsvorschau der REST-API, was zur Bewirtung fehlt, und bucht trotzdem", async () => {
    const id = await entwurf();
    expect(await freigabe.belegBuchungsvorschau(id)).toMatchObject({ bewirtung: "Zur Bewirtung fehlen noch Anlass, Teilnehmer, Ort und Tag." });
    await bestaetigen(id);
    expect(await freigabe.belegBuchungsvorschau(id)).toMatchObject({ bewirtung: null });
    const ohne = await entwurf({ invoiceNumber: "2026-1188" });
    expect(await freigabe.belegMitVersionBuchen(actor, ohne, await version(ohne), {})).toEqual({ ok: true, gebucht: true });
  });

  it("legt Angaben erst an, wenn jemand sie einträgt, und je Änderung eine Fassung", async () => {
    const id = await entwurf();
    expect(await belege.hospitalityVersions(id)).toEqual([]);
    await belege.updateDocument(actor, id, eingabe({ hospitality: { ...ANGABEN, occasion: "" } }));
    await belege.updateDocument(actor, id, eingabe({ hospitality: { ...ANGABEN, occasion: "" } }));
    await belege.updateDocument(actor, id, eingabe({ hospitality: ANGABEN }));
    // Ohne das Feld, etwa über die REST-API, bleibt der Stand
    await belege.updateDocument(actor, id, eingabe({ note: "Parkhaus extra" }));
    const fassungen = await belege.hospitalityVersions(id);
    expect(fassungen.map((f) => [f.occasion, f.confirmed, f.createdByName])).toEqual([
      [ANGABEN.occasion, false, "Max Mustermann"],
      ["", false, "Max Mustermann"],
    ]);
    expect(fassungen[0]).toMatchObject({ ...ANGABEN, gross: 8_400, tip: 0, currency: "EUR" });
  });

  it("nimmt Angaben nur mit einer Position der Bewirtung an und lässt andere Belege in Ruhe", async () => {
    const id = await entwurf();
    const buero = eingabe({ positions: [{ category: "buero", taxRate: 1900, net: 1_000 }] as never, statedGross: null, hospitality: ANGABEN });
    await belege.updateDocument(actor, id, buero);
    expect(await belege.hospitalityVersions(id)).toEqual([]);
    await expect(bestaetigen(id)).rejects.toThrow("Angaben zur Bewirtung gibt es nur");
  });

  it("hält beim Bestätigen Person, Zeitpunkt und Beträge fest", async () => {
    const id = await entwurf(mitTrinkgeld());
    await bestaetigen(id);
    await bestaetigen(id);
    const fassungen = await belege.hospitalityVersions(id);
    expect(fassungen).toHaveLength(1);
    expect(fassungen[0]).toMatchObject({ ...ANGABEN, confirmed: true, gross: 9_000, tip: 600, createdByName: "Max Mustermann" });
    expect(fassungen[0]!.createdAt).toBeInstanceOf(Date);
    // Bestätigen ändert den Beleg nicht: Wer ihn offen hat, darf ihn danach buchen
    expect(await version(id)).toBe((await belege.getDocument(id))!.document.updatedAt.toISOString());
  });

  it("lässt nach einem Wechsel der Währung neu bestätigen, auch bei gleichem Betrag", async () => {
    const id = await entwurf();
    await bestaetigen(id);
    await sql`update document_splits set original_net = net where document_id = ${id}`;
    await sql`update documents set currency = 'CHF' where id = ${id}`;
    await bestaetigen(id);
    expect((await belege.hospitalityVersions(id)).map((f) => [f.gross, f.currency, f.confirmed])).toEqual([
      [8_400, "CHF", true],
      [8_400, "EUR", true],
    ]);
  });

  it("nennt beim Bestätigen, was fehlt, ohne Namen", async () => {
    const id = await entwurf();
    const fehler = await bestaetigen(id, { ...ANGABEN, occasion: " ", participants: ["Max Mustermann"] }).catch((e: Error) => e);
    expect((fehler as Error).message).toBe("Zur Bewirtung fehlen noch Anlass und mindestens ein Gast.");
    expect(await belege.hospitalityVersions(id)).toEqual([]);
  });

  it("bestätigt nur den Beleg, den man gesehen hat", async () => {
    const id = await entwurf();
    const vorher = await gesehen(id);
    await belege.updateDocument(actor, id, eingabe(mitTrinkgeld()));
    await expect(belege.confirmHospitality(actor, id, { ...ANGABEN, ...vorher })).rejects.toThrow("zwischenzeitlich geändert");
  });

  it("legt aus einem zweiten Tab keine älteren Angaben über eine neuere Bestätigung", async () => {
    const id = await entwurf();
    const vorher = await gesehen(id);
    await belege.confirmHospitality(actor, id, { ...ANGABEN, occasion: "Abnahme der Website", ...vorher });
    await expect(belege.confirmHospitality(actor, id, { ...ANGABEN, ...vorher })).rejects.toThrow("zwischenzeitlich geändert");
    expect((await belege.hospitalityVersions(id)).map((f) => f.occasion)).toEqual(["Abnahme der Website"]);
  });

  it("legt bei gleichzeitigen Klicks nur eine Fassung an", async () => {
    const id = await entwurf();
    const vorher = await gesehen(id);
    await Promise.all(Array.from({ length: 6 }, () => belege.confirmHospitality(actor, id, { ...ANGABEN, ...vorher })));
    expect(await belege.hospitalityVersions(id)).toHaveLength(1);
  });

  it("nimmt an einem abgelegten Beleg keine Angaben an", async () => {
    const id = await entwurf();
    await sql`update documents set abgelegt_am = now(), abgelegt_grund = 'Kein Buchungsbeleg' where id = ${id}`;
    await expect(bestaetigen(id)).rejects.toThrow("abgelegt");
  });

  it("hält bei § 13b fest, was gezahlt wird, ohne die selbst geschuldete Steuer", async () => {
    const positions = [{ category: "bewirtung", taxRate: 1900, net: 10_000, description: "Catering" }] as DocumentInput["positions"];
    const id = await entwurf({ reverseCharge: "drittland", positions, statedGross: 10_000 });
    await bestaetigen(id);
    expect((await belege.hospitalityVersions(id))[0]).toMatchObject({ gross: 10_000, confirmed: true });
  });

  it.each([
    ["in Fremdwährung mit der Höhe laut Beleg", { currency: "CHF", exchangeRate: "0,95" }, 0, 8_400],
    ["ohne seinen Privatanteil", { currency: "EUR" }, 50, 4_199],
  ])("ergänzt einen gebuchten Beleg aus der Zeit vor den Positionen %s", async (_name, waehrung, privatanteil, gross) => {
    const id = await entwurf(waehrung);
    await belege.bookDocument(actor, id);
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`delete from document_splits where document_id = ${id}`;
      await tx`update documents set category = 'bewirtung', private_share = ${privatanteil} where id = ${id}`;
    });
    await bestaetigen(id);
    expect((await belege.hospitalityVersions(id))[0]).toMatchObject({ gross, tip: 0, currency: waehrung.currency });
  });

  it("bucht auch ohne Angaben und ergänzt sie danach, ohne Buchung oder Siegel zu ändern", async () => {
    const id = await entwurf();
    await belege.bookDocument(actor, id);
    const vorher = { beleg: (await belege.getDocument(id))!.document, zeilen: await zeilen(id), siegel: await siegel(id) };
    expect(vorher.siegel.length).toBeGreaterThan(0);

    await bestaetigen(id);
    await bestaetigen(id, { ...ANGABEN, occasion: "Abnahme der Website" });
    expect({ beleg: (await belege.getDocument(id))!.document, zeilen: await zeilen(id), siegel: await siegel(id) }).toEqual(vorher);
    const fassungen = await belege.hospitalityVersions(id);
    expect(fassungen.map((f) => [f.occasion, f.confirmed])).toEqual([
      ["Abnahme der Website", true],
      [ANGABEN.occasion, true],
    ]);
    for (const f of fassungen) expect(f.createdAt.getTime()).toBeGreaterThanOrEqual(vorher.beleg.lockedAt!.getTime());
    expect((await integrity.checkIntegrity()).problems).toEqual([]);
  });

  it("steht mit jeder Fassung im Audit-Log und lässt sich nicht ändern oder löschen", async () => {
    const id = await entwurf({ hospitality: ANGABEN });
    await bestaetigen(id);
    const log = await sql`select action, actor, new_value ->> 'occasion' as anlass, new_value ->> 'confirmed' as bestaetigt
      from audit_log where table_name = 'document_hospitality' and new_value ->> 'document_id' = ${id} order by seq`;
    expect(log).toEqual([
      { action: "INSERT", actor, anlass: ANGABEN.occasion, bestaetigt: "false" },
      { action: "INSERT", actor, anlass: ANGABEN.occasion, bestaetigt: "true" },
    ]);
    await expect(sql`update document_hospitality set occasion = 'anders' where document_id = ${id}`).rejects.toThrow();
    await expect(sql`delete from document_hospitality where document_id = ${id}`).rejects.toThrow();
  });

  it("meldet eine an den Triggern vorbei geänderte Fassung", async () => {
    const id = await entwurf();
    await bestaetigen(id);
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update document_hospitality set occasion = 'anders' where document_id = ${id}`;
    });
    expect((await integrity.checkIntegrity()).problems.map((p) => [p.tabelle, p.befund])).toEqual([["document_hospitality", "Zeile weicht vom Audit-Log ab"]]);
  });

  it("lässt einen Entwurf mit Angaben löschen", async () => {
    const id = await entwurf({ hospitality: ANGABEN });
    await belege.deleteDocument(actor, id);
    expect(await belege.getDocument(id)).toBeNull();
    expect((await integrity.checkIntegrity()).problems).toEqual([]);
  });

  it("übernimmt die Angaben beim Neu erfassen unbestätigt und nimmt am stornierten Beleg keine mehr an", async () => {
    const id = await entwurf(mitTrinkgeld());
    await bestaetigen(id);
    await belege.bookDocument(actor, id);
    await belege.cancelDocument(actor, id, { reason: "Falsches Datum" }, "2026-09-20");
    const neu = await belege.reenterDocument(actor, id);
    const [fassung, ...weitere] = await belege.hospitalityVersions(neu);
    expect(weitere).toEqual([]);
    expect(fassung).toMatchObject({ ...ANGABEN, confirmed: false, gross: 9_000, tip: 600 });
    expect((await belege.getDocument(neu))!.positionen.map((p) => [p.description, p.taxRate, p.net])).toContainEqual(["Trinkgeld", 0, 600]);
    await expect(bestaetigen(id, { ...ANGABEN, occasion: "Anderer Anlass" })).rejects.toThrow("storniert");
    expect(await belege.hospitalityVersions(id)).toHaveLength(1);
  });

  it("übernimmt beim Neu erfassen keine Angaben, wenn der Beleg keine Bewirtung mehr trägt", async () => {
    const id = await entwurf({ hospitality: ANGABEN });
    await belege.updateDocument(actor, id, eingabe({ positions: [{ category: "buero", taxRate: 1900, net: 1_000 }] as never, statedGross: null }));
    await belege.bookDocument(actor, id);
    await belege.cancelDocument(actor, id, { reason: "Falsches Datum" }, "2026-09-20");
    expect(await belege.hospitalityVersions(await belege.reenterDocument(actor, id))).toEqual([]);
  });

  it("begrenzt die Eingaben und entfernt leere Zeilen", async () => {
    const id = await entwurf({ hospitality: { ...ANGABEN, occasion: "  Projektstart ", participants: [" Max Mustermann ", "", "  "] } });
    expect((await belege.hospitalityVersions(id))[0]).toMatchObject({ occasion: "Projektstart", participants: ["Max Mustermann"] });
    await expect(belege.updateDocument(actor, id, eingabe({ hospitality: { ...ANGABEN, occasion: "x".repeat(501) } }))).rejects.toThrow();
    await expect(belege.updateDocument(actor, id, eingabe({ hospitality: { ...ANGABEN, participants: Array(101).fill("Gast") } }))).rejects.toThrow();
  });
});
