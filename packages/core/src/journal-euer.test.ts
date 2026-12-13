import { describe, expect, it } from "vitest";
import { ASSET_ACCOUNTS } from "./afa.ts";
import { DARLEHEN_ZWECKE, darlehenPosting, type Darlehen } from "./darlehen.ts";
import { kategoriePosting } from "./direkt-kategorie.ts";
import { computeEuer, type EuerDepreciation, type EuerPayment, type EuerResult, type EuerWithdrawals } from "./euer.ts";
import type { InvoiceTotals } from "./invoice.ts";
import { euerAusZeilen, euerZuordnung, leereEuerAusJournal, type EuerAusJournal, type EuerHerkunft } from "./journal-euer.ts";
import { kontenAnteilig } from "./journal-euer-zahlung.ts";
import { PAUSCHALE_KONTEN, type PauschaleArt } from "./pauschalen.ts";
import {
  ACCOUNTS,
  directPosting,
  documentPosting,
  documentWriteOffPosting,
  exchangeDifferencePosting,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_KEYS,
  invoicePosting,
  invoiceWriteOffPosting,
  type Kontenrahmen,
  type PostingLine,
} from "./posting.ts";
import { privateUsePosting } from "./private-use.ts";
import { STEUER_KONTEN, STEUER_POSTEN_KEYS, STEUERART_KEYS, steuerEuerWirkung, steuerKontierung, steuerzahlungPosting } from "./steuerzahlung.ts";

/*
 * EÜR-Zeilen aus dem Journal (#542, Schritt 5a): Für jede Buchungsart ergibt die Zuordnung der Journalzeilen dieselben
 * Zeilen wie computeEuer für denselben Vorgang, voll bezahlt. Die Buchungssätze kommen aus den Funktionen, mit denen
 * Haben bucht; SKR03 und SKR04.
 */

const KONTENRAHMEN: Kontenrahmen[] = ["SKR03", "SKR04"];
const JAHR = 2026;
const DATUM = "2026-05-15";

function totals(...taxes: { rate: 1900 | 700 | 0; base: number }[]): InvoiceTotals {
  const rows = taxes.map(({ rate, base }) => ({ rate, base, tax: Math.round((base * rate) / 10_000) }));
  const net = rows.reduce((s, r) => s + r.base, 0);
  const tax = rows.reduce((s, r) => s + r.tax, 0);
  return { net, tax, gross: net + tax, taxes: rows };
}

/** Die Zeilen der EÜR ungleich null, dazu die nachrichtlichen Beträge, wie euerAusZeilen sie liefert */
function ausEuer(result: EuerResult): EuerAusJournal {
  const zeilen = Object.fromEntries([...result.einnahmen, ...result.ausgaben].filter((l) => l.amount !== 0).map((l) => [l.key, l.amount]));
  return {
    zeilen,
    bewirtungNichtAbziehbar: result.bewirtungNichtAbziehbar,
    geschenkeNichtAbziehbar: result.geschenkeNichtAbziehbar,
    gewerbesteuerNichtAbziehbar: result.gewerbesteuerNichtAbziehbar,
  };
}

const erwartet = (payments: EuerPayment[], depreciation?: EuerDepreciation, withdrawals?: EuerWithdrawals) =>
  ausEuer(computeEuer(JAHR, payments, depreciation, withdrawals));
const ausJournal = (kr: Kontenrahmen, lines: PostingLine[], herkunft?: EuerHerkunft) => euerAusZeilen(kr, lines, herkunft);

