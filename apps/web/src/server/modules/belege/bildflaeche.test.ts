import { describe, expect, it } from "vitest";
import { flaecheErlaubt } from "./bildflaeche.ts";

/* Kopf eines Fotos ohne Bilddaten (#4055): Schon die genannte Fläche entscheidet, ob Haben es dekodiert */

const png = (breite: number, hoehe: number) => {
  const b = Buffer.alloc(33);
  b.write("89504e470d0a1a0a0000000d49484452", "hex");
  b.writeUInt32BE(breite, 16);
  b.writeUInt32BE(hoehe, 20);
  return b;
};
/** Mit einem Exif-Abschnitt und einem Füllbyte vor dem Rahmenkopf, wie Kameras sie schreiben */
const jpg = (breite: number, hoehe: number) => {
  const rahmen = Buffer.from([0xff, 0xff, 0xc2, 0, 17, 8, 0, 0, 0, 0, 3, 0, 0, 0]);
  rahmen.writeUInt16BE(hoehe, 6);
  rahmen.writeUInt16BE(breite, 8);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 8, 1, 2, 3, 4, 5, 6, 0xff, 0xc4, 0, 3, 0]), rahmen]);
};
const webp = (art: string, schreiben: (b: Buffer) => void) => {
  const b = Buffer.alloc(40);
  b.write("RIFF", 0, "latin1");
  b.write(`WEBP${art}`, 8, "latin1");
  schreiben(b);
  return b;
};
const vp8x = (breite: number, hoehe: number) =>
  webp("VP8X", (b) => {
    b.writeUIntLE(breite - 1, 24, 3);
    b.writeUIntLE(hoehe - 1, 27, 3);
  });
const vp8 = (breite: number, hoehe: number) =>
  webp("VP8 ", (b) => {
    b.writeUInt16LE(breite, 26);
    b.writeUInt16LE(hoehe, 28);
  });
const vp8l = (breite: number, hoehe: number) => webp("VP8L", (b) => b.writeUInt32LE(breite - 1 + (hoehe - 1) * 2 ** 14, 21));

describe("Fläche eines Fotos vor dem Dekodieren", () => {
  it.each([
    ["png", png],
    ["jpg", jpg],
    ["webp", vp8x],
    ["webp", vp8],
    ["webp", vp8l],
  ] as const)("%s: ein Handyfoto ja, eine riesige Fläche nein", (format, bild) => {
    expect(flaecheErlaubt(bild(8_064, 6_048), format)).toBe(true);
    expect(flaecheErlaubt(bild(6_048, 8_064), format)).toBe(true);
    expect(flaecheErlaubt(bild(16_000, 16_000), format)).toBe(false);
  });

  it("nein, wenn der Kopf keine Fläche nennt oder zu einem anderen Format gehört", () => {
    expect(flaecheErlaubt(png(0, 100), "png")).toBe(false);
    expect(flaecheErlaubt(new Uint8Array(), "png")).toBe(false);
    expect(flaecheErlaubt(png(100, 100), "jpg")).toBe(false);
    expect(flaecheErlaubt(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]), "jpg")).toBe(false);
    expect(flaecheErlaubt(Buffer.alloc(1_000_000, 0xff), "jpg")).toBe(false);
    expect(
      flaecheErlaubt(
        webp("ABCD", () => undefined),
        "webp",
      ),
    ).toBe(false);
  });
});
