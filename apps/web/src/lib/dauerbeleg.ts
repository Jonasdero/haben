import { type Allocation, dauerbelegText, flaechenTeile, formatDecimal, parseEuro, PRIVATENTNAHME, RECURRING_PLACEHOLDERS } from "@haben/core";
import type { DauerbelegValues } from "../components/DauerbelegForm.tsx";
import { parseIso } from "./date-input.ts";
import { aendereBetragszeile, betragszeileAus, type Betragszeile } from "./betragszeile.ts";
import { flaecheAlsAllocation, LEERE_FLAECHE, type FlaecheText } from "./flaeche.ts";
import { type PlaceholderGroup, placeholderGroups } from "./placeholders.ts";

/** Vorlage als JSON und Vertrag als Datei für die Server Function saveDauerbeleg */
export function dauerbelegFormData(id: string | null, values: DauerbelegValues, file: File | null): FormData {
  const data = new FormData();
  if (id) data.set("id", id);
  data.set("vorlage", JSON.stringify(values));
  if (file) data.set("datei", file);
  return data;
}

/**
 * Platzhalter in Vertragsnummer und Notiz (#2855) fürs Feld, mit ihrem Wert am nächsten Termin. Ohne gültiges Datum nur
 * die Namen: Haben setzt sie erst mit dem Termin jedes Belegs ein.
 */
export function dauerbelegPlatzhalter(termin: string): PlaceholderGroup[] {
  // Bezug ist allein der Termin: {zeitraum} ist immer dessen Monat, nie ein Quartal oder eine Woche wie in der Rechnung
  const katalog = { ...RECURRING_PLACEHOLDERS, zeitraum: { ...RECURRING_PLACEHOLDERS.zeitraum, description: "Monat des Termins, z. B. November 2026" } };
  if (!parseIso(termin)) return placeholderGroups(katalog);
  const werte = Object.fromEntries(Object.keys(katalog).map((name) => [name, dauerbelegText(`{${name}}`, termin)]));
  return placeholderGroups(katalog, werte);
}

/** Eine Betragszeile einer Vorlage, wie das Formular sie speichert (#1975) */
export type VorlagenBetrag = DauerbelegValues["amounts"][number];

type VorlagenKategorie<Kategorie extends string = string> = { gewaehlt: Kategorie; geladen: string };

/**
 * Die Kategorie, die eine Zeile der Vorlage beim Speichern trägt (#2816, #2875): Eine eigene Position bleibt; eine Zeile ohne
 * eigene Kategorie und eine, die noch die geladene Kategorie trägt, folgt der gewählten. Das Formular zeigt und prüft je Zeile
 * dieselbe Kategorie — sonst stünde an einer Zeile „Miete“, die als etwas anderes gespeichert würde, und eine Fläche dort ließe
 * sich nicht mehr speichern.
 */
export function zeilenKategorie<Kategorie extends string>(eigene: Kategorie | null | undefined, vorlage: VorlagenKategorie<Kategorie>): Kategorie {
  return eigene === null || eigene === undefined || eigene === vorlage.geladen ? vorlage.gewaehlt : eigene;
}

/**
 * Beträge einer Vorlage beim Speichern (#1975). Jede Zeile ist eine Position mit Kategorie: Eine Zeile ohne eigene
 * Kategorie (neu angelegt oder „+ Steuersatz“) bekommt die Kategorie der Vorlage. Wechselt die Kategorie der Vorlage,
 * ziehen die Zeilen mit, die bisher nur die Kategorie der Vorlage trugen; eine eigene Position (etwa die Entnahme)
 * bleibt stehen. Ohne das zeigte die Vorlage die neue Kategorie, während jeder neue Beleg weiter auf das alte Konto buchte.
 * Schlüssel und Verweis einer Zeile gehen mit; passt ein Verweis nicht mehr (Zeile entfernt, anderer Satz, selbst keine
 * Entnahme mehr), fällt er weg, denn maßgeblich ist der Betrag der Entnahme, nicht der Verweis.
 */
