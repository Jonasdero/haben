import { ACCOUNTS } from "@haben/core";
import { buildEInvoice } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sampleDocument } from "../../../../../../packages/dokumente/src/samples.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/**
 * Sicherheitsprüfung von „Alle eindeutigen übernehmen“ (#2628): Angriffe über gleichzeitige Aufrufe (zweites Fenster,
 * wiederholte Anfrage, Verwerfen während des Übernehmens) und den Akteur im Audit-Log. Erwartet wird jeweils das sichere
 * Ergebnis: jede Datei höchstens eine Rechnung und eine Buchung, jede Nummer höchstens einmal, jede Änderung mit dem Inhaber.
 */
describe.skipIf(!testDatabaseUrl)("Alle eindeutigen übernehmen: Angriffe (Postgres)", () => {
  let belege: typeof import("./index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let sql: postgres.Sql;
  const actor = "inhaber-1";

  beforeAll(async () => {
    sql = await setupTestDb();
    belege = await import("./index.ts");
    contacts = await import("../stammdaten/contacts.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  const webshop = { name: "Webshop-Kunden", strasse: "Hafenweg 3", plz: "20457", ort: "Hamburg", land: "DE" };

  async function firma() {
    await leeren(sql)`truncate inbox_outgoing, write_offs, allocations, journal_lines, journal_entries, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen,
                                   payment_term_days, skonto, kleinunternehmer)
      values (1, 'Erika Mustermann', 'Lindenstraße 12', '10969', 'Berlin', 'rechnung@mustermann.example', '+49 30 1234567', '13/345/67890',
              'DE123456789', 'BE', 'DE89370400440532013000', 'ist', 'SKR03', 14, '[]'::jsonb, false)`;
    await contacts.createContact("einrichtung", {
      kundennummer: "",
      ...webshop,
      email: "",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
  }

  /** 25,13 € netto, 19 % USt 4,77 €, brutto 29,90 €; `issueDate` macht aus derselben Nummer eine andere Datei */
  const bestellung = async (number: string, issueDate?: string) =>
    (
      await buildEInvoice({
        ...sampleDocument({
          number,
          buyer: webshop,
          lines: [{ description: "Bestellung", quantity: 1000, unit: "Stk.", unitPrice: 2_513, taxRate: 1900 } as const],
        }),
        ...(issueDate ? { issueDate } : {}),
      })
    ).pdf;

  const einliefern = async (bytes: Uint8Array, filename: string) =>
    (await belege.einliefernAusgang("api:test:Webshop", { bytes, filename }, { tokenName: "Webshop", angaben: null })).row.id;

  const forderungen = async () =>
    (await sql`select coalesce(sum(debit - credit), 0)::int as n from journal_lines where account = ${ACCOUNTS.SKR03.forderungen}`)[0]!.n;
  const anzahl = async () => (await sql`select count(*)::int as n from invoices`)[0]!.n;

  it("derselbe Eintrag in fünf gleichzeitigen Aufrufen wird genau einmal gebucht", async () => {
    await firma();
    const eintrag = await einliefern(await bestellung("SHOP-100"), "SHOP-100.pdf");

    const ergebnisse = (await Promise.all(Array.from({ length: 5 }, () => belege.eindeutigeUebernehmen(actor, [eintrag], kleinunternehmerStand)))).flat();

    expect(ergebnisse.filter((e) => "invoiceId" in e)).toHaveLength(1);
    expect(await anzahl()).toBe(1);
    expect(await forderungen()).toBe(2_990);
    expect(await sql`select status from inbox_outgoing`).toEqual([{ status: "uebernommen" }]);
  }, 60_000);

  it("derselbe Eintrag zweimal in einem Aufruf wird genau einmal gebucht", async () => {
    await firma();
    const eintrag = await einliefern(await bestellung("SHOP-101"), "SHOP-101.pdf");

    const ergebnis = await belege.eindeutigeUebernehmen(actor, [eintrag, eintrag, eintrag], kleinunternehmerStand);

    expect(ergebnis.filter((e) => "invoiceId" in e)).toHaveLength(1);
    expect(await anzahl()).toBe(1);
    expect(await forderungen()).toBe(2_990);
  }, 30_000);

  it("zwei Dateien mit derselben Nummer, gleichzeitig übernommen: höchstens eine Rechnung", async () => {
    await firma();
    const a = await einliefern(await bestellung("SHOP-102"), "SHOP-102.pdf");
    const b = await einliefern(await bestellung("SHOP-102", "2026-10-03"), "SHOP-102-b.pdf");

    await Promise.all([belege.eindeutigeUebernehmen(actor, [a], kleinunternehmerStand), belege.eindeutigeUebernehmen(actor, [b], kleinunternehmerStand)]);

    expect(await anzahl()).toBe(1);
    expect(await forderungen()).toBe(2_990);
    expect((await sql`select status from inbox_outgoing order by status`).map((r) => r.status)).toEqual(["offen", "uebernommen"]);
  }, 60_000);

  it("Verwerfen während des Übernehmens: entweder gebucht und übernommen oder verworfen ohne Rechnung", async () => {
    for (let i = 0; i < 3; i++) {
      await firma();
      const eintrag = await einliefern(await bestellung(`SHOP-11${i}`), `SHOP-11${i}.pdf`);

      await Promise.allSettled([belege.eindeutigeUebernehmen(actor, [eintrag], kleinunternehmerStand), belege.discardOutgoing(actor, eintrag)]);

      const [{ status, invoice_id }] = (await sql`select status, invoice_id from inbox_outgoing`) as unknown as [{ status: string; invoice_id: string | null }];
      if (status === "uebernommen") {
        expect(await anzahl()).toBe(1);
        expect(invoice_id).not.toBeNull();
      } else {
        expect(status).toBe("verworfen");
        expect(await anzahl()).toBe(0);
        expect(await forderungen()).toBe(0);
      }
    }
  }, 90_000);

  it("jede Änderung beim Übernehmen trägt den Inhaber als Akteur im Audit-Log (GoBD)", async () => {
    await firma();
    const eintrag = await einliefern(await bestellung("SHOP-120"), "SHOP-120.pdf");
    const [{ start }] = (await sql`select coalesce(max(seq), 0)::bigint as start from audit_log`) as unknown as [{ start: string }];

    const [ergebnis] = await belege.eindeutigeUebernehmen(actor, [eintrag], kleinunternehmerStand);
    expect(ergebnis).toMatchObject({ invoiceId: expect.any(String) });

    const zeilen = await sql`select table_name, actor from audit_log where seq > ${start}`;
    const tabellen = new Set(zeilen.map((z) => z.table_name));
    for (const t of ["invoices", "journal_entries", "inbox_outgoing"]) expect(tabellen.has(t)).toBe(true);
    expect(zeilen.filter((z) => z.actor !== actor)).toEqual([]);
  }, 30_000);

  it("ein Token mit rechnungen:extern bestimmt über contactId keinen Kunden, der nicht zum Käufer der E-Rechnung passt", async () => {
    await firma();
    const { id: fremderKunde } = await contacts.createContact("einrichtung", {
      kundennummer: "",
      name: "Nordwerk Software GmbH",
      strasse: "Am Kai 1",
      plz: "24103",
      ort: "Kiel",
      land: "DE",
      email: "buchhaltung@nordwerk.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    // Käufer der E-Rechnung ist eine Firma, zu der es keinen Kontakt gibt; das Fremdsystem nennt einen anderen Kunden
    const pdf = (
      await buildEInvoice(
        sampleDocument({
          number: "SHOP-130",
          buyer: { name: "Hafenkontor Beispiel GmbH", strasse: "Kehrwieder 2", plz: "20457", ort: "Hamburg", land: "DE" },
          lines: [{ description: "Bestellung", quantity: 1000, unit: "Stk.", unitPrice: 2_513, taxRate: 1900 } as const],
        }),
      )
    ).pdf;
    const eintrag = (
      await belege.einliefernAusgang(
        "api:test:Webshop",
        { bytes: pdf, filename: "SHOP-130.pdf" },
        { tokenName: "Webshop", angaben: { contactId: fremderKunde } },
      )
    ).row.id;

    const grund = "Der Kunde „Nordwerk Software GmbH“ aus den Angaben der REST-API passt nicht zum Käufer auf der E-Rechnung.";
    expect(await belege.eindeutigePruefen([eintrag])).toEqual([{ id: eintrag, eindeutig: false, nummer: "SHOP-130", grund }]);
    expect(await belege.eindeutigeUebernehmen(actor, [eintrag], kleinunternehmerStand)).toEqual([{ id: eintrag, nummer: "SHOP-130", grund }]);
    expect(await anzahl()).toBe(0);
    expect(await forderungen()).toBe(0);
  }, 30_000);
});
