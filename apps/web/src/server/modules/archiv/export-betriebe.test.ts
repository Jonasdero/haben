import { ACCOUNTS } from "@haben/core";
import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { dkbCsv } from "../bank/test-kontoauszug.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import type { DraftInput } from "../rechnungen/draft-schema.ts";

/*
 * Journalzeilen, die nicht der KOST1 folgen (#3924): Anlagen, Steuern, Zahlungen, Verrechnungen, Entnahmen und Einlagen. Der Test ordnet sie nur mit den Dateien
 * des Archivs und der Regel aus dem Liesmich zu und vergleicht mit der EÜR je Betrieb (euer-betriebe.ts in @haben/core).
 */

const actor = "test-user";
const YEAR = 2025;

/** Eine CSV des Archivs als Zeilen mit Spaltennamen; die Testdaten enthalten kein Semikolon in einem Feld */
function zeilen(bytes: Uint8Array | undefined): Record<string, string>[] {
  const [kopf, ...rest] = new TextDecoder()
    .decode(bytes)
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n")
    .map((z) => z.split(";"));
  return rest.map((z) => Object.fromEntries(kopf!.map((name, i) => [name, z[i]!])));
}

const cent = (betrag: string) => Math.round(Number(betrag.replace(",", ".") || 0) * 100);

