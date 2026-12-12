import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/** Werkzeug konten (#2657) */
describe.skipIf(!testDatabaseUrl)("MCP: Konten lesen (Postgres)", () => {
  let werkzeuge: typeof import("./konten.ts");
  let eigeneKonten: typeof import("../eigene-konten/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    werkzeuge = await import("./konten.ts");
    eigeneKonten = await import("../eigene-konten/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04") {
    await leeren(sql)`truncate own_accounts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', ${kontenrahmen}, false)`;
  }

  for (const [kontenrahmen, bank, software] of [
    ["SKR03", "1200", "4964"],
    ["SKR04", "1800", "6837"],
  ] as const) {
    it(`${kontenrahmen}: konten zeigt bekannte Konten, Kategorien mit Konto und eigene Konten mit Vermerk archiviert`, async () => {
      await reset(kontenrahmen);
      const eigenes = kontenrahmen === "SKR03" ? "4999" : "6999";
      const archiviert = kontenrahmen === "SKR03" ? "4998" : "6998";
      await eigeneKonten.createOwnAccount(actor, { account: eigenes, name: "Cloud-Dienste", parentCategory: "software" });
      const alt = await eigeneKonten.createOwnAccount(actor, { account: archiviert, name: "Alte Lizenzen", parentCategory: "software" });
      await eigeneKonten.setOwnAccountArchived(actor, alt, true);

      const konten = await werkzeuge.konten();
      expect(konten.kontenrahmen).toBe(kontenrahmen);
      expect(konten.konten).toContainEqual({ konto: bank, name: expect.any(String) });
      expect(konten.kategorien).toContainEqual({ kategorie: "software", bezeichnung: "Software und Lizenzen", konto: software });
      // Das Konto eines Anlageguts steht erst mit der Art der Anlage fest
      expect(konten.kategorien).toContainEqual({ kategorie: "anlage", bezeichnung: "Anlagegut (wird abgeschrieben)", konto: null });
      // Eigene Konten stehen nur unter eigeneKonten, nicht ein zweites Mal unter konten
      expect(konten.konten.map((k) => k.konto)).not.toEqual(expect.arrayContaining([eigenes]));
      expect(konten.konten.map((k) => k.konto)).not.toEqual(expect.arrayContaining([archiviert]));
      expect(konten.eigeneKonten).toEqual([
        { konto: eigenes, name: "Cloud-Dienste", kategorie: "software", archiviert: false },
        { konto: archiviert, name: "Alte Lizenzen", kategorie: "software", archiviert: true },
      ]);
    });
  }
});
