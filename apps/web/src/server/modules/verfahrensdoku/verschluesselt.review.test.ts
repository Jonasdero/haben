import { randomBytes } from "node:crypto";
import { KERN_TEXTE } from "@speicherstadt/gobd-kern/verfahrensdoku";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * TDD-Review zu #3448 (Gegenprobe): Mit STORAGE_ENCRYPTION_KEY liest readInstanzStand `belegeVerschluesselt: true`, und
 * die Verfahrensdokumentation beschreibt die verschlüsselte Ablage. verfahrensdoku.test.ts prüft nur den Stand ohne
 * Schlüssel und setzt `true` für den Text von Hand.
 */

const DETAILS = {
  verantwortlich: "Max Mustermann",
  datensicherung: "Täglich mit dem Backup-Container.",
  aufbewahrungsort: "Server im Büro.",
  papierbelege: "Es wird nicht gescannt.",
  serverbetrieb: "Selbst betrieben.",
  schluesselablage: "Im Passwortmanager.",
  ergaenzungen: "",
};

describe.skipIf(!testDatabaseUrl)("Verfahrensdokumentation mit STORAGE_ENCRYPTION_KEY (Postgres)", () => {
  let sql: postgres.Sql;
  let doku: typeof import("./index.ts");
  const now = new Date("2026-11-16T10:00:00Z");

  beforeAll(async () => {
    process.env.STORAGE_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    sql = await setupTestDb();
    doku = await import("./index.ts");
  }, 30_000);

  afterAll(async () => {
    delete process.env.STORAGE_ENCRYPTION_KEY;
    await sql?.end();
  });

  it("liest aus der Instanz, dass die Belegdateien verschlüsselt liegen, und nennt es in Abschnitt 3", async () => {
    const firma = { id: 1, name: "Mustermann IT", kontenrahmen: "SKR04", versteuerung: "soll" };
    await sql`insert into company ${sql(firma)} on conflict (id) do update set ${sql(firma)}`;

    const stand = await doku.readInstanzStand(now);
    expect(stand.belegeVerschluesselt).toBe(true);
    expect(JSON.stringify(doku.buildProcedureDocument(stand, { ...DETAILS }, now))).toContain(KERN_TEXTE.dateienVerschluesselt);
  });
});