export function vorlagenBetraege<Kategorie extends string>(
  betraege: readonly { taxRate: VorlagenBetrag["taxRate"]; net: number; tax: number }[],
  zeilen: readonly {
    category?: Kategorie | null;
    description?: string;
    zeilenKey?: string;
    parentKey?: string | null;
    allocation?: Allocation | null;
  }[],
  vorlage: VorlagenKategorie<Kategorie>,
): {
  taxRate: VorlagenBetrag["taxRate"];
  net: number;
  tax: number;
  category: Kategorie;
  description: string;
  key?: string;
  parentKey?: string;
  allocation?: Allocation;
}[] {
  const gespeichert = betraege.map((betrag, i) => {
    const { category, description, zeilenKey, allocation } = zeilen[i] ?? {};
    const eigene = category ?? null;
    return {
      ...betrag,
      category: zeilenKategorie(eigene, vorlage),
      description: description ?? "",
      ...(zeilenKey ? { key: zeilenKey } : {}),
      ...(allocation ? { allocation } : {}),
    };
  });
  return gespeichert.map((zeile, i) => {
    const parentKey = zeilen[i]?.parentKey;
    const ausgang = parentKey ? gespeichert.find((z) => z.key === parentKey) : undefined;
    const passt = ausgang && zeile.category === PRIVATENTNAHME && ausgang.category !== PRIVATENTNAHME && ausgang.taxRate === zeile.taxRate;
    if (passt) return { ...zeile, parentKey: parentKey! };
    if (!parentKey) return zeile;
    // Ohne passenden Verweis bleibt keine Fläche: Sie gehört an eine Entnahme mit Verweis (#2812), sonst wiese der Server
    // den gespeicherten Stand als „Fläche nur an einem Privatanteil“ ab.
    const { allocation: _flaeche, ...ohneFlaeche } = zeile;
    return ohneFlaeche;
  });
}

/**
 * Eine Änderung an einer Zeile des Formulars (#2812): Wie `aendereBetragszeile`, und eine Entnahme nach Fläche folgt dem Satz
 * ihrer Position. Sie hat keinen eigenen Satz zur Auswahl; bliebe ihrer beim Satzwechsel stehen, fiele beim Speichern ihr
 * Verweis weg (`vorlagenBetraege`), und die Vorlage ließe sich nicht mehr speichern.
 */
export function aendereVorlagenZeile(zeilen: readonly Betragszeile[], key: number, patch: Partial<Omit<Betragszeile, "key">>): Betragszeile[] {
  const geaendert = zeilen.map((a) => (a.key === key ? aendereBetragszeile(a, patch, false) : a));
  const rate = patch.taxRate;
  if (rate === undefined) return geaendert;
  const position = geaendert.find((a) => a.key === key);
  return geaendert.map((a) => (position?.zeilenKey !== undefined && a.parentKey === position.zeilenKey && a.flaeche ? { ...a, taxRate: rate } : a));
}

/**
 * Ob es den Satz einer Zeile schon darüber gibt (#1975): je Kategorie einmal, wie der Server prüft (dauerbelegProbleme).
 * Neben einer Zeile darf eine Entnahme mit demselben Satz stehen. Eine Zeile ohne eigene Kategorie trägt die der Vorlage.
 */
export function satzSchonDarueber(zeilen: readonly { taxRate: number; category?: string | null }[], i: number, vorlage: VorlagenKategorie): boolean {
  const zeile = zeilen[i]!;
  return satzVergeben(zeilen.slice(0, i), vorlage, zeile.taxRate, zeilenKategorie(zeile.category, vorlage));
}

/**
 * Ob ein Satz in dieser Kategorie schon in einer anderen Zeile steht (#1975, #2816): Je Kategorie einmal, wie der Server
 * prüft. Zwei Positionen in verschiedenen Kategorien dürfen denselben Satz tragen (Telefon 30,00 € und Internet 10,00 €
 * beide zu 19 %), deshalb bietet jede Zeile die Sätze ihrer eigenen Kategorie an, nicht die des ganzen Formulars.
 */
