import { openAsBlob } from "node:fs";
import { appendFile, mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { BYTES_OVERHEAD, decryptBytes, encryptBytes, type Key } from "@speicherstadt/secrets";
import { env } from "./env.ts";
import { storageKey } from "./storage.ts";

/*
 * Wo die Bytes eines Uploads in Teilen liegen (teil-upload.ts), je Upload ein Ordner unter DOCUMENTS_DIR/teil-uploads.
 * Unverschlüsselt hängt jeder Teil an die Datei `daten` an, neben `meta.json`. Mit STORAGE_ENCRYPTION_KEY (#3434) liegt
 * jeder Teil verschlüsselt als eigene Datei `teile/<offset>`, ebenso `meta.json` mit dem Dateinamen; Zweck ist jeweils der
 * Pfad unter DOCUMENTS_DIR. So steht auch ein unfertiger Upload nicht im Klartext auf der Platte, und ein vertauschter
 * oder verschobener Teil lässt sich nicht öffnen.
 */

export const uploadWurzel = () => join(resolve(env().DOCUMENTS_DIR), "teil-uploads");

export interface TeilAblage {
  anlegen(id: string, meta: string): Promise<void>;
  meta(id: string): Promise<string>;
  /** Bytes des Uploads, die bisher angekommen sind */
  groesse(id: string): Promise<number>;
  anhaengen(id: string, offset: number, bytes: Uint8Array): Promise<void>;
  datei(id: string): Promise<Blob>;
  /** Pfad unter dem Ordner des Uploads, dessen Änderungszeit der letzte Teil setzt */
  zuletzt: string;
}

/** Ohne STORAGE_ENCRYPTION_KEY wie bisher, mit ihm verschlüsselt */
export function teilAblage(): TeilAblage {
  const schluessel = storageKey();
  return schluessel ? verschluesselt(schluessel) : klar;
}

const ordner = (id: string, ...pfad: string[]) => join(uploadWurzel(), id, ...pfad);

const klar: TeilAblage = {
  anlegen: async (id, meta) => {
    await mkdir(ordner(id), { recursive: true });
    await writeFile(ordner(id, "daten"), new Uint8Array());
    await writeFile(ordner(id, "meta.json"), meta);
  },
  meta: (id) => readFile(ordner(id, "meta.json"), "utf8"),
  groesse: async (id) => (await stat(ordner(id, "daten"))).size,
  anhaengen: (id, _offset, bytes) => appendFile(ordner(id, "daten"), bytes),
  datei: (id) => openAsBlob(ordner(id, "daten")),
  zuletzt: "daten",
};

function verschluesselt(schluessel: Key): TeilAblage {
  const zweck = (id: string, ...pfad: string[]) => ["teil-uploads", id, ...pfad].join("/");
  const oeffnen = async (id: string, ...pfad: string[]) => {
    const ergebnis = decryptBytes([schluessel], zweck(id, ...pfad), await readFile(ordner(id, ...pfad)));
    if (!ergebnis.ok) throw new Error("Ein Teil des Uploads lässt sich nicht öffnen");
    return ergebnis.bytes;
  };
  /** Die Teile nach ihrem Offset; ein halb geschriebener (`<offset>.tmp`) zählt nicht */
  const teile = async (id: string) =>
    (await readdir(ordner(id, "teile")))
      .filter((name) => /^\d+$/.test(name))
      .map(Number)
      .sort((a, b) => a - b);
  return {
    anlegen: async (id, meta) => {
      await mkdir(ordner(id, "teile"), { recursive: true });
      await writeFile(ordner(id, "meta.json"), encryptBytes(schluessel, zweck(id, "meta.json"), new TextEncoder().encode(meta)));
    },
    meta: async (id) => new TextDecoder().decode(await oeffnen(id, "meta.json")),
    groesse: async (id) => {
      const groessen = await Promise.all((await teile(id)).map(async (offset) => (await stat(ordner(id, "teile", String(offset)))).size - BYTES_OVERHEAD));
      return groessen.reduce((summe, groesse) => summe + groesse, 0);
    },
    anhaengen: async (id, offset, bytes) => {
      const ziel = ordner(id, "teile", String(offset));
      await writeFile(`${ziel}.tmp`, encryptBytes(schluessel, zweck(id, "teile", String(offset)), bytes));
      await rename(`${ziel}.tmp`, ziel);
    },
    // Entschlüsselt im Speicher, nie als Klartext auf der Platte: bei der größten Datei (500 MB) so viel Arbeitsspeicher
    datei: async (id) => new Blob(await Promise.all((await teile(id)).map((offset) => oeffnen(id, "teile", String(offset))))),
    zuletzt: "teile",
  };
}
