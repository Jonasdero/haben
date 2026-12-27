import { readFileSync } from "node:fs";
import { footerIssues } from "@haben/core";
import { describe, expect, it } from "vitest";

/*
 * Die Hinweise unter „Marke“ und „Website“ im Formular eines Markenprofils nennen den Platzhalter der Fußzeile (#245). Den
 * muss die Fußzeile kennen (docs/beleggestaltung.md, Fußzeile: `{marke}` und `{website}`), sonst lehnt das Speichern
 * der Fußzeile ihn als unbekannt ab.
 */

describe("Formular eines Markenprofils", () => {
  it("nennt in den Hinweisen nur Platzhalter, die die Fußzeile kennt", () => {
    const quelle = readFileSync(new URL("./MarkenprofilFelder.tsx", import.meta.url), "utf8");
    const genannt = [...quelle.matchAll(/hint="Für die Fußzeile \((\{[^}]*\})\)/g)].map(([, platzhalter]) => platzhalter!);

    expect(genannt).toHaveLength(2);
    expect(footerIssues([...genannt, "{steuernummer}"])).toEqual([]);
  });
});
