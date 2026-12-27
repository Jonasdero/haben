import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freigabeWeg } from "../../../lib/freigabe.ts";
import { filterRechnungen, type RechnungenAuswahl } from "../../../lib/rechnungsliste.ts";
import { sucheRechnungen } from "../../../lib/rechnungssuche.ts";
import { siehtRechnung } from "../../../lib/rollen.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Rechnungsliste mit mehr Rechnungen als ihre Grenze (#4128). Gegengerechnet wird mit dem, was die Seite vorher im Browser
 * aus der vollen Liste gemacht hat. Die Rechnungen kommen per SQL, das Festschreiben prüfen andere Tests.
 */
describe.skipIf(!testDatabaseUrl)("Rechnungsliste mit vielen Rechnungen (Postgres, #4128)", () => {
  const HEUTE = "2026-07-15";
  const ANZAHL = 620;
  let sql: postgres.Sql;
  let modul: typeof import("./index.ts");
  let grenze: number;
  let studio: string;
  let standard: string;
  let alle: Awaited<ReturnType<typeof modul.listInvoices>>;

  beforeAll(async () => {
    sql = await setupTestDb();
    modul = await import("./index.ts");
    grenze = modul.RECHNUNGSLISTE_GRENZE;
    const { markenprofilAnlegen } = await import("../stammdaten/index.ts");
    await sql`insert into company (id, name, versteuerung) values (1, 'Testfirma', 'ist')`;
    studio = await markenprofilAnlegen("erika", { name: "Studio", brand: "", email: "", phone: "", website: "", bankverbindungId: null });
    standard = (await sql<{ id: string }[]>`select id from letterhead_profiles where is_default`)[0]!.id;
    // Je größer g, desto älter. Jede zehnte bleibt Entwurf, davon jede zweite aus der REST-API; jede siebte ist noch nicht
    // fällig. Nur die älteste hat einen eigenen Kunden und das zweite Profil, die davor einen Text, den nur der Server findet
    await sql`insert into invoices (issue_date, due_date, net, tax, gross, buyer, note, external_source, external_id)
      select date '2026-07-01' - g, case when g % 7 = 0 then date '2026-12-31' else date '2026-07-01' - g end, 10000 + g, 1900, 11900 + g,
        jsonb_build_object('name', case when g = ${ANZAHL - 1} then 'Ganz Alt GmbH' else 'Kunde ' || (g % 13) end),
        case when g = ${ANZAHL - 2} then 'Arbeiten am Nordflügel' else '' end,
        case when g % 20 = 0 then 'abo' end, case when g % 20 = 0 then 'abo-' || g end
      from generate_series(0, ${ANZAHL - 1}) g`;
    await sql`insert into invoice_lines (invoice_id, position, description, quantity, unit, unit_price, tax_rate, net)
      select id, 1, 'Beratung', 1000, 'h', net, 1900, net from invoices`;
    await sql`insert into invoice_taxes (invoice_id, rate, base, tax) select id, 1900, net, 1900 from invoices`;
    await sql`update invoices set status = 'final', number = 'RE-' || (gross - 11900), xml = '<Invoice/>', locked_at = now(),
        seller = case when gross = ${11900 + ANZAHL - 1} then ${JSON.stringify({ profil: { id: studio } })}::jsonb end
      where (gross - 11900) % 10 <> 0`;
    alle = await modul.listInvoices(HEUTE);
    // Eine versendet, bei der nächsten scheiterte der Versand
    await sql`insert into mail_log (kind, invoice_id, recipient, subject, ok) values
      ('rechnung', ${alle[2]!.id}, 'kunde@example.org', 'Rechnung', true), ('rechnung', ${alle[3]!.id}, 'kunde@example.org', 'Rechnung', false)`;
  }, 60_000);

  afterAll(() => sql?.end());

  /** Was die Seite vor der Grenze im Browser aus allen Rechnungen gemacht hat */
  async function vorher({ suche = "", marke, ...filter }: RechnungenAuswahl, rolle: string) {
    const sichtbar = alle.filter((r) => siehtRechnung(rolle, r.status));
    const nachText = await modul.invoiceIdsByText(suche, { includeDrafts: rolle !== "steuerberatung", onlyDrafts: rolle === "vertrieb" });
    const profil = [
      { id: standard, isDefault: true },
      { id: studio, isDefault: false },
    ].find((p) => p.id === marke);
    return { sichtbar, ...filterRechnungen(sucheRechnungen(sichtbar, suche, new Set(nachText)), { ...filter, profil }) };
  }

  it("schickt höchstens die Grenze, in der Reihenfolge der ganzen Liste, und nennt die Zahlen über alle", async () => {
    const liste = await modul.rechnungsliste({}, "inhaber", HEUTE);
    expect(grenze).toBe(500);
    expect(alle).toHaveLength(ANZAHL);
    expect(liste.invoices.map((r) => r.id)).toEqual(alle.slice(0, grenze).map((r) => r.id));
    expect(liste.anzahl).toMatchObject({ alle: ANZAHL, treffer: ANZAHL, festgeschrieben: ANZAHL - ANZAHL / 10 });
    expect(liste.auswahl).toEqual({});
  });

  it("filtert, sucht und zählt über alle wie vorher der Browser, je Rolle", async () => {
    const faelle: RechnungenAuswahl[] = [
      {},
      { status: "entwurf" },
      { status: "offen" },
      { status: "ueberfaellig" },
      { status: "erledigt" },
      { von: "2024-01-01", bis: "2025-03-31" },
      { marke: studio },
      { marke: standard, status: "ueberfaellig" },
      // Eine unbekannte Marke filtert nicht
      { marke: "0b5a1c52-6d0e-4c8a-9a51-1f5f0a9d7c11" },
      { suche: "Kunde 3", status: "offen", von: "2025-01-01" },
      { suche: "RE-61" },
      { suche: "nordflugel" },
    ];
    // „vertrieb“ sieht nur die 62 Entwürfe und bekommt sie vollständig, das prüft der nächste Test
    for (const rolle of ["inhaber", "steuerberatung"]) {
      for (const auswahl of faelle) {
        const { sichtbar, treffer, ueberfaellig } = await vorher(auswahl, rolle);
        const liste = await modul.rechnungsliste(auswahl, rolle, HEUTE);
        expect(liste.auswahl, JSON.stringify(auswahl)).toEqual(auswahl);
        expect(liste.invoices.map((r) => r.id)).toEqual(treffer.slice(0, grenze).map((r) => r.id));
        expect(liste.anzahl).toEqual({
          alle: sichtbar.length,
          treffer: treffer.length,
          ueberfaellig,
          festgeschrieben: treffer.filter((r) => r.status === "final").length,
        });
      }
    }
  });

  it("findet Rechnungen jenseits der Grenze über Kunde, Text, Marke und Zeitraum", async () => {
    const nummern = async (auswahl: RechnungenAuswahl) => (await modul.rechnungsliste(auswahl, "inhaber", HEUTE)).invoices.map((r) => r.number);
    expect(alle.findIndex((r) => r.customer === "Ganz Alt GmbH")).toBeGreaterThanOrEqual(grenze);
    expect(await nummern({ suche: "ganz alt" })).toEqual([`RE-${ANZAHL - 1}`]);
    expect(await nummern({ suche: "nordflugel" })).toEqual([`RE-${ANZAHL - 2}`]);
    expect(await nummern({ marke: studio })).toEqual([`RE-${ANZAHL - 1}`]);
    expect(await nummern({ bis: "2024-10-20" })).toEqual([`RE-${ANZAHL - 1}`]);
  });

  it("schickt alle ohne Filter und Suche, solange sie unter die Grenze passen: Der Browser rechnet wie bisher", async () => {
    const liste = await modul.rechnungsliste({ suche: "ganz alt", status: "erledigt" }, "vertrieb", HEUTE);
    expect(liste.auswahl).toBeNull();
    expect(liste.invoices.map((r) => r.id)).toEqual(alle.filter((r) => r.status === "draft").map((r) => r.id));
  });

  it("kennzeichnet genau die per E-Mail versendeten Rechnungen", async () => {
    const { invoices } = await modul.rechnungsliste({}, "inhaber", HEUTE);
    expect(invoices.filter((r) => r.mailed).map((r) => r.id)).toEqual([alle[2]!.id]);
  });

  it("nennt Marken und Freigabe über alle Rechnungen, nicht nur die geschickten", async () => {
    const liste = await modul.rechnungsliste({ suche: "RE-1" }, "inhaber", HEUTE);
    expect([...liste.marken].sort()).toEqual([studio, null].sort());
    expect(liste.freigabe).toBe(freigabeWeg(alle));
    expect(liste.freigabe).toBe(ANZAHL / 20);
  });
});
