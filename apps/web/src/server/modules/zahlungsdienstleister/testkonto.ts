import type { PspAdapter } from "./adapter.ts";
import { adapterFuer } from "./anbieter.ts";
import { ZahlungsdienstleisterError } from "./psp-error.ts";

/*
 * Konten mit Testdaten eines Anbieters (#4175), nur in Entwicklungsumgebungen (STRIPE_ALLOW_TEST_KEYS). Übernommene Umsätze
 * lassen sich nicht löschen, deshalb kommen Testdaten nie zu echten Umsätzen und umgekehrt.
 */

/** Hinweis zu einem Konto beim Anbieter, das nur Testdaten liefert; sonst null */
export const testHinweis = (provider: string, accountId: string): string | null => adapterFuer(provider)?.testHinweis?.(accountId) ?? null;

/** Eine Verbindung bleibt bei echten Umsätzen oder bei Testdaten, auch vor dem ersten Abruf */
export function modusBeibehalten(adapter: PspAdapter, bisher: string, accountId: string) {
  const testdaten = testHinweis(adapter.provider, bisher) !== null;
  if (testdaten === (testHinweis(adapter.provider, accountId) !== null)) return;
  throw new ZahlungsdienstleisterError(
    testdaten
      ? "Diese Verbindung holt Testdaten; für einen Live-Schlüssel lege eine eigene Verbindung an."
      : "Diese Verbindung holt echte Umsätze; für einen Testschlüssel lege eine eigene Verbindung an.",
    { felder: adapter.felder.filter((f) => f.art === "geheim").map((f) => f.name) },
  );
}

/** Testdaten bekommen immer ein eigenes Konto: In einem gewählten können echte Umsätze stehen, auch ohne Quelle (Datei) */
export function eigenesTestkonto(provider: string, accountId: string, gewaehlt: string | null, erlaubt: (string | null | undefined)[]) {
  if (!gewaehlt || testHinweis(provider, accountId) === null || erlaubt.includes(gewaehlt)) return;
  throw new ZahlungsdienstleisterError("Testdaten bekommen ein eigenes Konto; wähle „Automatisch“.", { felder: ["bankAccountId"] });
}
