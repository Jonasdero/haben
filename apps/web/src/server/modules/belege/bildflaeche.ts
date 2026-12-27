/*
 * Fläche eines Fotos aus seinem Dateikopf, ohne es zu dekodieren (#4055): Eine kleine Datei kann eine riesige Fläche nennen,
 * und erst beim Dekodieren belegt sie Speicher, vier Byte je Pixel.
 */

/** Fotos aus Handys haben bis zu 50 Megapixel; bei den PDFs begrenzt der Leser die Fläche (pdf-leser.ts) */
const MAX_PIXEL = 64_000_000;

/** IHDR ist der erste Abschnitt: https://www.w3.org/TR/png-3/#11IHDR */
function png(b: Buffer): number | null {
  return b.length >= 24 && b.toString("hex", 0, 16) === "89504e470d0a1a0a0000000d49484452" ? b.readUInt32BE(16) * b.readUInt32BE(20) : null;
}

/** Marken SOF0 bis SOF15; C4, C8 und CC sind keine (ITU-T T.81, Tabelle B.1) */
const istRahmen = (marke: number) => marke >= 0xc0 && marke <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marke);

/** Höhe und Breite stehen im Rahmenkopf (ITU-T T.81, B.2.2); davor liegen Abschnitte mit eigener Länge, etwa Exif */
function jpeg(b: Buffer): number | null {
  // let: die Stelle des Parsers; jeder Schritt rückt sie weiter, spätestens am Ende der Datei ist Schluss
  let ab = 2;
  while (ab + 9 <= b.length && b[ab] === 0xff) {
    const marke = b[ab + 1]!;
    if (istRahmen(marke)) return b.readUInt16BE(ab + 5) * b.readUInt16BE(ab + 7);
    // Füllbytes vor einer Marke sind erlaubt (B.1.1.2)
    ab += marke === 0xff ? 1 : 2 + b.readUInt16BE(ab + 2);
  }
  return null;
}

/** Drei Arten von WebP: https://developers.google.com/speed/webp/docs/riff_container */
function webp(b: Buffer): number | null {
  if (b.length < 30 || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WEBP") return null;
  switch (b.toString("latin1", 12, 16)) {
    case "VP8X":
      return (b.readUIntLE(24, 3) + 1) * (b.readUIntLE(27, 3) + 1);
    case "VP8 ":
      return (b.readUInt16LE(26) & 0x3fff) * (b.readUInt16LE(28) & 0x3fff);
    case "VP8L": {
      const masse = b.readUInt32LE(21);
      return ((masse & 0x3fff) + 1) * (((masse >>> 14) & 0x3fff) + 1);
    }
    default:
      return null;
  }
}

const LESER = { png, jpg: jpeg, webp };

/** Passt das Bild in den Speicher? Nein auch, wenn der Kopf keine Fläche nennt */
export function flaecheErlaubt(bytes: Uint8Array, format: keyof typeof LESER): boolean {
  const pixel = LESER[format](Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return pixel !== null && pixel > 0 && pixel <= MAX_PIXEL;
}
