import { describe, expect, it, vi } from "vitest";

vi.mock("../../db/index.ts", () => ({ db: {}, schema: {} }));
const { blockerFor } = await import("./legacy-open-gruende.ts");

describe("Gründe gegen die Übernahme", () => {
  const voucher = (tax: number) =>
    ({
      number: "B-1",
      contactName: "Finanzamt",
      categories: [],
      tax,
      direction: "ausgabe",
      source: "sevdesk",
      currency: "EUR",
      date: "2025-01-01",
      type: "x",
      taxes: [],
      gross: 100,
      raw: {},
    }) as never;
  const input = (accountKinds: (string | null)[]) =>
    ({
      state: { open: 100, issue: null },
      cutoff: "2025-12-31",
      hasPdf: true,
      fileState: null,
      accountKinds,
      rechtsform: "einzelunternehmen",
      effectiveGross: 100,
      accountingTypeUnclear: false,
      asset: false,
      nonDeductible: null,
      positionsProblem: null,
      gewinnermittlung: "euer",
    }) as never;

  it("nennt die Option mit ihrem Namen aus „Buchen als“ (#3029)", () => {
    expect(blockerFor(voucher(1900), input(["umsatzsteuer"]))).toBe(
      "Umsatzsteuer an das Finanzamt – kein Beleg in Haben; die Zahlung im Bankabgleich als „Umsatzsteuer-Voranmeldung (Zahlung oder Erstattung)“ zuordnen, aus Jahreserklärung oder Bescheid als „Steuerzahlung“",
    );
  });

  it("nennt bei Umsatzsteuer und Säumniszuschlag (SKR03 2103, SKR04 7303) im selben Beleg auch die Umsatzsteuer", () => {
    expect(blockerFor(voucher(0), input(["umsatzsteuer", null]))).toBe(
      "teils Privates, Gesellschafter, Darlehen, Geldtransit, Umsatzsteuer an das Finanzamt oder Steuern vom Einkommen – in sevDesk prüfen, nur den betrieblichen Teil von Hand erfassen und den Rest der Zahlung im Bankabgleich zuordnen",
    );
  });

  it("sperrt ganz nicht abzugsfähige Bewirtung bei EÜR, nicht bei Bilanz", () => {
    const beleg = { ...(voucher(0) as object), type: "purchaseinvoice" } as never;
    const stand = (gewinnermittlung: string, nonDeductible = "ganz") => ({ ...(input([null]) as object), nonDeductible, gewinnermittlung }) as never;
    expect(blockerFor(beleg, stand("euer"))).toMatch(/^Ganz nicht abzugsfähige Bewirtung/);
    expect(blockerFor(beleg, stand("euer", "unklar"))).toMatch(/^Bewirtung unklar/);
    expect(blockerFor(beleg, stand("euer", "anteil"))).toMatch(/^Mehr als 30 % der Bewirtung/);
    expect(blockerFor(beleg, stand("bilanz"))).toBeNull();
    expect(blockerFor(beleg, stand("bilanz", "unklar"))).toBeNull();
    // Nach dem Stichtag gehört der Beleg ohnehin in die Bücher von Haben; dieser Weg geht vor
    expect(blockerFor({ ...(beleg as object), date: "2026-01-05" } as never, stand("euer"))).toMatch(/^nach dem Stichtag ausgestellt/);
  });

  it("sperrt ein Anlagegut bei EÜR, nicht bei Bilanz (#3629)", () => {
    const beleg = { ...(voucher(0) as object), type: "purchaseinvoice" } as never;
    const stand = (gewinnermittlung: string) => ({ ...(input([null]) as object), asset: true, gewinnermittlung }) as never;
    expect(blockerFor(beleg, stand("euer"))).toMatch(
      /^Anlagegut – .*nur die Abschreibung.*nicht als Beleg erfassen, bewegliche Güter unter Anlagen übernehmen/,
    );
    expect(blockerFor(beleg, stand("bilanz"))).toBeNull();
    // Die Gutschrift eines Lieferanten mindert die Anschaffungskosten, nicht die Ausgaben
    expect(
      blockerFor({ ...(beleg as object), type: "purchasecreditnote" } as never, { ...(stand("euer") as object), effectiveGross: -119_00 } as never),
    ).toMatch(/^Gutschrift zu einem Anlagegut – /);
    // Nach dem Stichtag angeschafft gehört es als Beleg mit der Kategorie Anlagegut in die Bücher von Haben
    expect(blockerFor({ ...(beleg as object), date: "2026-01-05" } as never, stand("euer"))).toMatch(/^nach dem Stichtag ausgestellt/);
  });

  it("sperrt Kategorien, die nicht zu den Beträgen passen, bei EÜR, nicht bei Bilanz (#3629)", () => {
    const beleg = { ...(voucher(0) as object), type: "purchaseinvoice" } as never;
    const stand = (gewinnermittlung: string, positionsProblem = "amounts") => ({ ...(input([null]) as object), positionsProblem, gewinnermittlung }) as never;
    expect(blockerFor(beleg, stand("euer"))).toBe(
      "Kategorien der Positionen passen nicht zu Netto und Steuersatz des Belegs – in sevDesk prüfen und von Hand erfassen",
    );
    expect(blockerFor(beleg, stand("euer", "unsplit"))).toMatch(/^Mehrere Kategorien ohne Betrag je Kategorie/);
    expect(blockerFor(beleg, stand("bilanz"))).toBeNull();
    expect(blockerFor(beleg, stand("bilanz", "unsplit"))).toBeNull();
  });

  it("nennt Einkommensteuer auch neben einer Kategorie ohne Betrag, wie bei der Kontoart (#4232)", () => {
    const kategorie = (name: string, net: number) => ({ categoryId: name, name, rate: 0, net, tax: 0 });
    const beleg = {
      ...(voucher(0) as object),
      source: "lexoffice",
      categories: [kategorie("Einkommensteuer", 100), kategorie("Privatentnahme", 0)],
    } as never;
    expect(blockerFor(beleg, input(["privat"]))).toBe(
      "Einkommensteuer – privat, kein offener Posten; die Zahlung im Bankabgleich als „Steuerzahlung“ zuordnen",
    );
  });
});
