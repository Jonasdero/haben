import { unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { listenZip, type ListenEintrag } from "./listen-zip.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const pdf = (inhalt: string) => ({ endung: "pdf", inhalt: bytes(inhalt) });

const eintrag = (angaben: Partial<ListenEintrag> = {}): ListenEintrag => ({
  nummer: "RE-2026-0034",
  datum: "2026-04-14",
  name: "Nordwerk Software GmbH",
  net: 10000,
  tax: 1900,
  gross: 11900,
  dateien: async () => [pdf("PDF")],
  ...angaben,
});

async function packe(eintraege: ListenEintrag[]) {
  const teile: Uint8Array[] = [];
  for await (const teil of listenZip(eintraege, "rechnungen.csv", new Date("2026-12-25T10:00:00Z"))) teile.push(teil);
  const zip = new Uint8Array(Buffer.concat(teile));
  const dateien = unzipSync(zip);
  // TextDecoder nimmt das BOM am Anfang weg
  const zeilen = new TextDecoder().decode(dateien["rechnungen.csv"]).trimEnd().split("\r\n");
  return { zip, dateien, namen: Object.keys(dateien), zeilen };
}

describe("ZIP einer gefilterten Liste (#4059)", () => {
  it("nennt jede Datei nach Datum, Nummer und Name und legt eine CSV mit denselben Einträgen dazu", async () => {
    const { dateien, namen, zeilen } = await packe([eintrag(), eintrag({ nummer: "RE-2026-0035", name: "Atelier Brandt", net: -5, tax: -1, gross: -6 })]);
    expect(namen).toEqual(["2026-04-14_RE-2026-0034-Nordwerk-Software-GmbH.pdf", "2026-04-14_RE-2026-0035-Atelier-Brandt.pdf", "rechnungen.csv"]);
    expect(new TextDecoder().decode(dateien[namen[0]!])).toBe("PDF");
    expect(zeilen).toEqual([
      "Nummer;Datum;Name;Netto;Steuer;Brutto;Datei",
      "RE-2026-0034;2026-04-14;Nordwerk Software GmbH;100,00;19,00;119,00;2026-04-14_RE-2026-0034-Nordwerk-Software-GmbH.pdf",
      "RE-2026-0035;2026-04-14;Atelier Brandt;-0,05;-0,01;-0,06;2026-04-14_RE-2026-0035-Atelier-Brandt.pdf",
    ]);
  });

  it("legt mehrere Dateien eines Eintrags unter demselben Namen ab", async () => {
    const { namen, zeilen } = await packe([eintrag({ dateien: async () => [pdf("PDF"), { endung: "xml", inhalt: bytes("<Invoice/>") }] })]);
    const stamm = "2026-04-14_RE-2026-0034-Nordwerk-Software-GmbH";
    expect(namen).toEqual([`${stamm}.pdf`, `${stamm}.xml`, "rechnungen.csv"]);
    expect(zeilen[1]).toContain(`;${stamm}.pdf | ${stamm}.xml`);
  });

  it("überschreibt gleiche Namen nicht, auch wenn sie sich nur in der Schreibweise unterscheiden", async () => {
    const { dateien, namen } = await packe([
      eintrag({ nummer: "RE/1", name: "St. Pauli", dateien: async () => [pdf("eins")] }),
      eintrag({ nummer: "RE-1", name: "St. Pauli", dateien: async () => [pdf("zwei")] }),
      eintrag({ nummer: "re-1", name: "ST. PAULI", dateien: async () => [pdf("drei")] }),
    ]);
    expect(namen).toEqual(["2026-04-14_RE-1-St.-Pauli.pdf", "2026-04-14_RE-1-St.-Pauli-2.pdf", "2026-04-14_re-1-ST.-PAULI-3.pdf", "rechnungen.csv"]);
    expect(namen.slice(0, 3).map((name) => new TextDecoder().decode(dateien[name]))).toEqual(["eins", "zwei", "drei"]);
  });

  it("schreibt Umlaute zusammengesetzt und kennzeichnet den Namen als UTF-8, für macOS und Windows", async () => {
    // macOS liefert „ü“ gern als u mit Trema (NFD); Windows zeigte das als zwei Zeichen
    const { zip, namen } = await packe([eintrag({ name: "Mu\u0308ller & Söhne Straße" })]);
    expect(namen[0]).toBe("2026-04-14_RE-2026-0034-Müller-&-Söhne-Straße.pdf");
    // Bit 11 im Kopf der ersten Datei: Name in UTF-8 (APPNOTE.TXT 4.4.4); ohne es liest Windows ihn in der alten Codepage
    expect(new DataView(zip.buffer).getUint16(6, true) & 0x800).toBe(0x800);
  });

  it("sagt im Namen, wenn das Datum fehlt, und kommt ohne Nummer und Name aus", async () => {
    const { namen } = await packe([
      eintrag({ datum: null, nummer: "4711" }),
      eintrag({ datum: null, nummer: null, name: "" }),
      eintrag({ nummer: null, name: "Stadtwerke" }),
    ]);
    expect(namen.slice(0, 3)).toEqual(["ohne-Datum_4711-Nordwerk-Software-GmbH.pdf", "ohne-Datum.pdf", "2026-04-14-Stadtwerke.pdf"]);
  });

  it("bildet aus Nummer und Name keinen Pfad und lässt unsichtbare Zeichen weg", async () => {
    const { namen } = await packe([
      eintrag({ nummer: "../../RE:1", name: "..\\..\\etc/passwd" }),
      // U+202E dreht die Schreibrichtung um und täuschte so eine andere Endung vor
      eintrag({ nummer: "RE\u00002", name: "Rechnung\u202Efdp.exe" }),
    ]);
    for (const name of namen) expect(name).not.toMatch(/[\\/:*?"<>|\p{C}]/u);
    expect(namen[1]).toBe("2026-04-14_RE-2-Rechnungfdp.exe.pdf");
  });

  it("nennt einen Eintrag ohne Datei nur in der CSV und packt weiter, wenn eine Datei nicht lesbar ist", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { namen, zeilen } = await packe([
      eintrag({ nummer: "RE-1", dateien: async () => [] }),
      eintrag({ nummer: "RE-2", dateien: () => Promise.reject(new Error("Datei fehlt im Speicher")) }),
      eintrag({ nummer: "RE-3" }),
    ]);
    expect(namen).toEqual(["2026-04-14_RE-3-Nordwerk-Software-GmbH.pdf", "rechnungen.csv"]);
    expect(zeilen[1]).toMatch(/^RE-1;.*;keine Datei$/);
    expect(zeilen[2]).toMatch(/^RE-2;.*;Datei nicht lesbar$/);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it("entschärft Formeln in der CSV", async () => {
    const { zeilen } = await packe([eintrag({ nummer: "=1+1", name: "@SUMME(A1)", dateien: async () => [] })]);
    expect(zeilen[1]).toMatch(/^'=1\+1;2026-04-14;'@SUMME\(A1\);/);
  });

  it("liest die Dateien erst, wenn sie an der Reihe sind, damit nie das ganze Archiv im Speicher liegt", async () => {
    const gelesen: string[] = [];
    const lazy = (nummer: string) =>
      eintrag({
        nummer,
        dateien: async () => {
          gelesen.push(nummer);
          return [pdf(nummer)];
        },
      });
    const strom = listenZip([lazy("RE-1"), lazy("RE-2"), lazy("RE-3")], "rechnungen.csv", new Date());
    await strom.next();
    expect(gelesen).toEqual(["RE-1"]);
    await strom.return(undefined);
    expect(gelesen).toEqual(["RE-1"]);
  });
});