describe.skipIf(!testDatabaseUrl)("Betriebe im Jahresarchiv: Zeilen, die nicht der KOST1 folgen (Postgres, #3924)", () => {
  let sql: postgres.Sql;
  let files: Record<string, Uint8Array>;
  let photovoltaik: string;
  /** Was die Verrechnung zweier Belege und die einer Rechnung mit ihrer Korrektur an Einnahmen und Ausgaben je Betrieb in der EÜR ändert */
  let belegVerrechnung: Record<string, number>;
  let aufladungVerrechnung: Record<string, number>;
  let rechnungVerrechnung: { verrechnet: Record<string, number>; bezahlt: Record<string, number> };

  beforeAll(async () => {
    sql = await setupTestDb();
    await leeren(sql)`truncate allocations, bank_transactions, bank_imports, bank_accounts, vat_returns, invoices, contacts, journal_lines, journal_entries,
      asset_depreciations, assets, cost_centers, betriebe, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, bundesland, iban, kontenrahmen, versteuerung, rechtsform, einkunftsart, taetigkeit)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '0941 1', '198/113/10010', 'BY',
      'DE89370400440532013000', 'SKR03', 'ist', 'einzelunternehmen', 'selbstaendig', 'Beratung')`;
    const { createBetrieb, createCostCenter, setBetriebe } = await import("../kostenstellen/index.ts");
    await setBetriebe(actor, true);
    photovoltaik = await createBetrieb(actor, { name: "Photovoltaik", einkunftsart: "gewerbe" });
    // Ohne Kostenstelle: Auch dieser Betrieb entscheidet mit, ob es genau einen Gewerbebetrieb gibt
    await createBetrieb(actor, { name: "Lehre", einkunftsart: "selbstaendig" });
    const kost1Id = await createCostCenter(actor, { dimension: "kost1", code: "PV", name: "Dach Süd", betriebId: photovoltaik });

    const { bookDepreciation, createAsset } = await import("../buchhaltung/index.ts");
    const uebernommen = { method: "linear", openingDate: "2025-01-01", note: "", kost1Id } as const;
    await createAsset(actor, {
      ...uebernommen,
      name: "Elektroauto",
      kind: "kfz",
      acquisitionDate: "2024-01-10",
      cost: 3_600_000,
      usefulLifeMonths: 72,
      openingBookValue: 3_000_000,
      disposalDate: null,
      privateUse: { listPrice: 5_890_000, drive: "elektro", rate: 25, vat: true },
    });
    // Voll abgeschrieben und Jahre später entnommen: Der Plan hat für das Jahr keine Zeile mehr, das Journal aber Buchungen
    await createAsset(actor, {
      ...uebernommen,
      name: "Kamera",
      kind: "sonstiges",
      acquisitionDate: "2018-01-10",
      openingDate: "2022-01-01",
      cost: 240_000,
      usefulLifeMonths: 48,
      openingBookValue: 0,
      disposalDate: "2025-06-30",
      disposalWithdrawal: { value: 50_000, inputVat: true },
    });
    await bookDepreciation(actor, YEAR, "2026-10-02");

    const bank = await import("../bank/index.ts");
    const umsatz = async (tag: string, betrag: number, zweck: string, iban?: string) => {
      await bank.importStatement(actor, dkbCsv([[tag, "Partner", zweck, (betrag / 100).toFixed(2).replace(".", ",")]], iban), null);
      return (await sql<{ id: string }[]>`select id from bank_transactions where purpose = ${zweck}`)[0]!.id;
    };
    const steuer = async (tag: string, betrag: number, art: "gewst" | "ust", posten: "steuer" | "saeumnis", iban?: string) => {
      const transactionId = await umsatz(tag, betrag, `${art} ${posten} ${betrag}`, iban);
      await bank.allocate(actor, { kind: "steuer", transactionId, amount: betrag, steuer: { art, jahr: 2024, posten } } as never);
    };
    await steuer("10.11.25", -30_000, "gewst", "steuer");
    await steuer("20.12.25", -19_000, "ust", "steuer");
    await steuer("21.12.25", -1_000, "ust", "saeumnis");
    // Gewerbesteuer vom privaten Konto: eine Einlage, deren einzige übrige Zeile keine KOST1 trägt
    await sql`insert into bank_accounts (name, iban, purpose) values ('Privatkonto', 'DE44500105175407324931', 'privat')`;
    await steuer("12.11.25", -50_000, "gewst", "steuer", "DE44500105175407324931");

    const { createContact } = await import("../stammdaten/index.ts");
    const kontakt = await createContact(actor, {
      kundennummer: "",
      name: "Nordwerk Software GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "rechnung@nordwerk.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const { createDraft, finalizeInvoice } = await import("../rechnungen/index.ts");
    const entwurf = await createDraft(actor, {
      contactId: kontakt.id,
      issueDate: "2025-12-05",
      serviceFrom: "2025-12-05",
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Leistung", quantity: 1000, unit: "Psch.", unitPrice: 100_000, taxRate: 1900, kost1Id }],
    } as DraftInput);
    const rechnung = await finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    const bezahlt = async (betrag: number, zweck: string, iban?: string) =>
      bank.allocate(actor, { kind: "invoice", transactionId: await umsatz("19.12.25", betrag, zweck, iban), invoiceId: rechnung.id, amount: betrag });
    await bezahlt(100_000, "Rechnung bezahlt");
    // Der Rest geht auf das private Konto: eine Entnahme in der Buchung einer Zahlung
    await bezahlt(19_000, "Rechnung privat bezahlt", "DE44500105175407324931");

    const { euerJeBetrieb } = await import("../auswertungen/index.ts");
    /** Einnahmen und Ausgaben der EÜR je Betrieb, mit den Namen statt der IDs */
    const summen = async () => {
      const { je, zuordnung } = (await euerJeBetrieb(YEAR))!;
      const namen = new Map(zuordnung.betriebe.map((b) => [b.id, b.name]));
      return Object.fromEntries([...je].map(([id, { euer }]) => [namen.get(id)!, [euer.totalEinnahmen, euer.totalAusgaben] as const]));
    };
    const unterschied = (vorher: Awaited<ReturnType<typeof summen>>, nachher: Awaited<ReturnType<typeof summen>>, spalte: 0 | 1) =>
      Object.fromEntries(
        Object.entries(nachher)
          .map(([name, werte]) => [name, werte[spalte] - vorher[name]![spalte]] as const)
          .filter(([, betrag]) => betrag !== 0),
      );

    // Ein Beleg mit KOST1 und eine Gutschrift desselben Lieferanten ohne KOST1, voll gegeneinander verrechnet
    const documents = await import("../belege/documents.ts");
    let lauf = 0;
    const beleg = async (netto: number, datum: string, kost1: string | null) => {
      const { id } = await documents.uploadDocument(actor, {
        bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, ++lauf, 77]),
        filename: `verrechnung-${lauf}.jpg`,
      });
      await documents.updateDocument(
        actor,
        id,
        mitKontierung({
          supplierName: "Stadtwerke Beispiel GmbH",
          supplierUstId: "",
          invoiceNumber: `V-${lauf}`,
          documentDate: datum,
          dueDate: null,
          category: "software",
          payment: "bank",
          note: "",
          erstattetBezahltes: false,
          amounts: [{ taxRate: 1900, net: netto, tax: Math.round(netto * 0.19) }],
          positions: [{ category: "software", taxRate: 1900, net: netto, kost1Id: kost1 }],
        } as never),
      );
      await documents.bookDocument(actor, id);
      return id;
    };
    const rechnungDesLieferanten = await beleg(10_000, "2025-12-02", kost1Id);
    const gutschrift = await beleg(-10_000, "2025-12-03", null);
    const vorBeleg = await summen();
    await (await import("../bank/verrechnung.ts")).settleDocuments(actor, {
      documentId: rechnungDesLieferanten,
      counterDocumentId: gutschrift,
      amount: 11_900,
      date: "2025-12-15",
      note: "Aufrechnung",
    });
    belegVerrechnung = unterschied(vorBeleg, await summen(), 1);

    // Ein Beleg mit KOST1, der das Guthaben einer Aufladung verbraucht (#1908)
    const aufladung = await umsatz("01.12.25", -11_900, "Guthaben aufladen");
    await bank.allocate(actor, { kind: "aufladung", transactionId: aufladung, amount: -11_900, kategorie: { kategorie: "telefon", steuersatz: 0 } });
    const [guthaben] = await sql<{ id: string }[]>`select id from allocations where transaction_id = ${aufladung}`;
    const belegMitGuthaben = await beleg(10_000, "2025-12-04", kost1Id);
    const vorAufladung = await summen();
    await bank.settleWithTopUp(actor, { documentId: belegMitGuthaben, allocationId: guthaben!.id, amount: 11_900, date: "2025-12-16" });
    aufladungVerrechnung = unterschied(vorAufladung, await summen(), 1);

    // Eine Rechnung mit einer Position der Photovoltaik und einer ohne KOST1; die Korrektur nimmt die der Photovoltaik zurück, verrechnet
    // wird der ganze Betrag, den Rest zahlt der Kunde danach
    const zweiPositionen = await createDraft(actor, {
      contactId: kontakt.id,
      issueDate: "2025-12-08",
      serviceFrom: "2025-12-08",
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [
        { description: "Leistung Photovoltaik", quantity: 1000, unit: "Psch.", unitPrice: 10_000, taxRate: 1900, kost1Id },
        { description: "Leistung ohne KOST1", quantity: 1000, unit: "Psch.", unitPrice: 10_000, taxRate: 1900 },
      ],
    } as DraftInput);
    const zweiPositionenRechnung = await finalizeInvoice(actor, zweiPositionen.id, kleinunternehmerStand);
    const positionen = await sql<
      { id: string; kost1_id: string | null }[]
    >`select id, kost1_id from invoice_lines where invoice_id = ${zweiPositionenRechnung.id}`;
    const { createCorrection, settleInvoices } = await import("../rechnungen/index.ts");
    const korrektur = await createCorrection(actor, zweiPositionenRechnung.id, "2025-12-10", {
      kind: "positionen",
      lineIds: [positionen.find((p) => p.kost1_id === kost1Id)!.id],
    });
    await finalizeInvoice(actor, korrektur.id, kleinunternehmerStand);
    const vorRechnung = await summen();
    await settleInvoices(actor, {
      invoiceId: zweiPositionenRechnung.id,
      counterInvoiceId: korrektur.id,
      amount: 11_900,
      date: "2025-12-12",
      note: "Gutschrift",
    });
    const verrechnet = await summen();
    await bank.allocate(actor, {
      kind: "invoice",
      transactionId: await umsatz("22.12.25", 11_900, "Rest nach der Verrechnung"),
      invoiceId: zweiPositionenRechnung.id,
      amount: 11_900,
    });
    rechnungVerrechnung = { verrechnet: unterschied(vorRechnung, verrechnet, 0), bezahlt: unterschied(verrechnet, await summen(), 0) };

    const { exportYear } = await import("./export.ts");
    const chunks: Uint8Array[] = [];
    for await (const chunk of exportYear(YEAR, new Date("2026-10-02T10:00:00Z"))) chunks.push(chunk);
    files = unzipSync(Buffer.concat(chunks));
  }, 180_000);

  afterAll(async () => {
    await sql?.end();
  });

  /** Der Text des Liesmich ab der Liste der Kostenstellen, in der die Regeln stehen, in einer Zeile */
  const kostenstellenAbschnitt = () => {
    const liesmich = new TextDecoder().decode(files["LIESMICH.txt"]).replace(/\s+/g, " ");
    return liesmich.slice(liesmich.indexOf("stammdaten/kostenstellen.csv"));
  };

  /** Der Betrieb einer KOST1 aus der Liste; ohne Kennung oder ohne Betrieb die Zeile ohne Kennung */
  const betriebDerKennung = (kennung: string) => {
    const liste = new Map(zeilen(files["stammdaten/kostenstellen.csv"]).map((z) => [z.Kennung!, z["Betrieb oder Sphäre"]!]));
    return liste.get(kennung) || liste.get("");
  };

  it("Anlagen: die Quell-ID führt zur KOST1 im Anlagenverzeichnis, auch nach voller Abschreibung", () => {
    const verzeichnis = new Map(zeilen(files["anlagen/anlagenverzeichnis.csv"]).map((z) => [z.ID!, z]));
    expect([...verzeichnis.values()].map((z) => [z.Bezeichnung, z.KOST1])).toEqual([
      ["Kamera", "PV"],
      ["Elektroauto", "PV"],
    ]);
    // Hinten, damit ein Einlesen nach Spaltenposition weiter stimmt
    expect(Object.keys([...verzeichnis.values()][0]!).slice(-2)).toEqual(["ID", "KOST1"]);
    const buchungen = zeilen(files["buchungen/journal.csv"]).filter((z) => z.Quelle === "Anlage");
    expect(new Set(buchungen.map((z) => verzeichnis.get(z["Quell-ID"]!)?.Bezeichnung))).toEqual(new Set(["Kamera", "Elektroauto"]));
    // Die Privatnutzung trägt keine KOST1; ohne das Verzeichnis stünde sie beim Betrieb für Buchungen ohne KOST1
    expect(buchungen.some((z) => z.KOST1 === "")).toBe(true);
    for (const z of buchungen) expect(betriebDerKennung(verzeichnis.get(z["Quell-ID"]!)!.KOST1!)).toBe("Photovoltaik");
  });

  it("Gewerbesteuer: firma.json nennt alle Betriebe mit Einkunftsart, also den einzigen Gewerbebetrieb", async () => {
    const { betriebe } = JSON.parse(new TextDecoder().decode(files["stammdaten/firma.json"])) as { betriebe: unknown };
    expect(betriebe).toEqual([
      { name: "Beratung", einkunftsart: "selbstaendig" },
      { name: "Photovoltaik", einkunftsart: "gewerbe" },
      { name: "Lehre", einkunftsart: "selbstaendig" },
    ]);
    const gewerbesteuer = zeilen(files["buchungen/journal.csv"]).filter((z) => z.Kontoname!.startsWith("Gewerbesteuer"));
    expect(gewerbesteuer.map((z) => [cent(z.Soll!), z.KOST1])).toEqual([
      [30_000, ""],
      [50_000, ""],
    ]);
    const { euerJeBetrieb } = await import("../auswertungen/index.ts");
    expect((await euerJeBetrieb(YEAR))!.je.get(photovoltaik)!.euer.gewerbesteuerNichtAbziehbar).toBe(80_000);
  });

  it("Zahlung einer Rechnung: über die Zuordnungs-ID zur Rechnung und deren KOST1, wie in der EÜR", async () => {
    const journal = zeilen(files["buchungen/journal.csv"]);
    const [zuordnung] = zeilen(files["bank/zuordnungen.csv"]).filter((z) => z["Rechnungs-ID"]);
    const zahlung = journal.filter((z) => z.Quelle === "Zahlung" && z["Quell-ID"] === zuordnung!["Zuordnungs-ID"]);
    // Bank und Forderung tragen keine KOST1
    expect(zahlung.filter((z) => z.KOST1 === "").length).toBeGreaterThanOrEqual(2);
    const erloese = journal.filter((z) => z.Quelle === "Rechnung" && z["Quell-ID"] === zuordnung!["Rechnungs-ID"] && z.Konto === ACCOUNTS.SKR03.erloese[1900]);
    expect(erloese.map((z) => betriebDerKennung(z.KOST1!))).toEqual(["Photovoltaik"]);
    const { euerJeBetrieb } = await import("../auswertungen/index.ts");
    const { einnahmen } = (await euerJeBetrieb(YEAR))!.je.get(photovoltaik)!.euer;
    expect(einnahmen.find((e) => e.key === "einnahmenSteuerpflichtig")?.amount).toBe(100_000);
  });

  it("Entnahmen und Einlagen: nach der Regel im Liesmich dieselben Summen je Betrieb wie in Haben", async () => {
    const { privatentnahmen, privateinlagen } = ACCOUNTS.SKR03;
    const journal = zeilen(files["buchungen/journal.csv"]);
    const anlagen = new Map(zeilen(files["anlagen/anlagenverzeichnis.csv"]).map((z) => [z.ID!, z.KOST1!]));
    const jeBetrieb: Record<string, { entnahmen: number; einlagen: number }> = {};
    for (const z of journal.filter((z) => z.Konto === privatentnahmen || z.Konto === privateinlagen)) {
      const uebrige = new Set(
        journal
          .filter((a) => a["Buchungs-ID"] === z["Buchungs-ID"] && a !== z && !/^(Umsatzsteuer|Forderungen)/.test(a.Kontoname!))
          .map((a) => betriebDerKennung(a.KOST1!)),
      );
      const betrieb = z.Quelle === "Anlage" ? betriebDerKennung(anlagen.get(z["Quell-ID"]!)!) : uebrige.size === 1 ? [...uebrige][0]! : betriebDerKennung("");
      const summe = jeBetrieb[betrieb!] ?? { entnahmen: 0, einlagen: 0 };
      if (z.Konto === privatentnahmen) summe.entnahmen += cent(z.Soll!) - cent(z.Haben!);
      else summe.einlagen += cent(z.Haben!) - cent(z.Soll!);
      jeBetrieb[betrieb!] = summe;
    }
    const { betriebeZuordnung } = await import("../auswertungen/index.ts");
    const { privateMovementsJeBetrieb } = await import("../jahreserklaerung/entnahmen-einlagen.ts");
    const zuordnung = (await betriebeZuordnung())!;
    const namen = new Map(zuordnung.betriebe.map((b) => [b.id, b.name]));
    const haben = Object.fromEntries([...(await privateMovementsJeBetrieb(YEAR, zuordnung))].map(([id, summen]) => [namen.get(id), summen]));
    expect(jeBetrieb).toEqual(haben);
    expect(jeBetrieb.Beratung).toEqual({ entnahmen: 19_000, einlagen: 50_000 });
    expect(jeBetrieb.Photovoltaik!.entnahmen).toBeGreaterThan(0);
  });

  it("Verrechnung zweier Belege: über die Verrechnungs-ID zu den Belegen und deren KOST1, wie in der EÜR", () => {
    expect(kostenstellenAbschnitt()).toContain(
      "Verrechnungen zweier Eingangsbelege (Quelle „Verrechnung“, die Quell-ID ist die Verrechnungs-ID in belege/verrechnungen.csv, dort stehen Beleg-ID und Gegenbeleg-ID): am Tag der Verrechnung wie eine Zahlung auf beide Belege, dem Betrieb der KOST1 des jeweiligen Belegs, bei mehreren anteilig",
    );
    const journal = zeilen(files["buchungen/journal.csv"]);
    const verrechnungen = zeilen(files["belege/verrechnungen.csv"]).filter((v) => !v.Gegenbeleg!.startsWith("Aufladung"));
    expect(verrechnungen).toHaveLength(2);
    // Die Zeilen der Verrechnung tragen keine KOST1: Ohne die Regel gehörten beide Seiten zum Betrieb für Buchungen ohne KOST1
    const ids = new Set(verrechnungen.map((v) => v["Verrechnungs-ID"]));
    const buchungen = journal.filter((z) => z.Quelle === "Verrechnung" && ids.has(z["Quell-ID"]!));
    expect(buchungen.length).toBeGreaterThanOrEqual(2);
    for (const z of buchungen) expect(z.KOST1).toBe("");
    // Die Beleg-ID ist die Quell-ID des Belegs im Journal, dessen KOST1 gibt den Betrieb
    const jeBetrieb: Record<string, number> = {};
    for (const v of verrechnungen) {
      const kennungen = new Set(journal.filter((z) => z.Quelle === "Beleg" && z["Quell-ID"] === v["Beleg-ID"] && z.KOST1 !== "").map((z) => z.KOST1!));
      const betrieb = betriebDerKennung(kennungen.size === 1 ? [...kennungen][0]! : "")!;
      jeBetrieb[betrieb] = (jeBetrieb[betrieb] ?? 0) - cent(v.Betrag!);
    }
    expect(jeBetrieb).toEqual({ Photovoltaik: 11_900, Beratung: -11_900 });
    expect(jeBetrieb).toEqual(belegVerrechnung);
  });

  it("Verrechnung eines Belegs mit einer Aufladung: der Beleg nach seiner KOST1, der Aufwand der Aufladung ohne KOST1", () => {
    expect(kostenstellenAbschnitt()).toContain(
      "Verbraucht ein Beleg eine Aufladung, zählt er ebenso nach seiner KOST1; der Aufwand der Aufladung, den die Verrechnung zurückgibt, trägt keine KOST1 und zählt zum Betrieb für Buchungen ohne KOST1",
    );
    const journal = zeilen(files["buchungen/journal.csv"]);
    const [verrechnung] = zeilen(files["belege/verrechnungen.csv"]).filter((v) => v.Gegenbeleg!.startsWith("Aufladung"));
    // Die Gegenbeleg-ID ist die Zuordnung der Aufladung
    expect(zeilen(files["bank/zuordnungen.csv"]).map((z) => z["Zuordnungs-ID"])).toContain(verrechnung!["Gegenbeleg-ID"]);
    const buchungen = journal.filter((z) => z.Quelle === "Verrechnung" && z["Quell-ID"] === verrechnung!["Verrechnungs-ID"]);
    for (const z of buchungen) expect(z.KOST1).toBe("");
    const kennungen = new Set(journal.filter((z) => z.Quelle === "Beleg" && z["Quell-ID"] === verrechnung!["Beleg-ID"] && z.KOST1 !== "").map((z) => z.KOST1!));
    const jeBetrieb: Record<string, number> = { [betriebDerKennung([...kennungen][0]!)!]: -cent(verrechnung!.Betrag!) };
    // Die Zeile auf dem Aufwandskonto: Die Verrechnung gibt den Aufwand der Aufladung zurück
    for (const z of buchungen.filter((z) => z.Konto !== ACCOUNTS.SKR03.verbindlichkeiten)) {
      const betrieb = betriebDerKennung(z.KOST1!)!;
      jeBetrieb[betrieb] = (jeBetrieb[betrieb] ?? 0) + cent(z.Soll!) - cent(z.Haben!);
    }
    expect(jeBetrieb).toEqual({ Photovoltaik: 11_900, Beratung: -11_900 });
    expect(jeBetrieb).toEqual(aufladungVerrechnung);
  });

  it("Verrechnung einer Rechnung mit ihrer Korrektur: keine Zahlung, spätere Zahlungen nur über den Rest nach der Korrektur", () => {
    expect(kostenstellenAbschnitt()).toContain(
      "Verrechnungen einer Rechnung mit ihrer Korrektur (rechnungen/verrechnungen.csv, ebenfalls Quelle „Verrechnung“, aber ohne Spalte für die Quell-ID): keine Zahlung; spätere Zahlungen auf die Rechnung verteilt Haben über den Rest, der nach der Korrektur bleibt, nicht über alle Zeilen der Rechnung",
    );
    const verrechnungen = zeilen(files["rechnungen/verrechnungen.csv"]);
    expect(verrechnungen.map((v) => v.Betrag).sort()).toEqual(["-119,00", "119,00"]);
    // Die Verrechnung ändert die Einnahmen keines Betriebs. Der Rest von 119,00 € gehört ganz zu Beratung; anteilig über beide
    // Positionen der Rechnung gerechnet, bekäme die Photovoltaik die Hälfte
    expect(rechnungVerrechnung).toEqual({ verrechnet: {}, bezahlt: { Beratung: 11_900 } });
    // Die Quell-ID einer Verrechnung von Belegen steht in belege/verrechnungen.csv, die dieser nicht
    const belegIds = new Set(zeilen(files["belege/verrechnungen.csv"]).map((v) => v["Verrechnungs-ID"]));
    const ohne = zeilen(files["buchungen/journal.csv"]).filter((z) => z.Quelle === "Verrechnung" && !belegIds.has(z["Quell-ID"]!));
    expect(ohne.length).toBeGreaterThanOrEqual(2);
  });

  it("das Liesmich nennt jede Regel, die von der KOST1 abweicht", () => {
    const abschnitt = kostenstellenAbschnitt();
    for (const regel of [
      "Quelle „Anlage“",
      "KOST1 in anlagen/anlagenverzeichnis.csv",
      "Zahlungen auf Rechnungen und Belege",
      "Zuordnungs-ID in bank/zuordnungen.csv",
      "Für Entnahmen und Einlagen darin gilt der nächste Punkt",
      "Entnahmen und Einlagen ohne KOST1, außer bei Quelle „Anlage“: dem Betrieb, auf den die KOST1 der übrigen Zeilen ihrer Buchung zeigt",
      "Gewerbesteuer",
      "stammdaten/firma.json",
      "Gezahlte und erstattete Umsatzsteuer: nicht einem Betrieb; Haben teilt sie nach der Zahllast der Betriebe auf",
      "nach den Anteilen an der gezahlten Umsatzsteuer",
    ])
      expect(abschnitt).toContain(regel);
  });
});
