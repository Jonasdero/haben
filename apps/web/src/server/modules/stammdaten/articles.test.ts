import { readFileSync } from "node:fs";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Artikelkatalog (Postgres)", () => {
  let articles: typeof import("./articles.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    articles = await import("./articles.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate article_discounts, articles`;
  });

  it("pflegt genau einen Rabatt je Kunde und Artikel und protokolliert nur Änderungen", async () => {
    const [kunde] = await sql`insert into contacts (name, is_customer) values ('Beispiel GmbH', true) returning id`;
    const contactId = String(kunde!.id);
    const artikel = { description: "Wartung", unit: "Std.", unitPrice: 20_000, taxRate: 1900 as const };
    const prozent = { contactId, discount: { kind: "prozent" as const, value: 1000 } };
    const betrag = { contactId, discount: { kind: "betrag" as const, value: 500 } };
    const { id } = await articles.createArticle(actor, artikel, [prozent]);
    expect((await articles.listCatalogArticles())[0]?.discounts).toEqual([prozent]);
    await articles.updateArticle(actor, id, artikel, [betrag]);
    await articles.updateArticle(actor, id, artikel, [betrag]);
    await articles.patchArticle(actor, id, { number: "W-01" });
    expect(await articles.discountsForContact(contactId)).toMatchObject([{ id, number: "W-01", discount: betrag.discount }]);
    await expect(articles.updateArticle(actor, id, artikel, [betrag, prozent])).rejects.toThrow(/einmal/);
    await expect(articles.updateArticle(actor, id, { ...artikel, unitPrice: 400 }, [betrag])).rejects.toThrow(/höher/);
    expect((await articles.getArticle(id))?.unitPrice).toBe(20_000);
    await articles.updateArticle(actor, id, artikel, []);
    expect(await articles.discountsForContact(contactId)).toEqual([]);
    const log = await sql`select action, actor from audit_log where table_name = 'article_discounts'
      and coalesce(new_value, old_value) ->> 'article_id' = ${id} order by seq`;
    expect(log).toEqual(["INSERT", "UPDATE", "DELETE"].map((action) => ({ action, actor })));
  });

  it("liefert beide Kundenrabatte am selben Artikel und entfernt sie einzeln", async () => {
    const [a, b] = await sql`insert into contacts (name, is_customer) values ('Kunde A', true), ('Kunde B', true) returning id`;
    const artikel = { description: "Wartung", unit: "Std.", unitPrice: 20_000, taxRate: 1900 as const };
    const prozent = { contactId: String(a!.id), discount: { kind: "prozent" as const, value: 1000 } };
    const betrag = { contactId: String(b!.id), discount: { kind: "betrag" as const, value: 500 } };
    const { id } = await articles.createArticle(actor, artikel, [prozent, betrag]);
    const rabatte = async () => (await articles.listCatalogArticles())[0]!.discounts;
    expect(await rabatte()).toEqual(expect.arrayContaining([prozent, betrag]));
    await articles.updateArticle(actor, id, artikel, [betrag]);
    expect(await rabatte()).toEqual([betrag]);
  });

  it("lässt den Preis auch über PATCH und CSV nicht unter einen bestehenden Rabatt fallen", async () => {
    const { withActor } = await import("../../db/actor.ts");
    const [kunde] = await sql`insert into contacts (name, is_customer) values ('Rabatt GmbH', true) returning id`;
    const artikel = { description: "Wartung", unit: "Std.", unitPrice: 2000, taxRate: 1900 as const };
    const { id } = await articles.createArticle(actor, artikel, [{ contactId: String(kunde!.id), discount: { kind: "betrag", value: 500 } }]);
    await expect(articles.patchArticle(actor, id, { unitPrice: 400 })).rejects.toThrow(/höher/);
    await expect(withActor(actor, (tx) => articles.updateImportedArticle(tx, id, { unitPrice: 400 }))).rejects.toThrow(/höher/);
    expect((await articles.getArticle(id))?.unitPrice).toBe(2000);
    expect((await articles.patchArticle(actor, id, { unitPrice: 500 }))?.unitPrice).toBe(500);
    expect((await articles.updateArticle(actor, id, { ...artikel, unitPrice: 400 }, [])).unitPrice).toBe(400);
  });

  it("weist ungültige Rabatte zurück und legt den Artikel bei einem falschen Kunden nicht an", async () => {
    const [lieferant] = await sql`insert into contacts (name, is_customer, is_supplier) values ('Beispiel KG', false, true) returning id`;
    const artikel = { description: "Wartung", unit: "Std.", unitPrice: 20_000, taxRate: 1900 as const };
    const anlegen = (value: number) => articles.createArticle(actor, artikel, [{ contactId: String(lieferant!.id), discount: { kind: "betrag", value } }]);
    await expect(anlegen(0)).rejects.toThrow(/positiv/);
    await expect(anlegen(-500)).rejects.toThrow(/positiv/);
    await expect(anlegen(500)).rejects.toThrow(/Kunde/);
    expect(await articles.listArticles()).toEqual([]);
  });

  it("nennt den archivierten Kunden am gespeicherten Rabatt", async () => {
    const [kunde] = await sql`insert into contacts (name, is_customer) values ('Archiv GmbH', true) returning id`;
    const contactId = String(kunde!.id);
    const artikel = { description: "Wartung", unit: "Std.", unitPrice: 2000, taxRate: 1900 as const };
    await articles.createArticle(actor, artikel, [{ contactId, discount: { kind: "betrag", value: 500 } }]);
    await sql`update contacts set archived_at = now() where id = ${contactId}`;
    expect((await articles.listCatalogArticles(true))[0]?.discounts).toMatchObject([{ contactId, inactiveName: "Archiv GmbH" }]);
  });

  it("übernimmt aus dem Artikelkatalog nur Rabatte aktiver Kunden in den Belegeditor", async () => {
    const { editorArticles } = await import("./editor-context.ts");
    const [archiv, lieferant, aktiv] = await sql<{ id: string }[]>`insert into contacts (name, is_customer) values
      ('Archiv AG', true), ('Handel KG', true), ('Aktiv GmbH', true) returning id`;
    const rabatt = (contactId: string, value: number) => ({ contactId, discount: { kind: "betrag" as const, value } });
    const rabatte = [rabatt(archiv!.id, 500), rabatt(lieferant!.id, 600), rabatt(aktiv!.id, 700)];
    const artikel = { description: "Wartung", unit: "Std.", unitPrice: 2000, taxRate: 1900 as const };
    await articles.createArticle(actor, artikel, rabatte);
    await sql`update contacts set archived_at = now() where id = ${archiv!.id}`;
    await sql`update contacts set is_customer = false, is_supplier = true where id = ${lieferant!.id}`;
    expect((await articles.listCatalogArticles())[0]?.discounts).toEqual(
      expect.arrayContaining([{ ...rabatte[0], inactiveName: "Archiv AG" }, { ...rabatte[1], inactiveName: "Handel KG" }, rabatte[2]]),
    );
    expect((await editorArticles())[0]?.discounts).toEqual([rabatte[2]]);
  });

  // #2587: Der Einzelpreis ist eine Cent-Spalte wie jede andere; mit 32 Bit wäre bei 21,4 Mio. € Schluss
  it("nimmt einen Einzelpreis über der Grenze von 32 Bit an", async () => {
    const teuer = await articles.createArticle(actor, { description: "Immobilie", unit: "Stk.", unitPrice: 2_500_000_000, taxRate: 1900 });
    expect(teuer.unitPrice).toBe(2_500_000_000);
  });

  it("legt an, ändert, archiviert und protokolliert", async () => {
    const beratung = await articles.createArticle(actor, {
      number: "B-01",
      description: "Beratung Softwarearchitektur",
      unit: "Std.",
      unitPrice: 11_000,
      taxRate: 1900,
    });
    await articles.createArticle(actor, { description: "Workshop, ganztägig", unit: "Tag", unitPrice: 98_000, taxRate: 1900, note: "inkl. Vorbereitung" });
    expect((await articles.listArticles()).map((a) => a.description)).toEqual(["Workshop, ganztägig", "Beratung Softwarearchitektur"]);

    await articles.updateArticle(actor, beratung.id, {
      number: "B-01",
      description: "Beratung Softwarearchitektur",
      unit: "Std.",
      unitPrice: 12_000,
      taxRate: 1900,
    });
    await articles.setArticleArchived(actor, beratung.id, true);
    expect((await articles.listArticles()).map((a) => a.number)).toEqual([""]);
    expect(await articles.listArticles({ archived: true })).toHaveLength(2);
    await articles.setArticleArchived(actor, beratung.id, false);
    expect((await articles.listArticles()).find((a) => a.id === beratung.id)?.unitPrice).toBe(12_000);

    await expect(articles.createArticle(actor, { description: " ", unit: "Std.", unitPrice: 1, taxRate: 1900 })).rejects.toThrow(/Bezeichnung/);
    await expect(
      articles.updateArticle(actor, "00000000-0000-0000-0000-000000000000", { description: "x", unit: "Std.", unitPrice: 1, taxRate: 0 }),
    ).rejects.toThrow(/nicht gefunden/);
    const log = await sql`select action from audit_log where table_name = 'articles' and row_id = ${beratung.id} order by id`;
    expect(log.map((r) => r.action)).toEqual(["INSERT", "UPDATE", "UPDATE", "UPDATE"]);
  });

  it("speichert den Text zur Position; Bezeichnung und Text zusammen dürfen über 500 Zeichen lang sein", async () => {
    const leistungsumfang = "Leistungsumfang ".repeat(40).trim();
    const wartung = await articles.createArticle(actor, {
      description: "Wartungsvertrag",
      detail: `  ${leistungsumfang}\nmonatlich  `,
      unit: "Monat",
      unitPrice: 9_000,
      taxRate: 1900,
    });
    expect(wartung).toMatchObject({ description: "Wartungsvertrag", detail: `${leistungsumfang}\nmonatlich` });
    await expect(
      articles.createArticle(actor, { description: "Zu lang", detail: "x".repeat(2001), unit: "Std.", unitPrice: 1, taxRate: 1900 }),
    ).rejects.toThrow();
  });

  it("speichert englische Bezeichnung und Beschreibung; PATCH lässt ausgelassene englische Texte stehen (#2150)", async () => {
    const beratung = await articles.createArticle(actor, {
      description: "Beratung",
      detail: "Vor Ort",
      descriptionEn: " Consulting ",
      detailEn: "On site",
      unit: "Std.",
      unitPrice: 9_500,
      taxRate: 1900,
    });
    expect(beratung).toMatchObject({ description: "Beratung", descriptionEn: "Consulting", detailEn: "On site" });
    expect(await articles.patchArticle(actor, beratung.id, { unitPrice: 10_000 })).toMatchObject({ descriptionEn: "Consulting", detailEn: "On site" });
    expect(await articles.patchArticle(actor, beratung.id, { detailEn: "" })).toMatchObject({ descriptionEn: "Consulting", detailEn: "" });
    // Ohne Angabe bleiben die englischen Texte leer
    expect(await articles.createArticle(actor, { description: "Workshop", unit: "Tag", unitPrice: 1, taxRate: 1900 })).toMatchObject({
      descriptionEn: "",
      detailEn: "",
    });
  });

  it("Migration 0089 teilt bisher mehrzeilige Artikel in Bezeichnung und Text", async () => {
    await sql`insert into articles (description, unit, unit_price, tax_rate) values
      (${"Website-Relaunch\r\nKonzeption, Design\nund Umsetzung\n"}, 'Std.', 100, 1900),
      ('Beratung', 'Std.', 100, 1900),
      (${"\nohne erste Zeile"}, 'Std.', 100, 1900)`;
    // Nur die Datenänderung am Ende der Migration; die Spalten hat setupTestDb schon angelegt
    const statements = readFileSync(new URL("../../../../drizzle/0089_artikeltext.sql", import.meta.url), "utf8").split("--> statement-breakpoint");
    for (const statement of statements.filter((s) => !s.includes("ADD COLUMN"))) await sql.unsafe(statement);
    const rows = await sql`select description, detail from articles`;
    // In JavaScript sortiert, damit die Sortierung der Datenbank (Zeilenumbruch) nicht mitspielt
    expect(rows.map((r) => ({ description: r.description, detail: r.detail })).sort((a, b) => (a.description < b.description ? -1 : 1))).toEqual([
      { description: "\nohne erste Zeile", detail: "" },
      { description: "Beratung", detail: "" },
      { description: "Website-Relaunch", detail: "Konzeption, Design\nund Umsetzung" },
    ]);
  });
});
