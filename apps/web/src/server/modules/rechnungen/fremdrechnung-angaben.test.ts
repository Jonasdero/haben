import { describe, expect, it } from "vitest";
import { foreignInvoiceAngabenSchema, mitAngaben } from "./fremdrechnung-angaben.ts";
import type { ForeignInvoiceProposal } from "./fremdrechnung.ts";

/*
 * Angaben, die ein Fremdsystem über die REST-API mitschickt (#297): Ohne E-Rechnung füllen sie das Formular vor, mit
 * E-Rechnung gilt die Datei, und jede Abweichung steht als Hinweis da (#104).
 */

const leer: ForeignInvoiceProposal = {
  from: null,
  number: "",
  issueDate: "",
  dueDate: "",
  art: "rechnung",
  serviceFrom: null,
  serviceTo: null,
  taxTreatment: "regulaer",
  kost1Id: null,
  kost2Id: null,
  taxes: [],
  contactId: null,
  buyerName: null,
  buyerContact: null,
  warnings: ["Die Datei enthält keine E-Rechnung; die Angaben bitte von Hand eintragen."],
  cancels: null,
  korrigiert: null,
  vorStart: null,
  buyerOrderReference: "",
  sellerOrderReference: "",
  paymentReference: "",
  assetDisposal: false,
};

const aus = (over: Partial<ForeignInvoiceProposal>): ForeignInvoiceProposal => ({ ...leer, warnings: [], from: "zugferd", ...over });

const angaben = foreignInvoiceAngabenSchema.parse({
  number: "SHOP-1001",
  issueDate: "2026-09-25",
  dueDate: "2026-10-09",
  serviceFrom: "2026-08-01",
  serviceTo: "2026-08-31",
  contactId: "00000000-0000-4000-8000-000000000001",
  taxTreatment: "regulaer",
  taxes: [{ rate: 1900, net: 400_000, tax: 76_000 }],
});

