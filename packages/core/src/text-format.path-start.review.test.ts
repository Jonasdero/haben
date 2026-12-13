import { describe, expect, it } from "vitest";
import { customFooterRows, footerValues } from "./footer-template.ts";
import { plainFormattedText } from "./text-format.ts";

const values = footerValues({ name: "Testfirma", strasse: "Weg 1", plz: "20095", ort: "Hamburg", email: "a@example.org", steuernummer: "12/345/67890" });

// Je ein Fall wird rot, wenn `head` in pathEnds `\\` an `at` statt hinter den öffnenden Zeichen prüft, den einzelnen
// Backslash hinter ihnen statt an `at`, oder wenn PATH_START den Trenner nicht kennt.
describe("Anfang eines Pfads hinter Klammer und Trenner (#3006, TDD-Review, Gegenprobe)", () => {
  it("lässt einen UNC-Pfad hinter einer Klammer wörtlich", () => {
    expect(plainFormattedText("Ablage (\\\\nas\\belege)")).toBe("Ablage (\\\\nas\\belege)");
  });

  it("liest \\* hinter einer Klammer als Stern, nicht als Pfad ab Laufwerkswurzel", () => {
    expect(plainFormattedText("Preis (\\*) zzgl. MwSt.")).toBe("Preis (*) zzgl. MwSt.");
  });

  it("zeichnet in der Fußzeile eine URL hinter Leerzeichen und Trenner aus", () => {
    const [row] = customFooterRows(["Web: |*https://example.org*"], values, { alignValues: true })[0]!;
    expect(row!.runs).toEqual([{ text: "https://example.org", bold: true, italic: false, underline: false }]);
  });
});
