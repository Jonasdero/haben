import { describe, expect, it } from "vitest";
import { euerAusZeilen } from "./journal-euer.ts";
import { kennzahlenAusJournal, kennzahlenDerZeile } from "./journal-kennzahlen.ts";
import { ACCOUNTS, documentPosting } from "./posting.ts";

describe.each([
  { rahmen: "SKR03", vorsteuer: "1578", ust: "1785" },
  { rahmen: "SKR04", vorsteuer: "1408", ust: "3835" },
] as const)("§ 13b auf den DATEV-Konten ohne Satz ($rahmen)", ({ rahmen, vorsteuer, ust }) => {
  const konten = ACCOUNTS[rahmen];
  const betraege = { net: 20_000, gross: 20_000, tax: 1_400, taxes: [{ rate: 700, base: 20_000, tax: 1_400 }] };

  describe.each(["eu", "drittland"] as const)("%s", (herkunft) => {
    it.each([0, 25])("7 %% Steuer, %i %% privat", (privat) => {
      const haben = documentPosting(betraege, "fremdleistung", rahmen, "einzelunternehmen", "bank", true, undefined, privat, herkunft);
      const umsetzen = new Map<string, string>([
        [konten.ustRc, ust],
        [konten.vorsteuerRc, vorsteuer],
      ]);
      const datev = haben.map((zeile) => ({ ...zeile, account: umsetzen.get(zeile.account) ?? zeile.account }));
      const betrieblicheVorsteuer = privat === 0 ? 1_400 : 1_050;
      const erwartet = herkunft === "eu" ? { kz46: 20_000, kz47: 1_400 } : { kz84: 20_000, kz85: 1_400 };
      for (const art of ["soll", "ist"] as const) {
        const kennzahlen = kennzahlenAusJournal(rahmen, art, [datev]);
        expect(kennzahlen).toMatchObject({ ...erwartet, kz67: betrieblicheVorsteuer });
        expect(kennzahlen).toEqual(kennzahlenAusJournal(rahmen, art, [haben]));
      }
      const euer = euerAusZeilen(rahmen, datev).zeilen;
      expect(euer.vereinnahmteUst ?? 0).toBe(1_400 - betrieblicheVorsteuer);
      expect(euer).toEqual(euerAusZeilen(rahmen, haben).zeilen);
    });
  });

  it("übernimmt die Basis der Steuerzeile auch ohne Steuerschlüssel", () => {
    expect(kennzahlenDerZeile(rahmen, { account: ust, taxCode: null, debit: 0, credit: 1_400, basis: 20_000 })).toEqual([
      { feld: "kz47", betrag: 1_400 },
      { feld: "kz46", betrag: 20_000 },
    ]);
  });
});