describe("Angaben aus der REST-API zum Vorschlag", () => {
  it("füllt ohne E-Rechnung alle Felder vor und sagt, woher sie kommen", () => {
    expect(mitAngaben(leer, angaben)).toEqual({
      ...leer,
      number: "SHOP-1001",
      issueDate: "2026-09-25",
      dueDate: "2026-10-09",
      serviceFrom: "2026-08-01",
      serviceTo: "2026-08-31",
      contactId: "00000000-0000-4000-8000-000000000001",
      taxes: [{ rate: 1900, net: 400_000, tax: 76_000 }],
      warnings: ["Die Datei enthält keine E-Rechnung; die Angaben sind vorbelegt, bitte prüfen."],
    });
  });

  it("übernimmt Name und Anschrift des Kunden aus den Angaben, ohne eigenes Namensfeld", () => {
    const result = mitAngaben(leer, {
      buyerContact: { name: "Printshop Nord GmbH", strasse: "Hafenweg 3", plz: "20457", ort: "Hamburg", land: "DE" },
    });
    expect(result.buyerContact).toEqual({ name: "Printshop Nord GmbH", strasse: "Hafenweg 3", plz: "20457", ort: "Hamburg", land: "DE" });
    expect(result.buyerName).toBe("Printshop Nord GmbH");
  });

  it("übernimmt die Anschrift der Angaben auch, wenn eine E-Rechnung den Kunden nennt", () => {
    const xml = aus({ number: "2026-034", issueDate: "2026-09-25", dueDate: "2026-10-16", taxes: [{ rate: 1900, net: 400_000, tax: 76_000 }] });
    const result = mitAngaben(xml, {
      buyerContact: { name: "Printshop Nord GmbH", strasse: "Hafenweg 3", plz: "20457", ort: "Hamburg", land: "DE" },
    });
    expect(result.buyerContact).toMatchObject({ name: "Printshop Nord GmbH", strasse: "Hafenweg 3", plz: "20457", ort: "Hamburg", land: "DE" });
  });

  it("ohne Angaben oder mit leeren bleibt der Vorschlag, wie er ist", () => {
    expect(mitAngaben(leer, null)).toBe(leer);
    expect(mitAngaben(leer, {})).toEqual({ ...leer, warnings: ["Die Datei enthält keine E-Rechnung; die Angaben sind vorbelegt, bitte prüfen."] });
  });

  it("mit E-Rechnung gilt die Datei; jede Abweichung steht als Hinweis, gleiche Werte nicht", () => {
    const xml = aus({ number: "2026-034", issueDate: "2026-09-25", dueDate: "2026-10-16", taxes: [{ rate: 1900, net: 400_000, tax: 76_000 }] });
    const result = mitAngaben(xml, { ...angaben, serviceFrom: undefined, serviceTo: undefined, taxTreatment: "steuerfrei" });
    expect(result).toMatchObject({ number: "2026-034", dueDate: "2026-10-16", taxTreatment: "regulaer" });
    expect(result.warnings).toEqual([
      "Die REST-API nennt Nummer SHOP-1001, die E-Rechnung 2026-034; vorgeschlagen ist der Wert aus der E-Rechnung.",
      "Die REST-API nennt Fälligkeit 09.10.2026, die E-Rechnung 16.10.2026; vorgeschlagen ist der Wert aus der E-Rechnung.",
      "Die REST-API nennt Steuerbehandlung „Inland: Steuerfreie Leistung, z. B. Heilbehandlung oder Unterricht“, die E-Rechnung „Inland: Regulär (19 %, 7 % oder 0 %)“; vorgeschlagen ist der Wert aus der E-Rechnung.",
    ]);
  });

  it("mit E-Rechnung: Netto und Steuer je Satz werden verglichen, der Kunde aus den Angaben gilt, wenn die Datei keinen findet", () => {
    const xml = aus({ taxes: [{ rate: 1900, net: 400_000, tax: 76_001 }], number: "SHOP-1001", issueDate: "2026-09-25", dueDate: "2026-10-09" });
    const result = mitAngaben(xml, angaben);
    expect(result.contactId).toBe("00000000-0000-4000-8000-000000000001");
    expect(result.warnings).toEqual(["Die REST-API nennt andere Beträge je Steuersatz als die E-Rechnung; vorgeschlagen sind die Werte aus der E-Rechnung."]);
    const anderer = mitAngaben({ ...xml, contactId: "00000000-0000-4000-8000-000000000002" }, angaben);
    expect(anderer.contactId).toBe("00000000-0000-4000-8000-000000000002");
    expect(anderer.warnings).toContain("Die REST-API nennt einen anderen Kunden als den, der zur E-Rechnung passt; vorgeschlagen ist der zur E-Rechnung.");
  });

  it("mit E-Rechnung ohne Fälligkeit (BT-9) gilt die aus den Angaben statt der errechneten, ohne Hinweis", () => {
    const xml = aus({ number: "SHOP-1001", issueDate: "2026-09-25", dueDate: "2026-10-09", taxes: [{ rate: 1900, net: 400_000, tax: 76_000 }] });
    const result = mitAngaben(xml, { ...angaben, dueDate: "2026-10-25" }, { ohneFaelligkeit: true });
    expect(result.dueDate).toBe("2026-10-25");
    expect(result.warnings).toEqual([]);
  });

  it("mit E-Rechnung ohne Leistungszeitraum gilt der aus den Angaben; nennt die Datei einen anderen, steht das als Hinweis", () => {
    const xml = aus({ number: "SHOP-1001", issueDate: "2026-09-25", dueDate: "2026-10-09", taxes: [{ rate: 1900, net: 400_000, tax: 76_000 }] });
    const ohne = mitAngaben(xml, angaben);
    expect(ohne).toMatchObject({ serviceFrom: "2026-08-01", serviceTo: "2026-08-31" });
    expect(ohne.warnings).toEqual([]);
    const anders = mitAngaben({ ...xml, serviceFrom: "2026-09-01", serviceTo: "2026-09-25" }, angaben);
    expect(anders).toMatchObject({ serviceFrom: "2026-09-01", serviceTo: "2026-09-25" });
    expect(anders.warnings).toEqual([
      "Die REST-API nennt Leistungszeitraum 01.08.2026 bis 31.08.2026, die E-Rechnung 01.09.2026 bis 25.09.2026; vorgeschlagen ist der Wert aus der E-Rechnung.",
    ]);
  });

  it("ein erkanntes Storno nimmt keine Angaben an", () => {
    const storno = aus({
      cancels: { invoiceId: "x", documentType: null, number: "2026-034", issueDate: "2026-10-02", gross: 1, contactName: null, problem: null },
    });
    expect(mitAngaben(storno, angaben)).toBe(storno);
  });

  it("prüft die Angaben wie das Formular: Datum, Steuersatz, unbekannte Felder", () => {
    const result = foreignInvoiceAngabenSchema.safeParse({ issueDate: "25.09.2026", taxes: [{ rate: 1600, net: 1, tax: 0 }], foo: 1 });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.path.join("."))).toEqual(expect.arrayContaining(["issueDate", "taxes.0.rate", ""]));
  });
  it("mit E-Rechnung: ein abweichender Leistungszeitraum steht als Hinweis", () => {
    const xml = aus({
      number: "SHOP-1001",
      issueDate: "2026-09-25",
      dueDate: "2026-10-09",
      serviceFrom: "2026-09-01",
      serviceTo: "2026-09-30",
      taxes: [{ rate: 1900, net: 400_000, tax: 76_000 }],
    });
    // angaben nennt Leistung 01.08.–31.08.2026, die E-Rechnung September: anderer Voranmeldungszeitraum bei Soll
    const result = mitAngaben(xml, { ...angaben, contactId: undefined });
    expect(result.warnings).toEqual([expect.stringMatching(/Leistung/)]);
  });

  it("jeden Steuersatz einmal: doppelte Sätze lehnt das Schema ab und verdecken keine Abweichung", () => {
    const doppelt = [
      { rate: 1900, net: 400_000, tax: 76_000 },
      { rate: 1900, net: 400_000, tax: 76_000 },
    ] as const satisfies ForeignInvoiceProposal["taxes"];
    const xml = aus({
      number: "SHOP-1001",
      issueDate: "2026-09-25",
      dueDate: "2026-10-09",
      taxes: [
        { rate: 1900, net: 400_000, tax: 76_000 },
        { rate: 700, net: 10_000, tax: 700 },
      ],
    });
    const abweichung = mitAngaben(xml, { number: "SHOP-1001", taxes: doppelt }).warnings;
    expect(abweichung).toEqual(["Die REST-API nennt andere Beträge je Steuersatz als die E-Rechnung; vorgeschlagen sind die Werte aus der E-Rechnung."]);
    expect(foreignInvoiceAngabenSchema.safeParse({ taxes: doppelt }).success).toBe(false);
  });
  it("mit E-Rechnung: ein abweichendes Rechnungsdatum steht als Hinweis", () => {
    const xml = aus({ number: "SHOP-1001", issueDate: "2026-09-30", dueDate: "2026-10-09", taxes: [{ rate: 1900, net: 400_000, tax: 76_000 }] });
    const result = mitAngaben(xml, { number: "SHOP-1001", issueDate: "2026-09-25", dueDate: "2026-10-09" });
    expect(result.warnings).toEqual([
      "Die REST-API nennt Rechnungsdatum 25.09.2026, die E-Rechnung 30.09.2026; vorgeschlagen ist der Wert aus der E-Rechnung.",
    ]);
    expect(result.issueDate).toBe("2026-09-30");
    // Bei einer E-Rechnung vom Typ 389 heißt es wie im Formular (#3744)
    expect(mitAngaben({ ...xml, art: "gutschrift" }, { issueDate: "2026-09-25" }).warnings).toEqual([
      "Die REST-API nennt Gutschriftdatum 25.09.2026, die E-Rechnung 30.09.2026; vorgeschlagen ist der Wert aus der E-Rechnung.",
    ]);
  });
});

