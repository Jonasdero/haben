import type { Locator, Page } from "@playwright/test";

declare global {
  interface Window {
    vorschauBilderImTest: Map<string, Blob>;
  }
}

/** Das ausgelieferte Blatt direkt am Bild prüfen. Ein zusätzlicher fetch auf die Blob-URL wäre ein Verbindungsaufbau. */
export async function vorschauBilderMerken(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const bilder = new Map<string, Blob>();
    window.vorschauBilderImTest = bilder;
    const anlegen = URL.createObjectURL.bind(URL);
    const freigeben = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (objekt) => {
      const url = anlegen(objekt);
      if (objekt instanceof Blob && objekt.type === "image/svg+xml") bilder.set(url, objekt);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      bilder.delete(url);
      freigeben(url);
    };
  });
}

export function vorschauSvg(bild: Locator): Promise<string> {
  return bild.evaluate((img: HTMLImageElement) => {
    const blob = window.vorschauBilderImTest.get(img.src);
    if (!blob) throw new Error("Zur angezeigten Vorschau fehlt das SVG.");
    return blob.text();
  });
}