export function satzVergeben(
  zeilen: readonly { taxRate: number; category?: string | null }[],
  vorlage: VorlagenKategorie,
  rate: number,
  kategorie = vorlage.gewaehlt,
  /** Platz der Zeile, die den Satz bekommen soll: Sie selbst zählt nicht */
  ausser = -1,
): boolean {
  return zeilen.some((z, j) => j !== ausser && zeilenKategorie(z.category, vorlage) === kategorie && z.taxRate === rate);
}

/** Eine gespeicherte Zeile ohne Betrag, deren Satz eine andere Zeile mit Betrag trägt: Sie steht mit 0,00 da, nicht leer */
export function nullNebenBetrag(zeilen: readonly { taxRate: number; net: number; tax: number }[], i: number): boolean {
  const zeile = zeilen[i]!;
  return zeile.net === 0 && zeile.tax === 0 && zeilen.some((z, j) => j !== i && z.taxRate === zeile.taxRate && (z.net !== 0 || z.tax !== 0));
}

/**
 * Die Beträge der Zeilen mit Fläche (#2812): Die Fläche steht an der Entnahme, ihre Ausgangsposition trägt den ganzen
 * Betrag. Aus dem Satz der Fläche entsteht die Entnahme (flaechenTeile, B2), die Ausgangsposition behält den betrieblichen
 * Rest; zusammen ergeben beide centgenau die eingegebene Zeile. Die Entnahme bekommt ihre `allocation` fürs Speichern.
 * Ohne Fläche bleiben die Beträge, wie sie eingegeben sind.
 */
export function flaechenBetraege(
  betraege: readonly { taxRate: VorlagenBetrag["taxRate"]; net: number; tax: number }[],
  zeilen: readonly { category?: string | null; zeilenKey?: string; parentKey?: string | null; flaeche?: FlaecheText }[],
): { betraege: { taxRate: VorlagenBetrag["taxRate"]; net: number; tax: number }[]; allocation: (Allocation | null)[] } {
  const geteilt = betraege.map((b) => ({ ...b }));
  const allocation = zeilen.map((z) => (z.flaeche ? flaecheAlsAllocation(z.flaeche) : null));
  zeilen.forEach((zeile, i) => {
    const flaeche = allocation[i];
    if (!flaeche) return;
    const ausgang = zeile.parentKey ? zeilen.findIndex((z) => z.zeilenKey === zeile.parentKey) : -1;
    if (ausgang < 0) return;
    const teile = flaechenTeile({ net: geteilt[ausgang]!.net, tax: geteilt[ausgang]!.tax }, flaeche);
    if (!teile) return;
    geteilt[ausgang] = { ...geteilt[ausgang]!, net: teile.business.net, tax: teile.business.tax };
    geteilt[i] = { ...geteilt[i]!, net: teile.private.net, tax: teile.private.tax };
  });
  return { betraege: geteilt, allocation };
}

/**
 * Eine gespeicherte Vorlage fürs Formular (#2812): Die Entnahme, deren Betrag aus einer Fläche entsteht, kommt mit ihrer
 * Ausgangsposition als **eine** Zeile ins Formular, denn die Fläche teilt den ganzen Betrag, und den trägt die Position.
 * Gespeichert steht der ganze Betrag auf zwei Zeilen verteilt (betrieblicher Rest und Entnahme); ohne das Zusammenführen
 * teilte `flaechenBetraege` beim Speichern nur den Rest ein zweites Mal, und die Vorlage schrumpfte bei jedem Öffnen.
 * Die Entnahme bleibt als Zeile mit der Fläche stehen (`allocation`), Beträge und Satz folgen ihrer Position.
 */
