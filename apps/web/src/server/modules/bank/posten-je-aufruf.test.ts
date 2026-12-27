import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { STANDARD_SORTIERUNG } from "./umsatzliste.ts";

/*
 * Die Bankseite lädt offene Posten je Aufruf einmal und fragt die Funktionen für Verrechnung und Dublette nur bei Umsätzen
 * mit einem Eintrag (#4129). Liste, Anzahlen und Vorschläge bleiben dieselben. Daten erfunden.
 */
vi.mock("./offene-posten.ts", async (original) => {
  const modul = await original<typeof import("./offene-posten.ts")>();
  return { ...modul, openItems: vi.fn(modul.openItems) };
});

// Der Seitenaufruf läuft als schlichte Funktion, ohne HTTP und Anmeldung
vi.mock("@tanstack/react-start", async (original) => {
  const kette = { middleware: () => kette, validator: () => kette, handler: (handler: unknown) => handler };
  return { ...(await original<object>()), createServerFn: () => kette };
});
vi.mock("../../middleware.ts", () => ({ authMiddleware: {}, adminMiddleware: {} }));

type Zeile = {
  konto: "Giro" | "Privat" | "PayPal";
  betrag: number;
  offen: number;
  tag?: string;
  erledigt?: "verrechnet" | "bestaetigteDublette";
  privat?: true;
};

/** Jeder Umsatz nach seinem Verwendungszweck, mit dem offenen Rest, der dabei herauskommen muss */
const UMSAETZE: Record<string, Zeile> = {
  "Fahrt eins": { konto: "Giro", betrag: -1350, offen: -1350, tag: "2026-12-02" },
  "Fahrt zwei": { konto: "Giro", betrag: -1350, offen: -1350, tag: "2026-12-04" },
  "Fahrt privat": { konto: "Privat", betrag: -1350, offen: -1350, tag: "2026-12-03", privat: true },
  "Fahrt vom Privatkonto": { konto: "Privat", betrag: -1350, offen: -1350, tag: "2026-12-05" },
  Anzahlung: { konto: "Giro", betrag: -2000, offen: -1350, tag: "2026-12-06" },
  // Ein Beleg für zwei Zahlungen, der nähere Umsatz steht auf dem anderen Konto
  "Parken Giro": { konto: "Giro", betrag: -900, offen: -900, tag: "2026-11-14" },
  "Parken Privatkonto": { konto: "Privat", betrag: -900, offen: -900, tag: "2026-11-11" },
  Erledigt: { konto: "Giro", betrag: -800, offen: 0 },
  "Rücklauf hin": { konto: "Giro", betrag: -7700, offen: 0, erledigt: "verrechnet" },
  "Rücklauf zurück": { konto: "Giro", betrag: 7700, offen: 0, erledigt: "verrechnet" },
  "Aufgehoben hin": { konto: "Giro", betrag: -8800, offen: -8800 },
  "Aufgehoben zurück": { konto: "Giro", betrag: 8800, offen: 8800 },
  Original: { konto: "Giro", betrag: -4100, offen: -4100 },
  "Dublette bestätigt": { konto: "Giro", betrag: -4100, offen: 0, erledigt: "bestaetigteDublette" },
  "Dublette verworfen": { konto: "Giro", betrag: -4100, offen: -4100 },
  "Dublette offen": { konto: "Giro", betrag: -4100, offen: -4100 },
  "Dublette zurückgenommen": { konto: "Giro", betrag: -4100, offen: -4100 },
  Zahlung: { konto: "PayPal", betrag: 5000, offen: 5000 },
  Gebühr: { konto: "PayPal", betrag: -35, offen: -35 },
};
const zwecke = (passt: (zeile: Zeile) => boolean) =>
  Object.entries(UMSAETZE)
    .flatMap(([zweck, zeile]) => (passt(zeile) ? [zweck] : []))
    .sort();

