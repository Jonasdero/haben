import { ACCOUNTS } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { tamper } from "./test-anhaengbar.ts";
import { kost1Korrektur, LEHRE, minus, PV, type Position } from "./test-kost1-korrektur.ts";
import { actor, ohneAbweichung, umgebung } from "./test-korrektur-ausbuchung.ts";

/*
 * Schlussrechnung und ihre Korrektur je Kostenstelle (#4140): Abschlag über 300,00 € netto, Schlussrechnung über 1.000,00 €
 * „PV“ und 100,00 € „LEHRE“ zu 19 %. Eine Teilleistung zieht Haben bei ihrer Kostenstelle ab. Eine Anzahlung verteilt es bei EÜR
 * wie bisher (727,27 € und 72,73 €); die Korrektur nimmt je Kostenstelle nur zurück, was dort steht.
 */
const VARIANTEN = (["SKR03", "SKR04"] as const).flatMap((kontenrahmen) => (["ist", "soll"] as const).map((versteuerung) => ({ kontenrahmen, versteuerung })));
const ANGEZAHLT: Position = { netto: 30_000, satz: 1900 };

describe.skipIf(!testDatabaseUrl)("Schlussrechnung je Kostenstelle (Postgres)", () => {
  const u = umgebung();
  const { firma, beleg, korrektur, verrechne, zahle, steuer, kennzahlen, einnahmen } = kost1Korrektur(u);

  type Rechtsform = "einzelunternehmen" | "gmbh";
  async function mitFirma(variante: (typeof VARIANTEN)[number], rechtsform: Rechtsform = "einzelunternehmen") {
    await firma({ ...variante, leistung: null });
    await u.sql`update company set rechtsform = ${rechtsform}, mehrere_betriebe = ${rechtsform === "einzelunternehmen"}`;
  }

  type Angaben = NonNullable<Parameters<typeof beleg>[3]>;
  const abschlag = (advanceType: "anzahlung" | "teilleistung", positionen: Position[], angaben: Angaben = {}) =>
    beleg(positionen, "2026-09-01", undefined, {
      variant: "abschlag",
      advanceType,
      serviceFrom: advanceType === "teilleistung" ? "2026-09-01" : null,
      ...angaben,
    });
  const schlussrechnung = (deducts: string[], positionen = [PV, LEHRE], angaben: Angaben = {}) =>
    beleg(positionen, "2026-09-08", undefined, { variant: "schluss", deducts, serviceFrom: "2026-09-08", ...angaben });

  /** Saldo der Erlöskonten je KOST1, ohne die auf null; mit `belegId` nur dessen Buchung */
  async function erloese(belegId: string | null = null) {
    const rows = await u.sql<{ kost1: string; betrag: number }[]>`
      select coalesce(l.kost1, 'ohne') as kost1, sum(l.credit - l.debit)::int as betrag
        from journal_lines l join journal_entries e on e.id = l.entry_id
       where l.account in ${u.sql(Object.values(ACCOUNTS[u.kr].erloese))} and (${belegId}::uuid is null or e.source_id = ${belegId}::uuid)
       group by 1 having sum(l.credit - l.debit) <> 0`;
    return Object.fromEntries(rows.map((r) => [r.kost1, r.betrag]));
  }

  /** Die Erlöse eines Belegs, wie eine frühere Version sie gebucht hat */
  const frueherGebucht = (belegId: string, teile: Record<string, number>) =>
    u.sql.begin((tx) =>
      tamper(tx, async () => {
        const [alt] = await tx<{ entry_id: string; account: string }[]>`
          delete from journal_lines l using journal_entries e where e.id = l.entry_id and e.source_id = ${belegId}
             and l.account in ${tx(Object.values(ACCOUNTS[u.kr].erloese))} returning l.entry_id, l.account`;
        for (const [kost1, betrag] of Object.entries(teile)) {
          await tx`insert into journal_lines (entry_id, account, debit, credit, tax_code, kost1)
            values (${alt!.entry_id}, ${alt!.account}, ${Math.max(-betrag, 0)}, ${Math.max(betrag, 0)}, 'USt19', ${kost1 === "ohne" ? null : kost1})`;
        }
      }),
    );

  describe.each(VARIANTEN)("$kontenrahmen, $versteuerung", (variante) => {
    it.each([true, false])("EÜR: Die Korrektur einer Kostenstelle lässt dort nichts stehen, Anzahlung vorher bezahlt: %s", async (vorher) => {
      await mitFirma(variante);
      const anzahlung = await abschlag("anzahlung", [ANGEZAHLT]);
      if (vorher) await zahle(anzahlung, 35_700, "2026-09-05");
      const schluss = await schlussrechnung([anzahlung]);
      expect(await erloese(schluss)).toEqual({ PV: 72_727, LEHRE: 7_273 });
      const k = await korrektur(schluss);
      expect(await erloese(k)).toEqual({ LEHRE: -7_273, ohne: -2_727 });
      await verrechne(schluss, k, 11_900);
      if (!vorher) await zahle(anzahlung, 35_700, "2026-10-01");
      await zahle(schluss, 83_300, "2026-10-05");
      expect(await erloese()).toEqual({ PV: 72_727, ohne: 27_273 });
      expect(await steuer()).toEqual({ faellig: { PV: 13_818, ohne: 5_182 }, nichtFaellig: {} });
      expect(await kennzahlen()).toMatchObject({ LEHRE: [0, 0], zusammen: [100_000, 19_000] });
      expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 100_000, vereinnahmteUst: 19_000 });
      await ohneAbweichung(u);
    });

    it.each(["einzelunternehmen", "gmbh"] as const)("%s: Eine Teilleistung geht bei ihrer Kostenstelle ab, danach auch die Korrektur", async (rechtsform) => {
      await mitFirma(variante, rechtsform);
      const teil = await abschlag("teilleistung", [{ ...ANGEZAHLT, kost1: "PV" }]);
      const schluss = await schlussrechnung([teil]);
      expect(await erloese(schluss)).toEqual({ PV: 70_000, LEHRE: 10_000 });
      expect(await erloese()).toEqual({ PV: 100_000, LEHRE: 10_000 });
      const k = await korrektur(schluss);
      await verrechne(schluss, k, 11_900);
      await zahle(teil, 35_700, "2026-10-01");
      await zahle(schluss, 83_300, "2026-10-05");
      expect(await erloese()).toEqual({ PV: 100_000 });
      expect(await steuer()).toEqual({ faellig: { PV: 19_000 }, nichtFaellig: {} });
      await ohneAbweichung(u);
    });

    it("Das Storno der Schlussrechnung nimmt samt Korrektur zurück, was gebucht ist", async () => {
      await mitFirma(variante);
      const [anzahlung, teil] = [await abschlag("anzahlung", [ANGEZAHLT]), await abschlag("teilleistung", [{ ...ANGEZAHLT, kost1: "PV" }])];
      const schluss = await schlussrechnung([anzahlung, teil]);
      // 300,00 € der Teilleistung bei PV, die Anzahlung danach im Verhältnis 700 zu 100
      expect(await erloese(schluss)).toEqual({ PV: 43_750, LEHRE: 6_250 });
      const k = await korrektur(schluss);
      expect(await erloese(k)).toEqual({ LEHRE: -6_250, ohne: -3_750 });
      await u.invoices.cancelInvoice(actor, schluss, "2026-10-12");
      expect(await erloese()).toEqual({ PV: 30_000, ohne: 30_000 });
      await ohneAbweichung(u);
    });
  });

  it("Soll, alles bezahlt: Bis zur Rückzahlung bleibt die Umsatzsteuer dort, wo die Korrektur sie mindert", async () => {
    await mitFirma({ kontenrahmen: "SKR03", versteuerung: "soll" });
    const anzahlung = await abschlag("anzahlung", [ANGEZAHLT]);
    await zahle(anzahlung, 35_700, "2026-09-05");
    const schluss = await schlussrechnung([anzahlung]);
    await zahle(schluss, 95_200, "2026-09-09");
    const k = await korrektur(schluss);
    expect(await steuer()).toEqual({ faellig: { PV: 13_818, LEHRE: 1_382, ohne: 5_700 }, nichtFaellig: { LEHRE: -1_382, ohne: -518 } });
    await zahle(k, -11_900, "2026-10-05");
    expect(await steuer()).toEqual({ faellig: { PV: 13_818, ohne: 5_182 }, nichtFaellig: {} });
    await ohneAbweichung(u);
  });

  it("Gesamtrabatt: Die Korrektur mindert den Erlös nach Rabatt", async () => {
    await mitFirma({ kontenrahmen: "SKR03", versteuerung: "soll" });
    const discount = { kind: "prozent", value: 1_000 } as const;
    const schluss = await schlussrechnung([await abschlag("anzahlung", [ANGEZAHLT])], undefined, { discount });
    expect(await erloese(schluss)).toEqual({ PV: 62_727, LEHRE: 6_273 });
    expect(await erloese(await beleg([minus(LEHRE)], "2026-09-10", schluss, { discount }))).toEqual({ LEHRE: -6_273, ohne: -2_727 });
  });

  it("Fremdwährung: Teilleistung und Korrektur gehen auch in Euro bei ihrer Kostenstelle auf", async () => {
    await mitFirma({ kontenrahmen: "SKR04", versteuerung: "soll" });
    const usd = { currency: "USD", exchangeRate: "1,1" };
    const teil = await abschlag("teilleistung", [{ ...ANGEZAHLT, kost1: "PV" }], usd);
    const schluss = await schlussrechnung([teil], undefined, usd);
    expect(await erloese()).toEqual({ PV: 90_909, LEHRE: 9_091 });
    await beleg([minus(LEHRE)], "2026-09-10", schluss, usd);
    expect(await erloese()).toEqual({ PV: 90_909 });
  });

  it("Bilanzierung: Die Korrektur nimmt den vollen Erlös zurück, die Umsatzsteuer der Anzahlung steht ohne Kostenstelle", async () => {
    await mitFirma({ kontenrahmen: "SKR03", versteuerung: "soll" }, "gmbh");
    const schluss = await schlussrechnung([await abschlag("anzahlung", [ANGEZAHLT])]);
    await korrektur(schluss);
    expect(await erloese()).toEqual({ PV: 100_000 });
    expect((await steuer()).faellig).toEqual({ PV: 13_818, LEHRE: -518, ohne: 5_700 });
  });

  it("Bilanzierung: Der Plan holt die Anzahlung zu den Kostenstellen, die Korrektur nimmt dort alles zurück", async () => {
    await mitFirma({ kontenrahmen: "SKR04", versteuerung: "soll" }, "gmbh");
    const [anzahlung, teil] = [await abschlag("anzahlung", [ANGEZAHLT]), await abschlag("teilleistung", [{ ...ANGEZAHLT, kost1: "PV" }])];
    const schluss = await schlussrechnung([anzahlung, teil]);
    expect(await erloese()).toEqual({ PV: 100_000, LEHRE: 10_000 });
    expect(await erloese(await korrektur(schluss))).toEqual({ LEHRE: -10_000 });
    expect(await erloese()).toEqual({ PV: 100_000 });
  });

  describe("EÜR nach einer Anzahlung", () => {
    const vorbereitet = async (positionen?: Position[]) => {
      await mitFirma({ kontenrahmen: "SKR03", versteuerung: "soll" });
      const anzahlung = await abschlag("anzahlung", [ANGEZAHLT]);
      return schlussrechnung([anzahlung], positionen);
    };

    it("mehrere Korrekturen nehmen zusammen genau das zurück, was dort steht", async () => {
      const schluss = await vorbereitet();
      for (const netto of [-3_333, -3_333, -3_334]) await korrektur(schluss, [{ ...LEHRE, netto }]);
      expect(await erloese()).toEqual({ PV: 72_727, ohne: 27_273 });
    });

    it("nimmt eine Leistung von ihrer Kostenstelle, ohne sie ganz zu streichen: Dort bleibt nichts, der Rest steht ohne", async () => {
      const schluss = await vorbereitet();
      expect(await erloese(await korrektur(schluss, [minus(LEHRE), { netto: 9_900, satz: 1900 }]))).toEqual({ LEHRE: -7_273, ohne: 7_173 });
    });

    it("eine Korrektur ohne Kostenstelle bleibt, wie sie eingegeben ist", async () => {
      const schluss = await vorbereitet([PV, ANGEZAHLT]);
      expect(await erloese(await korrektur(schluss, [minus(ANGEZAHLT), { ...LEHRE, netto: 20_000 }]))).toEqual({ LEHRE: 20_000, ohne: -30_000 });
    });
  });

  it("eine Teilleistung an einer Kostenstelle, die in der Schlussrechnung fehlt, verteilt sich wie eine Anzahlung", async () => {
    await mitFirma({ kontenrahmen: "SKR03", versteuerung: "soll" });
    const teil = await abschlag("teilleistung", [{ ...ANGEZAHLT, kost1: "LEHRE" }]);
    const schluss = await schlussrechnung([teil], [PV, { netto: 10_000, satz: 1900 }]);
    expect(await erloese(schluss)).toEqual({ PV: 72_727, ohne: 7_273 });
    // Der Erlös des Abschlags steht bei LEHRE, dort geht der Teil ab, der bei PV nicht gebucht ist
    expect(await erloese(await korrektur(schluss, [{ ...PV, netto: -20_000 }]))).toEqual({ PV: -14_545, LEHRE: -5_455 });
  });

  it.each(["einzelunternehmen", "gmbh"] as const)("%s: Ein Nachlass als eigene Position in beiden Belegen steht nur einmal", async (rechtsform) => {
    await mitFirma({ kontenrahmen: "SKR03", versteuerung: "soll" }, rechtsform);
    const nachlass: Position = { netto: -20_000, satz: 1900 };
    const teil = await abschlag("teilleistung", [{ ...PV, netto: 50_000 }, nachlass]);
    const schluss = await schlussrechnung([teil], [PV, LEHRE, nachlass]);
    expect(await erloese()).toEqual({ PV: 100_000, LEHRE: 10_000, ohne: -20_000 });
    await korrektur(schluss);
    expect(await erloese()).toEqual({ PV: 100_000, ohne: -20_000 });
    await u.invoices.cancelInvoice(actor, schluss, "2026-10-12");
    expect(await erloese()).toEqual({ PV: 50_000, ohne: -20_000 });
    await ohneAbweichung(u);
  });

  it("ein Nachlass, der in der Schlussrechnung fehlt, kommt mit ihr zurück", async () => {
    await mitFirma({ kontenrahmen: "SKR04", versteuerung: "soll" });
    const teil = await abschlag("teilleistung", [
      { ...PV, netto: 50_000 },
      { netto: -20_000, satz: 1900 },
    ]);
    await schlussrechnung([teil]);
    expect(await erloese()).toEqual({ PV: 100_000, LEHRE: 10_000 });
  });

  it("auch wenn die Schlussrechnung selbst keine Kostenstelle nennt", async () => {
    await mitFirma({ kontenrahmen: "SKR03", versteuerung: "soll" });
    const teil = await abschlag("teilleistung", [
      { netto: 50_000, satz: 1900 },
      { ...PV, netto: -20_000 },
    ]);
    await schlussrechnung([teil], [{ netto: 110_000, satz: 1900 }]);
    expect(await erloese()).toEqual({ ohne: 110_000 });
  });

  it("eine Teilleistung über mehr, als die Schlussrechnung zu ihrem Satz berechnet, bleibt bei ihrer Kostenstelle", async () => {
    await mitFirma({ kontenrahmen: "SKR03", versteuerung: "soll" });
    const teil = await abschlag("teilleistung", [{ ...ANGEZAHLT, kost1: "PV" }]);
    await schlussrechnung(
      [teil],
      [
        { ...PV, netto: 20_000 },
        { ...PV, netto: 90_000, satz: 700 },
      ],
    );
    expect(await erloese()).toEqual({ PV: 110_000 });
  });

  it("eine berichtigte Teilleistung geht dort ab, wo nach der Berichtigung ihr Erlös steht", async () => {
    await mitFirma({ kontenrahmen: "SKR04", versteuerung: "soll" });
    const teil = await abschlag("teilleistung", [{ ...ANGEZAHLT, kost1: "PV" }, LEHRE]);
    await beleg([{ ...PV, netto: -5_000 }], "2026-09-02", teil);
    const schluss = await schlussrechnung([teil]);
    expect(await erloese()).toEqual({ PV: 100_000, LEHRE: 10_000 });
    await u.invoices.cancelInvoice(actor, schluss, "2026-10-12");
    expect(await erloese()).toEqual({ PV: 25_000, LEHRE: 10_000 });
  });

  describe("Buchungen älterer Versionen", () => {
    it("eine anteilig verteilte Teilleistung: Korrektur und Storno folgen der Buchung", async () => {
      await mitFirma({ kontenrahmen: "SKR03", versteuerung: "soll" });
      const teil = await abschlag("teilleistung", [{ ...ANGEZAHLT, kost1: "PV" }]);
      const schluss = await schlussrechnung([teil]);
      await frueherGebucht(schluss, { PV: 72_727, LEHRE: 7_273 });
      expect(await erloese(await korrektur(schluss))).toEqual({ LEHRE: -7_273, PV: -2_727 });
      expect(await erloese()).toEqual({ PV: 100_000 });
      await u.invoices.cancelInvoice(actor, schluss, "2026-10-12");
      expect(await erloese()).toEqual({ PV: 30_000 });
    });

    it("Bilanzierung: Der Plan der Anzahlung und die Korrektur folgen ihr auch nach einem Austausch der Schlussrechnung", async () => {
      await mitFirma({ kontenrahmen: "SKR03", versteuerung: "soll" }, "gmbh");
      const [anzahlung, teil] = [await abschlag("anzahlung", [ANGEZAHLT]), await abschlag("teilleistung", [{ ...ANGEZAHLT, kost1: "PV" }])];
      const erste = await schlussrechnung([anzahlung, teil]);
      // Je Abschlag 272,73 € bei PV und 27,27 € bei LEHRE
      await frueherGebucht(erste, { PV: 45_454, LEHRE: 4_546 });
      const { loadAdvanceVatPlan } = await import("../rechnungen/advance-vat-plan.ts");
      const plan = await loadAdvanceVatPlan({ id: anzahlung });
      const imPlan = (kost1: string) => plan.balanceChanges.flatMap(({ lines }) => lines).filter((l) => l.kost1 === kost1);
      expect([imPlan("PV"), imPlan("LEHRE")]).toMatchObject([[{ credit: 27_273 }], [{ credit: 2_727 }]]);
      await u.invoices.cancelInvoice(actor, erste, "2026-09-09");
      const ersatz = await schlussrechnung([anzahlung, teil]);
      expect(await erloese(ersatz)).toEqual({});
      expect(await erloese(await korrektur(ersatz))).toEqual({ LEHRE: -7_273, PV: -2_727 });
    });

    it("eine Korrektur mit Gesamtrabatt, vor dem Rabatt gebucht: Das Storno folgt der Buchung", async () => {
      await mitFirma({ kontenrahmen: "SKR03", versteuerung: "soll" });
      const discount = { kind: "prozent", value: 1_000 } as const;
      const schluss = await schlussrechnung([await abschlag("anzahlung", [ANGEZAHLT])], undefined, { discount });
      const k = await beleg([minus(LEHRE), { netto: 9_999, satz: 1900 }], "2026-09-10", schluss, { discount });
      // 10 % auf −0,01 € sind 0,00 €: Früher trug deshalb keine der beiden Seiten einen Rabatt
      await frueherGebucht(k, { LEHRE: -10_000, ohne: 9_999 });
      await u.invoices.cancelInvoice(actor, schluss, "2026-10-12");
      expect(await erloese()).toEqual({ ohne: 30_000 });
    });

    it("eine ungeteilte Korrektur: Die nächste und das Storno folgen der Buchung", async () => {
      await mitFirma({ kontenrahmen: "SKR04", versteuerung: "soll" });
      const schluss = await schlussrechnung([await abschlag("anzahlung", [ANGEZAHLT])]);
      await frueherGebucht(await korrektur(schluss, [{ ...LEHRE, netto: -5_000 }]), { LEHRE: -5_000 });
      expect(await erloese(await korrektur(schluss, [{ ...LEHRE, netto: -5_000 }]))).toEqual({ LEHRE: -2_273, ohne: -2_727 });
      expect(await erloese()).toEqual({ PV: 72_727, ohne: 27_273 });
      await u.invoices.cancelInvoice(actor, schluss, "2026-10-12");
      expect(await erloese()).toEqual({ ohne: 30_000 });
    });
  });
});