export function zeilenAusVorlage(amounts: readonly VorlagenBetrag[]): VorlagenBetrag[] {
  const zeilen = amounts.map((a) => ({ ...a }));
  zeilen.forEach((zeile, i) => {
    if (zeile.allocation?.kind !== "area" || !zeile.parentKey) return;
    const ausgang = zeilen.findIndex((z) => z.key !== undefined && z.key === zeile.parentKey);
    if (ausgang < 0) return;
    const position = zeilen[ausgang]!;
    zeilen[ausgang] = { ...position, net: position.net + zeile.net, tax: position.tax + zeile.tax };
    zeilen[i] = { ...zeile, taxRate: position.taxRate, net: 0, tax: 0 };
  });
  return zeilen;
}

/**
 * Was das Formular beim Speichern schickt (#2812): erst die Flächen teilen (flaechenBetraege), dann die Zeilen schreiben
 * (vorlagenBetraege). Beides zusammen ist die Runde, die eine geöffnete Vorlage unverändert überstehen muss.
 */
export function formularBetraege<Kategorie extends string>(
  betraege: readonly { taxRate: VorlagenBetrag["taxRate"]; net: number; tax: number }[],
  zeilen: readonly {
    category?: Kategorie | null;
    description?: string;
    zeilenKey?: string;
    parentKey?: string | null;
    flaeche?: FlaecheText;
  }[],
  vorlage: VorlagenKategorie<Kategorie>,
): VorlagenBetrag[] {
  const { betraege: geteilt, allocation } = flaechenBetraege(betraege, zeilen);
  return vorlagenBetraege(
    geteilt,
    zeilen.map((zeile, i) => ({ ...zeile, allocation: allocation[i] ?? null })),
    vorlage,
  );
}

/**
 * Eine Entnahme nach Fläche unter einer Position (#2812): Gibt es unter der Position schon eine Entnahme, etwa den
 * Privatanteil nach Prozent aus #1975, wird **sie** zur Zeile nach Fläche, statt dass eine zweite Entnahme dazukommt — sonst
 * stünde der Privatanteil doppelt in der Vorlage und damit auf jedem Beleg. Ihre Beträge gehören danach zur Position, denn
 * die Fläche teilt den ganzen Betrag. Ohne Entnahme darunter kommt eine leere Zeile dazu; ihre Beträge entstehen beim
 * Speichern aus der Fläche.
 */
export function anteilMitFlaeche(zeilen: readonly Betragszeile[], positionKey: number, neuerKey: number): Betragszeile[] {
  const i = zeilen.findIndex((x) => x.key === positionKey);
  const position = zeilen[i];
  if (!position?.zeilenKey) return [...zeilen];
  const vorhanden = zeilen.findIndex((x) => x.category === PRIVATENTNAHME && x.parentKey === position.zeilenKey);
  // Steht darunter schon eine Fläche, bleibt alles, wie es ist
  if (vorhanden >= 0 && zeilen[vorhanden]!.flaeche) return [...zeilen];
  const anteil: Betragszeile = {
    ...betragszeileAus(vorhanden >= 0 ? zeilen[vorhanden]!.key : neuerKey, position.taxRate, 0, 0, true, false),
    category: PRIVATENTNAHME,
    parentKey: position.zeilenKey,
    flaeche: LEERE_FLAECHE,
  };
  if (vorhanden < 0) return [...zeilen.slice(0, i + 1), anteil, ...zeilen.slice(i + 1)];
  // Die Beträge der bisherigen Entnahme trägt jetzt die Position; die Fläche teilt sie beim Speichern neu
  const net = (parseEuro(position.net) ?? 0) + (parseEuro(zeilen[vorhanden]!.net) ?? 0);
  const tax = (parseEuro(position.tax) ?? 0) + (parseEuro(zeilen[vorhanden]!.tax) ?? 0);
  const ganz = { ...position, net: formatDecimal(net), tax: formatDecimal(tax), gross: formatDecimal(net + tax) };
  return zeilen.map((zeile, j) => (j === i ? ganz : j === vorhanden ? anteil : zeile));
}
