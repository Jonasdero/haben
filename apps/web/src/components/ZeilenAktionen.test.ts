import { describe, expect, it } from "vitest";
import { baueZeilenMenue, entwurfLoeschenPunkt } from "./ZeilenAktionen.tsx";

describe("baueZeilenMenue", () => {
  it("lässt PDF-Einträge auf dem Desktop weg, wenn die Direktknöpfe sichtbar sind", () => {
    const items = [{ key: "copy", label: "Duplizieren", onSelect: () => {} }];
    expect(baueZeilenMenue({ pdfUrl: "/api/rechnung/1/pdf", items, includePdf: false })).toEqual(items);
  });

  it("setzt PDF-Download und Drucken auf schmalen Bildschirmen mit Trenner vor die übrigen Aktionen", () => {
    const result = baueZeilenMenue({
      pdfUrl: "/api/angebot/1",
      items: [{ key: "copy", label: "Duplizieren", onSelect: () => {} }],
      includePdf: true,
    });
    expect(result.map((i) => i.key)).toEqual(["pdf-download", "pdf-print", "copy"]);
    expect(result[0]?.href).toBe("/api/angebot/1?download");
    expect(result[1]?.href).toBe("/api/angebot/1");
    expect(result[1]?.newTab).toBe(true);
    expect(result[2]?.trenner).toBe(true);
  });

  it("sperrt nur Aktionen ohne Link während busy", () => {
    const result = baueZeilenMenue({
      pdfUrl: "/api/rechnung/1/pdf",
      items: [
        { key: "open", label: "Öffnen", href: "/rechnungen/1" },
        { key: "copy", label: "Duplizieren", onSelect: () => {} },
      ],
      includePdf: false,
      busy: true,
    });
    expect(result[0]?.disabled).toBeUndefined();
    expect(result[1]?.disabled).toBe(true);
  });

  it("gibt ohne pdfUrl auch bei includePdf nur die vorhandenen Aktionen zurück", () => {
    const items = [{ key: "open", label: "Entwurf öffnen", href: "/lieferscheine/1" }];
    expect(baueZeilenMenue({ items, includePdf: true })).toEqual(items);
  });
});

describe("Teilen im Menü der Zeile (#4054)", () => {
  const items = [{ key: "open", label: "Öffnen", href: "/angebote/1" }];
  const onTeilen = () => {};

  it("steht am Handy zwischen Herunterladen und Drucken", () => {
    const punkte = baueZeilenMenue({ pdfUrl: "/api/angebot/1", items, includePdf: true, onTeilen });
    expect(punkte.map((punkt) => punkt.key)).toEqual(["pdf-download", "share", "pdf-print", "open"]);
    expect(punkte[1]).toMatchObject({ label: "Teilen", onSelect: onTeilen });
  });

  it("steht am Desktop allein über den übrigen Punkten", () => {
    const punkte = baueZeilenMenue({ pdfUrl: "/api/angebot/1", items, onTeilen });
    expect(punkte.map((punkt) => punkt.key)).toEqual(["share", "open"]);
    expect(punkte[1]?.trenner).toBe(true);
  });

  it("fehlt, wenn der Browser es nicht kann oder es ein Entwurf ist", () => {
    expect(baueZeilenMenue({ pdfUrl: "/api/angebot/1", items, includePdf: true, onTeilen: undefined }).map((punkt) => punkt.key)).not.toContain("share");
  });
});

describe("entwurfLoeschenPunkt", () => {
  it("steht rot und abgesetzt im Menü und ruft nur die Rückfrage auf", () => {
    const gefragt: string[] = [];
    const punkt = entwurfLoeschenPunkt(() => gefragt.push("rueckfrage"));
    expect(punkt).toMatchObject({ label: "Entwurf löschen", icon: "trash", danger: true, trenner: true });
    punkt.onSelect?.();
    expect(gefragt).toEqual(["rueckfrage"]);
  });
});