describe.each(KONTENRAHMEN)("EÜR-Zeilen aus dem Journal wie computeEuer (%s)", (kr) => {
  describe("Ausgangsrechnungen, voll bezahlt", () => {
    it.each(["soll", "ist"] as const)("19 %, 7 % und 0 % (%s): Einnahmen netto je Art und vereinnahmte Umsatzsteuer", (versteuerung) => {
      const t = totals({ rate: 1900, base: 100_000 }, { rate: 700, base: 50_000 }, { rate: 0, base: 20_000 });
      expect(ausJournal(kr, invoicePosting(t, kr, versteuerung))).toEqual(erwartet([{ kind: "invoice", date: DATUM, paid: t.gross, totals: t }]));
    });

    it.each(["reverse_charge", "drittland", "steuerfrei", "ig_lieferung", "ausfuhr", "kleinunternehmer"] as const)("%s", (treatment) => {
      const t = totals({ rate: 0, base: 500_000 });
      expect(ausJournal(kr, invoicePosting(t, kr, "soll", treatment))).toEqual(
        erwartet([{ kind: "invoice", date: DATUM, paid: t.gross, totals: t, treatment }]),
      );
    });

    it("Gutschrift (negativ) mindert die Einnahmen", () => {
      const t = totals({ rate: 1900, base: -10_000 });
      expect(ausJournal(kr, invoicePosting(t, kr, "soll"))).toEqual(erwartet([{ kind: "invoice", date: DATUM, paid: t.gross, totals: t }]));
    });
  });

  describe("Belege, voll bezahlt", () => {
    // Die Privatentnahme bucht nur als Zeile einer Aufteilung und steht nie als Ausgabe in der EÜR (#1975)
    const KATEGORIEN = EXPENSE_CATEGORY_KEYS.filter((k) => k !== "anlage" && k !== "einfuhrumsatzsteuer" && k !== "privatentnahme");

    it.each(KATEGORIEN)("%s mit Vorsteuer", (category) => {
      const t = totals({ rate: 1900, base: 10_000 }, { rate: 700, base: 2_000 });
      expect(ausJournal(kr, documentPosting(t, category, kr, "einzelunternehmen", "bank"))).toEqual(
        erwartet([{ kind: "document", date: DATUM, paid: t.gross, totals: t, category }]),
      );
    });

    it.each(KATEGORIEN)("%s ohne Vorsteuerabzug (Kleinunternehmer)", (category) => {
      const t = totals({ rate: 1900, base: 10_000 });
      expect(ausJournal(kr, documentPosting(t, category, kr, "einzelunternehmen", "bank", false))).toEqual(
        erwartet([{ kind: "document", date: DATUM, paid: t.gross, totals: t, category, vorsteuerAbzug: false }]),
      );
    });

    it("Privatanteil: nur der betriebliche Teil ist Ausgabe und Vorsteuer", () => {
      const t = totals({ rate: 1900, base: 5_001 });
      expect(ausJournal(kr, documentPosting(t, "telefon", kr, "einzelunternehmen", "bank", true, undefined, 30))).toEqual(
        erwartet([{ kind: "document", date: DATUM, paid: t.gross, totals: t, category: "telefon", privateShare: 30 }]),
      );
    });

    it.each(["eu", "drittland", "ig_erwerb"] as const)(
      "§ 13b bzw. Erwerb (%s): netto Ausgabe, von der selbst geschuldeten Steuer zählt nur der private Teil (Zeile 17)",
      (rc) => {
        const t = { ...totals({ rate: 1900, base: 20_000 }), gross: 20_000 };
        const category = rc === "ig_erwerb" ? "wareneinkauf" : "software";
        // computeEuer bekommt Belege mit selbst geschuldeter Steuer ohne Steuer (reports.ts, documentTotalsById), die Steuer extra
        const ohneSteuer = { ...t, tax: 0, taxes: t.taxes.map((r) => ({ ...r, tax: 0 })) };
        const ergebnis = ausJournal(kr, documentPosting(t, category, kr, "einzelunternehmen", "bank", true, undefined, 25, rc));
        expect(ergebnis).toEqual(
          erwartet([{ kind: "document", date: DATUM, paid: ohneSteuer.gross, totals: ohneSteuer, category, privateShare: 25, selbstGeschuldet: [3_800] }]),
        );
        // 25 % von 38 €
        expect(ergebnis.zeilen.vereinnahmteUst).toBe(950);
      },
    );

    it("§ 13b ohne Vorsteuerabzug mit Privatanteil: der private Teil der Steuer zählt in Zeile 17, der betriebliche nicht", () => {
      const t = { ...totals({ rate: 1900, base: 20_000 }), gross: 20_000 };
      const ohneSteuer = { ...t, tax: 0, taxes: t.taxes.map((r) => ({ ...r, tax: 0 })) };
      const ergebnis = ausJournal(kr, documentPosting(t, "software", kr, "einzelunternehmen", "bank", false, undefined, 40, "eu"));
      expect(ergebnis).toEqual(
        erwartet([
          {
            kind: "document",
            date: DATUM,
            paid: ohneSteuer.gross,
            totals: ohneSteuer,
            category: "software",
            vorsteuerAbzug: false,
            privateShare: 40,
            selbstGeschuldet: [3_800],
          },
        ]),
      );
      expect(ergebnis.zeilen.vereinnahmteUst).toBe(1_520);
    });

    // TDD-Review #557: Seit #551 steht die nicht abziehbare Steuer nach § 13b als eigene Zeile (keineVSt) auf dem
    // Aufwandskonto; computeEuer zählt sie nicht als Ausgabe, sie geht mit der Voranmeldung ans Finanzamt
    it.each(["eu", "drittland"] as const)("§ 13b ohne Vorsteuerabzug (%s): Ausgabe netto, die selbst geschuldete Steuer wirkt nicht", (rc) => {
      const t = { ...totals({ rate: 1900, base: 20_000 }), gross: 20_000 };
      const ohneSteuer = { ...t, tax: 0, taxes: t.taxes.map((r) => ({ ...r, tax: 0 })) };
      expect(ausJournal(kr, documentPosting(t, "software", kr, "einzelunternehmen", "bank", false, undefined, 0, rc))).toEqual(
        erwartet([{ kind: "document", date: DATUM, paid: ohneSteuer.gross, totals: ohneSteuer, category: "software", vorsteuerAbzug: false }]),
      );
    });

    it("Einfuhrumsatzsteuer ist Vorsteuer", () => {
      const t = totals({ rate: 0, base: 1_900 });
      expect(ausJournal(kr, documentPosting(t, "einfuhrumsatzsteuer", kr, "einzelunternehmen", "bank"))).toEqual(
        erwartet([{ kind: "document", date: DATUM, paid: t.gross, totals: t, category: "einfuhrumsatzsteuer" }]),
      );
    });

    it("Anlagegut: nur die Vorsteuer, die Anschaffung wirkt über die AfA", () => {
      const t = totals({ rate: 1900, base: 150_000 });
      const lines = documentPosting(t, "anlage", kr, "einzelunternehmen", "bank", true, ASSET_ACCOUNTS[kr].anlage.edv);
      expect(ausJournal(kr, lines)).toEqual(erwartet([{ kind: "document", date: DATUM, paid: t.gross, totals: t, category: "anlage" }]));
    });

    it("Bewirtung: 70 % abziehbar, 30 % nachrichtlich", () => {
      const t = totals({ rate: 1900, base: 10_001 });
      expect(ausJournal(kr, documentPosting(t, "bewirtung", kr, "einzelunternehmen", "bank"))).toEqual(
        erwartet([{ kind: "document", date: DATUM, paid: t.gross, totals: t, category: "bewirtung" }]),
      );
    });
  });

  describe("Buchungen direkt über die Bank", () => {
    it.each([
      ["erloese", 1900, 11_900],
      ["erloese", 0, 5_000],
      ["software", 0, -11_900],
      ["telefon", 0, -2_000],
      ["nichtSteuerbar", 0, 1_250],
      ["nichtSteuerbar", 0, -420],
    ] as const)("Direktbuchung %s %i (%i)", (kategorie, steuersatz, amount) => {
      expect(ausJournal(kr, kategoriePosting({ kategorie, steuersatz }, amount, kr))).toEqual(
        erwartet([{ kind: "kategorie", date: DATUM, amount, kategorie, steuersatz }]),
      );
    });

    it("Konto der nicht steuerbaren Einnahme (#1131): Zeile 16, bei KU Zeile 12; SKR03-4970 bleibt Bankgebühr", () => {
      expect(euerZuordnung(kr, ACCOUNTS[kr].schadenersatz)).toBe("einnahmenSteuerfrei");
      expect(euerZuordnung(kr, ACCOUNTS[kr].schadenersatz, "sonst", true)).toBe("einnahmenKleinunternehmer");
      if (kr === "SKR03") expect(euerZuordnung(kr, "4970")).toBe("ausgabe:geldverkehr");
    });

    it("Konto für Karten-Cashback (#2374): nur mit Herkunft kartenCashback in Zeile 16/12; SKR03-4830 bleibt AfA", () => {
      expect(euerZuordnung(kr, ACCOUNTS[kr].kartenCashback, "kartenCashback", false)).toBe("einnahmenSteuerfrei");
      expect(euerZuordnung(kr, ACCOUNTS[kr].kartenCashback, "kartenCashback", true)).toBe("einnahmenKleinunternehmer");
      expect(euerZuordnung(kr, ACCOUNTS[kr].kartenCashback, "sonst", false)).toBeNull();
      expect(euerZuordnung(kr, ACCOUNTS[kr].kartenCashback, "sonst", true)).toBeNull();
      if (kr === "SKR03") expect(euerZuordnung(kr, "4830")).toBe("afa");
    });

    it.each([
      ["gebuehren", -1_234],
      ["mahnerloes", 500],
      // An Lieferanten gezahlt (#610): Aufwand ohne Vorsteuer, eine Erstattung mindert ihn
      ["mahngebuehrGezahlt", -300],
      ["mahngebuehrGezahlt", 300],
      ["verzugszinsGezahlt", -1_875],
      ["verzugszinsGezahlt", 1_875],
      ["zinsertrag", 321],
      ["ustVorauszahlung", -123_456],
      ["ustVorauszahlung", 50_000],
      ["sondervorauszahlung", -10_000],
    ] as const)("%s (%i)", (kind, amount) => {
      expect(ausJournal(kr, directPosting(kind, amount, kr, "einzelunternehmen"))).toEqual(erwartet([{ kind, date: DATUM, amount }]));
    });

    it.each(["lohn", "lohnsteuer", "sozialversicherung"] as const)("Zahlung aus der Lohnabrechnung (%s) ist Personal", (kind) => {
      expect(ausJournal(kr, directPosting(kind, -100_000, kr, "einzelunternehmen"))).toEqual(erwartet([{ kind: "lohn", date: DATUM, amount: -100_000 }]));
    });

    // TDD-Review #557: computeEuer kennt Skonto und Forderungsausfall nicht, es zählt nur, was gezahlt wird
    it("Ausbuchungen (Skonto gewährt, Forderungsausfall, Skonto erhalten) wirken nicht", () => {
      const t = totals({ rate: 1900, base: 100_000 });
      expect(ausJournal(kr, invoiceWriteOffPosting("skonto", t, 2_380, kr, "soll"))).toEqual(erwartet([]));
      expect(ausJournal(kr, invoiceWriteOffPosting("forderungsausfall", t, 2_380, kr, "ist"))).toEqual(erwartet([]));
      expect(ausJournal(kr, documentWriteOffPosting(t, -238, kr, true))).toEqual(erwartet([]));
    });

    it("Kursdifferenz: Aufwand und Ertrag", () => {
      const t = totals({ rate: 0, base: 100_000 });
      const verlust = exchangeDifferencePosting({ kind: "invoice", totals: t, versteuerung: "soll", treatment: "ausfuhr" }, 1_234, kr);
      expect(ausJournal(kr, verlust)).toEqual(erwartet([{ kind: "kursdifferenz", date: DATUM, amount: -1_234 }]));
      const gewinn = exchangeDifferencePosting({ kind: "invoice", totals: t, versteuerung: "soll", treatment: "ausfuhr" }, -567, kr);
      expect(ausJournal(kr, gewinn)).toEqual(erwartet([{ kind: "kursdifferenz", date: DATUM, amount: 567 }]));
    });
  });

  describe("Steuerzahlungen, je Steuerart und Teil (Einzelunternehmen)", () => {
    for (const art of STEUERART_KEYS) {
      for (const posten of STEUER_POSTEN_KEYS) {
        for (const amount of [-10_000, 10_000]) {
          const kontierung = steuerKontierung({ art, jahr: 2025, posten }, amount, DATUM, kr, "einzelunternehmen");
          if (!kontierung.ok) continue;
          it(`${art} · ${posten} (${amount})`, () => {
            const lines = steuerzahlungPosting(kontierung, amount, 0, kr);
            expect(ausJournal(kr, lines)).toEqual(erwartet([{ kind: "steuer", date: DATUM, amount, art, posten }]));
            // Gegenprobe: die Wirkung aus dem Konto stimmt mit steuerEuerWirkung überein
            const zuordnung = euerZuordnung(kr, kontierung.konto);
            const wirkung = steuerEuerWirkung(art, posten, amount);
            if (wirkung === "privat") expect(zuordnung).toBeNull();
            if (wirkung === "umsatzsteuer") expect(zuordnung).toBe("ustZahlung");
            if (wirkung === "nichtAbziehbar") expect(zuordnung).toBe("nichtAbziehbar");
          });
        }
      }
    }
  });

  describe("Darlehen", () => {
    for (const zweck of Object.keys(DARLEHEN_ZWECKE) as (keyof typeof DARLEHEN_ZWECKE)[]) {
      const darlehen: Darlehen = { geber: "bank", laufzeit: "bis1", zweck };
      it(`Zinsen (${zweck}), Auszahlung und Tilgung`, () => {
        for (const teil of ["auszahlung", "tilgung", "zins"] as const) {
          const amount = teil === "auszahlung" ? 1_000_000 : -10_000;
          expect(ausJournal(kr, darlehenPosting(darlehen, teil, amount, kr)), teil).toEqual(erwartet([{ kind: "darlehen", date: DATUM, amount, zweck, teil }]));
        }
      });
    }
  });

  describe("Ohne Zahlung: Pauschalen, Privatnutzung, AfA", () => {
    // Die Jahrespauschale für das Arbeitszimmer bucht mit eigener Herkunft; mit `pauschale` wäre eine Buchung auf
    // 4288 die Tagespauschale (kontenaenderungen.ts), deshalb steht sie unten als eigener Fall.
    const mitHerkunftPauschale = (Object.keys(PAUSCHALE_KONTEN) as PauschaleArt[]).filter((art) => art !== "arbeitszimmer");
    it.each(mitHerkunftPauschale)("Pauschale %s (Herkunft Pauschale)", (art) => {
      const lines: PostingLine[] = [
        { account: PAUSCHALE_KONTEN[art][kr].konto, debit: 4_560, credit: 0, taxCode: null },
        { account: ACCOUNTS[kr].privateinlagen, debit: 0, credit: 4_560, taxCode: null },
      ];
      expect(ausJournal(kr, lines, "pauschale")).toEqual(erwartet([{ kind: "pauschale", date: DATUM, amount: 4_560, art }]));
    });

    it("Jahrespauschale Arbeitszimmer (eigene Herkunft, #2391)", () => {
      // Dieselbe Zeile wie oben, aber eine andere Herkunft: Nur sie macht aus 4288/6348 das Arbeitszimmer. Ohne die
      // eigene Herkunft böge kontenaenderungen.ts die Buchung auf 4287 um, und sie landete in der Tagespauschale.
      const lines: PostingLine[] = [
        { account: PAUSCHALE_KONTEN.arbeitszimmer[kr].konto, debit: 126_000, credit: 0, taxCode: null },
        { account: ACCOUNTS[kr].privateinlagen, debit: 0, credit: 126_000, taxCode: null },
      ];
      // Sie läuft über die Kategorie ihres Kontos (ausgabe:arbeitszimmer), nicht über den pauschale-Zweig: Die
      // Herkunft pauschaleArbeitszimmer ist keine Tagespauschale, und 4288 trägt seit #2391 die Kategorie selbst.
      // Die Zeile rechnet deshalb wie eine Ausgabe auf dieses Konto, und landet in E6003101.
      expect(ausJournal(kr, lines, "pauschaleArbeitszimmer").zeilen).toEqual({ "ausgabe:arbeitszimmer": 126_000 });
    });

    it("Homeoffice-Pauschale auf dem früheren Konto des Arbeitszimmers zählt weiter als Tagespauschale (#2015)", () => {
      // Bis #2015 buchte Haben die Tagespauschale auf SKR03 4288 bzw. SKR04 6348; diese Buchungen bleiben festgeschrieben
      const frueher = { SKR03: "4288", SKR04: "6348" }[kr];
      const lines: PostingLine[] = [
        { account: frueher, debit: 6_000, credit: 0, taxCode: null },
        { account: ACCOUNTS[kr].privateinlagen, debit: 0, credit: 6_000, taxCode: null },
      ];
      expect(ausJournal(kr, lines, "pauschale")).toEqual(erwartet([{ kind: "pauschale", date: DATUM, amount: 6_000, art: "homeoffice" }]));
      // Seit #2391 ist 4288/6348 das Konto des häuslichen Arbeitszimmers: Eine Buchung dort ohne Pauschale gehört
      // jetzt in E6003101 (ausgabe:arbeitszimmer) statt ins Nichts. Bis dahin lieferte die Zuordnung null, und der
      // Betrag fehlte in der EÜR ganz — das war der Anlass für die Kategorie.
      expect(euerZuordnung(kr, frueher)).toBe("ausgabe:arbeitszimmer");
    });

    it("Privatnutzung eines Firmenwagens mit Umsatzsteuer (Herkunft Anlage)", () => {
      const lines = privateUsePosting({ withdrawal: 50_000, vatBase: 40_000, vat: 7_600 }, kr);
      expect(ausJournal(kr, lines, "asset")).toEqual(erwartet([], undefined, { privateKfz: 50_000, anlagenabgang: 0, ustEntnahmen: 7_600 }));
    });

    it("AfA, GWG, Sammelposten und Restbuchwert", () => {
      const a = ASSET_ACCOUNTS[kr];
      const lines: PostingLine[] = [
        { account: a.afa, debit: 30_000, credit: 0, taxCode: null },
        { account: a.afaKfz, debit: 20_000, credit: 0, taxCode: null },
        { account: a.afaGwg, debit: 700, credit: 0, taxCode: null },
        { account: a.afaSammelposten, debit: 400, credit: 0, taxCode: null },
        { account: a.restbuchwert, debit: 1_000, credit: 0, taxCode: null },
        { account: a.anlage.edv, debit: 0, credit: 52_100, taxCode: null },
      ];
      expect(ausJournal(kr, lines, "asset")).toEqual(erwartet([], { afa: 50_000, gwg: 700, sammelposten: 400, restbuchwert: 1_000 }));
    });
  });

  it("Konten ohne Wirkung: Bank, Kasse, Forderungen, Verbindlichkeiten, Privat, § 13b, Erwerb, nicht fällige Steuer bleibt", () => {
    const a = ACCOUNTS[kr];
    for (const account of [a.bank, a.kasse, a.forderungen, a.verbindlichkeiten, a.privatentnahmen, a.privateinlagen, a.ustRc, a.vorsteuerRc])
      expect(euerZuordnung(kr, account), account).toBeNull();
    for (const account of [...Object.values(a.ustIge), ...Object.values(a.vorsteuerIge)]) expect(euerZuordnung(kr, account), account).toBeNull();
  });
});

