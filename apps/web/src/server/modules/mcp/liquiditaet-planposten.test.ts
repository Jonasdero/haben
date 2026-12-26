import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, firma } from "../liquiditaet/test-liquiditaet.ts";

/* Werkzeug liquiditaet mit Planposten (#2760): Quelle, Link auf den Dialog, Hinweis auf abgelaufene und das Szenario ohne sie */

const HEUTE = "2026-11-20";

describe.skipIf(!testDatabaseUrl)("MCP-Werkzeug liquiditaet: Planposten (Postgres)", () => {
  let sql: postgres.Sql;
  let run: (args?: Record<string, unknown>) => Promise<Record<string, unknown> & { link: string }>;
  let laptop: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    const { MCP_TOOLS } = await import("./tools.ts");
    const { savePlanposten } = await import("../liquiditaet/index.ts");
    const tool = MCP_TOOLS.find((t) => t.name === "liquiditaet")!;
    run = (args = {}) => tool.run(z.object(tool.input).parse(args), { today: HEUTE }) as ReturnType<typeof run>;
    await firma(sql, { kontenrahmen: "SKR03", versteuerung: "ist" });
    await leeren(sql)`truncate liquidity_plan_items`;
    const einmalig = { bestehend: null, richtung: "aus" as const, rhythmus: null, ende: null, sicherheit: "geschaetzt" as const };
    laptop = await savePlanposten(ACTOR, { ...einmalig, text: "Laptop", betrag: 250_000, ersterTermin: "2026-12-10" });
    await savePlanposten(ACTOR, { ...einmalig, text: "Messe", betrag: 80_000, ersterTermin: "2026-12-11" });
    await savePlanposten(ACTOR, { ...einmalig, text: "Kaution", betrag: 180_000, ersterTermin: "2026-11-19" });
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("nennt Quelle, Sicherheit und Link auf den Planposten und weist auf den abgelaufenen hin", async () => {
    const ergebnis = await run();
    expect(ergebnis.posten).toEqual([
      expect.objectContaining({
        datum: "2026-12-10",
        betrag: 2500,
        richtung: "ausgang",
        text: "Laptop",
        quelle: { art: "Von Hand", id: laptop },
        sicherheit: "geschätzt",
        link: expect.stringMatching(new RegExp(`/auswertungen/liquiditaet\\?planposten=${laptop}$`)),
      }),
      expect.objectContaining({ text: "Messe" }),
    ]);
    expect(ergebnis.hinweise).toContain("Planposten „Kaution“ ist abgelaufen, der letzte Termin war am 19.11.2026.");
    expect(ergebnis).not.toHaveProperty("szenario");
  });

  it("rechnet daneben ohne einen oder alle, auch zusammen mit einem Kunden", async () => {
    const einer = await run({ ohnePlanposten: laptop });
    expect(einer.zusammenfassung).toMatchObject({ ausgaenge: 3300 });
    expect(einer.szenario).toMatchObject({ ohnePlanposten: "Laptop", ausgaenge: 800 });
    expect(einer.szenario).not.toHaveProperty("kunde");
    expect(einer.link).toMatch(new RegExp(`\\?ohnePlanposten=${laptop}$`));

    const alle = await run({ ohnePlanposten: "alle", szenario: "alle", tage: 14 });
    expect(alle.szenario).toMatchObject({ kunde: "Alle Kunden", tage: 14, ohnePlanposten: "Alle Planposten", ausgaenge: 0 });
    expect(alle.link).toMatch(/\?szenario=alle&tage=14&ohnePlanposten=alle$/);

    // Gelöscht oder vertippt: kein Szenario statt eines, das der Vorschau gleicht
    expect((await run({ ohnePlanposten: "11111111-1111-4111-8111-111111111111" })).szenario).toBeNull();
    await expect(async () => run({ ohnePlanposten: "Laptop" })).rejects.toThrow();
  });
});
