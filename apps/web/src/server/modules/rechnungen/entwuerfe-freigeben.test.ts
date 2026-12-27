import nodemailer from "nodemailer";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { freigabeWeg } from "../../../lib/freigabe.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import type { UmsatzStand } from "./umsatzgrenze.ts";

describe.skipIf(!testDatabaseUrl)("Entwürfe einer Quelle gemeinsam freigeben (#2638)", () => {
  let rechnungen: typeof import("./index.ts");
  let freigabe: typeof import("./entwuerfe-freigeben.ts");
  let mail: typeof import("../mail/mail.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let attachments: typeof import("./attachments.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const sent: { to: string; subject: string }[] = [];
  let mailFails = "";
  let contactId: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("./index.ts");
    freigabe = await import("./entwuerfe-freigeben.ts");
    mail = await import("../mail/mail.ts");
    contacts = await import("../stammdaten/contacts.ts");
    attachments = await import("./attachments.ts");
    mail.setMailTransportForTests(() => {
      const transport = nodemailer.createTransport({ jsonTransport: true });
      return {
        sendMail: async (message: { to: string; subject: string }) => {
          if (message.to === mailFails) throw new Error("Postfach voll");
          sent.push(message);
          return transport.sendMail(message);
        },
      } as unknown as ReturnType<typeof nodemailer.createTransport>;
    });
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    sent.length = 0;
    mailFails = "";
    await leeren(sql)`truncate mail_log, mail_settings, journal_lines, journal_entries, invoice_lines, invoice_taxes, invoices,
      invoice_number_counters, sepa_mandate_files, sepa_mandate_revocations, sepa_mandates, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, iban, bic, bank, kleinunternehmer)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', false)`;
    contactId = (
      await contacts.createContact(actor, {
        name: "Erika Käuferin",
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "abc@members.ebay.com",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      } as never)
    ).id;
  }, 30_000);

  const LAUF = { quelle: "abo", datum: "2026-09-01" };
  const NETTO = 10_000;

  const kunde = async (name: string, email: string, weitere: Record<string, unknown> = {}) =>
    (
      await contacts.createContact(actor, {
        name,
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email,
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
        ...weitere,
      } as never)
    ).id;

  /** Entwurf aus dem Fremdsystem, per Überweisung und ohne Hinweise */
  async function entwurf(externalId: string, overrides: Record<string, unknown> = {}, externalSource = LAUF.quelle) {
    const input = rechnungen.draftSchema.parse({
      contactId,
      issueDate: LAUF.datum,
      serviceFrom: LAUF.datum,
      serviceTo: null,
      paymentTermDays: 14,
      paymentMethod: "ueberweisung",
      format: "zugferd",
      note: "",
      taxTreatment: "regulaer",
      priceMode: "netto",
      lines: [{ description: "Abo September", quantity: 1000, unit: "Stk.", unitPrice: NETTO, taxRate: 1900 }],
      ...overrides,
    });
    return (await rechnungen.createDraftForReference(actor, input, { externalSource, externalId })).invoice.id;
  }

  const pruefe = (ids: string[], umsatzStand: UmsatzStand = kleinunternehmerStand) => freigabe.pruefeFreigabe(ids, LAUF, umsatzStand);
  const gruende = async (ids: string[], umsatzStand?: UmsatzStand) => (await pruefe(ids, umsatzStand)).map((p) => p.grund);

  /** Prüfen und gleich freigeben, was ohne Grund ist */
  async function lauf(ids: string[], senden = false) {
    const geprueft = await pruefe(ids);
    const frei = geprueft.flatMap((p) => (p.grund === null ? [{ id: p.id, version: p.version }] : []));
    return freigabe.gibEntwuerfeFrei(actor, frei, { ...LAUF, senden, umsatzStand: kleinunternehmerStand });
  }

  const status = async (id: string) => (await rechnungen.getInvoice(id))!.invoice.status;

  async function mailSettings() {
    await mail.saveMailSettings(actor, {
      host: "smtp.example.com",
      port: 465,
      secure: true,
      username: "max",
      password: "geheim",
      fromAddress: "rechnung@testfirma.example",
      reminderTo: "max@testfirma.example",
      remindersEnabled: false,
      reminderDays: [],
    });
  }

  describe("Läufe", () => {
    it("fasst Entwürfe je Quelle und Rechnungsdatum zusammen, ohne Entwürfe ohne Quelle und ohne Festgeschriebenes", async () => {
      const a = await entwurf("1");
      await entwurf("2");
      await entwurf("3", { issueDate: "2026-10-01" });
      await entwurf("4", {}, "etsy");
      await rechnungen.createDraft(actor, rechnungen.draftSchema.parse({ ...(await rechnungen.getInvoice(a))!.invoice, lines: [] }));
      await rechnungen.finalizeInvoice(actor, await entwurf("5"), kleinunternehmerStand);
      expect(await freigabe.freigabeLaeufe()).toEqual([
        { quelle: "abo", datum: "2026-10-01", entwuerfe: 1, fehlgeschlagen: 0 },
        { quelle: "abo", datum: "2026-09-01", entwuerfe: 2, fehlgeschlagen: 0 },
        { quelle: "etsy", datum: "2026-09-01", entwuerfe: 1, fehlgeschlagen: 0 },
      ]);
    }, 30_000);

    it("nennt eine schon festgeschriebene Rechnung mit späterem Datum, wie die Rückfrage im Editor", async () => {
      await entwurf("1");
      expect((await freigabe.freigabeLauf(LAUF)).spaeter).toBeNull();
      const { number } = await rechnungen.finalizeInvoice(actor, await entwurf("2", { issueDate: "2026-10-01" }), kleinunternehmerStand);
      expect((await freigabe.freigabeLauf(LAUF)).spaeter).toEqual({ number, issueDate: "2026-10-01" });
      expect((await freigabe.freigabeLauf({ ...LAUF, datum: "2026-10-01" })).spaeter).toBeNull();
      // Zählt die Nummer je Kunde, zählt nur der Kreis der Kunden dieses Laufs
      await sql`update company set invoice_counter_per_customer = true, invoice_number_format = '{KUNDENNR}-{NR}' where id = 1`;
      expect((await freigabe.freigabeLauf(LAUF)).spaeter).toBeNull();
    }, 30_000);

    it("beim Monatszähler zählt nur eine spätere Rechnung aus demselben Monat", async () => {
      await sql`update company set invoice_counter_monthly = true, invoice_number_format = 'RE-{JJJJ}{MM}-{NNNN}' where id = 1`;
      await entwurf("1");
      await rechnungen.finalizeInvoice(actor, await entwurf("2", { issueDate: "2026-10-01" }), kleinunternehmerStand);
      expect((await freigabe.freigabeLauf(LAUF)).spaeter).toBeNull();
      const { number } = await rechnungen.finalizeInvoice(actor, await entwurf("3", { issueDate: "2026-09-20" }), kleinunternehmerStand);
      expect((await freigabe.freigabeLauf(LAUF)).spaeter).toEqual({ number, issueDate: "2026-09-20" });
    }, 30_000);

    it("ein fertiger Lauf bleibt in der Auswahl, solange eine Mail gescheitert ist", async () => {
      await mailSettings();
      const id = await entwurf("1");
      mailFails = "abc@members.ebay.com";
      await lauf([id], true);
      expect(await freigabe.freigabeLaeufe()).toEqual([{ ...LAUF, entwuerfe: 0, fehlgeschlagen: 1 }]);
      mailFails = "";
      await freigabe.sendeFreigegebene(actor, [id], LAUF);
      expect(await freigabe.freigabeLaeufe()).toEqual([]);
    }, 30_000);

    it("im Fremdsystem festgeschriebene und dort versendete Rechnungen stehen nicht zum Senden an", async () => {
      await mailSettings();
      const id = await entwurf("1", {}, "fremdsystem");
      await rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand);
      const fremd = { quelle: "fremdsystem", datum: LAUF.datum };
      expect(await freigabe.freigabeLauf(fremd)).toMatchObject({ entwuerfe: [], ohneMail: [] });
      expect(await freigabe.sendeFreigegebene(actor, [id], fremd)).toMatchObject([{ fehler: "Gehört nicht mehr zu diesem Lauf.", versand: null }]);
      expect(sent).toEqual([]);
    }, 30_000);

    it("nennt je Entwurf Kunde, Kennung, Beträge und Zahlungsart, nach Kunde und Kennung sortiert", async () => {
      const zweiter = await kunde("Anton Abo", "anton@example.com");
      const b = await entwurf("10");
      const a = await entwurf("9");
      const c = await entwurf("11", { contactId: zweiter, paymentMethod: "bereits_bezahlt", paidVia: "PayPal", paidOn: LAUF.datum });
      const { entwuerfe } = await freigabe.freigabeLauf(LAUF);
      expect(entwuerfe.map((e) => e.id)).toEqual([c, a, b]);
      expect(entwuerfe[0]).toEqual({
        id: c,
        kunde: "Anton Abo",
        kennung: "11",
        net: 10_000,
        tax: 1_900,
        gross: 11_900,
        zahlungsart: "bereits_bezahlt",
      });
    }, 30_000);

    it("lässt Entwürfe eines KI-Assistenten draußen, auch wenn die Quelle genannt wird (#3885)", async () => {
      const quelle = rechnungen.KI_ASSISTENT_QUELLE;
      const vomAssistenten = { ...LAUF, quelle };
      const ids = [await entwurf("token:1", {}, quelle), await entwurf("token:2", {}, quelle)];
      expect(await freigabe.freigabeLaeufe()).toEqual([]);
      expect((await freigabe.freigabeLauf(vomAssistenten)).entwuerfe).toEqual([]);
      const geprueft = await freigabe.pruefeFreigabe(ids, vomAssistenten, kleinunternehmerStand);
      expect(geprueft.map((p) => p.grund)).toEqual(Array(2).fill("Gehört nicht mehr zu diesem Lauf."));
      await freigabe.gibEntwuerfeFrei(actor, geprueft, { ...vomAssistenten, senden: false, umsatzStand: kleinunternehmerStand });
      expect(await Promise.all(ids.map(status))).toEqual(["draft", "draft"]);
      // Auch die Rechnungsliste verweist dafür nicht auf die Freigabe
      expect(freigabeWeg(ids.map(() => ({ kind: "rechnung", status: "draft", externalSource: quelle })))).toBeNull();
    }, 30_000);
  });

  describe("Prüfen", () => {
    it("ohne Hinweise frei, sonst mit dem Grund; geschrieben wird nichts", async () => {
      const gut = await entwurf("1");
      const ohnePosition = await entwurf("2", { lines: [] });
      expect(await gruende([gut, ohnePosition])).toEqual([null, "Keine Positionen, Gesamtbetrag muss positiv sein"]);
      expect([await status(gut), await status(ohnePosition)]).toEqual(["draft", "draft"]);
    }, 30_000);

    it("was beim Festschreiben eine Rückfrage stellt, geht nur einzeln", async () => {
      const nullsatz = await entwurf("1", { lines: [{ description: "Auslage", quantity: 1000, unit: "Stk.", unitPrice: NETTO, taxRate: 0 }] });
      const wien = await kunde("Wiener Agentur", "wien@example.com", { land: "AT", plz: "1010", ort: "Wien", ustId: "ATU12345675" });
      const ausland = await entwurf("2", {
        contactId: wien,
        taxTreatment: "reverse_charge",
        lines: [{ description: "Beratung", quantity: 1000, unit: "Stk.", unitPrice: NETTO, taxRate: 0 }],
      });
      expect(await gruende([nullsatz, ausland])).toEqual([
        expect.stringMatching(/Positionen zu 0 %/),
        "Die USt-IdNr. des Kunden wird beim Festschreiben bestätigt. Schreibe diese Rechnung einzeln fest.",
      ]);
    }, 30_000);

    it("innergemeinschaftliche Lieferungen gehen nur einzeln", async () => {
      const id = await entwurf("1");
      await sql`update invoices set tax_treatment = 'ig_lieferung' where id = ${id}`;
      expect(await gruende([id])).toEqual(["Die USt-IdNr. des Kunden wird beim Festschreiben bestätigt. Schreibe diese Rechnung einzeln fest."]);
    }, 30_000);

    it("Abschlagsrechnungen gehen nur einzeln", async () => {
      const id = await entwurf("1");
      await sql`update invoices set variant = 'abschlag' where id = ${id}`;
      expect(await gruende([id])).toEqual(["Abschlags- und Schlussrechnungen schreibst du einzeln fest."]);
      expect(await freigabe.gibEntwuerfeFrei(actor, [{ id, version: "x" }], { ...LAUF, senden: false, umsatzStand: kleinunternehmerStand })).toMatchObject([
        { nummer: null, fehler: "Abschlags- und Schlussrechnungen schreibst du einzeln fest." },
      ]);
    }, 30_000);

    it("die Kleinunternehmergrenze ist ein Grund", async () => {
      await sql`update company set kleinunternehmer = true where id = 1`;
      const draft = await entwurf("1", {
        taxTreatment: "kleinunternehmer",
        lines: [{ description: "Abo", quantity: 1000, unit: "Stk.", unitPrice: NETTO, taxRate: 0 }],
      });
      expect(await gruende([draft])).toEqual([null]);
      const anDerGrenze: UmsatzStand = async () => ({
        aktuell: { netto: 99_990_00 },
        vorjahr: { netto: 0 },
        jahresgrenze: 100_000_00,
        vorjahresgrenzeUeberschritten: false,
      });
      expect(await gruende([draft], anDerGrenze)).toEqual([expect.stringMatching(/Kleinunternehmergrenze/)]);
    }, 30_000);

    it("die Schwelle für Privatkunden im EU-Ausland ist ein Grund (#3656)", async () => {
      const draft = await entwurf("1", {
        contactId: await kunde("Leopold Beispiel", "wien@example.com", { land: "AT", plz: "1010", ort: "Wien" }),
        taxDetails: {
          exemption: null,
          ancillary: null,
          foreignPlace: null,
          assetDisposal: false,
          euConsumer: { isPrivateCustomer: true, supplyKind: "electronic_or_distance" },
        },
        lines: [{ description: "Onlinekurs", quantity: 1000, unit: "Stk.", unitPrice: 1_000_001, taxRate: 1900 }],
      });
      expect(await gruende([draft])).toEqual([expect.stringMatching(/Privatkunden in anderen EU-Ländern 2026 über 10\.000,00/)]);
    }, 30_000);

    it("ohne E-Mail-Adresse steht der Grund für den Versand daneben, festschreiben geht", async () => {
      await mailSettings();
      const ohneAdresse = await entwurf("1", { contactId: await kunde("Ohne Adresse", "") });
      expect(await pruefe([ohneAdresse, await entwurf("2")])).toMatchObject([
        { grund: null, mailGrund: "Der Kunde hat keine E-Mail-Adresse." },
        { grund: null, mailGrund: null },
      ]);
    }, 30_000);

    it("was nicht oder nicht mehr zum Lauf gehört, ist nicht wählbar", async () => {
      const etsy = await entwurf("1", {}, "etsy");
      const oktober = await entwurf("2", { issueDate: "2026-10-01" });
      const fertig = await entwurf("3");
      await rechnungen.finalizeInvoice(actor, fertig, kleinunternehmerStand);
      const grund = "Gehört nicht mehr zu diesem Lauf.";
      expect(await gruende([etsy, oktober, fertig, "00000000-0000-4000-8000-000000000000"])).toEqual([grund, grund, grund, grund]);
    }, 30_000);
  });

  describe("Freigeben", () => {
    it.each([
      ["SKR03", "ist"],
      ["SKR03", "soll"],
      ["SKR04", "ist"],
      ["SKR04", "soll"],
    ] as const)(
      "bucht im %s bei %s-Versteuerung wie das Festschreiben von Hand, mit PDF und E-Rechnung",
      async (kontenrahmen, versteuerung) => {
        await sql`update company set kontenrahmen = ${kontenrahmen}, versteuerung = ${versteuerung} where id = 1`;
        const imLauf = await entwurf("A");
        const vonHand = await entwurf("B");
        expect(await lauf([imLauf])).toMatchObject([{ id: imLauf, nummer: expect.any(String), fehler: null, versand: null }]);
        await rechnungen.finalizeInvoice(actor, vonHand, kleinunternehmerStand);
        const lines = (id: string) => sql`select l.account, l.debit, l.credit from journal_lines l join journal_entries e on e.id = l.entry_id
        where e.source_type = 'invoice' and e.source_id = ${id} order by l.account, l.debit`;
        expect(await lines(imLauf)).toEqual(await lines(vonHand));
        expect((await rechnungen.getInvoice(imLauf))!.invoice).toMatchObject({ status: "final", pdfSha256: expect.any(String), xml: expect.any(String) });
        expect(await sql`select actor from audit_log where table_name = 'invoices' and row_id = ${imLauf} order by id desc limit 1`).toEqual([{ actor }]);
      },
      30_000,
    );

    it("ein fehlerhafter Entwurf dazwischen bleibt Entwurf mit Grund, die übrigen gehen weiter und bekommen lückenlose Nummern", async () => {
      const ids = [await entwurf("1"), await entwurf("2"), await entwurf("3")];
      const geprueft = await pruefe(ids);
      // Am Stand vorbei: Die Positionen fehlen erst, wenn der zweite Entwurf an der Reihe ist
      await sql`delete from invoice_lines where invoice_id = ${ids[1]!}`;
      const ergebnis = await freigabe.gibEntwuerfeFrei(
        actor,
        geprueft.map(({ id, version }) => ({ id, version })),
        { ...LAUF, senden: false, umsatzStand: kleinunternehmerStand },
      );
      expect(ergebnis.map((e) => e.fehler)).toEqual([null, expect.stringMatching(/^Noch nicht bereit: /), null]);
      expect(await Promise.all(ids.map(status))).toEqual(["final", "draft", "final"]);
      const zaehler = await sql<{ n: number }[]>`select number_counter as n from invoices where status = 'final' order by number_counter`;
      expect(zaehler[1]!.n - zaehler[0]!.n).toBe(1);
    }, 30_000);

    it("ein seit der Prüfung geänderter Entwurf bleibt Entwurf: Freigegeben ist nur der gezeigte Stand", async () => {
      const id = await entwurf("1");
      const [geprueft] = await pruefe([id]);
      await sql`update invoices set note = 'geändert' where id = ${id}`;
      expect(
        await freigabe.gibEntwuerfeFrei(actor, [{ id, version: geprueft!.version }], { ...LAUF, senden: false, umsatzStand: kleinunternehmerStand }),
      ).toMatchObject([{ id, nummer: null, fehler: "Der Entwurf wurde seit der Prüfung geändert. Prüfe den Lauf noch einmal." }]);
      expect(await status(id)).toBe("draft");
    }, 30_000);

    it("die Ausschlüsse gelten auch ohne Prüfung davor", async () => {
      const etsy = await entwurf("1", {}, "etsy");
      const ergebnis = await freigabe.gibEntwuerfeFrei(actor, [{ id: etsy, version: "x" }], { ...LAUF, senden: false, umsatzStand: kleinunternehmerStand });
      expect(ergebnis).toMatchObject([{ nummer: null, fehler: "Gehört nicht mehr zu diesem Lauf." }]);
      expect(await status(etsy)).toBe("draft");
    }, 30_000);

    it("was inzwischen festgeschrieben ist, bekommt keine zweite Nummer und geht nicht von selbst hinaus: Sein Stand ist nicht der geprüfte", async () => {
      await mailSettings();
      const id = await entwurf("1");
      const [{ version } = { version: "" }] = await pruefe([id]);
      const nummer = (await rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand)).number;
      expect(nummer).toBeTruthy();
      expect(await freigabe.gibEntwuerfeFrei(actor, [{ id, version }], { ...LAUF, senden: true, umsatzStand: kleinunternehmerStand })).toEqual([
        { id, nummer, fehler: "Ist inzwischen schon festgeschrieben. Eine fehlende E-Mail sendest du unten nach.", versand: null },
      ]);
      expect(sent).toEqual([]);
    }, 30_000);

    it("ein unerwarteter Fehler bei einem Entwurf verwirft das Ergebnis der übrigen nicht", async () => {
      const id = await entwurf("1");
      const [{ version } = { version: "" }, kaputt] = await pruefe([id, "keine-uuid"]);
      expect(kaputt).toEqual({ id: "keine-uuid", version: "", grund: expect.stringMatching(/Fehler/), mailGrund: null });
      const optionen = { ...LAUF, senden: false, umsatzStand: kleinunternehmerStand };
      const ergebnis = await freigabe.gibEntwuerfeFrei(
        actor,
        [
          { id, version },
          { id: "keine-uuid", version },
        ],
        optionen,
      );
      expect(ergebnis.map((e) => e.fehler)).toEqual([null, expect.stringMatching(/Fehler/)]);
      expect((await freigabe.sendeFreigegebene(actor, ["keine-uuid"], LAUF)).map((e) => e.fehler)).toEqual([expect.stringMatching(/Fehler/)]);
    }, 30_000);

    it("zwei Fenster zugleich vergeben jede Nummer und senden jede E-Mail einmal", async () => {
      await mailSettings();
      const ids = [await entwurf("1"), await entwurf("2"), await entwurf("3")];
      const frei = (await pruefe(ids)).map(({ id, version }) => ({ id, version }));
      const optionen = { ...LAUF, senden: true, umsatzStand: kleinunternehmerStand };
      const [a, b] = await Promise.all([freigabe.gibEntwuerfeFrei(actor, frei, optionen), freigabe.gibEntwuerfeFrei(actor, frei, optionen)]);
      // Je Rechnung hat genau ein Fenster festgeschrieben, das andere nennt sie als schon festgeschrieben, mit derselben Nummer
      for (const [i, einer] of a.entries()) {
        expect([einer, b[i]!].filter((e) => e.fehler === null)).toHaveLength(1);
        expect(einer.nummer).toBe(b[i]!.nummer);
        expect([einer.fehler, b[i]!.fehler]).toContainEqual(expect.stringMatching(/^Ist inzwischen schon festgeschrieben\./));
      }
      expect(new Set(a.map((e) => e.nummer)).size).toBe(3);
      expect(sent).toHaveLength(3);
    }, 30_000);

    it("mit Versand bleibt liegen, was zusätzliche Anhänge hat: Der Sammelversand nimmt sie nicht mit", async () => {
      await mailSettings();
      const [mit, imXml] = [await entwurf("1"), await entwurf("2", { attachmentsInEInvoice: true })];
      for (const id of [mit, imXml]) {
        await attachments.addInvoiceAttachment(actor, id, { bytes: Buffer.from(`%PDF-1.4 ${id}`), filename: "leistungsnachweis.pdf" });
      }
      const mailGrund = "Hat zusätzliche Anhänge. Sie gehen nur mit, wenn du die Rechnung einzeln sendest.";
      const geprueft = await pruefe([mit, imXml]);
      expect(geprueft).toMatchObject([
        { grund: null, mailGrund },
        { grund: null, mailGrund: null },
      ]);
      const frei = geprueft.map(({ id, version }) => ({ id, version }));
      const optionen = { ...LAUF, umsatzStand: kleinunternehmerStand };
      expect(await freigabe.gibEntwuerfeFrei(actor, frei.slice(0, 1), { ...optionen, senden: true })).toMatchObject([{ nummer: null, fehler: mailGrund }]);
      // Ohne Versand geht es; beim Nachsenden gilt derselbe Grund
      expect(await freigabe.gibEntwuerfeFrei(actor, frei.slice(0, 1), { ...optionen, senden: false })).toMatchObject([{ fehler: null, versand: null }]);
      expect(await freigabe.sendeFreigegebene(actor, [mit], LAUF)).toMatchObject([{ versand: { status: "fehlgeschlagen", fehler: mailGrund } }]);
      expect(sent).toEqual([]);
    }, 30_000);

    it("mit Versand bleibt ein Entwurf ohne E-Mail-Adresse Entwurf", async () => {
      await mailSettings();
      const id = await entwurf("1", { contactId: await kunde("Ohne Adresse", "") });
      expect(await lauf([id], true)).toMatchObject([{ nummer: null, fehler: "Der Kunde hat keine E-Mail-Adresse." }]);
      expect(await status(id)).toBe("draft");
    }, 30_000);
  });

  describe("E-Mails nachholen", () => {
    it("eine gescheiterte Mail hält die übrigen nicht auf und lässt sich nachholen, ohne die anderen noch einmal zu senden", async () => {
      await mailSettings();
      const voll = await kunde("Volles Postfach", "voll@example.com");
      const ids = [await entwurf("1"), await entwurf("2", { contactId: voll }), await entwurf("3")];
      mailFails = "voll@example.com";
      expect((await lauf(ids, true)).map((e) => e.versand?.status)).toEqual(["gesendet", "fehlgeschlagen", "gesendet"]);
      const { ohneMail } = await freigabe.freigabeLauf(LAUF);
      expect(ohneMail).toMatchObject([{ id: ids[1], nummer: expect.any(String), kunde: "Volles Postfach", fehler: expect.stringMatching(/Postfach voll/) }]);
      mailFails = "";
      expect(await freigabe.sendeFreigegebene(actor, ids, LAUF)).toMatchObject([
        { versand: { status: "schon_gesendet" } },
        { versand: { status: "gesendet" } },
        { versand: { status: "schon_gesendet" } },
      ]);
      expect(sent.map((m) => m.to)).toEqual(["abc@members.ebay.com", "abc@members.ebay.com", "voll@example.com"]);
      expect((await freigabe.freigabeLauf(LAUF)).ohneMail).toEqual([]);
    }, 30_000);

    it("nennt den jüngsten Fehler, und eine gemailte Mahnung zählt nicht als gemailte Rechnung", async () => {
      const id = await entwurf("1");
      await lauf([id]);
      await sql`insert into mail_log (kind, recipient, invoice_id, subject, ok, error, created_at) values
        ('rechnung', 'a@example.com', ${id}, 'Rechnung', false, 'Zweiter Fehler', now()),
        ('rechnung', 'a@example.com', ${id}, 'Rechnung', false, 'Erster Fehler', now() - interval '1 hour'),
        ('mahnung', 'a@example.com', ${id}, 'Mahnung', true, null, now())`;
      expect((await freigabe.freigabeLauf(LAUF)).ohneMail).toMatchObject([{ id, fehler: "Zweiter Fehler" }]);
    }, 30_000);

    it("stornierte Rechnungen stehen nicht zum Senden an und gehen nicht hinaus", async () => {
      await mailSettings();
      const id = await entwurf("1");
      await lauf([id]);
      await rechnungen.cancelInvoice(actor, id, "2026-09-02");
      expect((await freigabe.freigabeLauf(LAUF)).ohneMail).toEqual([]);
      expect(await freigabe.sendeFreigegebene(actor, [id], LAUF)).toMatchObject([{ versand: { status: "fehlgeschlagen" } }]);
      expect(sent).toEqual([]);
    }, 30_000);

    it("sendet keine Entwürfe und keine Rechnungen anderer Läufe", async () => {
      await mailSettings();
      const offen = await entwurf("1");
      const etsy = await entwurf("2", {}, "etsy");
      await rechnungen.finalizeInvoice(actor, etsy, kleinunternehmerStand);
      const ergebnis = await freigabe.sendeFreigegebene(actor, [offen, etsy], LAUF);
      expect(ergebnis.map((e) => e.versand)).toEqual([null, null]);
      expect(ergebnis.map((e) => e.fehler)).toEqual(["Gehört nicht mehr zu diesem Lauf.", "Gehört nicht mehr zu diesem Lauf."]);
      expect(sent).toEqual([]);
    }, 30_000);
  });
});
