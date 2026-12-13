import { describe, expect, it } from "vitest";
import { checkXml } from "./fake-client.ts";
import { buildEuerXml, euerTotals, euerVorzeichenMeldungen, type AveuerAnlage } from "./euer-erklaerung.ts";
import { euerUstUmgliedern } from "./euer-umgliedern.ts";
import { datenartVersionFromXml, elsterDecimal } from "./xml.ts";

const base = {
  year: 2025,
  steuernummer13: "2893081508152",
  bundesland: "BW",
  absender: { name: "Tris Software", strasse: "Hauptstr. 1", plz: "70173", ort: "Stuttgart" },
  herstellerId: "74931",
  produktVersion: "0.1.0",
  test: true,
};

const tag = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1];
/** Reihenfolge der Elemente im XML */
const order = (xml: string, names: string[]) => names.map((n) => xml.indexOf(`<${n}>`));

describe("Anlage EÜR (E77) mit AVEÜR", () => {
  const figures = {
    steuerpflichtig: 8_000_000,
    steuerfrei: 1_000_000,
    vereinnahmteUst: 1_520_000 + 57_000,
    privateKfz: 300_000,
    afaBeweglich: 900_000,
    gwg: 50_000,
    telekommunikation: 40_000,
    edv: 60_000,
    vorsteuer: 200_000,
    gezahlteUst: 1_200_000,
    // Keine Erstattung im Regelfall; die Umgliederung nach #933 prüfen die Tests weiter unten
    erstatteteUst: 0,
    kfzSonstige: 80_000,
    kfzSteuerVersicherung: 70_000,
    entnahmen: 2_400_000,
    einlagen: 10_000,
  };
  const anlagen: AveuerAnlage[] = [
    {
      gruppe: "kfz",
      bezeichnung: "Tesla Model 3",
      anschaffung: "2024-03-15",
      anschaffungskosten: 4_000_000,
      buchwertBeginn: 3_444_444,
      afa: 666_667,
      abgang: 0,
      buchwertEnde: 2_777_777,
    },
    {
      gruppe: "andere",
      bezeichnung: "MacBook Pro",
      anschaffung: "2025-02-01",
      anschaffungskosten: 233_333,
      buchwertBeginn: 233_333,
      afa: 233_333,
      abgang: 0,
      buchwertEnde: 0,
    },
    {
      gruppe: "sammelposten",
      bezeichnung: "Sammelposten 2025",
      anschaffung: "2025-06-01",
      anschaffungskosten: 90_000,
      buchwertBeginn: 90_000,
      afa: 18_000,
      abgang: 0,
      buchwertEnde: 72_000,
    },
    {
      gruppe: "sammelposten",
      bezeichnung: "Sammelposten 2023",
      anschaffung: "2023-06-01",
      anschaffungskosten: 50_000,
      buchwertBeginn: 30_000,
      afa: 10_000,
      abgang: 0,
      buchwertEnde: 20_000,
    },
  ];
  const allgemein = { artDesBetriebs: "Softwareentwicklung", einkunftsart: "selbstaendig" as const };

  it("baut Einnahmen, Ausgaben, Gewinn und Entnahmen", () => {
    const xml = buildEuerXml({ ...base, allgemein, figures, anlagen });
    expect(checkXml(xml)).toBeUndefined();
    expect(tag(xml, "DatenArt")).toBe("EUER");
    expect(datenartVersionFromXml(xml)).toBe("EUER_2025");
    expect(xml).toContain(`xmlns="http://finkonsens.de/elster/elstererklaerung/euer/e77/v2025" version="2025"`);
    expect(tag(xml, "E6000017")).toBe("Softwareentwicklung");
    expect(tag(xml, "E6000602")).toBe("140");
    expect(tag(xml, "E6000603")).toBe("3");
    expect(tag(xml, "E6000401")).toBe("80000,00");
    expect(tag(xml, "E6000601")).toBe("15770,00");
    expect(tag(xml, "E6000901")).toBe("3000,00");
    const { einnahmen, ausgaben, gewinn } = euerTotals(figures);
    expect(tag(xml, "E6001201")).toBe("108770,00");
    expect(einnahmen).toBe(10_877_000);
    expect(ausgaben).toBe(2_600_000);
    expect(tag(xml, "E6005301")).toBe("26000,00");
    expect(tag(xml, "E6007202")).toBe("82770,00");
    expect(gewinn).toBe(8_277_000);
    expect(tag(xml, "E6006601")).toBe("24000,00");
    expect(tag(xml, "E6006701")).toBe("100,00");
    expect(xml).not.toContain("<Kleinunternehmer>");
    expect(xml).not.toContain("<Fremdleistung>");
    const [allg, bein, baus, gewinnNode, zus, av, vorsatz] = order(xml, [
      "Allg",
      "BEin",
      "BAus",
      "Ermittlung_Gewinn",
      "Zus_Angabe_EinzelUntern",
      "AVEUER",
      "Vorsatz",
    ]);
    expect([allg, bein, baus, gewinnNode, zus, av, vorsatz]).toEqual([...[allg, bein, baus, gewinnNode, zus, av, vorsatz]].sort((a, b) => a! - b!));
    const [stfrei, vereinnahmt, kfz] = order(xml, ["USt_StFrei", "USt_Vereinnahmt_Unentgeltl", "Nutzung_Priv_Kfz"]);
    expect(stfrei! < vereinnahmt! && vereinnahmt! < kfz!).toBe(true);
  });

  it("Sachentnahme: Entnahme_Sonst/E6001001 hinter der Kfz-Nutzung, in der Summe der Einnahmen (2023 und 2025)", () => {
    for (const year of [2023, 2025]) {
      const xml = buildEuerXml({ ...base, year, allgemein, figures: { ...figures, sachentnahmen: 25_000 }, anlagen });
      expect(checkXml(xml)).toBeUndefined();
      expect(tag(xml, "E6001001")).toBe("250,00");
      expect(xml).toMatch(/<Entnahme_Sonst>\s*<Sum>\s*<E6001001>250,00<\/E6001001>/);
      expect(tag(xml, "E6001201")).toBe("109020,00");
      const [kfz, sonst, danach] = order(xml, ["Nutzung_Priv_Kfz", "Entnahme_Sonst", year >= 2024 ? "GesamtSum" : "Weitere_Angabe"]);
      expect(kfz! < sonst! && sonst! < danach!).toBe(true);
    }
    expect(buildEuerXml({ ...base, allgemein, figures, anlagen })).not.toContain("<Entnahme_Sonst>");
  });

  it("gliedert eine negative gezahlte Umsatzsteuer als Betriebseinnahme in Zeile 18 um (#933)", () => {
    // Vorgabe aus #708: Erstattung ist Betriebseinnahme (Zeile 18), Zahlung Betriebsausgabe (Zeile 58), je ohne Vorzeichen
    const erstattetVorher = figures.erstatteteUst ?? 0;
    // Derselbe Jahrgang vor und nach dem Umgliedern: seitenverkehrt gebucht, gleicher Gewinn
    const roh = { ...figures, gezahlteUst: -19_000 };
    const gegliedert = euerUstUmgliedern(roh, 2025);
    expect(gegliedert.figures.gezahlteUst).toBe(0);
    expect(gegliedert.figures.erstatteteUst).toBe(erstattetVorher + 19_000);
    expect(gegliedert.umgliederungen).toHaveLength(1);
    expect(gegliedert.umgliederungen[0]).toMatch(/Zeile 58 \(Kz E6005101.*190,00/);
    expect(gegliedert.umgliederungen[0]).toMatch(/Zeile 18 \(Kz E6000701/);
    // Der Gewinn bleibt gleich; Einnahmen und Ausgaben steigen um denselben Betrag
    const vorher = euerTotals(roh);
    const nachher = euerTotals(gegliedert.figures);
    expect(nachher.gewinn).toBe(vorher.gewinn);
    expect(nachher.einnahmen).toBe(vorher.einnahmen + 19_000);
    expect(nachher.ausgaben).toBe(vorher.ausgaben + 19_000);
    // Im XML steht Zeile 58 leer, die Erstattung in Zeile 18, beide ohne Vorzeichen
    const xml = buildEuerXml({ ...base, allgemein, figures: { ...figures, gezahlteUst: -19_000 }, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    expect(xml).not.toContain("<E6005101>");
    expect(tag(xml, "E6000701")).toBe(elsterDecimal(erstattetVorher + 19_000));
    expect(xml).not.toMatch(/<E6000701>-/);
    expect(tag(xml, "E6001201")).toBe(elsterDecimal(nachher.einnahmen));
    expect(tag(xml, "E6007202")).toBe(elsterDecimal(nachher.gewinn));
  });

  it("gliedert eine negative erstattete Umsatzsteuer als Betriebsausgabe in Zeile 58 um (#933)", () => {
    const gezahltVorher = figures.gezahlteUst ?? 0;
    const gegliedert = euerUstUmgliedern({ ...figures, erstatteteUst: -19_000 }, 2025);
    expect(gegliedert.figures.erstatteteUst).toBe(0);
    expect(gegliedert.figures.gezahlteUst).toBe(gezahltVorher + 19_000);
    expect(gegliedert.umgliederungen[0]).toMatch(/Zeile 18 \(Kz E6000701.*190,00/);
    const roh = { ...figures, erstatteteUst: -19_000 };
    expect(euerTotals(gegliedert.figures).gewinn).toBe(euerTotals(roh).gewinn);
    const xml = buildEuerXml({ ...base, allgemein, figures: { ...figures, erstatteteUst: -19_000 }, anlagen: [] });
    expect(xml).not.toContain("<E6000701>");
    expect(tag(xml, "E6005101")).toBe(elsterDecimal(gezahltVorher + 19_000));
  });

  it("nennt bei zwei seitenverkehrt gebuchten Zeilen die Beträge, die dort standen (#933)", () => {
    // Beide Zeilen negativ: die Meldung muss die Ausgangsbeträge nennen, nicht den Zwischenstand der Umrechnung
    const gegliedert = euerUstUmgliedern({ ...figures, gezahlteUst: -5_000, erstatteteUst: -19_000 }, 2025);
    expect(gegliedert.figures.gezahlteUst).toBe(14_000);
    expect(gegliedert.figures.erstatteteUst).toBe(0);
    expect(gegliedert.umgliederungen).toHaveLength(1);
    expect(gegliedert.umgliederungen[0]).toMatch(/Zeile 58 \(Kz E6005101.*50,00/);
    expect(gegliedert.umgliederungen[0]).toMatch(/Zeile 18 \(Kz E6000701.*190,00/);
    expect(gegliedert.umgliederungen[0]).toMatch(/140,00.*Umsatzsteuer gezahlt/);
    expect(gegliedert.umgliederungen[0]).toMatch(/Betriebsausgabe in Zeile 58/);
  });

  it("nennt bei zwei seitenverkehrt gebuchten Zeilen mit Erstattungsüberschuss Zeile 18 als Ziel (#933)", () => {
    const gegliedert = euerUstUmgliedern({ ...figures, gezahlteUst: -19_000, erstatteteUst: -5_000 }, 2025);
    expect(gegliedert.figures.gezahlteUst).toBe(0);
    expect(gegliedert.figures.erstatteteUst).toBe(14_000);
    expect(gegliedert.umgliederungen[0]).toMatch(/140,00.*Umsatzsteuer erstattet/);
    expect(gegliedert.umgliederungen[0]).toMatch(/Betriebseinnahme in Zeile 18/);
    expect(gegliedert.umgliederungen[0]).not.toMatch(/Betriebsausgabe/);
  });

  it("lässt beide Zeilen leer, wenn sich zwei seitenverkehrte Beträge aufheben (#933)", () => {
    const gegliedert = euerUstUmgliedern({ ...figures, gezahlteUst: -5_000, erstatteteUst: -5_000 }, 2025);
    expect(gegliedert.figures.gezahlteUst).toBe(0);
    expect(gegliedert.figures.erstatteteUst).toBe(0);
    expect(gegliedert.umgliederungen[0]).toMatch(/heben sich auf/);
  });

  it("lässt positive Beträge unverändert und gliedert bei 0,00 nichts um", () => {
    const xml = buildEuerXml({ ...base, allgemein, figures: { ...figures, gezahlteUst: 19_000 }, anlagen: [] });
    expect(tag(xml, "E6005101")).toBe("190,00");
    expect(euerUstUmgliedern({ ...figures, gezahlteUst: 0, erstatteteUst: 0 }, 2025).umgliederungen).toEqual([]);
    expect(euerUstUmgliedern({ ...figures, gezahlteUst: undefined, erstatteteUst: undefined }, 2025).umgliederungen).toEqual([]);
  });

  it.each([
    // Jahresdokumentation E77 2023 bis 2026 (ERiC 45.1.5.0), Spalte Zeile: E6000701 steht 2023 in Zeile 17, sonst 18;
    // E6005101 2023 in Zeile 56, 2024 und 2025 in Zeile 58, 2026 in Zeile 59 (Zeile 58 ist dort die Vorsteuer)
    [2023, 17, 56],
    [2025, 18, 58],
    [2026, 18, 59],
  ])("nennt in den Meldungen %i die Zeilen der Anlage EÜR dieses Jahres (Zeile %i und %i)", (year, erstattet, gezahlt) => {
    const nach18 = euerUstUmgliedern({ ...figures, gezahlteUst: -19_000 }, year).umgliederungen[0];
    expect(nach18).toMatch(new RegExp(`Zeile ${gezahlt} \\(Kz E6005101.*Zeile ${erstattet} \\(Kz E6000701`));
    const nach58 = euerUstUmgliedern({ ...figures, erstatteteUst: -19_000 }, year).umgliederungen[0];
    expect(nach58).toMatch(new RegExp(`Zeile ${erstattet} \\(Kz E6000701.*Zeile ${gezahlt} \\(Kz E6005101`));
    const beide = euerUstUmgliedern({ ...figures, gezahlteUst: -5_000, erstatteteUst: -19_000 }, year).umgliederungen[0];
    expect(beide).toMatch(new RegExp(`Zeile ${gezahlt} \\(Kz E6005101.*Zeile ${erstattet} \\(Kz E6000701.*Betriebsausgabe in Zeile ${gezahlt},`));
    const rueckfall = euerVorzeichenMeldungen({ ...figures, gezahlteUst: -1, erstatteteUst: -1 }, year);
    expect(rueckfall[0]).toMatch(new RegExp(`^In Zeile ${gezahlt} \\(Kz E6005101`));
    expect(rueckfall[1]).toMatch(new RegExp(`^In Zeile ${erstattet} \\(Kz E6000701`));
  });

  it("meldet einen negativen Betrag weiterhin als Fehler, wenn das Umgliedern nicht greift", () => {
    // Rückfall aus #708/#835: euerVorzeichenMeldungen prüft, was tatsächlich ins XML geht
    expect(euerVorzeichenMeldungen({ ...figures, gezahlteUst: -19_000 }, 2025)).toHaveLength(1);
    expect(euerVorzeichenMeldungen({ ...figures, gezahlteUst: 0, erstatteteUst: 0 }, 2025)).toEqual([]);
    expect(euerVorzeichenMeldungen({ ...figures, gezahlteUst: undefined, erstatteteUst: undefined }, 2025)).toEqual([]);
    expect(euerVorzeichenMeldungen({ ...figures, gezahlteUst: -1, erstatteteUst: -1 }, 2025)).toHaveLength(2);
  });

  it("listet Anlagen je Gruppe in der AVEÜR", () => {
    const xml = buildEuerXml({ ...base, allgemein, figures, anlagen });
    expect(tag(xml, "E6007311")).toBe("Tesla Model 3");
    expect(tag(xml, "E6007326")).toBe("15.03.2024");
    expect(tag(xml, "E6007314")).toBe("34444,44");
    expect(tag(xml, "E6007320")).toBe("6666,67");
    expect(tag(xml, "E6007325")).toBe("27777,77");
    // Antrieb je Kfz und in der Summe sind Pflicht (ERiC: Zeile 47); ohne Angabe „nein“
    expect(tag(xml, "E6007327")).toBe("2");
    expect(tag(xml, "E6007328")).toBe("2");
    const elektro = buildEuerXml({ ...base, allgemein, figures, anlagen: anlagen.map((a) => (a.gruppe === "kfz" ? { ...a, elektro: true } : a)) });
    expect(tag(elektro, "E6007327")).toBe("1");
    expect(tag(elektro, "E6007328")).toBe("1");
    expect(tag(xml, "E6007351")).toBe("MacBook Pro");
    expect(tag(xml, "E6007364")).toBe("0,00");
    // Summe AfA beweglicher Wirtschaftsgüter = Zeile AfA der EÜR
    expect(tag(xml, "E6007372")).toBe("9000,00");
    expect(xml).not.toContain("<Buero>");
    expect(tag(xml, "E6007381")).toBe("Sammelposten 2025");
    expect(tag(xml, "E6007395")).toBe("720,00");
    expect(tag(xml, "E6017395")).toBe("500,00");
    expect(tag(xml, "E6017398")).toBe("200,00");
    expect(tag(xml, "E6017399")).toBe("280,00");
  });

  it("übermittelt den Wareneinkauf als Waren, Rohstoffe und Hilfsstoffe vor den Fremdleistungen", () => {
    const mitWaren = { ...figures, waren: 250_000, fremdleistungen: 80_000 };
    const xml = buildEuerXml({ ...base, allgemein, figures: mitWaren, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    // Pfad laut ERiC-Plugin libcheckEUER_2025: /EUER/BAus/Ware_Rohstoff_Hilfsstoff/Sum/E6001601
    expect(xml).toMatch(/<BAus>\s*<Ware_Rohstoff_Hilfsstoff>\s*<Sum>\s*<E6001601>2500,00<\/E6001601>/);
    const [waren, fremd] = order(xml, ["Ware_Rohstoff_Hilfsstoff", "Fremdleistung"]);
    expect(waren! < fremd!).toBe(true);
    expect(tag(xml, "E6005301")).toBe("29300,00");
  });

  it("übermittelt Löhne und Gehälter als Ausgaben für eigenes Personal nach den Fremdleistungen", () => {
    const mitLohn = { ...figures, fremdleistungen: 80_000, personal: 4_927_60 };
    const xml = buildEuerXml({ ...base, allgemein, figures: mitLohn, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    // Schema E77-2025 im ERiC-Paket: /EUER/BAus/Personal/Sum/E6001801 „Ausgaben für eigenes Personal (z. B. Gehälter,
    // Löhne und Versicherungsbeiträge)“, zwischen Fremdleistung und AfA
    expect(xml).toMatch(/<Personal>\s*<Sum>\s*<E6001801>4927,60<\/E6001801>/);
    const [fremd, personal, afa] = order(xml, ["Fremdleistung", "Personal", "AfA"]);
    expect(fremd! < personal! && personal! < afa!).toBe(true);
    expect(euerTotals(mitLohn).ausgaben).toBe(2_600_000 + 80_000 + 4_927_60);
  });

  it("übermittelt Pauschalen beschränkt abziehbar und als Nutzungseinlage, in der Reihenfolge des Formulars", () => {
    const withPauschalen = { ...figures, verpflegung: 4_200, tagespauschale: 126_000, fahrtNutzungseinlage: 37_200 };
    const xml = buildEuerXml({ ...base, allgemein, figures: withPauschalen, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    expect(xml).toMatch(/<Beschr_abziehbar>\s*<Abziehbar>\s*<Verpflegung>\s*<Sum>\s*<E6005002>42,00<\/E6005002>/);
    expect(xml).toMatch(/<Tagespauschale_1>\s*<E6006405>1260,00<\/E6006405>\s*<\/Tagespauschale_1>/);
    expect(xml).toMatch(/<Fahrtkosten_Nutzungseinlage>\s*<Sum>\s*<E6006103>372,00<\/E6006103>/);
    expect(xml).not.toContain("<Nicht_abziehbar>");
    const [sonst, beschr, kfz, summe] = order(xml, ["Sonst_unbeschraenkt", "Beschr_abziehbar", "KFZ_u_Fahrtkosten", "Summe_BAus"]);
    expect(sonst! < beschr! && beschr! < kfz! && kfz! < summe!).toBe(true);
    const [kfzSonst, nutzung] = order(xml, ["E6006003", "E6006103"]);
    expect(kfzSonst! < nutzung!).toBe(true);
    // Summe der Ausgaben enthält die Pauschalen
    expect(tag(xml, "E6005301")).toBe("27674,00");
    expect(euerTotals(withPauschalen).ausgaben).toBe(2_600_000 + 4_200 + 126_000 + 37_200);
  });

  // § 4 Abs. 5 Satz 1 Nr. 6c Satz 3 EStG: „Der Abzug der Tagespauschale ist nicht zulässig, soweit … ein Abzug nach
  // Nummer 6b vorgenommen wird." Beide Beträge dürfen gebucht sein; in die Erklärung geht nur einer.
  it("übermittelt das Arbeitszimmer in E6003101 und nimmt die Tagespauschale dann aus der Summe (#2391)", () => {
    const pauschalen = { ...figures, verpflegung: 4_200, tagespauschale: 126_000, fahrtNutzungseinlage: 37_200 };
    // Bewusst ein anderer Betrag als die Tagespauschale: Bei gleichem Betrag wäre die Summe in beiden Fassungen
    // dieselbe, und der Test bewiese nichts über den Ausschluss.
    const mitBeiden = { ...pauschalen, arbeitszimmer: 60_000 };
    // Mittelpunkt das ganze Jahr: Die gebuchte Tagespauschale fällt ganz zusammen
    const xml = buildEuerXml({ ...base, year: 2024, allgemein, figures: mitBeiden, tagespauschaleAusschluss: 126_000, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    // Die Pauschale steht in ihrer Zeile, ab 2024 wie 2023
    expect(xml).toMatch(/<Arbeitszimmer>\s*<Sum>\s*<E6003101>600,00<\/E6003101>/);
    // Und die Tagespauschale nennt nichts, weil sie nicht abgezogen wird
    expect(xml).not.toContain("E6006405");
    expect(xml).not.toContain("<Tagespauschale_1>");
    // Die Summe trägt das Arbeitszimmer, aber nicht die Tagespauschale; mit ihr wären es 28.274,00 €
    expect(tag(xml, "E6005301")).toBe("27014,00");
    expect(tag(xml, "E6007002")).toBe(elsterDecimal(euerTotals(mitBeiden, 126_000).gewinn));
    expect(euerTotals(mitBeiden, 126_000).ausgaben).toBe(2_600_000 + 4_200 + 37_200 + 60_000);
    // Die Figuren bleiben, wie sie gebucht wurden; nur die Übermittlung nimmt die Tagespauschale aus
    expect(mitBeiden.tagespauschale).toBe(126_000);
    expect(mitBeiden.arbeitszimmer).toBe(60_000);
  });

  // Nr. 6c Satz 3 sagt „soweit“: Fällt nur ein Teil der Monate zusammen, bleibt der Rest abziehbar. Der Test
  // rechnet die Kette vom Eingabeparameter bis zur Kennzahl, nicht nur die Hilfsfunktion (#2391).
  it("zieht bei teilweisem Ausschluss nur den zusammenfallenden Monat ab (#2391)", () => {
    // Arbeitszimmer Juli bis Dezember = 6 x 105 = 630 €. Tagespauschale im März und im September zu je 12 Tagen
    // = 2 x 72 = 144 €. Zusammen fällt nur der September, also bleiben 72 € abziehbar.
    const mitBeiden = { ...figures, tagespauschale: 14_400, arbeitszimmer: 63_000 };
    const xml = buildEuerXml({ ...base, year: 2025, allgemein, figures: mitBeiden, tagespauschaleAusschluss: 7_200, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    expect(xml).toMatch(/<Arbeitszimmer>\s*<Sum>\s*<E6003101>630,00<\/E6003101>/);
    // Die Zeile nennt den verbliebenen März, nicht die gebuchten 144 €
    expect(xml).toMatch(/<Tagespauschale_1>\s*<E6006405>72,00<\/E6006405>\s*<\/Tagespauschale_1>/);
    // Die Figuren selbst bleiben die gebuchte Wahrheit
    expect(mitBeiden.tagespauschale).toBe(14_400);
    // Ohne Ausschluss bleibt die ganze Tagespauschale stehen
    const ohneAusschluss = buildEuerXml({ ...base, year: 2025, allgemein, figures: mitBeiden, anlagen: [] });
    expect(ohneAusschluss).toMatch(/<Tagespauschale_1>\s*<E6006405>144,00<\/E6006405>/);
    // Die Differenz der beiden Fassungen ist genau der übergebene Betrag
    expect(euerTotals(mitBeiden).ausgaben - euerTotals(mitBeiden, 7_200).ausgaben).toBe(7_200);
    // Die Summe der Ausgaben trägt das Arbeitszimmer und die verbliebene Tagespauschale
    expect(tag(xml, "E6005301")).toBe(elsterDecimal(euerTotals(mitBeiden, 7_200).ausgaben));
    expect(tag(xml, "E6007002")).toBe(elsterDecimal(euerTotals(mitBeiden, 7_200).gewinn));
  });

  it("lässt die Tagespauschale ohne Arbeitszimmer unverändert und trägt 2023 den Altfall (#2391)", () => {
    const withPauschalen = { ...figures, verpflegung: 4_200, tagespauschale: 126_000, fahrtNutzungseinlage: 37_200 };
    // Ohne Arbeitszimmer bleibt alles wie bisher: 2024 in E6006405, nicht in E6003101
    const ohne = buildEuerXml({ ...base, year: 2024, allgemein, figures: withPauschalen, anlagen: [] });
    expect(ohne).toMatch(/<Tagespauschale_1>\s*<E6006405>1260,00<\/E6006405>\s*<\/Tagespauschale_1>/);
    expect(ohne).not.toContain("E6003101");
    // 2023 hatte die Tagespauschale kein eigenes Feld und stand in E6003101
    const alt2023 = buildEuerXml({ ...base, year: 2023, allgemein, figures: withPauschalen, anlagen: [] });
    expect(alt2023).toMatch(/<Arbeitszimmer>\s*<Sum>\s*<E6003101>1260,00<\/E6003101>/);
    expect(alt2023).not.toContain("E6006405");
    // 2023 mit Arbeitszimmer das ganze Jahr: dieselbe Zeile, die Tagespauschale fällt ganz weg
    const mit2023 = buildEuerXml({
      ...base,
      year: 2023,
      allgemein,
      figures: { ...withPauschalen, arbeitszimmer: 60_000 },
      tagespauschaleAusschluss: 126_000,
      anlagen: [],
    });
    expect(mit2023).toMatch(/<Arbeitszimmer>\s*<Sum>\s*<E6003101>600,00<\/E6003101>/);
    expect(euerTotals({ ...withPauschalen, arbeitszimmer: 60_000 }, 126_000).ausgaben).toBe(2_600_000 + 4_200 + 37_200 + 60_000);
  });

  // 2023 hatte die Tagespauschale kein eigenes Feld, sie stand mit dem Arbeitszimmer in E6003101. Fällt nur ein Teil
  // der Monate zusammen (Nr. 6c Satz 3: „soweit“), bleibt der Rest der Tagespauschale abziehbar und gehört in dieselbe
  // Zeile; sonst steht er in der Summe E6005301, aber in keiner Zeile der Erklärung.
  it("trägt 2023 bei teilweisem Ausschluss den Rest der Tagespauschale mit dem Arbeitszimmer in E6003101 (#2391)", () => {
    // Arbeitszimmer Juli bis Dezember = 6 × 105 € = 630 €; Tagespauschale im März und September je 72 €, der September
    // fällt zusammen, der März (72 €) bleibt: 630 € + 72 € = 702 €
    const mitBeiden = { ...figures, tagespauschale: 14_400, arbeitszimmer: 63_000 };
    const xml = buildEuerXml({ ...base, year: 2023, allgemein, figures: mitBeiden, tagespauschaleAusschluss: 7_200, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    expect(xml).toMatch(/<Arbeitszimmer>\s*<Sum>\s*<E6003101>702,00<\/E6003101>/);
    expect(tag(xml, "E6005301")).toBe(elsterDecimal(2_600_000 + 63_000 + 7_200));
  });

  it("übermittelt die Entfernungspauschale in Zeile 73 hinter den Fahrtkosten, nicht als Nutzungseinlage (#895)", () => {
    // Formularfeld „Abziehbare Aufwendungen für Wege zwischen Wohnung und Betriebsstätte“ (Zeile 73):
    // EUER/BAus/KFZ_u_Fahrtkosten/Entfernungspausch_Familienheimfahrt/Sum/E6003702, Pfad und Reihenfolge wie im Schema
    // E77-2025.xsd und E77-2026.xsd (ERiC-Dokumentation 44.3.6.0 und 45.1.5.0).
    const mitWegen = { ...figures, fahrtNutzungseinlage: 37_200, entfernungspauschale: 6_840 };
    const xml = buildEuerXml({ ...base, allgemein, figures: mitWegen, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    expect(xml).toMatch(/<Entfernungspausch_Familienheimfahrt>\s*<Sum>\s*<E6003702>68,40<\/E6003702>/);
    expect(xml).toMatch(/<Fahrtkosten_Nutzungseinlage>\s*<Sum>\s*<E6006103>372,00<\/E6006103>/);
    const [nutzung, wege, summe] = order(xml, ["E6006103", "E6003702", "Summe_BAus"]);
    expect(nutzung! < wege! && wege! < summe!).toBe(true);
    expect(euerTotals(mitWegen).ausgaben).toBe(2_600_000 + 37_200 + 6_840);
    // ohne Betrag keine Zeile
    expect(buildEuerXml({ ...base, allgemein, figures, anlagen: [] })).not.toContain("E6003702");
  });

  it("übermittelt Geschenke und Bewirtung, den nicht abziehbaren Teil nur nachrichtlich", () => {
    const mitBewirtung = { ...figures, geschenke: 15_000, bewirtung: 7_000, bewirtungNichtAbziehbar: 3_000 };
    const xml = buildEuerXml({ ...base, allgemein, figures: mitBewirtung, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    expect(xml).toMatch(/<Beschr_abziehbar>\s*<Nicht_abziehbar>\s*<Bewirtung>\s*<Sum>\s*<E6004101>30,00<\/E6004101>/);
    expect(xml).toMatch(/<Abziehbar>\s*<Geschenke>\s*<Sum>\s*<E6004002>150,00<\/E6004002>[\s\S]*<Bewirtung>\s*<Sum>\s*<E6004102>70,00<\/E6004102>/);
    // Der nicht abziehbare Teil mindert den Gewinn nicht
    expect(euerTotals(mitBewirtung).ausgaben).toBe(euerTotals(figures).ausgaben + 15_000 + 7_000);
  });

  it("übermittelt Geschenke über 50 € nur nachrichtlich in Zeile 62, nicht abziehbar, vor der Bewirtung (#2474)", () => {
    // Schema E77-2025.xsd: Nicht_abziehbar enthält Geschenke, Bewirtung, Arbeitszimmer, Sonst in dieser Reihenfolge
    const mitGeschenken = { ...figures, geschenke: 15_000, geschenkeNichtAbziehbar: 11_900, bewirtungNichtAbziehbar: 3_000 };
    const xml = buildEuerXml({ ...base, allgemein, figures: mitGeschenken, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    expect(xml).toMatch(
      /<Nicht_abziehbar>\s*<Geschenke>\s*<Sum>\s*<E6004001>119,00<\/E6004001>\s*<\/Sum>\s*<\/Geschenke>\s*<Bewirtung>\s*<Sum>\s*<E6004101>30,00/,
    );
    expect(euerTotals(mitGeschenken).ausgaben).toBe(euerTotals(figures).ausgaben + 15_000);
    // Ohne Vorzeichen (E6004001): ein negativer Betrag nach einer Gutschrift steht nicht in der Anlage
    expect(buildEuerXml({ ...base, allgemein, figures: { ...figures, geschenkeNichtAbziehbar: -500 }, anlagen: [] })).not.toContain("E6004001");
  });

  it("übermittelt Gewerbesteuer und Nebenleistungen nur nachrichtlich als nicht abziehbar, nach Erstattungen auch negativ", () => {
    const mitGewst = { ...figures, gewerbesteuerNichtAbziehbar: 54_300 };
    const xml = buildEuerXml({ ...base, allgemein, figures: mitGewst, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    expect(xml).toMatch(/<Beschr_abziehbar>\s*<Nicht_abziehbar>\s*<Sonst>\s*<Sum>\s*<E6004301>543,00<\/E6004301>/);
    expect(euerTotals(mitGewst)).toEqual(euerTotals(figures));
    // Bewirtung steht vor „Sonst“ (Schema E77)
    const beide = buildEuerXml({ ...base, allgemein, figures: { ...mitGewst, bewirtung: 7_000, bewirtungNichtAbziehbar: 3_000 }, anlagen: [] });
    expect(beide).toMatch(/<Nicht_abziehbar>\s*<Bewirtung>[\s\S]*<\/Bewirtung>\s*<Sonst>/);
    const erstattet = buildEuerXml({ ...base, allgemein, figures: { ...figures, gewerbesteuerNichtAbziehbar: -20_000 }, anlagen: [] });
    expect(tag(erstattet, "E6004301")).toBe("-200,00");
  });

  it.each([2023, 2024, 2025, 2026])("übermittelt Verpackung und Transport in Kz 227 der Anlage EÜR %i (#2971)", (year) => {
    const kosten = { arbeitsmittel: 10_00, verpackungTransport: 123_45, werbung: 20_00, uebrige: 5_00 };
    const xml = buildEuerXml({ ...base, year, allgemein, figures: kosten, anlagen: [] });
    expect(xml).toMatch(/<\/Arbeitsmittel>\s*<Verpackung_Transport>\s*<Sum>\s*<E6004414>123,45<\/E6004414>\s*<\/Sum>\s*<\/Verpackung_Transport>\s*<Werbung>/);
    expect(tag(xml, "E6004901")).toBe("5,00");
    expect(tag(xml, "E6005301")).toBe("158,45");
  });

  it("übermittelt Schuldzinsen aus Darlehen in den Zeilen 55 und 56, zwischen Werbung und Vorsteuer", () => {
    const mitZinsen = { ...figures, werbung: 10_000, schuldzinsenAnlage: 48_000, schuldzinsen: 24_000, vorsteuer: 5_000 };
    const xml = buildEuerXml({ ...base, allgemein, figures: mitZinsen, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    expect(xml).toMatch(
      /<Werbung>[\s\S]*<\/Werbung>\s*<Schuldzins_AnlageVerm>\s*<Sum>\s*<E6004202>480,00<\/E6004202>[\s\S]*<Schuldzins_Uebrige>\s*<Sum>\s*<E6004303>240,00<\/E6004303>\s*<\/Sum>\s*<\/Schuldzins_Uebrige>\s*<Vorsteuer>/,
    );
    expect(euerTotals(mitZinsen).ausgaben).toBe(euerTotals({ ...mitZinsen, schuldzinsenAnlage: 0, schuldzinsen: 0 }).ausgaben + 72_000);
  });

  it("übermittelt Miete (Zeile 39) und Erhaltungsaufwendungen (Zeile 48) an ihrer Stelle im Schema E77 (#312)", () => {
    // Schema E77-2023 bis E77-2025 (ERiC 44.3.6.0): Raumkosten_u_sonst zwischen AfA und Sonst_unbeschraenkt, Erhaltungsaufwand
    // nach Rechtsberatung_StB_Buchf (und Miete_Leasing_bewegl_WG), vor Beitrag_Gebuehr_Abgabe_Versicherung
    const mitMiete = { ...figures, beratung: 50_00, beitraegeVersicherungen: 80_00, miete: 1_200_00, erhaltung: 300_00 };
    const xml = buildEuerXml({ ...base, allgemein, figures: mitMiete, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    expect(xml).toMatch(
      /<\/AfA>\s*<Raumkosten_u_sonst>\s*<Miete_Pacht>\s*<Sum>\s*<E6003201>1200,00<\/E6003201>\s*<\/Sum>\s*<\/Miete_Pacht>\s*<\/Raumkosten_u_sonst>\s*<Sonst_unbeschraenkt>/,
    );
    expect(xml).toMatch(
      /<\/Rechtsberatung_StB_Buchf>\s*<Erhaltungsaufwand>\s*<Sum>\s*<E6004313>300,00<\/E6004313>\s*<\/Sum>\s*<\/Erhaltungsaufwand>\s*<Beitrag_Gebuehr_Abgabe_Versicherung>/,
    );
    expect(euerTotals(mitMiete).ausgaben).toBe(euerTotals({ ...mitMiete, miete: 0, erhaltung: 0 }).ausgaben + 1_500_00);
    // Ohne Beträge entfällt der Abschnitt ganz
    expect(buildEuerXml({ ...base, allgemein, figures, anlagen: [] })).not.toContain("Raumkosten_u_sonst");
  });

  it("übermittelt Miete und Leasing beweglicher Wirtschaftsgüter (Kz 222) zwischen Rechtsberatung und Erhaltungsaufwand (#2363)", () => {
    // Schema E77-2023 bis E77-2026 (ERiC 45.2.6.0): /EUER/BAus/Sonst_unbeschraenkt/Miete_Leasing_bewegl_WG/Sum/E6004304
    const mitLeasing = { ...figures, beratung: 50_00, mieteLeasing: 1_234_56, erhaltung: 300_00 };
    const xml = buildEuerXml({ ...base, allgemein, figures: mitLeasing, anlagen: [] });
    expect(checkXml(xml)).toBeUndefined();
    expect(xml).toMatch(
      /<\/Rechtsberatung_StB_Buchf>\s*<Miete_Leasing_bewegl_WG>\s*<Sum>\s*<E6004304>1234,56<\/E6004304>\s*<\/Sum>\s*<\/Miete_Leasing_bewegl_WG>\s*<Erhaltungsaufwand>/,
    );
    expect(euerTotals(mitLeasing).ausgaben).toBe(euerTotals({ ...mitLeasing, mieteLeasing: 0 }).ausgaben + 1_234_56);
    expect(buildEuerXml({ ...base, allgemein, figures, anlagen: [] })).not.toContain("Miete_Leasing_bewegl_WG");
  });

  it("lässt die AVEÜR ohne Anlagen weg", () => {
    const xml = buildEuerXml({ ...base, allgemein: { artDesBetriebs: "Handel", einkunftsart: "gewerbe" }, figures: { steuerpflichtig: 100 }, anlagen: [] });
    expect(xml).not.toContain("<AVEUER>");
    expect(tag(xml, "E6000602")).toBe("120");
    expect(tag(xml, "E6000603")).toBe("2");
    expect(tag(xml, "E6006601")).toBe("0,00");
  });
});