describe("Bestellnummer, Auftragsnummer und Verwendungszweck (#2554)", () => {
  const referenzen = { buyerOrderReference: "PO-77812", sellerOrderReference: "AU-2026-1001", paymentReference: "Kd 4711 Best SHOP-1001" };

  it("füllen ohne E-Rechnung das Formular vor", () => {
    const result = mitAngaben(leer, foreignInvoiceAngabenSchema.parse({ ...referenzen, number: "SHOP-1001" }));
    expect(result).toMatchObject({ number: "SHOP-1001", ...referenzen });
  });

  it("mit E-Rechnung gilt die Datei; eine Abweichung steht als Hinweis, was die Datei nicht nennt, kommt aus den Angaben", () => {
    const xml = aus({ number: "SHOP-1001", issueDate: "2026-09-25", dueDate: "2026-10-09", paymentReference: "SHOP-1001 Kd 4711" });
    const result = mitAngaben(xml, foreignInvoiceAngabenSchema.parse(referenzen));
    expect(result).toMatchObject({ buyerOrderReference: "PO-77812", sellerOrderReference: "AU-2026-1001", paymentReference: "SHOP-1001 Kd 4711" });
    expect(result.warnings).toEqual([
      "Die REST-API nennt Verwendungszweck „Kd 4711 Best SHOP-1001“, die E-Rechnung „SHOP-1001 Kd 4711“; vorgeschlagen ist der Wert aus der E-Rechnung.",
    ]);
  });

  it("gleiche Werte ergeben keinen Hinweis", () => {
    const xml = aus({ number: "SHOP-1001", issueDate: "2026-09-25", dueDate: "2026-10-09", ...referenzen });
    expect(mitAngaben(xml, foreignInvoiceAngabenSchema.parse(referenzen)).warnings).toEqual([]);
  });

  it("lehnt zu lange Werte ab: 100 Zeichen für die Nummern, 140 für den Verwendungszweck", () => {
    expect(foreignInvoiceAngabenSchema.safeParse({ buyerOrderReference: "x".repeat(101) }).success).toBe(false);
    expect(foreignInvoiceAngabenSchema.safeParse({ paymentReference: "x".repeat(140) }).success).toBe(true);
    expect(foreignInvoiceAngabenSchema.safeParse({ paymentReference: "x".repeat(141) }).success).toBe(false);
  });
});

