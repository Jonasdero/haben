import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { pdfOf } from "../../test-erzeugtes-pdf.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/** Eine Rechnung aus mehreren Lieferscheinen (#3546): Bezug je Position, Nummern im Beleg, keine doppelte Abrechnung */
describe.skipIf(!testDatabaseUrl)("Rechnung aus Lieferscheinen (Postgres)", () => {
  let r: typeof import("./index.ts");
  let sammel: typeof import("./delivery-notes-invoice.ts");
  let billable: typeof import("./delivery-note-billable.ts");
  let confirmations: typeof import("./order-confirmations.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let db: typeof import("../../db/index.ts").db;
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-10-30";
  let contactId: string;

  const kunde = async (name: string) =>
    (
      await contacts.createContact(actor, {
        kundennummer: "",
        name,
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "einkauf@example.com",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;
  const SG = { description: "Steuergerät SG-200", itemNumber: "SG-200", quantity: 10_000, unit: "Stk." as const, unitPrice: 25_000, taxRate: 1900 as const };
  const KABEL = { description: "Sensorkabel", quantity: 40_000, unit: "Stk." as const, unitPrice: 1_290, taxRate: 1900 as const };
  const PROFIL = { brand: "", email: "", phone: "", website: "", bankverbindungId: null, defaultKost1Id: null, defaultKost2Id: null };
  const bestaetigung = async (lines: unknown[], extra: Record<string, unknown> = {}) =>
    (
      await confirmations.createOrderConfirmation(
        actor,
        confirmations.directConfirmationSchema.parse({ contactId, issueDate: "2026-10-01", lines, ...extra }),
        heute,
        { id: crypto.randomUUID() },
      )
    ).confirmation;
  const geliefert = async (confirmationId: string, tag: string, lines: { position: number; quantity: number; detail?: string }[]) => {
    const draft = await r.createDeliveryNoteDraft(actor, confirmationId, tag, { deliveryDate: tag, lines: lines as never });
    return r.finalizeDeliveryNote(actor, draft.id);
  };
  const frei = async (over: Record<string, unknown> = {}) => {
    const draft = await r.createFreeDeliveryNoteDraft(actor, "2026-10-20", {
      contactId,
      lines: [{ description: "Leihgerät", quantity: 1_000, unit: "Stk." }],
      ...over,
    } as never);
    return r.finalizeDeliveryNote(actor, draft.id);
  };
  const abrechnen = (...ids: string[]) => sammel.deliveryNotesToInvoice(actor, ids, heute);
  const fest = (id: string) => r.finalizeInvoice(actor, id, kleinunternehmerStand);
  const zeilen = async (invoiceId: string) =>
    (
      await sql`select delivery_note_id, confirmation_position, quantity, unit_price, detail from invoice_lines where invoice_id = ${invoiceId} order by position`
    ).map((z) => [z.delivery_note_id, z.confirmation_position, z.quantity, Number(z.unit_price)]);
  const speichern = async (id: string, aendern: (input: import("./draft-schema.ts").DraftInput) => import("./draft-schema.ts").DraftInput) => {
    const { draftInputOf } = await import("./external-reference.ts");
    const { invoice, lines } = (await r.getInvoice(id))!;
    return r.updateDraft(actor, id, aendern(draftInputOf(invoice, lines)));
  };
  const xml = async (id: string) => String((await sql`select xml from invoices where id = ${id}`)[0]!.xml);

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    r = await import("./index.ts");
    sammel = await import("./delivery-notes-invoice.ts");
    billable = await import("./delivery-note-billable.ts");
    confirmations = await import("./order-confirmations.ts");
    contacts = await import("../stammdaten/contacts.ts");
    db = (await import("../../db/index.ts")).db;
  }, 30_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate delivery_notes, delivery_note_drafts, order_confirmations, quote_choices, quote_lines, quotes,
      quote_number_counters, invoices, invoice_number_counters, journal_lines, journal_entries, contact_versions, contacts, text_blocks, letterhead_profiles,
      articles, company, order_confirmation_number_counters, delivery_note_number_counters cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 123456', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    contactId = await kunde("Nordwerk Software GmbH");
  });

  it("fasst Lieferscheine zu zwei Bestätigungen zusammen; jede Position behält ihren Lieferschein", async () => {
    const a = await bestaetigung([SG], { buyerOrderReference: "PO-1" });
    const b = await bestaetigung([KABEL], { buyerOrderReference: "PO-2" });
    const ls1 = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000, detail: "SN 1044" }]);
    const ls2 = await geliefert(a.id, "2026-10-12", [{ position: 1, quantity: 6_000 }]);
    const ls3 = await geliefert(b.id, "2026-10-19", [{ position: 1, quantity: 40_000 }]);
    // Reihenfolge der Auswahl zählt nicht, sortiert wird nach Lieferdatum
    const draft = await abrechnen(ls3.id, ls1.id, ls2.id);
    expect(draft).toMatchObject({
      status: "draft",
      contactId,
      serviceFrom: "2026-10-05",
      serviceTo: "2026-10-19",
      net: 10 * 25_000 + 40 * 1_290,
      // BT-13, BT-14 und BT-16 fassen je eine Nummer; bei mehreren bleiben sie leer
      buyerOrderReference: "",
      sellerOrderReference: "",
      despatchAdviceReference: "",
      orderConfirmationId: null,
      note: `Gemäß unseren Lieferscheinen ${ls1.number}, ${ls2.number} und ${ls3.number}.`,
    });
    expect(await zeilen(draft.id)).toEqual([
      [ls1.id, 1, 4_000, 25_000],
      [ls2.id, 1, 6_000, 25_000],
      [ls3.id, 1, 40_000, 1_290],
    ]);
    // Berechnet zählt auch an den Bestätigungen, sonst rechnete „Rechnung erstellen“ dort noch einmal ab
    expect(Object.fromEntries((await r.invoicedByPosition(db, a.id)).drafts)).toEqual({ 1: 10_000 });
    await expect(r.confirmationToInvoice(actor, a.id, heute)).rejects.toThrow("Alle Positionen sind schon berechnet.");
    expect((await r.confirmationDeliveryState(b.id))!.invoices.map((i) => i.id)).toEqual([draft.id]);
  });

  it.each(["zugferd", "xrechnung-cii", "xrechnung-ubl"] as const)(
    "nennt jeden Lieferschein an seiner Position im XML (%s), BT-16 bleibt leer",
    async (format) => {
      const a = await bestaetigung([SG]);
      const ls1 = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000, detail: "SN 1044" }]);
      const ls2 = await geliefert(a.id, "2026-10-12", [{ position: 1, quantity: 6_000 }]);
      const draft = await abrechnen(ls1.id, ls2.id);
      await speichern(draft.id, (input) => ({ ...input, format }));
      const invoice = await fest(draft.id);
      const inhalt = await xml(invoice.id);
      expect(inhalt).toContain(`SN 1044\nLieferschein ${ls1.number}, geliefert am 05.10.2026`);
      expect(inhalt).toContain(`Lieferschein ${ls2.number}, geliefert am 12.10.2026`);
      expect(inhalt).not.toMatch(/Despatch/);
      const datei = join(mkdtempSync(join(tmpdir(), "haben-lieferscheine-")), "rechnung.pdf");
      writeFileSync(datei, await pdfOf(invoice));
      const text = execFileSync("pdftotext", [datei, "-"], { encoding: "utf8" }).replace(/\s+/g, " ");
      rmSync(dirname(datei), { recursive: true });
      expect(text).toContain(`Lieferschein ${ls1.number}, geliefert am 05.10.2026`);
      expect(text).toContain(`Lieferschein ${ls2.number}, geliefert am 12.10.2026`);
    },
  );

  it("ein einzelner Lieferschein steht als BT-16 auf Belegebene", async () => {
    const a = await bestaetigung([SG], { buyerOrderReference: "PO-1" });
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const draft = await abrechnen(ls.id);
    expect(draft).toMatchObject({
      despatchAdviceReference: ls.number,
      buyerOrderReference: "PO-1",
      sellerOrderReference: a.number,
      orderConfirmationId: a.id,
      note: `Gemäß unserem Lieferschein ${ls.number}.`,
    });
    const invoice = await fest(draft.id);
    expect(await xml(invoice.id)).toMatch(new RegExp(`<ram:DespatchAdviceReferencedDocument>\\s*<ram:IssuerAssignedID>${ls.number}<`));
  });

  it("rechnet einen Lieferschein nicht zweimal ab, erst nach Löschen des Entwurfs oder Storno wieder", async () => {
    const a = await bestaetigung([SG]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const erster = await abrechnen(ls.id);
    await expect(abrechnen(ls.id)).rejects.toThrow(`Lieferschein ${ls.number} steht schon auf einem Rechnungsentwurf.`);
    expect(await billable.billableDeliveryNotes()).toEqual([]);
    await r.deleteDraft(actor, erster.id);
    expect((await billable.billableDeliveryNotes()).map((n) => n.number)).toEqual([ls.number]);

    const zweiter = await fest((await abrechnen(ls.id)).id);
    await expect(abrechnen(ls.id)).rejects.toThrow(`Lieferschein ${ls.number} steht schon auf Rechnung ${zweiter.number}.`);
    await r.cancelInvoice(actor, zweiter.id, heute);
    // Ersatzrechnung übernimmt den Bezug und belegt den Lieferschein wieder; eine Kopie nicht
    const ersatz = await r.copyInvoice(actor, zweiter.id, heute, { replacement: true });
    expect((await zeilen(ersatz.id))[0]![0]).toBe(ls.id);
    const kopie = await r.copyInvoice(actor, zweiter.id, heute);
    expect((await zeilen(kopie.id))[0]!.slice(0, 2)).toEqual([null, null]);
    await expect(abrechnen(ls.id)).rejects.toThrow("steht schon auf einem Rechnungsentwurf");
    await r.deleteDraft(actor, ersatz.id);
    await expect(abrechnen(ls.id)).resolves.toMatchObject({ status: "draft" });
  });

  it("Ersatz nach Storno: nicht, wenn die Lieferung inzwischen über die Bestätigung berechnet ist", async () => {
    const a = await bestaetigung([SG]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    // Früher berechnet: Diese Rechnung steht für die andere Lieferung, sie macht die neue nicht wett
    await geliefert(a.id, "2026-10-12", [{ position: 1, quantity: 6_000 }]);
    const erste = await fest((await abrechnen(ls.id)).id);
    await fest((await r.confirmationToInvoice(actor, a.id, heute, { scope: "geliefert" })).id);
    await r.cancelInvoice(actor, erste.id, heute);
    const neu = await r.confirmationToInvoice(actor, a.id, heute, { scope: "geliefert" });
    expect(neu).toMatchObject({ net: 100_000 });
    const ersatz = () => r.copyInvoice(actor, erste.id, heute, { replacement: true });
    const meldung = `Lieferschein ${ls.number} ist seit dem Storno über die Auftragsbestätigung ${a.number} schon ganz oder teilweise berechnet; rechne einen offenen Rest dort ab.`;
    await expect(ersatz()).rejects.toThrow(meldung);
    const zweite = await fest(neu.id);
    await expect(ersatz()).rejects.toThrow(meldung);
    await r.cancelInvoice(actor, zweite.id, heute);
    expect(await fest((await ersatz()).id)).toMatchObject({ net: 100_000 });
  }, 30_000);

  it("Ersatz nach Storno: geht neben dem im Voraus berechneten Rest und neben einer neu berechneten anderen Lieferung", async () => {
    const a = await bestaetigung([SG]);
    const ls1 = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const erste = await fest((await abrechnen(ls1.id)).id);
    await fest((await r.confirmationToInvoice(actor, a.id, heute)).id);
    await r.cancelInvoice(actor, erste.id, heute);
    expect(await fest((await r.copyInvoice(actor, erste.id, heute, { replacement: true })).id)).toMatchObject({ net: 100_000 });

    const b = await bestaetigung([SG]);
    const ls2 = await geliefert(b.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const zweite = await fest((await abrechnen(ls2.id)).id);
    await r.cancelInvoice(actor, zweite.id, heute);
    await geliefert(b.id, "2026-10-12", [{ position: 1, quantity: 3_000 }]);
    await fest((await r.confirmationToInvoice(actor, b.id, heute, { quantities: [{ position: 1, quantity: 3_000 }] })).id);
    expect(await fest((await r.copyInvoice(actor, zweite.id, heute, { replacement: true })).id)).toMatchObject({ net: 100_000 });
  }, 30_000);

  it("Ersatz nach Storno: Ersatz der Vorausrechnung sperrt nicht, Ersatz einer vorher stornierten Rechnung derselben Lieferung schon", async () => {
    const ersatz = async (id: string) => fest((await r.copyInvoice(actor, id, heute, { replacement: true })).id);
    // Beide Reihenfolgen der Stornos
    for (const vorausZuerst of [false, true]) {
      const a = await bestaetigung([SG]);
      const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
      const lieferung = await fest((await abrechnen(ls.id)).id);
      const voraus = await fest((await r.confirmationToInvoice(actor, a.id, heute)).id);
      for (const id of vorausZuerst ? [voraus.id, lieferung.id] : [lieferung.id, voraus.id]) await r.cancelInvoice(actor, id, heute);
      expect(await ersatz(voraus.id)).toMatchObject({ net: 150_000 });
      expect(await ersatz(lieferung.id)).toMatchObject({ net: 100_000 });
    }

    const b = await bestaetigung([SG]);
    const ls = await geliefert(b.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const bestaetigt = await fest((await r.confirmationToInvoice(actor, b.id, heute, { scope: "geliefert" })).id);
    await r.cancelInvoice(actor, bestaetigt.id, heute);
    const lieferung = await fest((await abrechnen(ls.id)).id);
    await r.cancelInvoice(actor, lieferung.id, heute);
    await ersatz(bestaetigt.id);
    await expect(ersatz(lieferung.id)).rejects.toThrow(`Lieferschein ${ls.number} ist seit dem Storno`);
  }, 30_000);

  it("Ersatz der Rechnung zur Bestätigung: nicht, wenn deren Lieferung seit dem Storno aus dem Lieferschein berechnet ist", async () => {
    const a = await bestaetigung([SG]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 10_000 }]);
    const erste = await fest((await r.confirmationToInvoice(actor, a.id, heute)).id);
    await r.cancelInvoice(actor, erste.id, heute);
    const entwurf = await abrechnen(ls.id);
    const ersatz = () => r.copyInvoice(actor, erste.id, heute, { replacement: true });
    await expect(ersatz()).rejects.toThrow("Die Lieferung ist seit dem Storno schon über einen Lieferschein auf einem Rechnungsentwurf berechnet");
    const zweite = await fest(entwurf.id);
    const meldung = `Die Lieferung ist seit dem Storno schon über einen Lieferschein auf Rechnung ${zweite.number} berechnet`;
    await expect(ersatz()).rejects.toThrow(meldung);
    expect(Object.fromEntries((await r.invoicedByPosition(db, a.id)).final)).toEqual({ 1: 10_000 });
    // Nach dem Storno der Rechnung aus dem Lieferschein geht der Ersatz wieder
    await r.cancelInvoice(actor, zweite.id, heute);
    expect(await fest((await ersatz()).id)).toMatchObject({ net: 250_000 });
  }, 30_000);

  it("Ersatz der Rechnung über eine Teillieferung: nicht, wenn sie seit dem Storno aus dem Lieferschein berechnet ist", async () => {
    const a = await bestaetigung([SG]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const erste = await fest((await r.confirmationToInvoice(actor, a.id, heute, { scope: "geliefert" })).id);
    await r.cancelInvoice(actor, erste.id, heute);
    const zweite = await fest((await abrechnen(ls.id)).id);
    // Mit dem Ersatz wären erst 8 von 10 bestätigten Stück berechnet, geliefert sind aber nur 4
    await expect(r.copyInvoice(actor, erste.id, heute, { replacement: true })).rejects.toThrow(`Lieferschein auf Rechnung ${zweite.number} berechnet`);
    const rest = await geliefert(a.id, "2026-10-12", [{ position: 1, quantity: 6_000 }]);
    await expect(abrechnen(rest.id)).resolves.toMatchObject({ net: 150_000 });
  }, 30_000);

  it("Ersatz einer Vorausrechnung: geht neben der seitdem berechneten Lieferung, auch mit geplantem Leistungszeitraum und zweimal angelegt", async () => {
    for (const zeitraum of [{}, { serviceFrom: "2026-10-01", serviceTo: "2026-10-31" }]) {
      const a = await bestaetigung([SG], zeitraum);
      const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
      const voraus = await fest((await r.confirmationToInvoice(actor, a.id, heute, { quantities: [{ position: 1, quantity: 6_000 }] })).id);
      await r.cancelInvoice(actor, voraus.id, heute);
      await fest((await abrechnen(ls.id)).id);
      const ersatz = () => r.copyInvoice(actor, voraus.id, heute, { replacement: true });
      const erster = await ersatz();
      await ersatz();
      expect(await fest(erster.id)).toMatchObject({ net: 150_000 });
    }
  }, 30_000);

  describe("Ersatz der Rechnung zur Bestätigung nach geändertem Lieferdatum, Zeitraum oder Reihenfolge", () => {
    const geliefertes = (id: string) => r.confirmationToInvoice(actor, id, heute, { scope: "geliefert" });
    const ersatz = (id: string) => r.copyInvoice(actor, id, heute, { replacement: true });
    const storno = (id: string) => r.cancelInvoice(actor, id, heute);
    const gesperrt = "Die Lieferung ist seit dem Storno schon über einen Lieferschein";

    it.each(["korrigiert", "storniert und neu geschrieben"])(
      "Lieferschein mit neuem Lieferdatum %s: gesperrt",
      async (weg) => {
        const a = await bestaetigung([SG]);
        const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
        const erste = await fest((await geliefertes(a.id)).id);
        await storno(erste.id);
        const lines = [{ position: 1, quantity: 4_000 }];
        const neuesDatum = async () => {
          const k = await r.correctDeliveryNote(actor, ls.id, heute);
          await r.updateDeliveryNoteDraft(actor, k.id, { issueDate: heute, deliveryDate: "2026-10-06", note: "", lines } as never);
          return r.finalizeDeliveryNote(actor, k.id);
        };
        if (weg !== "korrigiert") await r.cancelDeliveryNote(actor, ls.id, heute);
        const neu = weg === "korrigiert" ? await neuesDatum() : await geliefert(a.id, "2026-10-06", lines);
        await fest((await abrechnen(neu.id)).id);
        await expect(ersatz(erste.id)).rejects.toThrow(gesperrt);
      },
      30_000,
    );

    it("Leistungszeitraum im Entwurf auf einen Monat gekürzt: gesperrt", async () => {
      const a = await bestaetigung([{ ...SG, quantity: 20_000 }]);
      const ls = await geliefert(a.id, "2026-09-28", [{ position: 1, quantity: 4_000 }]);
      await geliefert(a.id, "2026-10-12", [{ position: 1, quantity: 6_000 }]);
      const entwurf = await geliefertes(a.id);
      const september = { serviceFrom: "2026-09-01", serviceTo: "2026-09-30" };
      await speichern(entwurf.id, (input) => ({ ...input, ...september, lines: input.lines.map((l) => ({ ...l, quantity: 4_000 })) }));
      const erste = await fest(entwurf.id);
      await storno(erste.id);
      await fest((await abrechnen(ls.id)).id);
      await expect(ersatz(erste.id)).rejects.toThrow(gesperrt);
    }, 30_000);

    it("im Voraus berechneter Rest, geplanter Leistungstag ist auch Liefertag: geht", async () => {
      const a = await bestaetigung([SG], { serviceFrom: "2026-10-05", serviceTo: "2026-10-05" });
      const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
      const lieferung = await fest((await abrechnen(ls.id)).id);
      const rest = await fest((await r.confirmationToInvoice(actor, a.id, heute)).id);
      await storno(lieferung.id);
      await storno(rest.id);
      await fest((await abrechnen(ls.id)).id);
      expect(await fest((await ersatz(rest.id)).id)).toMatchObject({ net: 150_000 });
    }, 30_000);

    const okt = { serviceFrom: "2026-10-01", serviceTo: "2026-10-31" };
    const eins = (quantity: number) => [{ position: 1, quantity }];

    it.each([
      { fall: "zweite Lieferung", bestaetigt: 20_000, zweite: 10_000 },
      { fall: "Mehrlieferung", bestaetigt: 10_000, zweite: 2_000 },
    ])(
      "früher geliefert als geplant, $fall im geplanten Zeitraum aus dem Lieferschein berechnet: geht",
      async ({ bestaetigt, zweite }) => {
        const a = await bestaetigung([{ ...SG, quantity: bestaetigt }], okt);
        await geliefert(a.id, "2026-09-28", eins(10_000));
        const erste = await fest((await r.confirmationToInvoice(actor, a.id, heute, { quantities: eins(10_000) })).id);
        await storno(erste.id);
        const ls = await geliefert(a.id, "2026-10-12", eins(zweite));
        await fest((await abrechnen(ls.id)).id);
        expect(await fest((await ersatz(erste.id)).id)).toMatchObject({ net: 250_000 });
      },
      30_000,
    );

    it("Entwurf vor der zweiten Lieferung angelegt und um sie ergänzt: gesperrt", async () => {
      const a = await bestaetigung([{ ...SG, quantity: 20_000 }]);
      const ls1 = await geliefert(a.id, "2026-10-05", eins(4_000));
      const entwurf = await geliefertes(a.id);
      const ls2 = await geliefert(a.id, "2026-10-12", eins(6_000));
      await speichern(entwurf.id, (input) => ({ ...input, serviceTo: "2026-10-12", lines: input.lines.map((l) => ({ ...l, quantity: 10_000 })) }));
      const erste = await fest(entwurf.id);
      await storno(erste.id);
      await fest((await abrechnen(ls1.id, ls2.id)).id);
      await expect(ersatz(erste.id)).rejects.toThrow(gesperrt);
    }, 30_000);

    it("nach einer Rechnungskorrektur wieder offene Menge berechnet: gesperrt", async () => {
      const a = await bestaetigung([{ ...SG, quantity: 20_000 }]);
      await geliefert(a.id, "2026-10-05", eins(6_000));
      const ls2 = await geliefert(a.id, "2026-10-12", eins(4_000));
      const alle = await fest((await geliefertes(a.id)).id);
      const korrektur = await r.createCorrection(actor, alle.id, heute);
      await speichern(korrektur.id, (input) => ({ ...input, lines: input.lines.map((l) => ({ ...l, quantity: 4_000 })) }));
      await fest(korrektur.id);
      const erste = await fest((await geliefertes(a.id)).id);
      await storno(erste.id);
      await fest((await abrechnen(ls2.id)).id);
      await expect(ersatz(erste.id)).rejects.toThrow(gesperrt);
    }, 30_000);

    const korrigieren = async (id: string, deliveryDate: string, quantity: number) => {
      const k = await r.correctDeliveryNote(actor, id, heute);
      await r.updateDeliveryNoteDraft(actor, k.id, { issueDate: heute, deliveryDate, note: "", lines: eins(quantity) } as never);
      return r.finalizeDeliveryNote(actor, k.id);
    };

    it.each([
      { fall: "mit neuem Lieferdatum korrigiert", datum: "2026-10-06", menge: 4_000, neu: false },
      { fall: "auf weniger Menge korrigiert", datum: "2026-10-05", menge: 3_000, neu: false },
      { fall: "storniert und neu geschrieben", datum: "2026-10-05", menge: 4_000, neu: true },
      { fall: "storniert und mit neuem Lieferdatum geschrieben", datum: "2026-10-06", menge: 4_000, neu: true },
    ])(
      "Lieferschein $fall, während eine zweite Lieferung offen ist: gesperrt",
      async ({ datum, menge, neu }) => {
        const a = await bestaetigung([{ ...SG, quantity: 20_000 }]);
        const ls = await geliefert(a.id, "2026-10-05", eins(4_000));
        const erste = await fest((await geliefertes(a.id)).id);
        await storno(erste.id);
        await geliefert(a.id, "2026-10-20", eins(6_000));
        if (neu) await r.cancelDeliveryNote(actor, ls.id, heute);
        const gueltig = neu ? await geliefert(a.id, datum, eins(menge)) : await korrigieren(ls.id, datum, menge);
        await fest((await abrechnen(gueltig.id)).id);
        await expect(ersatz(erste.id)).rejects.toThrow(gesperrt);
      },
      30_000,
    );

    it("Lieferschein einer anderen Rechnung auf mehr korrigiert und neu berechnet: Ersatz der Restrechnung geht", async () => {
      const a = await bestaetigung([SG]);
      const ls = await geliefert(a.id, "2026-10-05", eins(4_000));
      const eine = await fest((await abrechnen(ls.id)).id);
      await geliefert(a.id, "2026-10-12", eins(6_000));
      const rest = await fest((await r.confirmationToInvoice(actor, a.id, heute)).id);
      await storno(eine.id);
      await storno(rest.id);
      await fest((await abrechnen((await korrigieren(ls.id, "2026-10-05", 5_000)).id)).id);
      expect(await fest((await ersatz(rest.id)).id)).toMatchObject({ net: 150_000 });
    }, 30_000);

    it("eine von zwei Lieferungen auf weniger korrigiert, die andere neu berechnet, dritte offen: gesperrt", async () => {
      const a = await bestaetigung([{ ...SG, quantity: 20_000 }]);
      const ls1 = await geliefert(a.id, "2026-10-05", eins(5_000));
      const ls2 = await geliefert(a.id, "2026-10-12", eins(5_000));
      const erste = await fest((await r.confirmationToInvoice(actor, a.id, heute, { quantities: eins(5_000) })).id);
      await storno(erste.id);
      await korrigieren(ls1.id, "2026-10-05", 1_000);
      await fest((await abrechnen(ls2.id)).id);
      await geliefert(a.id, "2026-10-20", eins(9_000));
      await expect(ersatz(erste.id)).rejects.toThrow(gesperrt);
    }, 30_000);

    it("Lieferdatum auf den Tag einer anderen, berechneten Lieferung korrigiert: geht", async () => {
      const a = await bestaetigung([SG]);
      const ls = await geliefert(a.id, "2026-10-05", eins(4_000));
      const erste = await fest((await geliefertes(a.id)).id);
      await storno(erste.id);
      await korrigieren(ls.id, "2026-10-06", 4_000);
      const ls2 = await geliefert(a.id, "2026-10-06", eins(6_000));
      await fest((await abrechnen(ls2.id)).id);
      expect(await fest((await ersatz(erste.id)).id)).toMatchObject({ net: 100_000 });
    }, 30_000);

    it.each(["2026-09-28", "2026-10-05"])(
      "Leistungszeitraum geplant, Lieferung vom %s neu berechnet, zweite offen: gesperrt",
      async (tag) => {
        const a = await bestaetigung([{ ...SG, quantity: 20_000 }], okt);
        const ls = await geliefert(a.id, tag, eins(10_000));
        const erste = await fest((await r.confirmationToInvoice(actor, a.id, heute, { quantities: eins(10_000) })).id);
        await storno(erste.id);
        await fest((await abrechnen(ls.id)).id);
        await geliefert(a.id, "2026-10-20", eins(10_000));
        await expect(ersatz(erste.id)).rejects.toThrow(gesperrt);
      },
      30_000,
    );

    it("zwei Rechnungen über zwei Lieferungen storniert, eine aus ihrem Lieferschein neu: Ersatz der anderen geht", async () => {
      const a = await bestaetigung([{ ...SG, quantity: 20_000 }]);
      const ls = await geliefert(a.id, "2026-10-05", eins(6_000));
      const erste = await fest((await geliefertes(a.id)).id);
      await geliefert(a.id, "2026-10-12", eins(4_000));
      const zweite = await fest((await geliefertes(a.id)).id);
      await storno(erste.id);
      await storno(zweite.id);
      await fest((await abrechnen(ls.id)).id);
      expect(await fest((await ersatz(zweite.id)).id)).toMatchObject({ net: 100_000 });
      await expect(ersatz(erste.id)).rejects.toThrow(gesperrt);
    }, 30_000);

    it("Position im Ersatz aufgeteilt, ein Teil ohne Bezug: lässt sich nicht festschreiben", async () => {
      const a = await bestaetigung([SG]);
      const erste = await fest((await r.confirmationToInvoice(actor, a.id, heute)).id);
      await storno(erste.id);
      const entwurf = await ersatz(erste.id);
      const teilen = (quantity: number, zweiter: number | null) =>
        speichern(entwurf.id, (input) => ({
          ...input,
          lines: [
            { ...input.lines[0]!, quantity },
            { ...input.lines[0]!, quantity: 10_000 - quantity, confirmationPosition: zweiter },
          ],
        }));
      await teilen(4_000, null);
      await expect(fest(entwurf.id)).rejects.toThrow("für einen Teil der Menge");
      await teilen(4_000, 1);
      expect(await fest(entwurf.id)).toMatchObject({ net: 250_000 });
    }, 30_000);
  });

  it("Ersatz ohne den Bezug des Originals lässt sich nicht festschreiben: Sonst wäre die Lieferung noch einmal abrechenbar", async () => {
    const { draftInputOf } = await import("./external-reference.ts");
    const a = await bestaetigung([SG]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 10_000 }]);
    const erste = await fest((await r.confirmationToInvoice(actor, a.id, heute)).id);
    await r.cancelInvoice(actor, erste.id, heute);
    const { invoice, lines } = (await r.getInvoice(erste.id))!;
    const ohneBestaetigung = await r.createDraft(actor, { ...draftInputOf(invoice, lines), issueDate: heute, replacesInvoiceId: erste.id });
    await expect(fest(ohneBestaetigung.id)).rejects.toThrow("Dem Ersatz fehlt der Bezug zur Auftragsbestätigung");

    const zweite = await fest((await abrechnen(ls.id)).id);
    await r.cancelInvoice(actor, zweite.id, heute);
    const ersatz = await r.copyInvoice(actor, zweite.id, heute, { replacement: true });
    await speichern(ersatz.id, (input) => ({ ...input, despatchAdviceReference: "", lines: input.lines.map((l) => ({ ...l, deliveryNoteId: null })) }));
    await expect(fest(ersatz.id)).rejects.toThrow("Dem Ersatz fehlt der Bezug zu den Lieferscheinen");
  }, 30_000);

  it("Ersatz der Rechnung zur Bestätigung: geht neben dem, was schon neben dem Original berechnet war, und neben Mehrlieferungen", async () => {
    const ersatz = async (id: string) => fest((await r.copyInvoice(actor, id, heute, { replacement: true })).id);
    // Im Voraus mehr als bestätigt berechnet: Der Lieferschein war da schon abgerechnet
    const a = await bestaetigung([SG]);
    const ls1 = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    await fest((await abrechnen(ls1.id)).id);
    const entwurf = await r.confirmationToInvoice(actor, a.id, heute);
    await speichern(entwurf.id, (input) => ({ ...input, lines: input.lines.map((l) => ({ ...l, quantity: 8_000 })) }));
    const voraus = await fest(entwurf.id);
    await r.cancelInvoice(actor, voraus.id, heute);
    expect(await ersatz(voraus.id)).toMatchObject({ net: 200_000 });

    // Zwei Stück mehr geliefert als bestätigt und aus ihrem Lieferschein berechnet
    const b = await bestaetigung([SG]);
    await geliefert(b.id, "2026-10-05", [{ position: 1, quantity: 10_000 }]);
    const erste = await fest((await r.confirmationToInvoice(actor, b.id, heute)).id);
    await r.cancelInvoice(actor, erste.id, heute);
    const mehr = await geliefert(b.id, "2026-10-12", [{ position: 1, quantity: 2_000 }]);
    await fest((await abrechnen(mehr.id)).id);
    expect(await ersatz(erste.id)).toMatchObject({ net: 250_000 });
  }, 30_000);

  it("zwei gleichzeitige Aufrufe: nur einer bekommt den Lieferschein", async () => {
    const a = await bestaetigung([SG]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const ergebnisse = await Promise.allSettled([abrechnen(ls.id), abrechnen(ls.id)]);
    expect(ergebnisse.map((e) => e.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("nimmt nicht, was über die Auftragsbestätigung schon berechnet ist", async () => {
    const a = await bestaetigung([SG]);
    const ls1 = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    await r.confirmationToInvoice(actor, a.id, heute, { scope: "geliefert" });
    await expect(abrechnen(ls1.id)).rejects.toThrow(
      `Lieferschein ${ls1.number} ist über die Auftragsbestätigung ${a.number} schon ganz oder teilweise berechnet.`,
    );
    const ls2 = await geliefert(a.id, "2026-10-12", [{ position: 1, quantity: 6_000 }]);
    // Von 10 gelieferten sind 4 berechnet: der zweite passt noch, beide zusammen nicht
    await expect(abrechnen(ls1.id, ls2.id)).rejects.toThrow("schon ganz oder teilweise berechnet");
    await expect(abrechnen(ls2.id)).resolves.toMatchObject({ net: 150_000 });
  });

  it("Speichern und Festschreiben prüfen den Bezug: fremder Kunde, fremder oder schon berechneter Lieferschein", async () => {
    const a = await bestaetigung([SG]);
    const ls1 = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const ls2 = await geliefert(a.id, "2026-10-12", [{ position: 1, quantity: 6_000 }]);
    const erster = await abrechnen(ls1.id);
    const zweiter = await abrechnen(ls2.id);
    const mitBezug = (id: string) => (input: import("./draft-schema.ts").DraftInput) => ({
      ...input,
      lines: input.lines.map((l) => ({ ...l, deliveryNoteId: id })),
    });
    await expect(speichern(zweiter.id, mitBezug(ls1.id))).rejects.toThrow(`Lieferschein ${ls1.number} steht schon auf einem Rechnungsentwurf.`);
    await expect(speichern(zweiter.id, mitBezug(crypto.randomUUID()))).rejects.toThrow("Lieferschein nicht gefunden.");
    const andere = await kunde("Andere GmbH");
    await expect(speichern(zweiter.id, (input) => ({ ...input, contactId: andere }))).rejects.toThrow(
      `Lieferschein ${ls2.number} geht an einen anderen Kunden als die Rechnung.`,
    );
    // Am Speichern vorbei in die Datenbank geraten: Festschreiben lehnt es ab
    await sql`update invoice_lines set delivery_note_id = ${ls1.id} where invoice_id = ${zweiter.id}`;
    await expect(fest(erster.id)).rejects.toThrow(`Lieferschein ${ls1.number} steht schon auf einem Rechnungsentwurf`);
  });

  it("ein abgerechneter Lieferschein lässt sich weder stornieren noch ersetzen", async () => {
    const a = await bestaetigung([SG]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const korrektur = await r.correctDeliveryNote(actor, ls.id, heute);
    const draft = await abrechnen(ls.id);
    await expect(r.finalizeDeliveryNote(actor, korrektur.id)).rejects.toThrow(`Lieferschein ${ls.number} steht auf einem Rechnungsentwurf.`);
    await r.deleteDeliveryNoteDraft(actor, korrektur.id);
    // Postgres findet die Id auch in Großbuchstaben
    for (const id of [ls.id, ls.id.toUpperCase()]) {
      await expect(r.cancelDeliveryNote(actor, id, heute)).rejects.toThrow(`Lieferschein ${ls.number} steht auf einem Rechnungsentwurf.`);
    }
    const invoice = await fest(draft.id);
    await expect(r.correctDeliveryNote(actor, ls.id, heute)).rejects.toThrow(`Lieferschein ${ls.number} steht auf Rechnung ${invoice.number}.`);
    await r.cancelInvoice(actor, invoice.id, heute);
    await expect(r.cancelDeliveryNote(actor, ls.id, heute)).resolves.toEqual({ date: heute });
    await expect(abrechnen(ls.id)).rejects.toThrow(`Lieferschein ${ls.number} ist storniert.`);
  });

  it("nennt nach einer Sammelrechnung für den Rest genau dessen Lieferdatum", async () => {
    const a = await bestaetigung([{ ...SG, quantity: 8_000 }]);
    const b = await bestaetigung([KABEL]);
    await geliefert(a.id, "2026-09-05", [{ position: 1, quantity: 4_000 }]);
    const a2 = await geliefert(a.id, "2026-10-12", [{ position: 1, quantity: 4_000 }]);
    const b1 = await geliefert(b.id, "2026-09-01", [{ position: 1, quantity: 40_000 }]);
    // Der Zeitraum der Sammelrechnung (01.09. bis 12.10.) umfasst auch die Lieferung vom 05.09., berechnet ist sie nicht
    await abrechnen(a2.id, b1.id);
    const rest = await r.confirmationToInvoice(actor, a.id, heute, { scope: "geliefert" });
    expect(rest).toMatchObject({ net: 100_000, serviceFrom: "2026-09-05", serviceTo: "2026-09-05" });
  });

  it("Positionen herausgenommen: Der Lieferschein ist wieder frei, seine Nummer fällt aus BT-16", async () => {
    const a = await bestaetigung([SG]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const draft = await abrechnen(ls.id);
    const frei = { description: "Beratung", detail: "", itemNumber: "", quantity: 1_000, unit: "Std." as const, unitPrice: 10_000, taxRate: 1900 as const };
    await speichern(draft.id, (input) => ({ ...input, lines: [frei] }));
    expect((await r.getInvoice(draft.id))!.invoice.despatchAdviceReference).toBe("");
    await expect(abrechnen(ls.id)).resolves.toMatchObject({ net: 100_000 });
  });

  it("Festschreiben lehnt ab, wenn inzwischen eine festgeschriebene Rechnung die Nummer nennt", async () => {
    const a = await bestaetigung([SG]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const draft = await abrechnen(ls.id);
    const vonHand = await r.createDraft(
      actor,
      r.draftSchema.parse({
        ...(await r.newDraftDefaults(heute)),
        contactId,
        issueDate: heute,
        serviceFrom: heute,
        despatchAdviceReference: ls.number,
        lines: [{ description: "Steuergeräte", quantity: 1_000, unit: "Psch.", unitPrice: 100_000, taxRate: 1900 }],
      }),
    );
    const invoice = await fest(vonHand.id);
    await expect(fest(draft.id)).rejects.toThrow(`Lieferschein ${ls.number} steht schon auf Rechnung ${invoice.number}`);
  });

  it("Ersatz nach korrigiertem Lieferschein: Die Meldung nennt den neuen und den nächsten Schritt", async () => {
    const a = await bestaetigung([SG]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const invoice = await fest((await abrechnen(ls.id)).id);
    await r.cancelInvoice(actor, invoice.id, heute);
    const neu = await r.finalizeDeliveryNote(actor, (await r.correctDeliveryNote(actor, ls.id, heute)).id);
    await expect(r.copyInvoice(actor, invoice.id, heute, { replacement: true })).rejects.toThrow(
      `Lieferschein ${ls.number} ist durch ${neu.number} ersetzt; rechne ${neu.number} neu ab.`,
    );
    await expect(abrechnen(neu.id)).resolves.toMatchObject({ net: 100_000 });
  });

  it("Korrektur eines von zwei Lieferscheinen derselben Position gibt genau dessen Lieferdatum frei", async () => {
    // Mehrmals: Ohne den Lieferschein der Korrekturzeile entschied die zufällige Reihenfolge der Abfrage
    for (const _ of [1, 2, 3]) {
      const a = await bestaetigung([SG]);
      const ls1 = await geliefert(a.id, "2026-09-05", [{ position: 1, quantity: 5_000 }]);
      const ls2 = await geliefert(a.id, "2026-10-12", [{ position: 1, quantity: 5_000 }]);
      const invoice = await fest((await abrechnen(ls1.id, ls2.id)).id);
      const zeile = (await r.getInvoice(invoice.id))!.lines.find((l) => l.deliveryNoteId === ls2.id)!;
      await fest((await r.createCorrection(actor, invoice.id, heute, { kind: "positionen", lineIds: [zeile.id] })).id);
      const rest = await r.confirmationToInvoice(actor, a.id, heute, { scope: "geliefert" });
      expect(rest).toMatchObject({ net: 125_000, serviceFrom: "2026-10-12", serviceTo: "2026-10-12" });
    }
  }, 30_000);

  it("neu berechnete Menge ersetzt die Rücknahme nur einmal, auch bei zwei Bestätigungen", async () => {
    const berechnet = async (id: string) => {
      const { final, drafts } = await r.invoicedByPosition(db, id);
      return (final.get(1) ?? 0) + (drafts.get(1) ?? 0);
    };
    const a = await bestaetigung([SG]);
    const b = await bestaetigung([SG]);
    const ls1 = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const ls2 = await geliefert(b.id, "2026-10-12", [{ position: 1, quantity: 4_000 }]);
    const invoice = await fest((await abrechnen(ls1.id, ls2.id)).id);
    const korrektur = await r.createCorrection(actor, invoice.id, heute);
    const neu = { description: SG.description, detail: "", itemNumber: "", quantity: 4_000, unit: "Stk." as const, unitPrice: 20_000, taxRate: 1900 as const };
    await speichern(korrektur.id, (input) => ({ ...input, lines: [...input.lines, neu] }));
    await fest(korrektur.id);
    expect((await berechnet(a.id)) + (await berechnet(b.id))).toBe(4_000);
  });

  it("Zahlungskonto und Ansprechpartner des Angebots wie bei der Rechnung zur Bestätigung", async () => {
    const stammdaten = await import("../stammdaten/index.ts");
    await sql`delete from bankverbindungen`;
    const konto = await stammdaten.createBankverbindung(actor, {
      bezeichnung: "Objekt Nord",
      iban: "DE02120300000000202051",
      bic: "BYLADEM1001",
      bank: "DKB",
      kontoinhaber: "Testfirma",
    });
    const [person] = await sql`insert into contact_persons (contact_id, name, created_by) values (${contactId}, 'Alex Einkauf', 'test-user') returning id`;
    await sql`insert into contact_persons (contact_id, name, created_by) values (${contactId}, 'Kim Technik', 'test-user')`;
    const draft = await r.createQuoteDraft(actor, {
      contactId,
      issueDate: "2026-10-01",
      validUntil: "2026-10-31",
      serviceFrom: null,
      serviceTo: null,
      note: "",
      lines: [SG],
      bankverbindungId: konto.id,
      contactPersonId: person!.id,
    } as never);
    const quote = await r.finalizeQuote(actor, draft.id);
    await r.setQuoteDecision(actor, quote.id, "angenommen");
    await sql`update quotes set decided_at = '2026-10-01T10:00:00+02:00' where id = ${quote.id}`;
    const { confirmation } = await confirmations.createOrderConfirmation(actor, { quoteId: quote.id }, heute, { id: crypto.randomUUID() });
    const ls = await geliefert(confirmation.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const ohneAngebot = await frei();
    const erwartet = { bankverbindungId: konto.id, contactPersonId: person!.id };
    const zurBestaetigung = await r.confirmationToInvoice(actor, confirmation.id, heute, { scope: "geliefert" });
    expect(zurBestaetigung).toMatchObject(erwartet);
    await r.deleteDraft(actor, zurBestaetigung.id);
    const allein = await abrechnen(ls.id);
    expect(allein).toMatchObject(erwartet);
    // Mit einem freien Lieferschein gelten sie nicht für die ganze Rechnung
    await r.deleteDraft(actor, allein.id);
    expect(await abrechnen(ls.id, ohneAngebot.id)).toMatchObject({ bankverbindungId: null, contactPersonId: null });
  });

  it("Markenprofil samt KOST1 und KOST2 wie bei der Rechnung zur Bestätigung; der Ersatz behält sie nach einem Wechsel am Profil", async () => {
    const stammdaten = await import("../stammdaten/index.ts");
    const { createCostCenter } = await import("../kostenstellen/index.ts");
    const kost1 = await createCostCenter(actor, { dimension: "kost1", code: "STUDIO", name: "Marke Studio" });
    const kost2 = await createCostCenter(actor, { dimension: "kost2", code: "TEAM_S", name: "Team Studio" });
    const profil = { name: "Studio", brand: "", email: "", phone: "", website: "", bankverbindungId: null, defaultKost1Id: kost1, defaultKost2Id: kost2 };
    const studio = await stammdaten.markenprofilAnlegen(actor, profil);
    const angebot = await r.createQuoteDraft(actor, {
      ...(await r.newQuoteDefaults("2026-10-01")),
      contactId,
      letterheadProfileId: studio,
      lines: [{ ...SG, kind: null }],
    });
    const quote = await r.finalizeQuote(actor, angebot.id);
    await r.setQuoteDecision(actor, quote.id, "angenommen");
    await sql`update quotes set decided_at = '2026-10-01T10:00:00+02:00' where id = ${quote.id}`;
    const { confirmation } = await confirmations.createOrderConfirmation(actor, { quoteId: quote.id }, heute, { id: crypto.randomUUID() });
    const ls1 = await geliefert(confirmation.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const ls2 = await geliefert(confirmation.id, "2026-10-12", [{ position: 1, quantity: 6_000 }]);
    const kostenstellen = async (id: string) => [
      ...(await sql`select kost1_id, kost2_id from invoice_lines where invoice_id = ${id} order by position`.values()),
    ];
    const erwartet = { letterheadProfileId: studio, defaultKost1Id: kost1, defaultKost2Id: kost2 };

    const zurBestaetigung = await r.confirmationToInvoice(actor, confirmation.id, heute, { scope: "geliefert" });
    expect(zurBestaetigung).toMatchObject(erwartet);
    expect(await kostenstellen(zurBestaetigung.id)).toEqual([[kost1, kost2]]);
    await r.deleteDraft(actor, zurBestaetigung.id);
    const rechnung = await abrechnen(ls1.id, ls2.id);
    expect(rechnung).toMatchObject(erwartet);
    const jePosition = [
      [kost1, kost2],
      [kost1, kost2],
    ];
    expect(await kostenstellen(rechnung.id)).toEqual(jePosition);

    await fest(rechnung.id);
    await stammdaten.markenprofilAendern(actor, studio, { ...profil, defaultKost1Id: null, defaultKost2Id: null });
    await r.cancelInvoice(actor, rechnung.id, heute);
    const ersatz = await r.copyInvoice(actor, rechnung.id, heute, { replacement: true });
    expect(await kostenstellen(ersatz.id)).toEqual(jePosition);
    expect((await zeilen(ersatz.id)).map(([note]) => note)).toEqual([ls1.id, ls2.id]);
  });

  it("zwei Angebote mit verschiedenen Zahlungskonten und Ansprechpartnern: Es gilt die Vorgabe des Kunden", async () => {
    const ausAngebot = async (extra: Record<string, unknown>) => {
      const kopf = { contactId, issueDate: "2026-10-01", validUntil: "2026-10-31", serviceFrom: null, serviceTo: null, note: "", lines: [SG] };
      const quote = await r.finalizeQuote(actor, (await r.createQuoteDraft(actor, { ...kopf, ...extra } as never)).id);
      await r.setQuoteDecision(actor, quote.id, "angenommen");
      await sql`update quotes set decided_at = '2026-10-01T10:00:00+02:00' where id = ${quote.id}`;
      return (await confirmations.createOrderConfirmation(actor, { quoteId: quote.id }, heute, { id: crypto.randomUUID() })).confirmation;
    };
    const stammdaten = await import("../stammdaten/index.ts");
    await sql`delete from bankverbindungen`;
    const nord = { bezeichnung: "Objekt Nord", iban: "DE02120300000000202051", bic: "BYLADEM1001", bank: "DKB", kontoinhaber: "Testfirma" };
    const konto = await stammdaten.createBankverbindung(actor, nord);
    const personen = await sql`insert into contact_persons (contact_id, name, created_by)
      values (${contactId}, 'Alex Einkauf', 'test-user'), (${contactId}, 'Kim Technik', 'test-user') returning id`;
    const a = await ausAngebot({ bankverbindungId: konto.id, contactPersonId: personen[0]!.id });
    const b = await ausAngebot({ contactPersonId: personen[1]!.id });
    const ls1 = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const ls2 = await geliefert(b.id, "2026-10-12", [{ position: 1, quantity: 4_000 }]);
    expect(await abrechnen(ls1.id, ls2.id)).toMatchObject({ bankverbindungId: null, contactPersonId: null });
  });

  it("nennt am Lieferschein, warum er sich nicht abrechnen lässt", async () => {
    const a = await bestaetigung([SG]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    expect(await r.billingState(ls.id)).toEqual({ billable: true, reason: null });
    await r.confirmationToInvoice(actor, a.id, heute, { scope: "geliefert" });
    expect(await r.billingState(ls.id)).toEqual({ billable: false, reason: expect.stringContaining(`über die Auftragsbestätigung ${a.number} schon`) });
  });

  it("freier Lieferschein: Preis aus dem Artikel mit derselben Nummer und Einheit, sonst 0", async () => {
    await sql`insert into articles (number, description, unit, unit_price, tax_rate) values ('LG-1', 'Leihgerät Pumpe', 'Stk.', 9900, 1900)`;
    const ls = await frei({
      lines: [
        { description: "Pumpe P3", itemNumber: "LG-1", quantity: 2_000, unit: "Stk." },
        { description: "Schlauch", quantity: 1_000, unit: "Stk." },
      ],
    });
    const draft = await abrechnen(ls.id);
    expect(await zeilen(draft.id)).toEqual([
      [ls.id, null, 2_000, 9_900],
      [ls.id, null, 1_000, 0],
    ]);
    expect((await r.getInvoice(draft.id))!.lines.map((l) => l.description)).toEqual(["Pumpe P3", "Schlauch"]);
  });

  it("behält den Arbeitsanteil der Bestätigung und nimmt den des Artikels in der Preisart der Rechnung (#3620)", async () => {
    const montage = { ...SG, arbeitskosten: true, arbeitsanteil: { kind: "prozent", value: 6_000 } };
    const a = await bestaetigung([montage]);
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 10_000 }]);
    // Bruttopreis 119,00 mit 59,50 Arbeit; die Rechnung rechnet netto
    await sql`insert into articles (number, description, unit, unit_price, tax_rate, price_includes_tax, arbeitskosten, arbeitsanteil_betrag)
      values ('MO-1', 'Gerät mit Montage', 'Stk.', 11900, 1900, true, true, 5950)`;
    const freier = await frei({ lines: [{ description: "Gerät mit Montage", itemNumber: "MO-1", quantity: 1_000, unit: "Stk." }] });
    const draft = await abrechnen(ls.id, freier.id);
    expect((await r.getInvoice(draft.id))!.lines).toMatchObject([
      { arbeitskosten: true, arbeitsanteilProzent: 6_000, arbeitsanteilBetrag: null },
      { unitPrice: 10_000, arbeitskosten: true, arbeitsanteilProzent: null, arbeitsanteilBetrag: 5_000 },
    ]);
  });

  it("lehnt ab, was nicht zusammenpasst", async () => {
    const ls = await frei();
    await expect(abrechnen()).rejects.toThrow("Wähle mindestens einen Lieferschein.");
    await expect(abrechnen(crypto.randomUUID())).rejects.toThrow("Lieferschein nicht gefunden.");
    const andere = await kunde("Andere GmbH");
    const fremd = await frei({ contactId: andere });
    await expect(abrechnen(ls.id, fremd.id)).rejects.toThrow("Die Lieferscheine gehen an verschiedene Kunden.");
    const ohneKontakt = await frei({ contactId: null, recipient: { name: "Laufkunde", strasse: "Weg 1", plz: "10115", ort: "Berlin", land: "DE" } });
    await expect(abrechnen(ohneKontakt.id)).rejects.toThrow("hat keinen Kunden aus den Kontakten");
    const brutto = await bestaetigung([SG], { priceMode: "brutto" });
    const netto = await bestaetigung([SG]);
    const lsB = await geliefert(brutto.id, "2026-10-05", [{ position: 1, quantity: 1_000 }]);
    const lsN = await geliefert(netto.id, "2026-10-05", [{ position: 1, quantity: 1_000 }]);
    await expect(abrechnen(lsB.id, lsN.id)).rejects.toThrow("unterscheiden sich (Preisart). Rechne ihre Lieferscheine getrennt ab.");
    // Ein fester Rabatt gilt für die ganze Menge
    const rabatt = await bestaetigung([{ ...SG, discount: { kind: "betrag", value: 5_000 } }]);
    const lsR = await geliefert(rabatt.id, "2026-10-05", [{ position: 1, quantity: 1_000 }]);
    await expect(abrechnen(lsR.id)).rejects.toThrow("hat einen festen Rabatt");
  });

  it("Privatkunde im EU-Ausland (#3656): behält die gemeinsame Antwort; fehlt sie an einer Bestätigung, fragt die Rechnung neu", async () => {
    await sql`update contacts set land = 'AT', plz = '1010', ort = 'Wien' where id = ${contactId}`;
    const euConsumer = { isPrivateCustomer: true, supplyKind: "electronic_or_distance" };
    const mitAntwort = { taxDetails: { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false, euConsumer } };
    const lieferung = async (extra: Record<string, unknown>) =>
      (await geliefert((await bestaetigung([SG], extra)).id, "2026-10-05", [{ position: 1, quantity: 1_000 }])).id;
    const beide = await abrechnen(await lieferung(mitAntwort), await lieferung(mitAntwort));
    expect(beide.taxDetails?.euConsumer).toEqual(euConsumer);
    const eine = await abrechnen(await lieferung(mitAntwort), await lieferung({}));
    expect(eine.taxTreatment).toBe("regulaer");
    expect(eine.taxDetails?.euConsumer).toBeUndefined();
  });

  describe("Steuerangaben zweier Bestätigungen an einen Kunden im EU-Ausland (#3656)", () => {
    const angaben = (patch: Record<string, unknown>) => ({
      taxDetails: { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false, ...patch },
    });
    const privat = (supplyKind: string) => angaben({ euConsumer: { isPrivateCustomer: true, supplyKind } });
    const lieferung = async (extra: Record<string, unknown>) =>
      (await geliefert((await bestaetigung([SG], extra)).id, "2026-10-05", [{ position: 1, quantity: 1_000 }])).id;
    beforeEach(async () => {
      await sql`update contacts set land = 'AT', plz = '1010', ort = 'Wien' where id = ${contactId}`;
    });

    it("zwei verschiedene Arten der Leistung gehen auf getrennte Rechnungen (docs/rechnungen.md, Grenzen)", async () => {
      await expect(abrechnen(await lieferung(privat("electronic_or_distance")), await lieferung(privat("other_supply")))).rejects.toThrow("getrennt ab");
    });

    it("ein freier Lieferschein hat keine Antwort: Die Rechnung fragt neu", async () => {
      const rechnung = await abrechnen(await lieferung(privat("other_supply")), (await frei()).id);
      expect(rechnung.taxDetails?.euConsumer).toBeUndefined();
    });

    it("andere Steuerangaben trennen weiter: Verkauf aus dem Anlagevermögen", async () => {
      await expect(abrechnen(await lieferung(angaben({ assetDisposal: true })), await lieferung({}))).rejects.toThrow("unterscheiden sich (Umsatzsteuer)");
    });
  });

  it("freier Lieferschein neben einer Bestätigung mit § 13b: getrennt, außer der Kunde hat dieselbe Vorgabe", async () => {
    await sql`update contacts set ust_id = 'DE811115368' where id = ${contactId}`;
    const a = await bestaetigung([{ ...SG, taxRate: 0 }], { taxTreatment: "bauleistung_13b" });
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const ohne = await frei();
    await expect(abrechnen(ls.id, ohne.id)).rejects.toThrow(
      `Für Lieferscheine ohne Auftragsbestätigung gilt bei diesem Kunden eine andere Umsatzsteuer als in der Auftragsbestätigung ${a.number}. Rechne sie getrennt ab.`,
    );
    await sql`update contacts set tax_treatment = 'bauleistung_13b' where id = ${contactId}`;
    expect(await abrechnen(ls.id, ohne.id)).toMatchObject({ taxTreatment: "bauleistung_13b" });
  });

  it("freier Lieferschein neben einer Bestätigung mit anderer Befreiung nach § 4 UStG: getrennt", async () => {
    const befreit = (number: string) => ({ exemption: { number, letter: null }, ancillary: null, foreignPlace: null, assetDisposal: false });
    const a = await bestaetigung([{ ...SG, taxRate: 0 }], { taxTreatment: "steuerfrei", taxDetails: befreit("21") });
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const ohne = await frei();
    const vorgabe = (number: string) =>
      sql`update contacts set tax_treatment = 'steuerfrei', tax_exemption = jsonb_build_object('number', ${number}::text) where id = ${contactId}`;
    await vorgabe("22");
    await expect(abrechnen(ls.id, ohne.id)).rejects.toThrow("eine andere Umsatzsteuer");
    await vorgabe("21");
    expect(await abrechnen(ls.id, ohne.id)).toMatchObject({ taxTreatment: "steuerfrei" });
  });

  it("freier Lieferschein neben „steuerfrei mit Vorsteuerabzug“: geht mit, die Vorschrift steht nur an der Bestätigung", async () => {
    await sql`update contacts set tax_treatment = 'steuerfrei_vorsteuer' where id = ${contactId}`;
    const a = await bestaetigung([{ ...SG, taxRate: 0 }], {
      taxTreatment: "steuerfrei_vorsteuer",
      exemptionReason: "Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG.",
      taxDetails: { exemption: { number: "2", letter: null }, ancillary: null, foreignPlace: null, assetDisposal: false },
    });
    const ls = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    expect(await abrechnen(ls.id, (await frei()).id)).toMatchObject({ taxTreatment: "steuerfrei_vorsteuer" });
  });

  describe("Lieferungen in verschiedenen Voranmeldungszeiträumen (§ 13 Abs. 1 Nr. 1 UStG)", () => {
    const am = (deliveryDate: string) => frei({ deliveryDate });
    const zeitraum = (frequency: string) => sql`insert into vat_frequencies (year, from_month, frequency) values (2026, 1, ${frequency})
      on conflict (year, from_month) do update set frequency = excluded.frequency`;
    beforeEach(async () => {
      await sql`delete from vat_frequencies`;
    });

    it("Ist: gehen zusammen", async () => {
      await sql`update company set versteuerung = 'ist'`;
      expect(await abrechnen((await am("2026-09-30")).id, (await am("2026-10-01")).id)).toMatchObject({ serviceFrom: "2026-09-30", serviceTo: "2026-10-01" });
    });

    it.each([
      { frequency: "monatlich", zusammen: ["2026-10-01", "2026-10-30"], getrennt: "2026-09-30", namen: "September 2026 und Oktober 2026" },
      { frequency: "vierteljaehrlich", zusammen: ["2026-07-01", "2026-09-30"], getrennt: "2026-10-01", namen: "3. Quartal 2026 und 4. Quartal 2026" },
      { frequency: "keine", zusammen: ["2026-01-02", "2026-10-30"], getrennt: "2025-12-31", namen: "2025 und 2026" },
    ])("Soll, $frequency: nur im selben Zeitraum", async ({ frequency, zusammen, getrennt, namen }) => {
      await sql`update company set versteuerung = 'soll'`;
      await sql`insert into vat_frequencies (year, from_month, frequency) values (2025, 1, 'keine')`;
      await zeitraum(frequency);
      const [erster, letzter, anderer] = [await am(zusammen[0]!), await am(zusammen[1]!), await am(getrennt)];
      const [frueher, spaeter] = getrennt < zusammen[0]! ? [anderer, erster] : [erster, anderer];
      await expect(abrechnen(erster.id, letzter.id, anderer.id)).rejects.toThrow(
        `Die Lieferscheine ${frueher.number} und ${spaeter.number} gehören bei Soll-Versteuerung in verschiedene Voranmeldungszeiträume (${namen}). Rechne sie getrennt ab.`,
      );
      expect(await abrechnen(erster.id, letzter.id)).toMatchObject({ status: "draft" });
    });

    it("Soll, danach Wechsel zum Kleinunternehmer: Regelbesteuerte Lieferungen bleiben getrennt", async () => {
      await sql`update company set versteuerung = 'soll'`;
      await sql`insert into vat_frequencies (year, from_month, frequency) values (2025, 1, 'monatlich')`;
      const [november, dezember] = [await am("2025-11-10"), await am("2025-12-10")];
      // Der Verlauf kennt den Stand vor dem Wechsel erst, wenn in dem Jahr gebucht ist
      const vorgaben = await r.newDraftDefaults("2025-11-05");
      const lines = [{ description: "Beratung", quantity: 1_000, unit: "Std.", unitPrice: 10_000, taxRate: 1900 }];
      const beleg = r.draftSchema.parse({ ...vorgaben, contactId, issueDate: "2025-11-05", serviceFrom: "2025-11-05", lines });
      await fest((await r.createDraft(actor, beleg)).id);
      await sql`update company set kleinunternehmer = true`;
      await expect(abrechnen(november.id, dezember.id)).rejects.toThrow("November 2025 und Dezember 2025");
      // Eine Rechnung hat eine Umsatzsteuer, auch bei Ist
      const januar = await am("2026-01-15");
      await expect(abrechnen(dezember.id, januar.id)).rejects.toThrow("nur teilweise unter § 19 UStG");
      await sql`update company set versteuerung = 'ist'`;
      await expect(abrechnen(dezember.id, januar.id)).rejects.toThrow("nur teilweise unter § 19 UStG");
    });

    it("Soll als Kleinunternehmer: gehen zusammen, es entsteht keine Steuer", async () => {
      await sql`update company set versteuerung = 'soll', kleinunternehmer = true`;
      expect(await abrechnen((await am("2026-09-30")).id, (await am("2026-10-01")).id)).toMatchObject({ taxTreatment: "kleinunternehmer" });
      await sql`update contacts set tax_treatment = 'steuerfrei', tax_exemption = '{"number":"21"}'::jsonb where id = ${contactId}`;
      expect(await abrechnen((await am("2026-09-30")).id, (await am("2026-10-01")).id)).toMatchObject({ taxTreatment: "steuerfrei" });
    });
  });

  it("verschiedene Markenprofile: getrennt", async () => {
    const stammdaten = await import("../stammdaten/index.ts");
    const studio = await stammdaten.markenprofilAnlegen(actor, { ...PROFIL, name: "Studio" });
    const angebot = await r.createQuoteDraft(actor, {
      ...(await r.newQuoteDefaults("2026-10-01")),
      contactId,
      letterheadProfileId: studio,
      lines: [{ ...SG, kind: null }],
    });
    const quote = await r.finalizeQuote(actor, angebot.id);
    await r.setQuoteDecision(actor, quote.id, "angenommen");
    await sql`update quotes set decided_at = '2026-10-01T10:00:00+02:00' where id = ${quote.id}`;
    const { confirmation } = await confirmations.createOrderConfirmation(actor, { quoteId: quote.id }, heute, { id: crypto.randomUUID() });
    const marke = await geliefert(confirmation.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const standard = await frei();
    await expect(abrechnen(marke.id, standard.id)).rejects.toThrow(
      `Die Lieferscheine ${marke.number} und ${standard.number} haben verschiedene Markenprofile. Rechne sie getrennt ab.`,
    );
    expect(await abrechnen(marke.id)).toMatchObject({ letterheadProfileId: studio });
    const [vorgabe] = await sql`select id from letterhead_profiles where is_default`;
    expect(await abrechnen(standard.id)).toMatchObject({ letterheadProfileId: vorgabe!.id });
  });

  it("Lieferschein aus der Zeit vor dem ersten Markenprofil gilt als Standardprofil", async () => {
    const stammdaten = await import("../stammdaten/index.ts");
    const vorher = await frei();
    await stammdaten.markenprofilAnlegen(actor, { ...PROFIL, name: "Studio" });
    const nachher = await frei();
    expect(await abrechnen(vorher.id, nachher.id)).toMatchObject({ status: "draft" });
  });

  it("ein Lieferschein aus einer Rechnung ist schon berechnet, einer mit seiner Nummer auf einer Rechnung auch", async () => {
    const a = await bestaetigung([SG]);
    const invoice = await fest((await r.confirmationToInvoice(actor, a.id, heute)).id);
    const { id } = await r.createInvoiceDeliveryNoteDraft(actor, invoice.id, heute);
    const ls = await r.finalizeDeliveryNote(actor, id);
    await expect(abrechnen(ls.id)).rejects.toThrow(`Lieferschein ${ls.number} gehört zu Rechnung ${invoice.number}.`);
    const freier = await frei();
    const { draftInputOf } = await import("./external-reference.ts");
    const { invoice: vorlage, lines } = (await r.getInvoice(invoice.id))!;
    await r.createDraft(actor, { ...draftInputOf(vorlage, lines), despatchAdviceReference: freier.number });
    await expect(abrechnen(freier.id)).rejects.toThrow(`Lieferschein ${freier.number} steht schon auf einem Rechnungsentwurf.`);
    expect(await billable.billableDeliveryNotes()).toEqual([]);
  });

  it("Rechnungskorrektur mindert die Menge der richtigen Bestätigung", async () => {
    const a = await bestaetigung([SG]);
    const b = await bestaetigung([KABEL]);
    const ls1 = await geliefert(a.id, "2026-10-05", [{ position: 1, quantity: 10_000 }]);
    const ls2 = await geliefert(b.id, "2026-10-12", [{ position: 1, quantity: 40_000 }]);
    const invoice = await fest((await abrechnen(ls1.id, ls2.id)).id);
    const zweite = (await r.getInvoice(invoice.id))!.lines[1]!;
    const korrektur = await r.createCorrection(actor, invoice.id, heute, { kind: "positionen", lineIds: [zweite.id] });
    expect((await zeilen(korrektur.id))[0]!.slice(0, 2)).toEqual([ls2.id, 1]);
    await fest(korrektur.id);
    expect(Object.fromEntries((await r.invoicedByPosition(db, a.id)).final)).toEqual({ 1: 10_000 });
    expect(Object.fromEntries((await r.invoicedByPosition(db, b.id)).final)).toEqual({ 1: 0 });
  });

  it("Angebot: zählt als Abrechnung über die Bestätigung", async () => {
    const draft = await r.createQuoteDraft(actor, {
      contactId,
      issueDate: "2026-10-01",
      validUntil: "2026-10-31",
      serviceFrom: null,
      serviceTo: null,
      note: "",
      lines: [SG],
    } as never);
    const quote = await r.finalizeQuote(actor, draft.id);
    await r.setQuoteDecision(actor, quote.id, "angenommen");
    await sql`update quotes set decided_at = '2026-10-01T10:00:00+02:00' where id = ${quote.id}`;
    const { confirmation } = await confirmations.createOrderConfirmation(actor, { quoteId: quote.id }, heute, { id: crypto.randomUUID() });
    const ls1 = await geliefert(confirmation.id, "2026-10-05", [{ position: 1, quantity: 4_000 }]);
    const freier = await frei();
    await abrechnen(ls1.id, freier.id);
    await expect(r.quoteToInvoice(actor, quote.id, heute)).rejects.toThrow(
      `Zur Auftragsbestätigung ${confirmation.number} gibt es schon einen Rechnungsentwurf`,
    );
  });
});
