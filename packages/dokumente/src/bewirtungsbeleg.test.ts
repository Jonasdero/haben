import { PDFDocument } from "pdf-lib";
import { afterAll, describe, expect, it } from "vitest";
import { type Bewirtungsbeleg, bewirtungsbelegPdfData, buildBewirtungsbelegPdf } from "./bewirtungsbeleg.ts";
import { BEISPIEL_PNG } from "./layout-beispiele.ts";
import { createRenderClient } from "./render-client.ts";
import { lesbar } from "./test-pdf.ts";

/* Bewirtungsbeleg: die Angaben mit der Rechnung in einem PDF (#4055). Alle Daten sind erfunden. */

const beleg: Bewirtungsbeleg = {
  firma: { name: "Nordlicht Software GmbH", strasse: "Beispielweg 12", plz: "12345", ort: "Musterstadt" },
  rechnung: { aussteller: "Gasthaus Zur Linde", nummer: "2026-1187", datum: "2026-12-10", datei: "IMG_2041.jpg", sha256: "ab".repeat(32) },
  angaben: {
    occasion: "Abstimmung zum Relaunch der Website",
    participants: ["Max Mustermann", "Erika Muster, Muster GmbH"],
    place: "Gasthaus Zur Linde",
    day: "2026-12-10",
  },
  betraege: { gross: 9_000, tip: 600, currency: "EUR" },
  stand: "bestaetigt",
  // 20:15 Uhr in Berlin
  fassungen: [{ createdAt: new Date("2026-12-10T19:15:00Z"), person: "Max Mustermann", confirmed: true }],
  gebucht: null,
  storniert: null,
};
const zeilen = (b: Bewirtungsbeleg) => Object.fromEntries(bewirtungsbelegPdfData(b).rows.map((r) => [r.label, r.lines.join(" | ")]));
const png = { bytes: BEISPIEL_PNG, format: "png" as const };

const client = createRenderClient({ timeoutMs: 20_000 });
afterAll(() => client.close());

describe("Bewirtungsbeleg (#4055)", () => {
  it("nennt Tag, Ort, Anlass, Teilnehmer, Höhe mit Trinkgeld, Rechnung und wer bestätigt hat", () => {
    expect(zeilen(beleg)).toEqual({
      "Tag der Bewirtung": "10.12.2026",
      Ort: "Gasthaus Zur Linde",
      Anlass: "Abstimmung zum Relaunch der Website",
      Teilnehmer: "Max Mustermann | Erika Muster, Muster GmbH",
      Höhe: "90,00\u00a0€, davon 6,00\u00a0€ Trinkgeld",
      Rechnung: "Gasthaus Zur Linde, Nr. 2026-1187 vom 10.12.2026",
      Bestätigung: "Bestätigt am 10.12.2026, 20:15 von Max Mustermann",
    });
  });

  it("zeigt, was fehlt, und dass niemand bestätigt hat", () => {
    const offen = { ...beleg, angaben: { occasion: "", participants: [], place: "", day: null }, betraege: { gross: 8_400, tip: 0, currency: "EUR" } };
    expect(zeilen({ ...offen, stand: "unbestaetigt", fassungen: [{ ...beleg.fassungen[0]!, confirmed: false }] })).toMatchObject({
      Anlass: "fehlt",
      Teilnehmer: "fehlt",
      Ort: "fehlt",
      "Tag der Bewirtung": "fehlt",
      Höhe: "84,00\u00a0€",
      Bestätigung: "Nicht bestätigt",
      // Der Zeitpunkt der Erstellung gehört auch ohne Bestätigung auf das Blatt (BMF 19.11.2025, Rn. 22)
      Verlauf: "10.12.2026, 20:15: eingetragen von Max Mustermann",
    });
    expect(zeilen({ ...beleg, stand: "geaendert" }).Bestätigung).toBe("Seit der letzten Bestätigung geändert, danach nicht bestätigt");
  });

  it("macht eine Ergänzung nach dem Buchen, jede frühere Fassung und ein Storno sichtbar", () => {
    const fassungen = [
      { createdAt: new Date("2026-12-12T08:00:00Z"), person: "Max Mustermann", confirmed: true },
      { createdAt: new Date("2026-12-10T19:15:00Z"), person: null, confirmed: false },
    ];
    expect(zeilen({ ...beleg, fassungen, gebucht: new Date("2026-12-11T09:00:00Z"), storniert: new Date("2026-12-20T09:00:00Z") })).toMatchObject({
      Bestätigung: "Bestätigt am 12.12.2026, 09:00 von Max Mustermann, nach dem Buchen",
      "Beleg gebucht": "11.12.2026, 10:00",
      "Beleg storniert": "20.12.2026, 10:00",
      Verlauf: "10.12.2026, 20:15: eingetragen | 12.12.2026, 09:00: bestätigt von Max Mustermann, nach dem Buchen",
    });
  });

  it("nennt Beträge in fremder Währung ohne Eurozeichen", () => {
    expect(zeilen({ ...beleg, betraege: { gross: 9_000, tip: 600, currency: "CHF" } }).Höhe).toBe("90,00\u00a0CHF, davon 6,00\u00a0CHF Trinkgeld");
  });

  it("setzt die Seiten der Rechnung hinter die Angaben, mit Überschrift und Alternativtext", async () => {
    const pdf = await buildBewirtungsbelegPdf(client, beleg, { bilder: [png, png], hinweis: null });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(3);
    expect(await lesbar(pdf)).toEqual({ h1: ["Bewirtungsbeleg"], bilder: ["Rechnung, Seite 1 von 2", "Rechnung, Seite 2 von 2"], fenstertitel: true });
    // Gleiche Angaben, gleiches PDF: Das Jahresarchiv ändert sich nicht von Abruf zu Abruf
    expect(Buffer.from(await buildBewirtungsbelegPdf(client, beleg, { bilder: [png, png], hinweis: null })).equals(Buffer.from(pdf))).toBe(true);
  }, 30_000);

  it("ohne Bild der Rechnung, mit vielen Teilnehmern und Zeichen ohne Glyphe", async () => {
    const participants = Array.from({ length: 100 }, (_, i) => `Gast ${i + 1} 🎄, Muster GmbH`);
    const pdf = await buildBewirtungsbelegPdf(
      client,
      { ...beleg, angaben: { ...beleg.angaben, participants } },
      { bilder: [], hinweis: "Die Rechnung ist eine E-Rechnung." },
    );
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(1);
  }, 30_000);
});