describe("Verkauf aus dem Anlagevermögen (#2873)", () => {
  it("füllt ohne E-Rechnung das Feld vor; ohne Angabe bleibt es auf Nein", () => {
    expect(mitAngaben(leer, foreignInvoiceAngabenSchema.parse({ assetDisposal: true })).assetDisposal).toBe(true);
    expect(mitAngaben(leer, foreignInvoiceAngabenSchema.parse({ number: "SHOP-1001" })).assetDisposal).toBe(false);
  });

  it("kommt auch mit E-Rechnung aus den Angaben: Die Datei kennt das Kennzeichen nicht", () => {
    const xml = aus({ number: "SHOP-1001", issueDate: "2026-09-25", dueDate: "2026-10-09" });
    const result = mitAngaben(xml, foreignInvoiceAngabenSchema.parse({ assetDisposal: true }));
    expect(result.assetDisposal).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it("nimmt nur ja oder nein an", () => {
    expect(foreignInvoiceAngabenSchema.safeParse({ assetDisposal: "ja" }).success).toBe(false);
  });
});

describe("Privatkunde im EU-Ausland (#3656)", () => {
  const euConsumer = { isPrivateCustomer: true, supplyKind: "electronic_or_distance" as const };

  it("kommt mit und ohne E-Rechnung aus den Angaben; ohne Angabe bleibt die Frage offen", () => {
    const xml = aus({ number: "SHOP-1001", issueDate: "2026-09-25", dueDate: "2026-10-09" });
    expect(mitAngaben(leer, foreignInvoiceAngabenSchema.parse({ euConsumer })).euConsumer).toEqual(euConsumer);
    expect(mitAngaben(xml, foreignInvoiceAngabenSchema.parse({ euConsumer })).euConsumer).toEqual(euConsumer);
    expect(mitAngaben(xml, foreignInvoiceAngabenSchema.parse({ number: "SHOP-1001" })).euConsumer).toBeUndefined();
  });

  it("nimmt die Art der Leistung nur zu einem Privatkunden an", () => {
    expect(foreignInvoiceAngabenSchema.safeParse({ euConsumer: { isPrivateCustomer: false, supplyKind: "virtual_event" } }).success).toBe(false);
    // docs/api.md: Unbekannte Felder ergeben 400, auch hier
    expect(foreignInvoiceAngabenSchema.safeParse({ euConsumer: { ...euConsumer, privateCustomer: true } }).success).toBe(false);
  });
});
