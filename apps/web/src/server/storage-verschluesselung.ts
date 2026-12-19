import { createHmac } from "node:crypto";
import type { Verschluesselung } from "@speicherstadt/gobd-kern/dateispeicher";
import { decryptBytes, deriveKey, encryptBytes, type Key, parseKey } from "@speicherstadt/secrets";

/*
 * Verschlüsselung der Belegdateien mit STORAGE_ENCRYPTION_KEY (#3434), getrennt von HABEN_ENCRYPTION_KEY wie in #765
 * festgelegt. Format von @speicherstadt/secrets: je Datei ein eigener, abgeleiteter Schlüssel, der Name der Datei in den
 * authentifizierten Daten. Den Namen bildet ein HMAC des Hashes; er verrät den Hash nicht und hängt am Schlüssel.
 */

/** Zweck des abgeleiteten Schlüssels für die Namen; ein anderer Zweck gäbe andere Namen, also nie ändern */
const NAMEN = "belege-namen";

/** Der Schlüssel aus base64, wie ihn `openssl rand -base64 32` ausgibt, oder `undefined`, wenn der Wert keiner ist */
export function speicherSchluessel(base64: string): Key | undefined {
  const ergebnis = parseKey(base64);
  return ergebnis.ok ? ergebnis.key : undefined;
}

export function belegVerschluesselung(schluessel: Key): Verschluesselung {
  const namen = deriveKey(schluessel, NAMEN);
  return {
    id: schluessel.id,
    name: (sha256) => createHmac("sha256", namen).update(sha256).digest("hex"),
    verschluesseln: (klartext, name) => encryptBytes(schluessel, name, klartext),
    entschluesseln: (chiffrat, name) => {
      const ergebnis = decryptBytes([schluessel], name, chiffrat);
      return ergebnis.ok ? ergebnis.bytes : undefined;
    },
  };
}