// #1934: Die selbst geschuldete Steuer einer Bauleistung im Inland wirkt in der EÜR wie bei der Drittland-Leistung (SELBST_GESCHULDET);
// ohne RC13bInland stünde sie bei einem Kleinunternehmer doppelt als Ausgabe
describe.each(["SKR03", "SKR04"] as const)("EÜR: § 13b Bauleistung im Inland (%s)", (kr) => {
  it.each([
    [true, 0],
    [false, 0],
    [true, 40],
    [false, 40],
  ] as const)("wirkt wie die Drittland-Leistung (Vorsteuerabzug %s, privat %i %%)", (abzug, privat) => {
    const t = { net: 50_000, tax: 9_500, gross: 50_000, taxes: [{ rate: 1900, base: 50_000, tax: 9_500 }] };
    const bau = documentPosting(t, "fremdleistung", kr, "einzelunternehmen", "bank", abzug, undefined, privat, "bau");
    const drittland = documentPosting(t, "fremdleistung", kr, "einzelunternehmen", "bank", abzug, undefined, privat, "drittland");
    expect(euerAusZeilen(kr, bau)).toEqual(euerAusZeilen(kr, drittland));
  });
});

describe.each(KONTENRAHMEN)("Konten der Beträge für den Kontennachweis der BWA (%s, #1635)", (kr) => {
  const a = ACCOUNTS[kr];
  const rechnung = invoicePosting(totals({ rate: 1900, base: 100_000 }, { rate: 700, base: 20_000 }), kr, "soll");
  const bewirtung = documentPosting(totals({ rate: 1900, base: 10_000 }), "bewirtung", kr, "einzelunternehmen", "bank");

  const gewerbesteuer = [
    { account: STEUER_KONTEN[kr].gewst, debit: 40_000, credit: 0, taxCode: null },
    { account: a.bank, debit: 0, credit: 40_000, taxCode: null },
  ];

  it("je Konto der Buchungszeile, zusammen genau die Zeilen der EÜR und die nicht abziehbaren Teile", () => {
    const summe = euerAusZeilen(kr, [...rechnung, ...bewirtung, ...gewerbesteuer], "sonst", leereEuerAusJournal(true));
    const je = (key: string) => summe.konten!.filter((k) => k.zeile === key).map((k) => [k.konto, k.betrag]);
    expect(je("einnahmenSteuerpflichtig")).toEqual([
      [a.erloese[1900], 100_000],
      [a.erloese[700], 20_000],
    ]);
    expect(je("vereinnahmteUst")).toEqual([
      [a.ust[1900], 19_000],
      [a.ust[700], 1_400],
    ]);
    expect(je("ausgabe:bewirtung")).toEqual([[EXPENSE_CATEGORIES.bewirtung[kr], 7_000]]);
    expect(je("bewirtungNichtAbziehbar")).toEqual([[EXPENSE_CATEGORIES.bewirtung[kr], 3_000]]);
    expect(je("gewerbesteuerNichtAbziehbar")).toEqual([[STEUER_KONTEN[kr].gewst, 40_000]]);
    expect(je("vorsteuer")).toEqual([[a.vorsteuer[1900], 1_900]]);
    const gesammelt: Record<string, number> = {};
    for (const k of summe.konten!) gesammelt[k.zeile] = (gesammelt[k.zeile] ?? 0) + k.betrag;
    expect(gesammelt).toEqual({
      ...summe.zeilen,
      bewirtungNichtAbziehbar: summe.bewirtungNichtAbziehbar,
      gewerbesteuerNichtAbziehbar: summe.gewerbesteuerNichtAbziehbar,
    });
    expect(summe.konten!.every((k) => k.kontenrahmen === kr)).toBe(true);
  });

  it("Zahlung an das Finanzamt und Erstattung auf ihr Konto; ohne Anforderung keine Konten", () => {
    const zahlung = [
      { account: a.ustVorauszahlung, debit: 50_000, credit: 0, taxCode: null },
      { account: a.bank, debit: 0, credit: 50_000, taxCode: null },
    ];
    const erstattung = [
      { account: a.bank, debit: 12_000, credit: 0, taxCode: null },
      { account: a.ustVorauszahlung, debit: 0, credit: 12_000, taxCode: null },
    ];
    expect(euerAusZeilen(kr, [...zahlung, ...erstattung], "sonst", leereEuerAusJournal(true)).konten).toEqual([
      { zeile: "gezahlteUst", kontenrahmen: kr, konto: a.ustVorauszahlung, betrag: 50_000 },
      { zeile: "erstatteteUst", kontenrahmen: kr, konto: a.ustVorauszahlung, betrag: 12_000 },
    ]);
    expect(euerAusZeilen(kr, zahlung)).not.toHaveProperty("konten");
  });

  it("Beträge aus dem Nebenbuch anteilig auf die Konten der Zeilen, zusammen genau der Betrag; ohne Konto nichts", () => {
    const konten = kontenAnteilig(kr, [...rechnung, ...bewirtung], "sonst", {
      einnahmenSteuerpflichtig: 33_333,
      "ausgabe:edv": 500,
      bewirtungNichtAbziehbar: 1_234,
    });
    // 100.000 : 20.000 → 27.777,5 und 5.555,5 gerundet 27.778 und 5.556, der Cent zu viel vom größten Konto
    expect(konten.map((k) => [k.zeile, k.konto, k.betrag])).toEqual([
      ["einnahmenSteuerpflichtig", a.erloese[1900], 27_777],
      ["einnahmenSteuerpflichtig", a.erloese[700], 5_556],
      ["bewirtungNichtAbziehbar", EXPENSE_CATEGORIES.bewirtung[kr], 1_234],
    ]);
  });
});
