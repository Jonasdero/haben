import { DEFAULT_OPTIONS, EINGEBAUTE_LAYOUTS, layoutVarianten } from "@haben/core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { dunningPdfData } from "./dunning.ts";
import { layoutTemplate, pdfData, templateInputs } from "./pdf.ts";
import { createRenderClient } from "./render-client.ts";
import { sampleDocument, sampleSeller } from "./samples.ts";
import type { Buyer } from "./types.ts";
import { PACKAGE_DIR } from "./typst-compiler.ts";

/*
 * Das Anschriftfeld endet nach DIN 5008 Form B 90 mm von oben. Hat der Empfängerblock mehr als sechs Zeilen (Abteilung, c/o und
 * Land, ein langer Firmenname, #3958), rückt er nach oben: Die letzte Zeile, das Land, steht dort, wo sonst die sechste steht.
 * Gemessen mit pdftotext -bbox, 1 mm Luft für die Unterlänge der Schriftbox.
 */
const templates = join(PACKAGE_DIR, "templates");
const client = createRenderClient({ timeoutMs: 20_000 });
afterAll(() => client.close());

let vorhanden = true;
try {
  execFileSync("pdftotext", ["-v"], { stdio: "ignore" });
} catch {
  vorhanden = false;
}

/** Unterkante des Wortes in mm von oben auf der ersten Seite */
function unterkante(pdf: Uint8Array, wort: string): number {
  const dir = mkdtempSync(join(tmpdir(), "haben-anschrift-"));
  try {
    writeFileSync(join(dir, "beleg.pdf"), pdf);
    const html = execFileSync("pdftotext", ["-bbox", "-f", "1", "-l", "1", join(dir, "beleg.pdf"), "-"], { encoding: "utf8" });
    return (Number(html.match(new RegExp(`yMax="([\\d.]+)">${wort}</word>`))?.[1]) * 25.4) / 72;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const sechsZeilen: Buyer = {
  name: "Nordwerk GmbH",
  strasse: "Hafenweg 3",
  plz: "1010",
  ort: "Wien",
  land: "AT",
  ansprechpartner: { name: "Mara Beispiel", abteilung: "Einkauf" },
};
const siebenZeilen: Buyer = { ...sechsZeilen, adresszusatz: "c/o Musterhaus" };
const mitUmbruch: Buyer = { ...siebenZeilen, name: "Nordwerk Gesellschaft für maritime Anlagen und Hafenlogistik Verwaltungs GmbH & Co. KG" };

const belege = {
  beleg: (buyer: Buyer) => pdfData(sampleDocument({ buyer })),
  mahnung: (buyer: Buyer) =>
    dunningPdfData({
      level: 1,
      date: "2026-10-16",
      dueDate: "2026-10-26",
      seller: sampleSeller,
      buyer,
      invoice: { number: "2026-034", issueDate: "2026-09-02", dueDate: "2026-09-16" },
      amounts: { open: 10_000, fee: 0, flatFee: 0, interest: 0, interestRate: 0, interestDays: 0, total: 10_000 },
      intro: "Bitte zahlen.",
      closing: "",
    }),
};

describe.skipIf(!vorhanden)("Empfängerblock mit mehr als sechs Zeilen bleibt im Anschriftfeld (#3958)", () => {
  async function erwarteImFenster(vorlage: "beleg" | "mahnung", datei: string, letterhead: Parameters<typeof templateInputs>[1]) {
    const land = async (buyer: Buyer) => {
      const data = templateInputs(belege[vorlage](buyer), letterhead);
      return unterkante(await client.renderPdf({ workspace: templates, main: join(templates, datei), data, files: [] }, "2026-10-16"), "ÖSTERREICH");
    };
    const sechste = await land(sechsZeilen);
    expect(sechste).toBeLessThan(91);
    expect(await land(siebenZeilen)).toBeCloseTo(sechste, 1);
    expect(await land(mitUmbruch)).toBeCloseTo(sechste, 1);
  }

  for (const vorlage of ["beleg", "mahnung"] as const) {
    for (const layout of EINGEBAUTE_LAYOUTS)
      it(`${vorlage}, ${layout.id} in allen Varianten`, async () => {
        for (const optionen of layoutVarianten(layout)) {
          const letterhead = { options: { ...DEFAULT_OPTIONS }, layout: { id: layout.id, optionen } };
          await erwarteImFenster(vorlage, layoutTemplate(vorlage, letterhead), letterhead);
        }
      });

    it(`${vorlage} ohne Layout`, () => erwarteImFenster(vorlage, vorlage === "beleg" ? "rechnung.typ" : "mahnung.typ", { options: { ...DEFAULT_OPTIONS } }));
  }
});
