import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Belegliste, Belegseite, REST-API und KI-Assistent mit mehr Belegen als die Grenze der Liste (#2118). Die Belege kommen
 * per SQL, das Hochladen selbst prüfen andere Tests. Je drei teilen sich die Zeit des Hochladens, damit die Reihenfolge
 * bei Gleichstand (nach id) mitgeprüft wird.
 */
describe.skipIf(!testDatabaseUrl)("Belegliste mit vielen Belegen (Postgres, #2118)", () => {
  const ANZAHL = 620;
  let sql: postgres.Sql;
  let liste: typeof import("./belegliste.ts");
  let navigation: typeof import("./navigation.ts");
  /** Alle Belege in der Reihenfolge der Liste */
  let alle: Awaited<ReturnType<typeof liste.listDocuments>>;

  beforeAll(async () => {
    sql = await setupTestDb();
    liste = await import("./belegliste.ts");
    navigation = await import("./navigation.ts");
    await leeren(sql)`truncate document_cancellations, document_splits, document_amounts, documents, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
    // Jeder siebte ist zu prüfen; der älteste hat als einziger einen eigenen Lieferanten und den kleinsten Betrag
    // Ein Beleg hinter der Grenze hat eine Notiz, die nur der Server findet (#2075); einer davor eine Notiz mit „GmbH“ (#3360)
    await sql`insert into documents (sha256, filename, mime_type, size, status, supplier_name, invoice_number, document_date, gross, uploaded_at, note)
      select 'h' || g, 'beleg-' || g || '.pdf', 'application/pdf', 1000,
        (case when g % 7 = 0 then 'neu' else 'gebucht' end)::document_status,
        case when g = ${ANZAHL} then 'Ganz Alt GmbH' else 'Lieferant ' || (g % 13) end,
        'RE-' || g, date '2026-01-01' + (g % 300), case when g = ${ANZAHL} then 1 else 1000 + g end,
        timestamptz '2026-11-01 12:00' - ((g / 3) || ' minutes')::interval,
        case when g = ${ANZAHL - 1} then 'Fahrt zum Objekt Nordflügel'
          when g = ${ANZAHL - 2} then 'Notiz mit GmbH und Objekt Süd'
          else '' end
      from generate_series(1, ${ANZAHL}) g`;
    alle = await liste.listDocuments();
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("schickt höchstens die Grenze, zuletzt hochgeladen zuerst, und nennt die Zahlen über alle Belege", async () => {
    const { documents, anzahl } = await liste.belegliste({}, "SKR03");
    expect(documents[0]).not.toHaveProperty("sha256");
    expect(alle).toHaveLength(ANZAHL);
    expect(documents.map((d) => d.id)).toEqual(alle.slice(0, liste.BELEGLISTE_GRENZE).map((d) => d.id));
    // Ohne KI-Auslesung ist keiner „kein Beleg“ (#2353)
    expect(anzahl).toEqual({ alle: ANZAHL, offen: Math.floor(ANZAHL / 7), keinBeleg: 0, inVorlage: 0, abgelegt: 0, gefiltert: ANZAHL, treffer: ANZAHL });
  });

  it("Suche und Filter finden auch Belege jenseits der Grenze", async () => {
    const gesucht = await liste.belegliste({ suche: "ganz alt" }, "SKR03");
    expect(gesucht.documents.map((d) => d.supplierName)).toEqual(["Ganz Alt GmbH"]);
    expect(gesucht.anzahl).toMatchObject({ gefiltert: ANZAHL, treffer: 1 });

    const offen = await liste.belegliste({ status: "pruefen" }, "SKR03");
    expect(offen.documents.map((d) => d.id)).toEqual(alle.filter((d) => d.status === "neu").map((d) => d.id));
    expect(offen.anzahl).toMatchObject({ offen: Math.floor(ANZAHL / 7), gefiltert: Math.floor(ANZAHL / 7) });
    // Der älteste zu prüfende steht in der ganzen Liste hinter der Grenze
    expect(alle.findIndex((d) => d.id === offen.documents.at(-1)!.id)).toBeGreaterThanOrEqual(liste.BELEGLISTE_GRENZE);
  });

  it("nennt der ZIP alle Treffer, auch jenseits der Grenze, und sucht dabei immer (#4059)", async () => {
    expect((await liste.belegtreffer({}, "SKR03")).map((d) => d.id)).toEqual(alle.map((d) => d.id));
    expect((await liste.belegtreffer({ status: "pruefen", suche: "Lieferant 3" }, "SKR03")).map((d) => d.id)).toEqual(
      alle.filter((d) => d.status === "neu" && d.supplierName === "Lieferant 3").map((d) => d.id),
    );
  });

  it("filtert nach Zeitraum über alle Belege, auch hinter der Grenze und mit Status (#2330)", async () => {
    // Belegdatum 1.1.2026 + (g % 300): am 1. Januar liegen g = 300, 600, …
    const tag = await liste.belegliste({ von: "2026-01-01", bis: "2026-01-01" }, "SKR03");
    expect(tag.documents.map((d) => d.invoiceNumber).sort()).toEqual(
      alle
        .filter((d) => d.documentDate === "2026-01-01")
        .map((d) => d.invoiceNumber)
        .sort(),
    );
    expect(tag.anzahl).toMatchObject({ alle: ANZAHL, gefiltert: Math.floor(ANZAHL / 300), treffer: Math.floor(ANZAHL / 300) });
    const offen = await liste.belegliste({ status: "pruefen", von: "2026-10-01" }, "SKR03");
    expect(offen.anzahl.gefiltert).toBe(alle.filter((d) => d.status === "neu" && d.documentDate! >= "2026-10-01").length);
  });

  it("über der Grenze sucht der Server auch in Notizen", async () => {
    const gesucht = await liste.belegliste({ suche: "objekt nordflugel" }, "SKR03");
    expect(gesucht.documents.map((d) => d.invoiceNumber)).toEqual([`RE-${ANZAHL - 1}`]);
    expect(gesucht.suche).toBe("objekt nordflugel");
  });

  it("über der Grenze schließen direkte Treffer die Texttreffer aus (#3360)", async () => {
    // „GmbH“ trifft direkt nur den ältesten Beleg; die Notiz von RE-618 mit „GmbH“ bleibt draußen
    const direkt = await liste.belegliste({ suche: "gmbh" }, "SKR03");
    expect(direkt.documents.map((d) => d.invoiceNumber)).toEqual([`RE-${ANZAHL}`]);
    // Ohne direkten Treffer nimmt der Server die Notiz dazu
    const notiz = await liste.belegliste({ suche: "objekt sud" }, "SKR03");
    expect(notiz.documents.map((d) => d.invoiceNumber)).toEqual([`RE-${ANZAHL - 2}`]);
  });

  it("passen alle Belege des Filters unter die Grenze, schickt er sie ohne Suche: Der Browser sucht darin (#2243)", async () => {
    const offen = await liste.belegliste({ status: "pruefen", suche: "ganz alt" }, "SKR03");
    expect(offen.suche).toBe("");
    expect(offen.documents.map((d) => d.id)).toEqual(alle.filter((d) => d.status === "neu").map((d) => d.id));
    expect(offen.anzahl).toMatchObject({ gefiltert: Math.floor(ANZAHL / 7), treffer: Math.floor(ANZAHL / 7) });
  });

  it("sortiert vor der Grenze über alle Belege", async () => {
    const { documents } = await liste.belegliste({ sort: "brutto", dir: "auf" }, "SKR03");
    expect(documents[0]).toMatchObject({ supplierName: "Ganz Alt GmbH", gross: 1 });
    expect(documents).toHaveLength(liste.BELEGLISTE_GRENZE);
  });

  it("die Belegseite nennt Position und Nachbarn wie die ganze Liste, auch hinter der Grenze", async () => {
    const offen = alle.filter((d) => d.status === "neu");
    for (const index of [0, 1, 2, 3, 250, liste.BELEGLISTE_GRENZE, ANZAHL - 2, ANZAHL - 1]) {
      const id = alle[index]!.id;
      const naechsterOffener = alle.slice(index + 1).find((d) => d.status === "neu") ?? offen.find((d) => d.id !== id);
      expect(await navigation.documentNavigation(id), `Zeile ${index}`).toEqual({
        position: index + 1,
        total: ANZAHL,
        previousId: alle[index - 1]?.id ?? null,
        nextId: alle[index + 1]?.id ?? null,
        nextOpenId: naechsterOffener?.id ?? null,
      });
    }
  });

  it("REST-API und KI-Assistent lesen eine Seite in SQL, mit derselben Reihenfolge und Zahl", async () => {
    const seite = await liste.listDocuments({ status: "neu" }, { limit: 20, offset: 70 });
    expect(seite.map((d) => d.id)).toEqual(
      alle
        .filter((d) => d.status === "neu")
        .slice(70, 90)
        .map((d) => d.id),
    );
    expect(await liste.countDocuments({ status: "neu" })).toBe(Math.floor(ANZAHL / 7));
    expect(await liste.countDocuments()).toBe(ANZAHL);
    expect(await liste.listDocuments({}, { limit: 5, offset: ANZAHL })).toEqual([]);
  });

  it("zählt für die Übersicht dieselben offenen Belege wie die Liste unter „Zu prüfen“ (#3401)", async () => {
    const zahl = await liste.countDocuments({ status: "neu" });
    const { documents, anzahl } = await liste.belegliste({ status: "pruefen" }, "SKR03");
    expect(zahl).toBe(anzahl.offen);
    expect(zahl).toBe(documents.length);
  });

  it("zählt ungebuchte, bar bezahlte Belege für den Hinweis der Kasse, ohne abgelegte (#3363)", async () => {
    const [bar, abgelegt, bank] = alle.filter((d) => d.status === "neu").map((d) => d.id);
    await sql`update documents set payment = 'kasse' where id in ${sql([bar!, abgelegt!])}`;
    await sql`update documents set payment = 'bank' where id = ${bank!}`;
    await sql`update documents set abgelegt_am = now(), abgelegt_grund = 'kein_buchungsbeleg' where id = ${abgelegt!}`;
    expect(await liste.countDocuments({ status: "neu", payment: "kasse" })).toBe(1);
    // Auch mit einer Vorlagegrundlage bleibt die Zahl der Übersicht gleich der Liste „Zu prüfen“ (#3401)
    expect(await liste.countDocuments({ status: "neu" })).toBe((await liste.belegliste({ status: "pruefen" }, "SKR03")).anzahl.offen);
    expect(await liste.countDocuments({ status: "wartend", payment: "kasse" })).toBe(0);
    await sql`update documents set status = 'wartend' where id = ${bar!}`;
    expect(await liste.countDocuments({ status: "neu", payment: "kasse" })).toBe(0);
    expect(await liste.countDocuments({ status: "wartend", payment: "kasse" })).toBe(1);
  });

  it("zeigt unter status=unvollstaendig genau die Belege, die der BWA-Hinweis zählt (#3400)", async () => {
    const offen = await import("../vollstaendigkeit/index.ts");
    const zeitraum = { von: "2026-03-01", bis: "2026-03-31" };
    const [ohneDatum] = await sql`insert into documents (sha256, filename, mime_type, size, status, document_date, uploaded_at)
      values ('ohne-datum-3400', 'ohne-datum.pdf', 'application/pdf', 1000, 'neu', null, timestamptz '2026-05-02 10:00') returning id`;
    const { anzahl, documents } = await liste.belegliste({ status: "unvollstaendig", ...zeitraum }, "SKR03");
    expect(anzahl.gefiltert).toBe((await offen.offeneVorgaenge(zeitraum.von, "2026-04-01")).belege);
    expect(documents.some((d) => d.id === ohneDatum!.id)).toBe(true);
  });
});
