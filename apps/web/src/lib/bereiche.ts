import { NAV_GROUPS } from "./navigation.ts";

/*
 * Einstellungen › Bereiche (#266). Ausblenden nimmt nur Menüpunkte aus Navigation und Schnellsuche und die Knöpfe, die
 * dorthin führen; Daten, Buchungen, Auswertungen, API und direkte Links bleiben. Gespeichert wird je Menüpunkt sein Pfad
 * (`/kasse`) und je Funktion ohne Menüpunkt ihr Name (`mahnwesen`). Menüpunkte mit `fest` (lib/navigation.ts) lassen sich
 * nicht ausblenden: Ohne sie geht keine Buchhaltung.
 */

/** Funktionen ohne eigenen Menüpunkt, nur Knöpfe und Reiter */
export const FUNKTIONEN = [
  { id: "rechnungserstellung", label: "Rechnungen schreiben", wirkung: "Knöpfe, um eine Rechnung zu schreiben, abzurechnen oder zu kopieren" },
  { id: "mahnwesen", label: "Mahnwesen", wirkung: "Reiter und Knöpfe zum Mahnen" },
] as const;

export type FunktionId = (typeof FUNKTIONEN)[number]["id"];

/** Was ein Menüpunkt außer sich selbst ausblendet */
export const MENUEPUNKT_WIRKUNG: Readonly<Record<string, string>> = {
  "/auftragsbestaetigungen": "Blendet auch die Knöpfe am Angebot aus",
  "/leistungen": "Blendet auch den Knopf am Kontakt aus",
  "/lieferscheine": "Blendet auch den Knopf an der Auftragsbestätigung aus",
  "/textbausteine": "Blendet auch den Link in den Firmendaten aus",
};

/** Alles, was sich ausblenden lässt: die Funktionen und jeder Menüpunkt ohne `fest` */
export const AUSBLENDBAR = [...FUNKTIONEN.map((f) => f.id), ...NAV_GROUPS.flatMap((g) => g.links.filter((l) => !l.fest).map((l) => l.to))] as [
  string,
  ...string[],
];

/**
 * Fragen der Einrichtung, je eine für mehrere Menüpunkte oder eine Funktion. Vor den einzelnen Menüpunkten
 * stand statt der Pfade die `id` der Frage in der Datenbank und in Exporten des Instanzwechsels; `ausblendungLesen`
 * übersetzt sie mit `ausblenden`. Deshalb die `id` nie umbenennen und `ausblenden` einer alten Frage nicht kürzen.
 */
export const BEREICHE = [
  { id: "rechnungserstellung", frage: "Schreibst du deine Rechnungen mit Haben?", wirkung: FUNKTIONEN[0].wirkung, ausblenden: ["rechnungserstellung"] },
  { id: "mahnwesen", frage: "Mahnst du mit Haben?", wirkung: FUNKTIONEN[1].wirkung, ausblenden: ["mahnwesen"] },
  { id: "artikel", frage: "Nutzt du einen Artikelkatalog?", wirkung: "Im Menü: Artikel", ausblenden: ["/artikel"] },
  { id: "zeiteintraege", frage: "Erfasst du Zeiten für deine Kunden?", wirkung: "Im Menü: Zeiteinträge", ausblenden: ["/leistungen"] },
  { id: "textbausteine", frage: "Nutzt du Textbausteine?", wirkung: "Im Menü: Textbausteine", ausblenden: ["/textbausteine"] },
  {
    id: "angebote",
    frage: "Schreibst du Angebote?",
    wirkung: "Im Menü: Angebote, Auftragsbestätigungen, Lieferscheine",
    ausblenden: ["/angebote", "/auftragsbestaetigungen", "/lieferscheine"],
  },
  { id: "personal", frage: "Hast du Angestellte oder Minijobber?", wirkung: "Im Menü: Lohn, SV-Meldeportal", ausblenden: ["/lohn", "/sv-meldeportal"] },
  { id: "kasse", frage: "Nimmst du Bargeld ein?", wirkung: "Im Menü: Kasse", ausblenden: ["/kasse"] },
  { id: "lastschriften", frage: "Ziehst du Geld per Lastschrift ein?", wirkung: "Im Menü: Lastschriften", ausblenden: ["/lastschriften"] },
  { id: "anlagen", frage: "Hast du Anlagegüter oder Darlehen?", wirkung: "Im Menü: Anlagen, Darlehen", ausblenden: ["/anlagen", "/darlehen"] },
] as const;

export type BereichId = (typeof BEREICHE)[number]["id"];

export const BEREICH_IDS = BEREICHE.map((b) => b.id) as [BereichId, ...BereichId[]];

/**
 * Gespeicherte Auswahl, wie sie gilt: Namen alter Stände (eine Frage statt der Menüpunkte) werden zu ihren Menüpunkten,
 * Unbekanntes und feste Menüpunkte fallen weg; sortiert und ohne Doppelte
 */
export function ausblendungLesen(gespeichert: readonly unknown[]): string[] {
  const gueltig = new Set<string>(AUSBLENDBAR);
  const ergebnis = new Set<string>();
  for (const wert of gespeichert) {
    if (typeof wert !== "string") continue;
    const alt = BEREICHE.find((b) => b.id === wert);
    for (const schluessel of gueltig.has(wert) ? [wert] : (alt?.ausblenden ?? [])) ergebnis.add(schluessel);
  }
  return [...ergebnis].sort();
}

/** Antwort auf eine Frage nach dem, was ausgeblendet ist: alles aus „nein“, nichts aus „ja“, ein Teil offen (undefined) */
export function antwortNachAusblendung(id: BereichId, ausgeblendet: readonly string[]): boolean | undefined {
  const { ausblenden } = BEREICHE.find((b) => b.id === id)!;
  const aus = ausblenden.filter((s) => ausgeblendet.includes(s)).length;
  if (aus === ausblenden.length) return false;
  return aus === 0 ? true : undefined;
}

/**
 * Nach den Fragen: „Nein“ blendet alle Menüpunkte der Frage aus, „Ja“ zeigt sie, ohne Antwort bleibt jeder, wie er war;
 * so bleibt eine Auswahl einzelner Menüpunkte beim erneuten Durchgehen stehen
 */
export function ausblendungNachAntworten(ausgeblendet: readonly string[], antworten: Partial<Record<BereichId, boolean>>): string[] {
  const ergebnis = new Set(ausblendungLesen(ausgeblendet));
  for (const { id, ausblenden } of BEREICHE) {
    const antwort = antworten[id];
    if (antwort === undefined) continue;
    for (const schluessel of ausblenden) {
      if (antwort) ergebnis.delete(schluessel);
      else ergebnis.add(schluessel);
    }
  }
  return [...ergebnis].sort();
}
