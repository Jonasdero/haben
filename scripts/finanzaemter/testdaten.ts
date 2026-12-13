/*
 * Kleine Finanzamtsdaten.xlsx für die Tests, im Aufbau der Datei von ELSTER (Stand 01.09.2026): je Land ein Blatt mit
 * Kopfzeile und den Spalten Finanzamtsnummer, Finanzamtsname, ÄnderungsInformationen, alle Zellen als Verweis auf
 * xl/sharedStrings.xml; die alte Fassung eines geänderten Finanzamts trägt „(alt)“ an der Nummer. Das letzte Blatt
 * „Allg. Information“ nennt den Datenstand. Jede Zelle trägt ihre Adresse (`r="B1"`); eine leere Zelle (`null`) fehlt im
 * XML wie bei Excel. Das Zip baut die Testhilfe aus packages/import: scripts/ ist kein Workspace,
 * und mit `linker = "isolated"` (bunfig.toml) sieht es fflate nur über ein Paket, das es mitbringt.
 */
import { zip } from "../../packages/import/src/sevdesk/export/testzip.ts";

export const KOPF = ["Finanzamtsnummer", "Finanzamtsname", "ÄnderungsInformationen"];

export const allgemein = (stand: string) => [
  ["Informationen zur Finanzamtsliste"],
  [`Dokumentation erzeugt mit Daten vom ${stand}(GEMFA 2.0 Datenbestand des BZSt vom ${stand}.) verglichen mit Daten von 15.04.2026`],
];

const xml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const bytes = (text: string) => new TextEncoder().encode(text);

/** Die xlsx aus Blättern mit Zeilen und Zellen */
export function finanzamtsdaten(...blaetter: (string | null)[][][]): Uint8Array<ArrayBuffer> {
  const texte = [...new Set(blaetter.flat(2))].filter((t) => t !== null);
  const zelle = (z: string | null, spalte: number, r: number) =>
    z === null ? "" : `<c r="${String.fromCharCode(65 + spalte)}${r}" t="s"><v>${texte.indexOf(z)}</v></c>`;
  const zeile = (zellen: (string | null)[], r: number) => `<row r="${r}">${zellen.map((z, spalte) => zelle(z, spalte, r)).join("")}</row>`;
  const blatt = (zeilen: (string | null)[][]) => `<worksheet><sheetData>${zeilen.map((z, i) => zeile(z, i + 1)).join("")}</sheetData></worksheet>`;
  const beziehungen = [
    '<Relationship Id="rId1" Target="sharedStrings.xml"/>',
    ...blaetter.map((_, i) => `<Relationship Id="rId${i + 2}" Target="worksheets/sheet${i + 1}.xml"/>`),
  ];
  return new Uint8Array(
    zip({
      "xl/sharedStrings.xml": bytes(`<sst>${texte.map((t) => `<si><t>${xml(t)}</t></si>`).join("")}</sst>`),
      "xl/_rels/workbook.xml.rels": bytes(`<Relationships>${beziehungen.join("")}</Relationships>`),
      ...Object.fromEntries(blaetter.map((zeilen, i) => [`xl/worksheets/sheet${i + 1}.xml`, bytes(blatt(zeilen))])),
    }),
  );
}
