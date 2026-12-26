import { laufzeitVerhaeltnis, UNGEWOEHNLICHES_XML } from "@haben/core/laufzeit-vergleich";
import type { Transaction } from "lib-fints";
import { describe, expect, it } from "vitest";
import { type Auszug, type CamtBericht, camtAuszuege, camtBerichte } from "./camt-berichte.ts";

/* Aufbau nach ISO 20022 camt.052.001.08: Document/BkToCstmrAcctRpt/Rpt mit Id, Acct, optional Bal (Saldo) und Ntry (Buchung) */
const saldo = (art: string, betrag: string, tag = "2026-10-31", richtung = "CRDT") =>
  `<Bal><Tp><CdOrPrtry><Cd>${art}</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">${betrag}</Amt><CdtDbtInd>${richtung}</CdtDbtInd><Dt><Dt>${tag}</Dt></Dt></Bal>`;
const BUCHUNG = `<Ntry><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-10-05</Dt></BookgDt><ValDt><Dt>2026-10-05</Dt></ValDt></Ntry>`;
/** So liest Haben BUCHUNG */
const GEBUCHT = { gebucht: true, nenntBuchungstag: true, nenntWertstellung: true };

function nachricht(...berichte: string[]): string {
  return `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.08"><BkToCstmrAcctRpt><GrpHdr><MsgId>M1</MsgId></GrpHdr>${berichte.join("")}</BkToCstmrAcctRpt></Document>`;
}

const bericht = (inhalt = "") => `<Rpt><Id>R1</Id><Acct><Id><IBAN>DE02120300000000202051</IBAN></Id></Acct>${inhalt}</Rpt>`;

const umsaetze = (buchung: string) => camtBerichte([nachricht(bericht(buchung))])?.[0]?.umsaetze;
const status = (sts: string) => umsaetze(BUCHUNG.replace("<Sts><Cd>BOOK</Cd></Sts>", sts));

