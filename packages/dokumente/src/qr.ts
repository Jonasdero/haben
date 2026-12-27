import { girocodePayload, type GirocodeInput } from "@haben/core";
import { encode } from "uqr";

/** QR-Code als SVG, Fehlerkorrektur M; optional mit Ruhezone, die Module als ein Pfad */
export function qrSvg(text: string, border = 0, minVersion = 1): string {
  const { size, data } = encode(text, { ecc: "M", border, minVersion });
  let path = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (data[y]?.[x]) path += `M${x} ${y}h1v1h-1z`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#000" d="${path}"/></svg>`;
}

/** Wie qrSvg, aber mindestens so fein wie der Code daneben (ohne Ruhezone): gleich groß gedruckt wirkte der kürzere Inhalt sonst gröber */
export function qrSvgNeben(text: string, nachbar: string | null): string {
  const size = Number(nachbar?.match(/viewBox="0 0 (\d+) /)?.[1]);
  // Ein QR-Code der Version v hat 17 + 4v Module je Seite
  return qrSvg(text, 0, size ? (size - 17) / 4 : 1);
}

/** GiroCode als SVG oder null, wenn die Angaben nicht für einen Code reichen */
export function girocodeSvg(input: GirocodeInput): string | null {
  const payload = girocodePayload(input);
  return payload ? qrSvg(payload) : null;
}
