import { beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, aufladung, belegangaben, bucheBeleg, firma, umgebung, verrechne } from "../auswertungen/test-aufladung.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

/*
 * Restguthaben am Kontakt (#4124): welche Aufladungen (#1356) zu einem Anbieter gehören und was seine Rechnungen (#1908) davon
 * übrig lassen. Anbieter, IBAN und Beträge sind erfunden.
 */
const IBAN = "DE02120300000000202051";

describe.skipIf(!testDatabaseUrl)("Restguthaben am Kontakt (Postgres)", () => {
  const u = umgebung();
  let stammdaten: typeof import("../stammdaten/index.ts");
  beforeAll(async () => {
    stammdaten = await import("../stammdaten/index.ts");
  });

  const kontakt = async (name: string, mehr: { iban?: string; isCustomer?: boolean; isSupplier?: boolean } = {}) =>
    (
      await stammdaten.createContact(
        actor,
        stammdaten.contactSchema.parse({
          kundennummer: "",
          name,
          strasse: "Serverweg 4",
          plz: "28195",
          ort: "Bremen",
          land: "DE",
          ustId: "",
          leitwegId: "",
          defaultFormat: "zugferd",
          iban: "",
          isCustomer: false,
          isSupplier: true,
          ...mehr,
        }),
      )
    ).id;

  /** Gebuchte Rechnung des Kontakts über die Bank */
  const rechnung = (supplierContactId: string | null, tag: string, netto: number, steuer: number) =>
    bucheBeleg(u, mitKontierung({ ...belegangaben(tag, netto, steuer), supplierContactId }));

  /** Je Aufladung Betrag, Rest und die Beträge, die Rechnungen verbraucht haben */
  const guthaben = async (contactId: string) => (await u.bank.contactTopUps(contactId)).map((a) => [a.amount, a.rest, a.settlements.map((s) => s.amount)]);

  it("nennt je Aufladung Betrag, verrechnete Rechnungen und Rest, neueste zuerst", async () => {
    await firma(u);
    const anbieter = await kontakt("Funknetz Mobil");
    const erste = await aufladung(u, "2026-01-05", 100_00);
    const zweite = await aufladung(u, "2026-03-05", 50_00);
    const januar = await rechnung(anbieter, "2026-01-31", 30_00, 5_70);
    const februar = await rechnung(anbieter, "2026-02-28", 10_00, 1_90);
    await verrechne(u, januar, erste, 35_70, "2026-01-31");
    await verrechne(u, februar, erste, 11_90, "2026-02-28");

    const liste = await u.bank.contactTopUps(anbieter);
    expect(liste).toMatchObject([
      { id: zweite, date: "2026-03-05", counterparty: "Funknetz Mobil", purpose: "Guthaben aufladen", amount: 50_00, rest: 50_00, settlements: [] },
      {
        id: erste,
        date: "2026-01-05",
        amount: 100_00,
        rest: 52_40,
        settlements: [
          { documentId: februar, date: "2026-02-28", amount: 11_90, number: expect.stringMatching(/^FM-/) },
          { documentId: januar, date: "2026-01-31", amount: 35_70 },
        ],
      },
    ]);
    const umsaetze = await u.sql<{ id: string; umsatz: string }[]>`select id, transaction_id as umsatz from allocations where kind = 'aufladung'`;
    expect(new Map(liste.map((a) => [a.id, a.transactionId]))).toEqual(new Map(umsaetze.map((z) => [z.id, z.umsatz])));
    // Derselbe Rest wie in der Auswahl am Beleg
    const naechste = await rechnung(anbieter, "2026-04-30", 10_00, 1_90);
    const auswahl = new Map((await u.bank.topUpCandidates(naechste)).map((k) => [k.id, k.rest]));
    expect(liste.map((a) => auswahl.get(a.id))).toEqual([50_00, 52_40]);
  });

  it("zählt aufgehobene Verrechnungen und aufgehobene Aufladungen nicht mit, eine verbrauchte Aufladung bleibt stehen", async () => {
    await firma(u);
    const anbieter = await kontakt("Funknetz Mobil");
    const erste = await aufladung(u, "2026-01-05", 23_80);
    const zweite = await aufladung(u, "2026-01-06", 40_00);
    const beleg = await rechnung(anbieter, "2026-01-31", 20_00, 3_80);
    await verrechne(u, beleg, zweite, 23_80, "2026-01-31");
    const [verrechnung] = await u.bank.listSettlements(beleg);
    await u.bank.reverseSettlement(actor, verrechnung!.id, "2026-02-01");
    expect(await guthaben(anbieter)).toEqual([
      [40_00, 40_00, []],
      [23_80, 23_80, []],
    ]);

    await verrechne(u, beleg, erste, 23_80, (await u.bank.topUpCandidates(beleg)).find((k) => k.id === erste)!.suggested);
    await u.bank.reverseAllocation(actor, zweite, "2026-02-01");
    expect(await guthaben(anbieter)).toEqual([[23_80, 0, [23_80]]]);
  });

  it("nennt die Bank den Anbieter anders, gehört die Aufladung zum Kontakt der Rechnung, die sie verbraucht", async () => {
    await firma(u);
    const anbieter = await kontakt("Funknetz Mobil");
    const zahlungsdienst = await kontakt("Zahlfix Europe");
    const uebersZahlfix = await aufladung(u, "2026-01-05", 40_00, "telefon", "ZAHLFIX  Europe");
    expect([await guthaben(anbieter), await guthaben(zahlungsdienst)]).toEqual([[], [[40_00, 40_00, []]]]);

    const beleg = await rechnung(anbieter, "2026-01-31", 20_00, 3_80);
    await verrechne(u, beleg, uebersZahlfix, 23_80, "2026-01-31");
    expect([await guthaben(anbieter), await guthaben(zahlungsdienst)]).toEqual([[[40_00, 16_20, [23_80]]], []]);
  });

  it("haben Rechnungen zweier Kontakte dieselbe Aufladung verbraucht, steht sie bei beiden mit demselben Rest", async () => {
    await firma(u);
    const [erster, zweiter] = [await kontakt("Funknetz Mobil"), await kontakt("Funknetz Festnetz")];
    const gemeinsam = await aufladung(u, "2026-01-05", 40_00);
    await verrechne(u, await rechnung(erster, "2026-01-31", 10_00, 1_90), gemeinsam, 11_90, "2026-01-31");
    await verrechne(u, await rechnung(zweiter, "2026-02-28", 20_00, 3_80), gemeinsam, 23_80, "2026-02-28");
    const beide = [[40_00, 4_30, [23_80, 11_90]]];
    expect([await guthaben(erster), await guthaben(zweiter)]).toEqual([beide, beide]);
  });

  it("tragen mehrere aktive Lieferanten die IBAN, entscheidet der Name", async () => {
    await firma(u);
    const mitNamen = await kontakt("Funknetz Mobil");
    const [vertrieb, technik] = [await kontakt("Funknetz Vertrieb", { iban: IBAN }), await kontakt("Funknetz Technik", { iban: IBAN })];
    await aufladung(u, "2026-01-05", 40_00, "telefon", "Funknetz Mobil", IBAN);
    expect([await guthaben(mitNamen), await guthaben(vertrieb), await guthaben(technik)]).toEqual([[[40_00, 40_00, []]], [], []]);
  });

  it("findet den Kontakt ohne Rechnung über die IBAN, sonst über den Namen; eine Rechnung ohne Kontakt ändert daran nichts", async () => {
    await firma(u);
    const mitIban = await kontakt("Funknetz Vertrieb", { iban: IBAN });
    const mitNamen = await kontakt("Funknetz Mobil");
    await aufladung(u, "2026-01-05", 40_00, "telefon", "Funknetz Mobil", IBAN);
    const ohneIban = await aufladung(u, "2026-02-05", 15_00, "telefon", "FUNKNETZ MOBIL");
    await verrechne(u, await rechnung(null, "2026-02-28", 10_00, 1_90), ohneIban, 11_90, "2026-02-28");
    expect([await guthaben(mitIban), await guthaben(mitNamen)]).toEqual([[[40_00, 40_00, []]], [[15_00, 3_10, [11_90]]]]);
  });

  it("rät bei gleichnamigen Kontakten nicht: nur der einzige aktive Lieferant bekommt die Aufladung", async () => {
    await firma(u);
    const kunde = await kontakt("Funknetz Mobil", { isCustomer: true, isSupplier: false });
    const lieferant = await kontakt("Funknetz Mobil");
    await aufladung(u, "2026-01-05", 40_00);
    expect([await guthaben(kunde), await guthaben(lieferant)]).toEqual([[], [[40_00, 40_00, []]]]);

    const doppelt = await kontakt("Funknetz Mobil");
    expect([await guthaben(lieferant), await guthaben(doppelt)]).toEqual([[], []]);
    await stammdaten.setContactArchived(actor, doppelt, true);
    expect([await guthaben(lieferant), await guthaben(doppelt)]).toEqual([[[40_00, 40_00, []]], []]);
  });

  it("zeigt das Guthaben auch an einem archivierten Kontakt, wenn es keinen zweiten gibt", async () => {
    await firma(u);
    const anbieter = await kontakt("Funknetz Mobil");
    await aufladung(u, "2026-01-05", 40_00);
    await stammdaten.setContactArchived(actor, anbieter, true);
    expect(await guthaben(anbieter)).toEqual([[40_00, 40_00, []]]);
  });
});