describe("camtBerichte", () => {
  it("nennt je Bericht, ob ein Saldo da ist, und jeden Umsatz", () => {
    expect(camtBerichte([nachricht(bericht(saldo("OPBD", "0.00") + BUCHUNG), bericht(BUCHUNG + BUCHUNG)), nachricht(bericht())])).toEqual([
      { saldo: true, nenntAnfangssaldo: true, umsaetze: [GEBUCHT] },
      { saldo: false, nenntAnfangssaldo: false, umsaetze: [GEBUCHT, GEBUCHT] },
      { saldo: false, nenntAnfangssaldo: false, umsaetze: [] },
    ]);
  });

  it("liest auch mit Namensraum-Präfix und XML-Kopf", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><n:Document xmlns:n="urn:x"><n:BkToCstmrAcctRpt><n:Rpt><n:Id>R1</n:Id></n:Rpt></n:BkToCstmrAcctRpt></n:Document>`;
    expect(camtBerichte([xml])).toEqual([{ saldo: false, nenntAnfangssaldo: false, umsaetze: [] }]);
  });

  it.each([
    ["ungültiges XML", "<Document><BkToCstmrAcctRpt><Rpt>"],
    ["kein XML", "kein XML"],
    // camt.053 (Tagesauszug) heißt BkToCstmrStmt/Stmt
    ["ein camt.053", `<Document><BkToCstmrStmt><Stmt><Id>S1</Id>${BUCHUNG}</Stmt></BkToCstmrStmt></Document>`],
    ["ein leeres Dokument", "<Document/>"],
    ["ein Dokument ohne Inhalt", "<Document><BkToCstmrAcctRpt/></Document>"],
    // fast-xml-parser lehnt __proto__ als Elementnamen ab und begrenzt die Tiefe
    ["__proto__ als Elementname", nachricht(bericht("<__proto__>x</__proto__>"))],
    ["zu tiefe Verschachtelung", nachricht(bericht(`${"<a>".repeat(20_000)}${"</a>".repeat(20_000)}`))],
  ])("liest die Antwort nicht, wenn eine Nachricht %s ist", (_, xml) => {
    expect(camtBerichte([xml])).toBeUndefined();
    expect(camtBerichte([nachricht(bericht(BUCHUNG)), xml])).toBeUndefined();
  });

  it("liest von den Attributen nur die Währung", () => {
    const ohne = nachricht(bericht(saldo("OPBD", "0.00") + saldo("CLBD", "10.00") + BUCHUNG));
    const mit = ohne.replace(/<([A-Z]\w*)/g, '<$1 Nr="1" n:Art="x"');
    expect(mit).toContain('<Cd Nr="1" n:Art="x">BOOK</Cd>');
    expect(camtBerichte([mit])).toEqual(camtBerichte([ohne]));
    expect(camtBerichte([mit])).toMatchObject([{ endsaldo: { currency: "EUR", value: 10 }, umsaetze: [GEBUCHT] }]);
  });

  it.each(UNGEWOEHNLICHES_XML)("liest einen Bericht mit %s nicht viel langsamer und mit demselben Ergebnis", (_, ungewoehnlich, gewoehnlich) => {
    const lesen = (zusatz: string) => camtBerichte([nachricht(bericht(zusatz + BUCHUNG))]);
    expect(lesen(ungewoehnlich)).toEqual([{ saldo: false, nenntAnfangssaldo: false, umsaetze: [GEBUCHT] }]);
    expect(laufzeitVerhaeltnis(lesen, ungewoehnlich, gewoehnlich)).toBeLessThan(10);
  });

  it("löst keine Entities auf und findet den Umsatz daneben", () => {
    const dtd = `<!DOCTYPE Document [<!ENTITY a "&b;&b;&b;&b;&b;&b;&b;&b;"><!ENTITY b "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx">]>`;
    const mitEntity = (inhalt: string) => dtd + nachricht(bericht(inhalt).replace("<Id>R1</Id>", "<Id>&a;</Id>"));
    expect(camtBerichte([mitEntity("")])).toEqual([{ saldo: false, nenntAnfangssaldo: false, umsaetze: [] }]);
    expect(camtBerichte([mitEntity(BUCHUNG)])).toEqual([{ saldo: false, nenntAnfangssaldo: false, umsaetze: [GEBUCHT] }]);
    const betrag = mitEntity(BUCHUNG.replace("10.00", "&zehn;")).replace("<!ENTITY a", '<!ENTITY zehn "10.00"><!ENTITY a');
    expect(camtBerichte([betrag])).toEqual([{ saldo: false, nenntAnfangssaldo: false, umsaetze: [{ ...GEBUCHT, mangel: "Amt" }] }]);
  });

  it("prüft bei UTF-8 im XML-Kopf denselben Text, den lib-fints liest", () => {
    // Die Bytes kommen als Latin-1 an; A0 wäre dort ein Leerzeichen hinter DBIT, in UTF-8 ist es ungültig
    const xml = nachricht(bericht(BUCHUNG.replace("CRDT", "DBIT\u00A0")));
    const kopf = (zeichensatz: string) => `<?xml version="1.0" encoding="${zeichensatz}"?>${xml}`;
    expect(camtBerichte([kopf("ISO-8859-1")])).toEqual([{ saldo: false, nenntAnfangssaldo: false, umsaetze: [GEBUCHT] }]);
    expect(camtBerichte([kopf("UTF-8")])).toEqual([{ saldo: false, nenntAnfangssaldo: false, umsaetze: [{ ...GEBUCHT, mangel: "CdtDbtInd" }] }]);
  });

  it("hält PDNG, INFO und FUTR für nicht gebucht, BOOK und keinen Status für gebucht", () => {
    for (const sts of ["<Sts><Cd>BOOK</Cd></Sts>", "<Sts>BOOK</Sts>", "<Sts>BOOKED</Sts>", "<Sts><Prtry>Book</Prtry></Sts>", ""])
      expect(status(sts)).toEqual([GEBUCHT]);
    for (const sts of ["<Sts><Cd>PDNG</Cd></Sts>", "<Sts>PDNG</Sts>", "<Sts><Prtry>pdng</Prtry></Sts>"])
      expect(status(sts)).toEqual([{ ...GEBUCHT, gebucht: false, vorgemerkt: true }]);
    for (const sts of ["<Sts><Cd>INFO</Cd></Sts>", "<Sts><Cd>FUTR</Cd></Sts>"]) expect(status(sts)).toEqual([{ ...GEBUCHT, gebucht: false }]);
  });

  it.each(["<Sts><Cd>XXXX</Cd></Sts>", "<Sts><Prtry>offen</Prtry></Sts>", "<Sts/>", "<Sts>BOOK</Sts><Sts>PDNG</Sts>"])(
    "hält %s weder für gebucht noch für nicht gebucht",
    (sts) => {
      expect(status(sts)).toEqual([{ ...GEBUCHT, gebucht: undefined, mangel: "Sts" }]);
    },
  );

  it.each([
    ["BookgDt", "nenntBuchungstag"],
    ["ValDt", "nenntWertstellung"],
  ])("merkt, wenn lib-fints in %s keinen Tag findet und ihn ergänzt", (feld, tag) => {
    const mit = (inhalt: string) => umsaetze(saldo("CLBD", "10.00") + BUCHUNG.replace(new RegExp(`<${feld}>.*</${feld}>`), inhalt));
    for (const leer of ["", `<${feld}/>`, `<${feld}><Dt/></${feld}>`]) expect(mit(leer)).toMatchObject([{ [tag]: false }]);
    for (const da of [`<${feld}><DtTm>2026-10-05T08:00:00</DtTm></${feld}>`, `<${feld}>2026-10-05</${feld}>`]) expect(mit(da)).toMatchObject([{ [tag]: true }]);
  });

  it("lässt einen Bericht ohne Inhalt weg, wie lib-fints, und liest die übrigen Nachrichten", () => {
    expect(camtBerichte([nachricht("<Rpt/>"), nachricht(bericht(BUCHUNG))])).toEqual([{ saldo: false, nenntAnfangssaldo: false, umsaetze: [GEBUCHT] }]);
  });

  it("zählt ein einzelnes leeres Ntry neben einem Saldo nicht, wie lib-fints", () => {
    expect(umsaetze(`${saldo("CLBD", "10.00")}<Ntry/>`)).toEqual([]);
    expect(umsaetze(`${saldo("CLBD", "10.00")}<Ntry/>${BUCHUNG}`)).toMatchObject([{ gebucht: false }, GEBUCHT]);
  });

  describe("Endsaldo", () => {
    const endsaldo = (...salden: string[]) => camtBerichte([nachricht(bericht(salden.join("")))])?.[0]?.endsaldo;
    const TAG = new Date("2026-10-31T12:00:00");

    it.each([
      ["CLBD vor CLAV", [saldo("OPBD", "1.00"), saldo("CLBD", "2.00"), saldo("CLAV", "3.00")]],
      ["CLBD nach CLAV", [saldo("CLAV", "3.00"), saldo("CLBD", "2.00")]],
      ["CLBD vor ITBD", [saldo("CLBD", "2.00"), saldo("ITBD", "3.00")]],
      ["CLBD nach ITBD", [saldo("ITBD", "3.00"), saldo("CLBD", "2.00")]],
      ["ITBD ohne CLBD", [saldo("ITAV", "3.00"), saldo("ITBD", "2.00")]],
      ["das letzte von zwei CLBD", [saldo("CLBD", "3.00"), saldo("CLBD", "2.00")]],
    ])("nimmt den gebuchten Saldo: %s", (_, salden) => {
      expect(endsaldo(...salden)).toEqual({ date: TAG, currency: "EUR", value: 2 });
    });

    it.each(["OPBD", "OPAV", "PRCD", "CLAV", "ITAV", "FWAV", "XPCD"])("nimmt %s nie", (art) => {
      expect(endsaldo(saldo(art, "2.00"))).toBeUndefined();
    });

    it("liest einen Betrag ohne Ziffer vor dem Punkt", () => {
      expect(endsaldo(saldo("CLBD", ".50"))?.value).toBe(0.5);
    });

    it("liest Soll", () => {
      expect(endsaldo(saldo("CLBD", "2.00", "2026-10-31", "DBIT"))).toEqual({ date: TAG, currency: "EUR", value: -2 });
    });

    it.each([
      ["ohne Betrag", saldo("CLBD", "")],
      ["mit Komma im Betrag", saldo("CLBD", "2,00")],
      ["mit Rundungsrest", saldo("CLBD", "2.000000000017")],
      ["ohne Tag", saldo("CLBD", "2.00", "")],
      ["ohne Richtung", saldo("CLBD", "2.00", "2026-10-31", "")],
      ["mit einer Entity als Richtung", saldo("CLBD", "2.00", "2026-10-31", "&d;")],
      ["in Fremdwährung", saldo("CLBD", "2.00").replace("EUR", "USD")],
    ])("nimmt keinen Saldo %s", (_, bal) => {
      expect(endsaldo(bal)).toBeUndefined();
    });
  });
});

describe("camtAuszuege", () => {
  const tag = (n: number) => new Date(2026, 9, n);
  const balance = (value: number) => ({ date: tag(5), currency: "EUR", value });
  const umsatz = (ref: string) => ({ bankReference: ref, amount: 1, entryDate: tag(5), valueDate: tag(6) }) as Transaction;
  /** Auszug, wie lib-fints ihn liest: immer mit beiden Salden und beiden Tagen */
  const auszug = (...refs: string[]): Auszug => ({ number: "R1", openingBalance: balance(1), closingBalance: balance(2), transactions: refs.map(umsatz) });
  const gelesen = (auszuege: Auszug[], ...berichte: Partial<CamtBericht>[]) =>
    camtAuszuege(
      auszuege,
      berichte.map((b) => ({ saldo: true, nenntAnfangssaldo: false, umsaetze: [], ...b })),
    );

  it("nimmt nur gebuchte Salden, die die Bank nennt", () => {
    expect(
      gelesen(
        [auszug("A"), auszug("B"), auszug("C")],
        { endsaldo: balance(3), umsaetze: [GEBUCHT] },
        { nenntAnfangssaldo: true, umsaetze: [GEBUCHT] },
        { umsaetze: [GEBUCHT] },
      ),
    ).toEqual([
      { number: "R1", closingBalance: balance(3), transactions: [umsatz("A")] },
      { number: "R1", openingBalance: balance(1), transactions: [umsatz("B")] },
      { number: "R1", transactions: [umsatz("C")] },
    ]);
  });

  it("nimmt nicht gebuchte Umsätze heraus und lässt Berichte ohne Umsatz und ohne gebuchten Saldo weg", () => {
    const offen = { ...GEBUCHT, gebucht: false };
    expect(
      gelesen(
        [auszug("A", "B"), auszug("C"), auszug(), auszug("D")],
        { umsaetze: [offen, GEBUCHT] },
        { umsaetze: [offen] },
        { saldo: false },
        {
          endsaldo: balance(3),
          umsaetze: [offen],
        },
      ),
    ).toEqual([
      { number: "R1", transactions: [umsatz("B")] },
      { number: "R1", closingBalance: balance(3), transactions: [] },
    ]);
  });

  it("kennzeichnet Umsätze mit unbekanntem Status", () => {
    expect(gelesen([auszug("A")], { umsaetze: [{ ...GEBUCHT, gebucht: undefined }] })[0]!.transactions).toEqual([{ ...umsatz("A"), statusUnbekannt: true }]);
  });

  it("nimmt den Tag von heute heraus, den lib-fints ergänzt hat", () => {
    const tage = (nenntBuchungstag: boolean, nenntWertstellung: boolean) => {
      const [t] = gelesen([auszug("A")], { umsaetze: [{ ...GEBUCHT, nenntBuchungstag, nenntWertstellung }] })[0]!.transactions;
      return [t!.entryDate, t!.valueDate];
    };
    expect(tage(false, true)).toEqual([undefined, tag(6)]);
    expect(tage(false, false)).toEqual([undefined, undefined]);
    // Ohne Wertstellung nimmt lib-fints den Buchungstag, nicht heute
    expect(tage(true, false)).toEqual([tag(5), tag(6)]);
  });

  it("wirft, wenn lib-fints andere Berichte oder Umsätze gelesen hat als Haben", () => {
    expect(() => gelesen([auszug("A"), auszug("B")], { umsaetze: [GEBUCHT] })).toThrow("nicht jeden Umsatz");
    expect(() => gelesen([auszug()], { umsaetze: [GEBUCHT] })).toThrow("nicht jeden Umsatz");
  });
});
