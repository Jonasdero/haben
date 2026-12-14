/**
 * Ein einseitiges PDF mit Textzeilen in Helvetica, als Datei für Belege und den Vertrag eines Dauerbelegs in den
 * Testdaten. Von Hand gebaut statt mit Typst: Es braucht keine Schriften und rendert in jeder Vorschau. Der Text steht
 * in WinAnsiEncoding (Latin-1 für Umlaute und €), die Offsets der Querverweistabelle zählen Bytes.
 * https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf (7.5 Dateiaufbau, D.2 WinAnsiEncoding)
 */
export function belegPdf(zeilen: readonly string[]): Uint8Array {
  const text = (zeile: string) => zeile.replace(/[\\()]/g, "\\$&").replace(/€/g, "\\200");
  const inhalt = ["BT", "/F1 11 Tf", "14 TL", "56 780 Td", ...zeilen.map((zeile) => `(${text(zeile)}) '`), "ET"].join("\n");
  const objekte = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${Buffer.byteLength(inhalt, "latin1")} >>\nstream\n${inhalt}\nendstream`,
  ];
  const kopf = "%PDF-1.4\n";
  const teile = objekte.map((objekt, i) => `${i + 1} 0 obj\n${objekt}\nendobj\n`);
  const laengen = teile.map((teil) => Buffer.byteLength(teil, "latin1"));
  const offsets = laengen.map((_, i) => Buffer.byteLength(kopf, "latin1") + laengen.slice(0, i).reduce((summe, laenge) => summe + laenge, 0));
  const xref = offsets.at(-1)! + laengen.at(-1)!;
  const tabelle = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  const pdf = `${kopf}${teile.join("")}xref\n0 ${objekte.length + 1}\n0000000000 65535 f \n${tabelle}trailer\n<< /Size ${objekte.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, "latin1"));
}
