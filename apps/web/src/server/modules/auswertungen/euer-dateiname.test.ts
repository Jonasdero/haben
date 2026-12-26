import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LeseAnfrage } from "../../lese-route.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/** Dateiname der EÜR als CSV (/api/auswertungen/<Jahr>), gemeinsam und je Betrieb (#484), mit dem Namen der Firma hinten (#2535) */

vi.mock("../../rollen.ts", () => ({ pruefeZugriff: async () => ({ id: "stb", name: "Kanzlei", email: "k@example.de", role: "steuerberatung" }) }));

describe.skipIf(!testDatabaseUrl)("Dateiname der EÜR als CSV (Postgres, #2535)", () => {
  let sql: postgres.Sql;
  let abruf: (abfrage?: string) => Promise<Response>;

  beforeAll(async () => {
    sql = await setupTestDb();
    const { Route } = await import("../../../routes/api/auswertungen/$jahr.ts");
    const { handlers } = Route.options.server as { handlers: { GET: (args: LeseAnfrage<"jahr">) => Promise<Response> } };
    abruf = (abfrage = "") => handlers.GET({ request: new Request(`http://localhost/api/auswertungen/2026${abfrage}`), params: { jahr: "2026" } });
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate betriebe, company cascade`;
    await sql`insert into company (id, name, rechtsform, mehrere_betriebe, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung)
      values (1, 'Käthe Groß IT · Beratung e.K.', 'einzelunternehmen', true, 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'SKR03', 'ist')`;
    await sql`insert into betriebe (name, einkunftsart, is_fallback, created_by) values ('Beratung', 'selbstaendig', true, 'test'), ('Solar & Wind (Süd)', 'gewerbe', false, 'test')`;
  });

  /** Der Name, wie ihn der Browser aus `Content-Disposition` liest */
  const dateiname = (r: Response) => decodeURIComponent(r.headers.get("content-disposition")!.match(/^attachment; filename\*=UTF-8''([^;]+)$/)![1]!);

  it("heißt EÜR-<Jahr>-<Firma>.csv", async () => {
    expect(dateiname(await abruf())).toBe("EÜR-2026-Käthe-Groß-IT-Beratung-e.K.csv");
  });

  it("nennt bei einem einzelnen Betrieb erst ihn, dann die Firma", async () => {
    expect(dateiname(await abruf("?betrieb=beratung"))).toBe("EÜR-2026-Beratung-Käthe-Groß-IT-Beratung-e.K.csv");
    expect(dateiname(await abruf(`?betrieb=${encodeURIComponent("Solar & Wind (Süd)")}`))).toBe("EÜR-2026-Solar-Wind-Süd-Käthe-Groß-IT-Beratung-e.K.csv");
  });

  it("beginnt der Betrieb mit einem Sonderzeichen, steht davor kein doppelter Bindestrich", async () => {
    await sql`insert into betriebe (name, einkunftsart, is_fallback, created_by) values ('„Sonnenhof“ Photovoltaik', 'gewerbe', false, 'test')`;
    expect(dateiname(await abruf(`?betrieb=${encodeURIComponent("„Sonnenhof“ Photovoltaik")}`))).toBe(
      "EÜR-2026-Sonnenhof-Photovoltaik-Käthe-Groß-IT-Beratung-e.K.csv",
    );
  });

  it("zerlegte Umlaute im Namen des Betriebs bleiben ganz", async () => {
    await sql`insert into betriebe (name, einkunftsart, is_fallback, created_by) values (${"Ka\u0308thes Hof"}, 'gewerbe', false, 'test')`;
    expect(dateiname(await abruf(`?betrieb=${encodeURIComponent("Ka\u0308thes Hof")}`))).toBe("EÜR-2026-K\u00e4thes-Hof-Käthe-Groß-IT-Beratung-e.K.csv");
  });

  it("Zeilenumbruch, Anführungszeichen und Pfad im Namen des Betriebs kommen nicht in den Header", async () => {
    const betrieb = 'Hof"; filename="../x.exe\r\nSet-Cookie: a=1';
    await sql`insert into betriebe (name, einkunftsart, is_fallback, created_by) values (${betrieb}, 'gewerbe', false, 'test')`;
    const antwort = await abruf(`?betrieb=${encodeURIComponent(betrieb)}`);
    expect(antwort.headers.get("Set-Cookie")).toBeNull();
    expect(dateiname(antwort)).toBe("EÜR-2026-Hof-filename-x-exe-Set-Cookie-a-1-Käthe-Groß-IT-Beratung-e.K.csv");
    // Ein unbekannter Betrieb gibt eine Meldung ohne Dateinamen, andere Angaben der Adresse zählen nicht
    const unbekannt = await abruf(`?betrieb=${encodeURIComponent('x"; filename="e.exe')}`);
    expect([unbekannt.status, unbekannt.headers.get("Content-Disposition")]).toEqual([404, null]);
    expect(dateiname(await abruf("?filename=e.exe"))).toBe("EÜR-2026-Käthe-Groß-IT-Beratung-e.K.csv");
  });

  it("bleibt ohne Namen in den Firmendaten bei EÜR-<Jahr>.csv", async () => {
    await sql`update company set name = '' where id = 1`;
    expect(dateiname(await abruf())).toBe("EÜR-2026.csv");
  });
});