describe.skipIf(!testDatabaseUrl).each(["SKR03", "SKR04"] as const)(
  "Bankseite: gleiche Ergebnisse mit einmal geladenen Posten (Postgres, #4129, %s)",
  (skr) => {
    let bank: typeof import("./index.ts");
    let documents: typeof import("../belege/index.ts");
    let openItems: typeof import("./offene-posten.ts").openItems;
    let sql: postgres.Sql;
    const actor = "test-user";
    const ids = new Map<string, string>();
    const id = (zweck: string) => ids.get(zweck)!;

    async function beleg(invoiceNumber: string, documentDate: string, net = 1262, tax = 88) {
      const bytes = new TextEncoder().encode(`\u00ff${skr}${invoiceNumber}`);
      bytes.set([0xff, 0xd8, 0xff]);
      const { id: belegId } = await documents.uploadDocument(actor, { bytes, filename: `${invoiceNumber}.jpg` });
      const angaben = {
        supplierName: "Flughafenbus Musterstadt GmbH",
        supplierUstId: "",
        invoiceNumber,
        documentDate,
        dueDate: null,
        category: "fahrtkosten" as const,
      };
      await documents.updateDocument(actor, belegId, mitKontierung({ ...angaben, payment: "bank", note: "", amounts: [{ taxRate: 700, net, tax }] }));
      await documents.bookDocument(actor, belegId);
    }

    async function umsaetzeAnlegen() {
      const konten = await sql<{ id: string; name: string }[]>`insert into bank_accounts (name, iban, purpose, provider, ledger_index) values
      ('Giro', 'DE12120300001234567890', 'geschaeft', null, null), ('Privat', 'DE44500105175407324931', 'privat', null, null),
      ('PayPal', null, 'zahlungsdienstleister', 'paypal', 1) returning id, name`;
      const kontoId = (name: string) => konten.find((konto) => konto.name === name)!.id;
      for (const [zweck, { konto, betrag, tag = "2026-10-01" }] of Object.entries(UMSAETZE)) {
        const [quelle] = await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
        values (${kontoId(konto)}, ${zweck}, ${zweck}, 'swan', 1, 0) returning id`;
        const referenz = { Zahlung: "txn_1", Gebühr: "txn_1-gebuehr" }[zweck] ?? null;
        const [umsatz] =
          await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, purpose, bank_reference, dedup_hash)
        values (${kontoId(konto)}, ${quelle!.id}, ${tag}, ${betrag}, 'Flughafenbus Musterstadt', ${zweck}, ${referenz}, ${zweck}) returning id`;
        ids.set(zweck, String(umsatz!.id));
      }
    }

    async function kennzeichnen() {
      await sql`insert into bank_private_marks (transaction_id, note) values (${id("Fahrt privat")}, 'Urlaub')`;
      await sql`insert into allocations (transaction_id, kind, amount) values (${id("Anzahlung")}, 'privat', -650), (${id("Erledigt")}, 'privat', -800)`;
      const verrechne = async (minus: string, plus: string) =>
        (
          await sql`insert into bank_neutralizations (transaction_id, counter_transaction_id, note, created_by) values (${id(minus)}, ${id(plus)}, 'Rückläufer', ${actor}) returning id`
        )[0]!;
      await verrechne("Rücklauf hin", "Rücklauf zurück");
      const aufgehoben = await verrechne("Aufgehoben hin", "Aufgehoben zurück");
      await sql`insert into bank_neutralizations (transaction_id, counter_transaction_id, reverses_id, created_by)
      values (${id("Aufgehoben hin")}, ${id("Aufgehoben zurück")}, ${aufgehoben.id}, ${actor})`;
      const entscheide = async (zweck: string, entscheidung?: "duplicate" | "distinct") => {
        const [verdacht] =
          await sql`insert into bank_duplicate_reviews (transaction_id, original_transaction_id) values (${id(zweck)}, ${id("Original")}) returning id`;
        if (!entscheidung) return null;
        const [erste] = await sql`insert into bank_duplicate_decisions (review_id, decision) values (${verdacht!.id}, ${entscheidung}) returning id`;
        return () => sql`insert into bank_duplicate_decisions (review_id, decision, reverses_id) values (${verdacht!.id}, 'pending', ${erste!.id})`;
      };
      await entscheide("Dublette bestätigt", "duplicate");
      await entscheide("Dublette verworfen", "distinct");
      await entscheide("Dublette offen");
      await (await entscheide("Dublette zurückgenommen", "duplicate"))!();
    }

    beforeAll(async () => {
      sql = await setupTestDb();
      bank = await import("./index.ts");
      documents = await import("../belege/index.ts");
      ({ openItems } = await import("./offene-posten.ts"));
      await leeren(sql)`truncate document_settlements, document_cancellations, write_offs, allocations, bank_transactions, bank_imports,
      bank_accounts, journal_lines, journal_entries, document_amounts, documents, vat_returns, company cascade`;
      await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'DE89370400440532013000', 'ist', ${skr})`;
      await beleg("F-1001", "2026-12-01");
      await beleg("F-1002", "2026-12-03");
      await beleg("F-2001", "2026-11-10", 841, 59);
      await umsaetzeAnlegen();
      await kennzeichnen();
    }, 60_000);

    afterAll(async () => {
      await sql?.end();
    });

    const konten = async (name?: string) => (await bank.listAccounts()).filter((konto) => !name || konto.name === name);
    const liste = async (filter: "offen" | "zugeordnet" | "alle" | "vorschlag", name?: string, jeAufruf = bank.postenJeAufruf()) =>
      bank.umsatzauswahl(await konten(name), filter, "", STANDARD_SORTIERUNG, jeAufruf);

    it("offener Rest, Verrechnung und Dublette je Umsatz wie aus den Datenbankfunktionen", async () => {
      const direkt = await sql<{ purpose: string; verrechnet: boolean; dublette: boolean }[]>`
      select purpose, haben_bank_neutralized(id) as verrechnet, haben_bank_duplicate(id) as dublette from bank_transactions`;
      const gezeigt = await liste("alle");
      expect(gezeigt.map(({ purpose, open }) => [purpose, open]).sort()).toEqual(
        Object.entries(UMSAETZE)
          .map(([zweck, { offen }]) => [zweck, offen])
          .sort(),
      );
      expect(new Map(gezeigt.map((u) => [u.purpose, [u.neutralized, u.duplicateConfirmed]]))).toEqual(
        new Map(direkt.map((u) => [u.purpose, [u.verrechnet, u.dublette]])),
      );
      expect(gezeigt.flatMap((u) => (u.neutralized || u.duplicateConfirmed ? [u.purpose] : [])).sort()).toEqual(zwecke(({ erledigt }) => Boolean(erledigt)));
    });

    it.each([undefined, "Giro", "Privat", "PayPal"] as const)("Filter und Anzahlen zeigen dieselben Umsätze (Konto: %s)", async (name) => {
      const hier = ({ konto }: Zeile) => !name || konto === name;
      const gezeigt = async (filter: "offen" | "zugeordnet" | "alle") => (await liste(filter, name)).map(({ purpose }) => purpose).sort();
      const offen = zwecke((zeile) => hier(zeile) && zeile.offen !== 0 && !zeile.privat);
      expect(await gezeigt("offen")).toEqual(offen);
      expect(await gezeigt("zugeordnet")).toEqual(zwecke((zeile) => hier(zeile) && zeile.offen === 0));
      expect(await gezeigt("alle")).toEqual(zwecke(hier));
      // Zahlung und Gebühr zählen bei PayPal als eine Zeile
      const summe = (await konten(name)).reduce((sum, konto) => sum + konto.openCount, 0);
      expect(summe).toBe(offen.length - (offen.includes("Gebühr") ? 1 : 0));
    });

    it("vergibt jeden Beleg einmal, auch über Konten hinweg; als privat Gekennzeichnetes nimmt keinen weg", async () => {
      const vorschlaege = (await liste("vorschlag")).flatMap((u) => (u.suggestion ? [[u.purpose, u.suggestion.number]] : []));
      expect(Object.fromEntries(vorschlaege)).toEqual({ "Fahrt eins": "F-1001", "Fahrt zwei": "F-1002", "Parken Privatkonto": "F-2001" });
    });

    it.each(["offen", "zugeordnet", "alle", "vorschlag"] as const)(
      "Details nach der Liste wie allein geladen, offene Posten einmal (Filter: %s)",
      async (filter) => {
        const ohneAnfrage = (detail: Awaited<ReturnType<typeof bank.transactionDetail>>) => ({
          ...detail,
          // Je Aufruf neu, gegen doppeltes Absenden
          duplicateReviews: detail?.duplicateReviews.map(({ requestId, ...verdacht }) => verdacht),
        });
        const allein = await Promise.all([...ids.values()].map(async (umsatz) => ohneAnfrage(await bank.transactionDetail(umsatz))));
        for (const name of [undefined, "Giro"]) {
          vi.mocked(openItems).mockClear();
          const jeAufruf = bank.postenJeAufruf();
          await liste(filter, name, jeAufruf);
          for (const [i, umsatz] of [...ids.values()].entries()) expect(ohneAnfrage(await bank.transactionDetail(umsatz, jeAufruf))).toEqual(allein[i]);
          expect(openItems).toHaveBeenCalledTimes(1);
        }
      },
    );

    it("die Bankseite verteilt erst für die Liste: Ein Link auf einen privat gekennzeichneten Umsatz nimmt ihr keinen Vorschlag weg", async () => {
      const { getBankOverview } = await import("../../functions/bank.ts");
      const seite = (umsatz?: string) => getBankOverview({ data: { konto: "alle", filter: "offen", suche: "", sort: "datum", dir: "ab", umsatz } });
      const ohneLink = await seite();
      expect(ohneLink.transactions.filter((u) => u.suggestion)).toHaveLength(3);
      for (const zweck of ["Fahrt privat", "Fahrt zwei"]) {
        const mitLink = await seite(id(zweck));
        expect(mitLink.detail?.transaction.purpose).toBe(zweck);
        expect(mitLink.transactions).toEqual(ohneLink.transactions);
      }
    });

    it("nennt an der Grenze der Liste alle Treffer, ohne Verrechnetes und Dubletten im Filter „Offen“", async () => {
      await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, purpose, dedup_hash)
      select bank_account_id, import_id, '2026-09-01', -100, 'Masse', 'masse-' || g from bank_transactions, generate_series(1, 500) g where purpose = 'Original'`;
      const giro = (await konten("Giro")).map((konto) => konto.id);
      const treffer = async (filter: "offen" | "zugeordnet" | "alle") => (await bank.listenGrenze(giro, filter, "", 500))?.treffer ?? null;
      const amGiro = zwecke(({ konto }) => konto === "Giro").length;
      expect(await treffer("alle")).toBe(500 + amGiro);
      expect(await treffer("offen")).toBe(500 + zwecke(({ konto, offen }) => konto === "Giro" && offen !== 0).length);
      expect(await treffer("zugeordnet")).toBeNull();
    });
  },
);
