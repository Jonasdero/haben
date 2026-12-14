import { fileInUse, lockFileUse } from "./db/file-in-use.ts";
import { db } from "./db/index.ts";
import { removeFile } from "./storage.ts";

/**
 * Nach dem Commit des Löschens: nicht mehr genutzte Dateien aus dem Dokumentenspeicher nehmen. Unter der Sperre auf den
 * Hash noch einmal prüfen: Ein Datensatz, der die Datei inzwischen nutzt (Anhang, festgeschriebene Rechnung), war bei
 * der Prüfung in der Transaktion des Löschens noch nicht sichtbar. Wer unter derselben Sperre ablegt, hält sie, bis
 * seine Zeile steht (storeGeneratedPdf, storeAttachmentFile). Liegt in der Infrastruktur, weil Belege und Rechnungen
 * beide so löschen.
 */
export async function removeFiles(hashes: string[]): Promise<void> {
  for (const sha256 of hashes) {
    await db.transaction(async (tx) => {
      await lockFileUse(tx, sha256);
      if (!(await fileInUse(tx, sha256))) await removeFile(sha256);
    });
  }
}
