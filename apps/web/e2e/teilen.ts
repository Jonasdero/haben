import type { Page } from "@playwright/test";

type Geteilt = { name: string; type: string; anfang: string }[];

/**
 * Stellt das Teilen-Menü nach, das Chromium unter Linux nicht hat, und merkt sich, was ankommt. Mit `fehler` lehnt es ab:
 * `AbortError` ist Abbrechen, `NotAllowedError` eine Datei, die der Browser nicht teilt.
 */
export async function teilenNachstellen(page: Page, fehler?: "AbortError" | "NotAllowedError") {
  await page.addInitScript((name) => {
    const geteilt: Geteilt[] = [];
    const lesen = async (datei: File) => ({ name: datei.name, type: datei.type, anfang: (await datei.text()).slice(0, 5) });
    Object.assign(window, { geteilt });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: (data?: ShareData) => Boolean(data?.files?.length) });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data: ShareData) => {
        if (!navigator.userActivation.isActive) throw new DOMException("Kein Tipp", "NotAllowedError");
        geteilt.push(await Promise.all((data.files ?? []).map(lesen)));
        if (name) throw new DOMException("Nachgestellt", name);
      },
    });
  }, fehler);
}

export const geteilt = (page: Page) => page.evaluate(() => (window as unknown as { geteilt: Geteilt[] }).geteilt);
