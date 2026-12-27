import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "./env.ts";

const IV_LENGTH = 12;
const TAG_LENGTH = 16;

function key(): Buffer {
  return Buffer.from(env().HABEN_ENCRYPTION_KEY, "base64");
}

/** AES-256-GCM; Ergebnis: IV | Tag | Chiffrat */
export function encrypt(plain: Uint8Array): Buffer {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decrypt(sealed: Uint8Array): Buffer {
  const buffer = Buffer.from(sealed);
  // Ein gekürzter Tag ließe sich mit wenigen Versuchen fälschen
  if (buffer.length < IV_LENGTH + TAG_LENGTH) throw new Error("Verschlüsselter Wert ist unvollständig.");
  const iv = buffer.subarray(0, IV_LENGTH);
  const tag = buffer.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
  const decipher = createDecipheriv("aes-256-gcm", key(), iv, { authTagLength: TAG_LENGTH });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(buffer.subarray(IV_LENGTH + TAG_LENGTH)), decipher.final()]);
}

/*
 * Gespeicherte Zugänge zu Anbietern (Banken, Zahlungsdienstleister, Stores, Marktplätze) nach einem neuen HABEN_ENCRYPTION_KEY,
 * etwa nach einer Wiederherstellung ohne den alten (#4118, #4189): Sie sind nicht mehr lesbar und werden neu eingetragen.
 */

/** Steht als Fehler an der Verbindung und kommt als Meldung, wenn eine Aktion den Zugang braucht */
export const ZUGANG_UNLESBAR =
  "Haben kann den gespeicherten Zugang nicht mehr lesen, etwa nach einem neuen HABEN_ENCRYPTION_KEY. Trag ihn vollständig neu ein.";

/** Der entschlüsselte Zugang als Text; null, wenn er sich mit dem Schlüssel dieser Installation nicht lesen lässt */
export function gespeicherterZugang(ciphertext: Uint8Array): string | null {
  try {
    return decrypt(ciphertext).toString("utf8");
  } catch {
    return null;
  }
}
