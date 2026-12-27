import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Zahlungslink in den Firmendaten (#1912): Er geht auf Belege und in Mails, der Server nimmt nur eine sichere Adresse. Daten erfunden. */
describe.skipIf(!testDatabaseUrl)("Zahlungslink speichern (Postgres, #1912)", () => {
  let sql: postgres.Sql;
  let company: typeof import("./company.ts");
  let guard: typeof import("../auswertungen/settings-guard.ts");
  const today = "2026-12-01";
  const LINK = "https://paypal.me/muster/{betrag}{waehrung}";

  beforeAll(async () => {
    sql = await setupTestDb();
    company = await import("./company.ts");
    guard = await import("../auswertungen/settings-guard.ts");
    await sql`insert into company(id, strasse, plz, ort) values (1, 'Lindenstraße 12', '10969', 'Berlin') on conflict (id) do nothing`;
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  const gespeichert = async () => (await sql`select zahlungslink, zahlungslink_text from company`)[0];
  const mit = async (werte: Record<string, unknown>) => company.companySchema.safeParse({ ...(await company.loadCompany()), ...werte });

  it("speichert Link und Beschriftung getrimmt, lässt sie ohne Angabe stehen und leert sie wieder", async () => {
    await guard.saveCompany("test-user", (await mit({ zahlungslink: ` ${LINK} `, zahlungslinkText: " Bezahlen per PayPal " })).data!, today);
    expect(await gespeichert()).toEqual({ zahlungslink: LINK, zahlungslink_text: "Bezahlen per PayPal" });
    const { zahlungslink: _l, zahlungslinkText: _t, ...ohne } = await company.loadCompany();
    await guard.saveCompany("test-user", company.companySchema.parse(ohne), today);
    expect(await gespeichert()).toEqual({ zahlungslink: LINK, zahlungslink_text: "Bezahlen per PayPal" });
    await guard.saveCompany("test-user", (await mit({ zahlungslink: "", zahlungslinkText: "" })).data!, today);
    expect(await gespeichert()).toEqual({ zahlungslink: "", zahlungslink_text: "" });
  });

  it.each(["http://paypal.me/muster", "javascript:alert(1)", "https://paypal.me@boese.example/", "https://a.example/{kunde}"])(
    "lehnt %s ab",
    async (zahlungslink) => {
      expect((await mit({ zahlungslink })).error?.issues.map((issue) => issue.path.join("."))).toEqual(["zahlungslink"]);
    },
  );

  it("nennt eine zu lange Beschriftung", async () => {
    expect((await mit({ zahlungslinkText: "x".repeat(41) })).error?.issues.map((issue) => issue.path.join("."))).toEqual(["zahlungslinkText"]);
  });
});
