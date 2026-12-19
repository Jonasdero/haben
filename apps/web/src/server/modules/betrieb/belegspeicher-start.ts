/*
 * Prüfung beim Start (#3434): Passt STORAGE_ENCRYPTION_KEY nicht zu dem, was im Verzeichnis der Belegdateien liegt,
 * startet Haben nicht. Sonst fehlten Belege, die nur im anderen Schema liegen, ohne dass es auffällt. Ein gemischter
 * Bestand, etwa nach einer abgebrochenen Umstellung, und ein falscher Schlüssel fallen so auf.
 */

/** Was im Verzeichnis liegt: unverschlüsselte Dateien und die Kennungen der Schlüssel, unter denen verschlüsselte liegen */
export type Belegbestand = { unverschluesselt: boolean; verschluesselt: string[] };

const UMSTELLEN = "Zum Umstellen bei angehaltener App „haben dateien-umstellen“ aufrufen (Doku: Belegdateien verschlüsseln).";
const ALT = "den bisherigen Schlüssel dafür als STORAGE_ENCRYPTION_KEY_OLD eintragen";

/** `null`, wenn der Bestand zur Einstellung passt; sonst die Meldung. `id` ist die Kennung des eigenen Schlüssels. */
export function belegspeicherPruefen(bestand: Belegbestand, id: string | undefined): string | null {
  const andere = bestand.verschluesselt.filter((kennung) => kennung !== id);
  const kopf = "Haben startet nicht: Die Belegdateien passen nicht zu STORAGE_ENCRYPTION_KEY.";
  if (andere.length > 0) {
    const liegen = `Dateien liegen verschlüsselt unter dem Schlüssel ${andere.join(", ")}`;
    return id === undefined
      ? `${kopf} ${liegen}, STORAGE_ENCRYPTION_KEY ist aber nicht gesetzt. Den Schlüssel wieder eintragen, oder zum Entschlüsseln ${ALT}. ${UMSTELLEN}`
      : `${kopf} ${liegen}, eingetragen ist ${id}. Den richtigen Schlüssel eintragen, oder zum Wechseln ${ALT}. ${UMSTELLEN}`;
  }
  if (id !== undefined && bestand.unverschluesselt) {
    return `${kopf} Dateien liegen unverschlüsselt, STORAGE_ENCRYPTION_KEY ist aber gesetzt (${id}). Den Schlüssel entfernen, oder die Dateien verschlüsseln. ${UMSTELLEN}`;
  }
  return null;
}
