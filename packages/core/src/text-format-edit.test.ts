import { describe, expect, it } from "vitest";
import { fillPlaceholders } from "./recurring.ts";
import { parseTextFormatting, plainFormattedText, type TextStyle } from "./text-format.ts";
import { parseTextBlocks } from "./text-blocks.ts";
import { toggleTextStyle } from "./text-format-edit.ts";

/** Schreibweise wie im Feld: [ und ] markieren die Auswahl */
function auswahl(mitKlammern: string) {
  const start = mitKlammern.indexOf("[");
  const end = mitKlammern.indexOf("]") - 1;
  return { text: mitKlammern.replace("[", "").replace("]", ""), start, end };
}

const toggle = (mitKlammern: string, style: TextStyle) => {
  const { text, start, end } = auswahl(mitKlammern);
  return toggleTextStyle(text, start, end, style)?.text ?? null;
};

describe("Auszeichnung per Knopf", () => {
  it("nimmt um die Auswahl nur gültige Paare, die links und rechts zusammenpassen (TDD-Review #2966)", () => {
    // `***` ist kein Zeichenpaar in Haben: Kursiv kommt innen dazu
    expect(toggle("Text ***[fett und kursiv]*** Ende", "italic")).toBe("Text ***_fett und kursiv_*** Ende");
    // `*` links und `_` rechts sind kein Paar
    expect(toggle("x *[Wort]_ y", "italic")).toBe("x *_Wort__ y");
    // `___` schließt mehr als das innere `__`: Das `*` davor ist keine weitere Schicht um die Auswahl
    expect(toggle("x *__[Wort]___* y", "italic")).toBe("x *___Wort____* y");
  });

  it("setzt die drei Auszeichnungen um die Auswahl", () => {
    expect(toggle("Ein [Wort] hier", "bold")).toBe("Ein *Wort* hier");
    expect(toggle("Ein [Wort] hier", "italic")).toBe("Ein _Wort_ hier");
    expect(toggle("Ein [Wort] hier", "underline")).toBe("Ein __Wort__ hier");
  });

  it("nimmt sie beim zweiten Mal zurück, auch wenn die Auswahl die Zeichen enthält", () => {
    expect(toggle("Ein *[Wort]* hier", "bold")).toBe("Ein Wort hier");
    expect(toggle("Ein [*Wort*] hier", "bold")).toBe("Ein Wort hier");
    expect(toggle("Ein **[Wort]** hier", "bold")).toBe("Ein Wort hier");
    expect(toggle("Ein ___[Wort]___ hier", "italic")).toBe("Ein __Wort__ hier");
  });

  it("kombiniert Auszeichnungen in gültiger Reihenfolge", () => {
    expect(toggle("*[Wort]*", "italic")).toBe("*_Wort_*");
    expect(toggle("*[Wort]*", "underline")).toBe("*__Wort__*");
    expect(toggle("_[Wort]_", "underline")).toBe("___Wort___");
    expect(toggle("___[Wort]___", "bold")).toBe("*___Wort___*");
    expect(toggle("*___[Wort]___*", "underline")).toBe("*_Wort_*");
    expect(parseTextFormatting("*___Wort___*")).toEqual([{ text: "Wort", bold: true, italic: true, underline: true }]);
  });

  it("erweitert eine Auswahl auf ganze Wörter und lässt den Rand frei", () => {
    expect(toggle("Ein W[or]t hier", "bold")).toBe("Ein *Wort* hier");
    expect(toggle("Ein[ Wort ]hier", "bold")).toBe("Ein *Wort* hier");
    expect(toggle("datei[.z]ip", "bold")).toBe("*datei.zip*");
  });

  it("nimmt ohne Auswahl das Wort unter dem Cursor", () => {
    expect(toggle("Ein Wo[]rt hier", "bold")).toBe("Ein *Wort* hier");
  });

  it("setzt ohne Wort unter dem Cursor ein leeres Paar und nimmt es zurück", () => {
    const leer = toggleTextStyle("a  b", 2, 2, "bold");
    expect(leer).toEqual({ text: "a ** b", start: 3, end: 3 });
    expect(toggleTextStyle(leer!.text, leer!.start, leer!.end, "bold")).toEqual({ text: "a  b", start: 2, end: 2 });
  });

  it("fasst teilweise ausgezeichnete Auswahl zusammen und schaltet erst danach ab", () => {
    expect(toggle("[*fett* normal]", "bold")).toBe("*fett normal*");
    expect(toggle("[*fett normal*]", "bold")).toBe("fett normal");
    expect(parseTextFormatting(toggle("[*fett* und _kursiv_]", "bold")!).filter((run) => run.text.trim())).toEqual([
      { text: "fett und", bold: true, italic: false, underline: false },
      { text: "kursiv", bold: true, italic: true, underline: false },
    ]);
  });

  it("erhält die Unterstreichung, wenn die Auswahl mitten in den Zeichen beginnt", () => {
    expect(toggleTextStyle("__Wort__", 1, 7, "bold")?.text).toBe("*__Wort__*");
  });

  it("nimmt die Auszeichnung für ein Wort innerhalb einer längeren zurück", () => {
    expect(toggle("*eins [zwei]*", "bold")).toBe("*eins* zwei");
    expect(toggle("*[eins] zwei*", "bold")).toBe("eins *zwei*");
    expect(toggle("*eins [zwei] drei*", "bold")).toBe("*eins* zwei *drei*");
    expect(toggle("*eins zw[]ei*", "bold")).toBe("*eins* zwei");
  });

  it("löst ein Wort aus einer längeren Auszeichnung, auch wenn ein inneres Paar darüber reicht", () => {
    expect(toggle("*eins _[zwei] drei_*", "bold")).toBe("*eins* _zwei_ *_drei_*");
    expect(parseTextFormatting(toggle("*eins _zwei [drei]_ vier*", "bold")!).filter((run) => run.text.trim())).toEqual([
      { text: "eins", bold: true, italic: false, underline: false },
      { text: "zwei", bold: true, italic: true, underline: false },
      { text: "drei", bold: false, italic: true, underline: false },
      { text: "vier", bold: true, italic: false, underline: false },
    ]);
  });

  it("nimmt eine angeschnittene Auszeichnung am Auswahlrand ganz mit, statt sie zu überschreiben", () => {
    expect(toggleTextStyle("eins *zwei* _drei_", 0, 15, "italic")?.text).toBe("_eins_ *_zwei_* _drei_");
    expect(toggleTextStyle("_eins_ zwei", 2, 11, "bold")?.text).toBe("*_eins_* *zwei*");
  });

  it("zählt ein maskiertes Sternchen nicht zur Auszeichnung um die Auswahl", () => {
    const text = String.raw`\**Wartung** offen`;
    const start = text.indexOf("Wartung");
    expect(toggleTextStyle(text, start, start + 7, "italic")?.text).toBe(String.raw`\**_Wartung_** offen`);
  });

  it("stürzt bei privaten Unicode-Zeichen im Text nicht ab", () => {
    const text = "*eins _zwei drei_ vier*";
    const start = text.indexOf("zwei");
    expect(() => toggleTextStyle(text, start, start + 4, "bold")).not.toThrow();
  });

  it("behält innere Auszeichnungen in beiden Hälften, wenn ein Wort herausgelöst wird", () => {
    expect(toggle("_eins __[zwei]__ __drei__ vier_", "italic")).toBe("_eins_ __zwei__ ___drei___ _vier_");
  });

  it("behält beim Herauslösen die übrigen Auszeichnungen", () => {
    expect(toggle("___eins [zwei]___", "italic")).toBe("___eins___ __zwei__");
    expect(toggle("*_eins [zwei]_*", "bold")).toBe("*_eins_* _zwei_");
    expect(toggle("*eins _[zwei]_*", "bold")).toBe("*eins* _zwei_");
  });

  it("gibt ein inneres Paar am Anfang nur beiden Hälften, wenn es auch vor dem Schlusszeichen steht", () => {
    // `_x_` endet vor der Auswahl und bleibt in der ersten Hälfte
    expect(toggle("*_x_ [y]*", "bold")).toBe("*_x_* y");
    // `_` reicht bis ans Ende und gehört zu beiden Hälften, `**` dahinter nur zur ersten
    expect(toggle("*_**x** [y]_*", "bold")).toBe("*_x_* _y_");
  });

  it("markiert nach dem Herauslösen das Wort ohne Zeichen", () => {
    expect(toggleTextStyle("*eins zwei*", 6, 10, "bold")).toEqual({ text: "*eins* zwei", start: 7, end: 11 });
  });

  it("zeichnet über mehrere Absätze aus", () => {
    expect(toggle("[eins\n\nzwei]", "bold")).toBe("*eins\n\nzwei*");
  });

  it("nimmt bei Pfaden das ganze Wort, weil Zeichen darin wörtlich bleiben", () => {
    expect(toggle(String.raw`Ablage C:\[Temp]\datei. Ende`, "bold")).toBe(String.raw`Ablage *C:\Temp\datei*. Ende`);
    expect(toggle("https://x.de/[a_b] Text", "bold")).toBe("*https://x.de/a_b* Text");
  });

  it("markiert danach den Text ohne die Zeichen", () => {
    expect(toggleTextStyle("Ein Wort", 4, 8, "bold")).toEqual({ text: "Ein *Wort*", start: 5, end: 9 });
  });

  it("verweigert, was der Parser nicht auszeichnen würde, statt Zeichen zu hinterlassen", () => {
    expect(toggle("x *a [b]", "bold")).toBeNull();
  });

  it("behandelt einen Platzhalter als ein Wort, sonst ersetzt ihn fillPlaceholders nicht mehr", () => {
    const november = { from: "2026-11-01", to: "2026-11-30" };
    // Doppelklick auf „monat“ markiert das Wort ohne die Klammern
    expect(fillPlaceholders(toggle("Wartung {[monat]} 2026", "bold")!, november)).toBe("Wartung *November* 2026");
    expect(fillPlaceholders(toggle("Wartung {mo[]nat} 2026", "italic")!, november)).toBe("Wartung _November_ 2026");
    expect(fillPlaceholders(toggle("[Wartung {mo]nat} 2026", "underline")!, november)).toBe("__Wartung November__ 2026");
  });

  it("nimmt Unterstrichen und Kursiv am Ende einer Auszeichnung beim zweiten Klick zurück", () => {
    const zweimal = (text: string, start: number, end: number, style: TextStyle) => {
      const erst = toggleTextStyle(text, start, end, style)!;
      return toggleTextStyle(erst.text, erst.start, erst.end, style)?.text ?? null;
    };
    expect(zweimal("_ein Wort_", 5, 9, "underline")).toBe("_ein Wort_");
    expect(zweimal("__ein Wort__", 6, 10, "italic")).toBe("__ein Wort__");
  });

  it("lässt Platzhalter ganz, auch wenn sie mit einem Schrägstrich zusammenhängen", () => {
    const november = { from: "2026-11-01", to: "2026-11-30" };
    expect(fillPlaceholders(toggle("Abrechnung {[monat]}/{jahr}", "bold")!, november)).toBe("Abrechnung *November/2026*");
    expect(fillPlaceholders(toggle("Abrechnung {monat}/{[jahr]}", "italic")!, november)).toBe("Abrechnung _November/2026_");
    expect(fillPlaceholders(toggle("Ablage [Kunde]/{jahr}", "underline")!, november)).toBe("Ablage __Kunde/2026__");
  });

  it("lässt den Platzhalter daneben ganz, wenn ein Wort aus einer längeren Auszeichnung gelöst wird", () => {
    const november = { from: "2026-11-01", to: "2026-11-30" };
    const fertig = (text: string) => plainFormattedText(fillPlaceholders(toggle(text, "bold") ?? "", november));
    expect(fertig("*Abrechnung {monat}-{[jahr]} und mehr*")).toBe("Abrechnung November-2026 und mehr");
    expect(fertig("*Abrechnung {[monat]}-{jahr} und mehr*")).toBe("Abrechnung November-2026 und mehr");
    expect(fertig("*Abrechnung [Zuschlag]-{jahr} und mehr*")).toBe("Abrechnung Zuschlag-2026 und mehr");
  });

  it("hält Wort und Platzhalter ohne Leerzeichen dazwischen zusammen, sonst stehen nach dem Ersetzen die Zeichen auf dem Beleg", () => {
    const november = { from: "2026-11-01", to: "2026-11-30" };
    const fertig = (text: string, style: TextStyle) => plainFormattedText(fillPlaceholders(toggle(text, style) ?? "", november));
    expect(fertig("[Wartung]{jahr}", "bold")).toBe("Wartung2026");
    expect(fertig("{monat}[{jahr}]", "italic")).toBe("November2026");
    expect(fertig("[{quartal}]{jahr} offen", "underline")).toBe("Q42026 offen");
    expect(fertig("{jahr}[Nachtrag] offen", "bold")).toBe("2026Nachtrag offen");
  });

  it("nimmt mehrere Platzhalter direkt hinter dem Wort alle in die Auszeichnung (TDD-Review #2966)", () => {
    // Ohne den zweiten stünde `*Wartung{monat}*{jahr}` nach dem Ersetzen als `*WartungNovember*2026` da; vor der Ziffer schließt nichts
    expect(toggle("[Wartung]{monat}{jahr}", "bold")).toBe("*Wartung{monat}{jahr}*");
    expect(plainFormattedText(fillPlaceholders(toggle("[Wartung]{monat}{jahr}", "bold") ?? "", { from: "2026-11-01", to: "2026-11-30" }))).toBe(
      "WartungNovember2026",
    );
  });

  it("hält auch einen Punkt neben dem Platzhalter zusammen, sonst stehen nach dem Ersetzen die Zeichen auf dem Beleg", () => {
    const november = { from: "2026-11-01", to: "2026-11-30" };
    const fertig = (text: string, style: TextStyle) => plainFormattedText(fillPlaceholders(toggle(text, style) ?? "", november));
    expect(fertig("Abrechnung [{quartal}].{jahr}", "bold")).toBe("Abrechnung Q4.2026");
    expect(fertig("[Wartung].{jahr}", "italic")).toBe("Wartung.2026");
    expect(fertig("{jahr}.[Wartung] offen", "underline")).toBe("2026.Wartung offen");
  });

  it("nimmt ohne Auswahl den Platzhalter, wenn der Cursor direkt an ihm steht", () => {
    expect(toggle("Stand {jahr}[] netto", "bold")).toBe("Stand *{jahr}* netto");
    expect(toggle("Stand []{jahr} netto", "italic")).toBe("Stand _{jahr}_ netto");
  });

  it("hängt ohne Auswahl direkt an einer Auszeichnung keine losen Zeichen an, ein zweiter Druck stellt den Text wieder her", () => {
    const zweimal = (text: string, at: number, style: TextStyle) => {
      const erst = toggleTextStyle(text, at, at, style)!;
      expect(plainFormattedText(erst.text), erst.text).toBe(plainFormattedText(text));
      return toggleTextStyle(erst.text, erst.start, erst.end, style)?.text ?? null;
    };
    expect(zweimal("*Wort*", 6, "bold")).toBe("*Wort*");
    expect(zweimal("__Wort__ offen", 8, "underline")).toBe("__Wort__ offen");
    expect(zweimal("_Wort_ offen", 0, "italic")).toBe("_Wort_ offen");
  });

  it("zeichnet eine Zahl mit Dezimalkomma ohne Auswahl ganz aus", () => {
    expect(toggle("Preis 1.0[]00,50 € netto", "bold")).toBe("Preis *1.000,50* € netto");
    expect(toggle("Preis 1.000,5[]0 € netto", "bold")).toBe("Preis *1.000,50* € netto");
    expect(toggle("eins, zw[]ei", "bold")).toBe("eins, *zwei*");
  });

  it("nimmt ohne Auswahl beim leeren Paar die zweite Auszeichnung dazu statt die erste zu kürzen", () => {
    const nacheinander = (styles: TextStyle[]) =>
      styles.reduce(
        ({ text, start }, style) => {
          const edit = toggleTextStyle(text, start, start, style)!;
          return { text: edit.text, start: edit.start };
        },
        { text: "", start: 0 },
      );
    // Erst Strg+U, dann Strg+I, dann tippen: Wie bei der umgekehrten Reihenfolge ist das Wort beides
    const beides = nacheinander(["underline", "italic"]);
    const getippt = `${beides.text.slice(0, beides.start)}Wort${beides.text.slice(beides.start)}`;
    expect(parseTextFormatting(getippt)).toEqual([{ text: "Wort", bold: false, italic: true, underline: true }]);
    expect(nacheinander(["underline", "italic", "italic"]).text).toBe("____");
    expect(nacheinander(["italic", "underline", "underline"]).text).toBe("__");
    expect(nacheinander(["bold", "bold"]).text).toBe("");
  });

  it("nimmt ohne Auswahl auch die äußere von zwei leeren Auszeichnungen zurück", () => {
    const getippt = (styles: TextStyle[]) => {
      let [text, at] = ["", 0];
      for (const style of styles) {
        const edit = toggleTextStyle(text, at, at, style)!;
        [text, at] = [edit.text, edit.start];
      }
      return parseTextFormatting(`${text.slice(0, at)}Wort${text.slice(at)}`);
    };
    expect(getippt(["bold", "italic", "bold"])).toEqual([{ text: "Wort", bold: false, italic: true, underline: false }]);
    expect(getippt(["italic", "bold", "italic"])).toEqual([{ text: "Wort", bold: true, italic: false, underline: false }]);
    expect(getippt(["underline", "bold", "underline"])).toEqual([{ text: "Wort", bold: true, italic: false, underline: false }]);
    expect(getippt(["bold", "underline", "italic", "bold"])).toEqual([{ text: "Wort", bold: false, italic: true, underline: true }]);
  });

  it("unterstreicht das erste Wort einer kursiven Auszeichnung und umgekehrt", () => {
    const woerter = (text: string | null) => parseTextFormatting(text ?? "").filter((run) => run.text.trim());
    expect(woerter(toggle("_[eins] zwei_", "underline"))).toEqual([
      { text: "eins", bold: false, italic: true, underline: true },
      { text: "zwei", bold: false, italic: true, underline: false },
    ]);
    expect(woerter(toggle("__[eins] zwei__", "italic"))).toEqual([
      { text: "eins", bold: false, italic: true, underline: true },
      { text: "zwei", bold: false, italic: false, underline: true },
    ]);
  });

  it("nimmt die Auszeichnung für ein Wort auch neben einem Satzzeichen zurück", () => {
    const fett = (text: string | null) =>
      parseTextFormatting(text ?? "")
        .filter((run) => run.bold)
        .map((run) => run.text.trim());
    expect(fett(toggle("*eins [zwei], drei*", "bold"))).toEqual(["eins", "drei"]);
    expect(fett(toggle("*[eins], zwei*", "bold"))).toEqual(["zwei"]);
    expect(fett(toggle("*eins ([zwei]) drei*", "bold"))).toEqual(["eins", "drei"]);
    expect(fett(toggle("*IT-[Service] heute*", "bold"))).toEqual(["IT", "heute"]);
  });

  it("zeichnet ein Wort mit getrennt gespeichertem Umlaut ganz aus", () => {
    // So liefert macOS Text aus Dateinamen: u + U+0308 statt ü
    expect(toggle("Herr Mül[]ler kommt", "bold")).toBe("Herr *Müller* kommt");
    expect(toggle("Herr [Mu]̈ller kommt", "italic")).toBe("Herr _Müller_ kommt");
  });

  it("lässt den Text bei verkehrt herum übergebener Auswahl, die vor dem umgebenden Paar endet, unverändert", () => {
    // Das Ende liegt vor dem Paar und damit vor jedem Zeichen, das der Parser darin liest
    expect(toggleTextStyle(" *))/*", 5, 0, "bold")).toBeNull();
    expect(toggleTextStyle(" \\_*1.000,50* http://a.b/c!„ba\\* ", 7, 2, "bold")).toBeNull();
    expect(toggleTextStyle('{x} ä ._datei.zip::"_', 12, 5, "italic")).toBeNull();
  });

  it("ändert nie den lesbaren Text, ganz gleich, was im Feld steht", () => {
    const zeichen = ["a", "b", " ", "\n", "*", "_", "\\", "/", ".", "(", "ä"];
    let zufall = 20260109;
    const naechste = (grenze: number) => {
      zufall = (zufall * 1103515245 + 12345) & 0x7fffffff;
      return zufall % grenze;
    };
    const styles: TextStyle[] = ["bold", "italic", "underline"];
    for (let lauf = 0; lauf < 5000; lauf++) {
      const text = Array.from({ length: naechste(14) + 1 }, () => zeichen[naechste(zeichen.length)]).join("");
      const a = naechste(text.length + 1);
      const b = naechste(text.length + 1);
      const ergebnis = toggleTextStyle(text, Math.min(a, b), Math.max(a, b), styles[naechste(3)]!);
      // Das leere Paar ohne Wort unter dem Cursor bleibt Eingabe und zählt nicht
      if (!ergebnis || a === b) continue;
      expect(plainFormattedText(ergebnis.text), JSON.stringify({ text, a, b })).toBe(plainFormattedText(text));
    }
  });
});

describe("Platzhalter der Fußzeile", () => {
  it("Nur der Name in den Klammern markiert: Die Auszeichnung umschließt den ganzen Platzhalter", () => {
    expect(toggleTextStyle("{firma}\n{steuernummer}", 1, 6, "bold")?.text).toBe("*{firma}*\n{steuernummer}");
  });

  it("Auswahl endet in einem Platzhalter: Er kommt ganz dazu", () => {
    expect(toggleTextStyle("Firma {ort}", 0, 8, "italic")?.text).toBe("_Firma {ort}_");
  });
});

describe("Knöpfe auf Listenzeilen (#1977)", () => {
  it("lässt das Listenzeichen außerhalb der Auszeichnung", () => {
    expect(toggle("[- Punkt]", "bold")).toBe("- *Punkt*");
    expect(toggle("[1. Termin vor Ort]", "italic")).toBe("1. _Termin vor Ort_");
    expect(toggle("Text\n[- a\n- b]", "bold")).toBe("Text\n- *a*\n- *b*");
  });

  it("ändert nichts, wenn die Auswahl nur das Zeichen trifft", () => {
    expect(toggle("Leistung:\n[-] Wartung", "bold")).toBeNull();
    expect(toggle("Leistung:\n[12.] Wartung", "italic")).toBeNull();
    expect(toggle("Leistung:\n[]- Wartung", "underline")).toBeNull();
  });

  const punkte = (text: string) =>
    parseTextBlocks(text).flatMap((b) =>
      b.kind === "list" ? b.items.map((i) => i.runs.map((r) => `${r.text}${r.bold ? "(f)" : ""}${r.italic ? "(k)" : ""}`).join("")) : [],
    );

  it("nimmt Fett für einen Punkt zurück, den der Knopf über zwei Punkte gesetzt hat (TDD-Review)", () => {
    const fett = toggle("[- Sichtprüfung\n- Plakette]", "bold")!;
    expect(punkte(fett)).toEqual(["Sichtprüfung(f)", "Plakette(f)"]);
    const start = fett.indexOf("Plakette");
    const zurueck = toggleTextStyle(fett, start, start + "Plakette".length, "bold");
    expect(zurueck, "Knopf tut nichts").not.toBeNull();
    expect(punkte(zurueck!.text)).toEqual(["Sichtprüfung(f)", "Plakette"]);
  });

  it("nimmt Fett und Kursiv für einen Punkt zurück, wenn die Auszeichnung beim Absatz davor beginnt (TDD-Review)", () => {
    const fett = toggle("*Umfang:\n- [Sichtprüfung]\n- Plakette*", "bold");
    expect(fett, "Knopf tut nichts").not.toBeNull();
    expect(punkte(fett!)).toEqual(["Sichtprüfung", "Plakette(f)"]);
    const kursiv = toggle("_Umfang:\n- [Sichtprüfung]\n- Plakette_", "italic");
    expect(kursiv, "Knopf tut nichts").not.toBeNull();
    expect(punkte(kursiv!)).toEqual(["Sichtprüfung", "Plakette(k)"]);
  });

  it("nimmt mit dem zweiten Klick die Auszeichnung über mehrere Punkte wieder zurück (Doku-Prüfung)", () => {
    expect(toggle("[1. a\n2. b]", "italic")).toBe("1. _a_\n2. _b_");
    expect(toggle("[1. _a_\n2. _b_]", "italic")).toBe("1. a\n2. b");
    for (const [eingabe, style] of [
      ["Text\n[- a\n- b]", "bold"],
      ["[- a\n- b]", "underline"],
      ["[Umfang:\n- a\n- b]", "bold"],
      ["- Si[chtprüfung\n- Pla]kette", "bold"],
    ] as const) {
      const { text, start, end } = auswahl(eingabe);
      const an = toggleTextStyle(text, start, end, style)!;
      expect(toggleTextStyle(an.text, an.start, an.end, style)?.text, eingabe).toBe(text);
    }
  });

  it("lässt einen Strich vor der ersten Listenzeile in der Auszeichnung (TDD-Review, dritte Runde)", () => {
    expect(toggle("Text *- 50 € Rabatt\n- [Plakette]*", "bold")).toBe("Text *- 50 € Rabatt*\n- Plakette");
    expect(toggle("*- Wartung\n- [Plakette]*", "bold")).toBe("*- Wartung*\n- Plakette");
  });

  it("behält die Liste, auch wenn die Auswahl über mehrere Punkte reicht", () => {
    const text = toggle("[Umfang:\n- Sichtprüfung\n- Plakette]", "bold")!;
    expect(parseTextBlocks(text).map((block) => block.kind)).toEqual(["paragraph", "list"]);
    expect(plainFormattedText(text)).toBe("Umfang:\n- Sichtprüfung\n- Plakette");
  });
});

const form = (text: string) => parseTextBlocks(text).map((b) => (b.kind === "list" ? `list:${b.items.map((i) => i.marker).join(" ")}` : "paragraph"));
const runs = (text: string) => parseTextBlocks(text).flatMap((b) => (b.kind === "list" ? b.items.flatMap((i) => i.runs) : b.runs));
/** Die Auszeichnung des Abschnitts, in dem das Wort steht */
const stilVon = (text: string, wort: string, style: TextStyle) => runs(text).find((r) => r.text.includes(wort))?.[style];

function knopf(mitKlammern: string, style: TextStyle) {
  const start = mitKlammern.indexOf("[");
  const end = mitKlammern.indexOf("]") - 1;
  const text = mitKlammern.replace("[", "").replace("]", "");
  return { text, edit: toggleTextStyle(text, start, end, style) };
}

describe("Knöpfe über eine Auszeichnung, die als ein Paar über Listenzeilen reicht (TDD-Review, dritte Runde)", () => {
  it.each([
    ["[- *Sichtprüfung\n- Plakette\n- Bericht* (neu)]", "bold"],
    ["- [*Sichtprüfung\n- Plakette\n- Bericht* neu]", "bold"],
    ["[Nr. *Umfang:\n- Sichtprüfung\n- Plakette*]", "bold"],
    ["[_Umfang:\n- Sichtprüfung\n- Plakette_ inkl.]", "italic"],
  ] as const)("zeichnet die ganze Auswahl aus: %j", (eingabe, style) => {
    const { text, edit } = knopf(eingabe, style);
    expect(edit, "Knopf tut nichts").not.toBeNull();
    expect(form(edit!.text)).toEqual(form(text));
    expect(plainFormattedText(edit!.text)).toBe(plainFormattedText(text));
    expect(runs(edit!.text).filter((r) => r.text.trim() && !r[style])).toEqual([]);
  });
});

describe("Knöpfe neben einer Zeile mit Backslash (\\- , \\1. ) in einer Auszeichnung (TDD-Review, dritte Runde)", () => {
  it.each([
    ["*Leistung: [Wartung]\n\\- 50,00 € Rabatt*", "Wartung", "Rabatt"],
    ["*[Leistung]:\n\\- 50,00 € Rabatt*", "Leistung", "Rabatt"],
    ["*Leistung:\n- Wartung\n\\1. [Rate]*", "Rate", "Wartung"],
    ["*Leistung:\n- [Wartung]\n\\- 50,00 € Rabatt*", "Wartung", "Rabatt"],
  ])("nimmt Fett für das Wort zurück und lässt die Zeile mit Backslash ohne Liste: %j", (eingabe, normal, fett) => {
    const { text, edit } = knopf(eingabe, "bold");
    expect(edit, "Knopf tut nichts").not.toBeNull();
    expect(form(edit!.text)).toEqual(form(text));
    expect(plainFormattedText(edit!.text)).toBe(plainFormattedText(text));
    expect(stilVon(edit!.text, normal, "bold")).toBe(false);
    expect(stilVon(edit!.text, fett, "bold")).toBe(true);
  });
});

function knopfMitAuswahl(mitKlammern: string, style: "bold" | "italic" | "underline") {
  const start = mitKlammern.indexOf("[");
  const end = mitKlammern.indexOf("]") - 1;
  const text = mitKlammern.replace("[", "").replace("]", "");
  const edit = toggleTextStyle(text, start, end, style);
  return edit && `${edit.text.slice(0, edit.start)}[${edit.text.slice(edit.start, edit.end)}]${edit.text.slice(edit.end)}`;
}

describe("Kürzel ohne Wort direkt hinter einem getippten Listenzeichen (TDD-Review, vierte Runde)", () => {
  it("setzt das leere Paar ohne Backslash, wie auf main", () => {
    expect(knopfMitAuswahl("- []", "bold")).toBe("- *[]*");
    expect(knopfMitAuswahl("Leistung:\n- []", "bold")).toBe("Leistung:\n- *[]*");
    expect(knopfMitAuswahl("Leistung:\n1. []", "italic")).toBe("Leistung:\n1. _[]_");
    expect(knopfMitAuswahl("* []", "underline")).toBe("* __[]__");
  });

  it("ein zweiter Druck lässt die Zeile wie getippt", () => {
    for (const style of ["bold", "italic", "underline"] as const) {
      const an = toggleTextStyle("Leistung:\n- ", 12, 12, style)!;
      expect(an, style).not.toBeNull();
      expect(toggleTextStyle(an.text, an.start, an.end, style)?.text, style).toBe("Leistung:\n- ");
    }
  });
});

describe("Auswahl nach dem Backslash, den keepParagraphLines einfügt (TDD-Review, vierte Runde, Gegenprobe)", () => {
  it("verschiebt Anfang und Ende der Auswahl um den Backslash", () => {
    expect(knopfMitAuswahl("Leistung:\n*[- 50,00 € Rabatt]*", "bold")).toBe("Leistung:\n\\[- 50,00 € Rabatt]");
    expect(knopfMitAuswahl("[*Leistung:\n\\- 50 € Rabatt* neu]", "bold")).toBe("*[Leistung:*\n\\- *50 € Rabatt neu]*");
  });
});

describe("Fett über ein Paar mit mehrzeiligem Absatz vor der Liste (TDD-Review, vierte Runde, Gegenprobe)", () => {
  it("zählt Umbrüche im Absatz nicht als ausgezeichnete Zeichen", () => {
    expect(knopfMitAuswahl("[*Umfang:\nText\nMehr\n- a* b]", "bold")).toBe("*[Umfang:*\n*Text*\n*Mehr*\n- *a b]*");
  });
});

describe("Leeres Paar hinter `- ` mit Tab oder geschütztem Leerzeichen und Text dahinter (TDD-Review, fünfte Runde, Gegenprobe)", () => {
  it("macht die Zeile nicht zur Liste: Nur eine Zeile, die nach dem Zeichen endet, ist ein begonnener Punkt", () => {
    expect(knopfMitAuswahl("Leistung:\n- []\tWartung", "bold")).toBe("Leistung:\n\\- *[]*\tWartung");
    expect(knopfMitAuswahl("Leistung:\n1. [] Wartung", "italic")).toBe("Leistung:\n\\1. _[]_ Wartung");
    const edit = toggleTextStyle("Leistung:\n- \tWartung", 12, 12, "underline")!;
    expect(form(edit.text)).toEqual(["paragraph"]);
  });
});

describe("Knöpfe und Text in Backticks (#2102)", () => {
  /** Umschalten und wieder zurück: Der Inhalt in Backticks bleibt dabei unverändert */
  function rundweg(mitKlammern: string, style: TextStyle, erwartet: string) {
    const { text, start, end } = auswahl(mitKlammern);
    const an = toggleTextStyle(text, start, end, style);
    expect(an?.text, mitKlammern).toBe(erwartet);
    const aus = toggleTextStyle(an!.text, an!.start, an!.end, style);
    expect(aus?.text, `${mitKlammern} zurück`).toBe(text);
  }

  it("zeichnet einen Bereich als Ganzes aus, auch mit dem Cursor darin, und lässt seinen Inhalt stehen", () => {
    rundweg("Ein [`*x*`] hier", "bold", "Ein *`*x*`* hier");
    rundweg("Ein `*x[]*` hier", "bold", "Ein *`*x*`* hier");
    rundweg("Feld `a_[b]_c` füllen", "italic", "Feld _`a_b_c`_ füllen");
    rundweg("Pfad [`C:\\_alt\\`]", "underline", "Pfad __`C:\\_alt\\`__");
    rundweg("[`\\*`]", "bold", "*`\\*`*");
  });

  it("nimmt Bereiche in einer längeren Auswahl mit, ohne in ihnen Zeichen zu setzen oder zu entfernen", () => {
    rundweg("[Ein `a_b` hier]", "italic", "_Ein `a_b` hier_");
    rundweg("[`*a*` und `_b_`]", "bold", "*`*a*` und `_b_`*");
    expect(toggle("*Ein `*[x]*` hier*", "bold")).toBe("*Ein* `*x*` *hier*");
    expect(parseTextFormatting("*`*x*`*")).toEqual([{ text: "*x*", bold: true, italic: false, underline: false }]);
  });

  it("lässt Backticks ohne Gegenstück wie bisher als Zeichen", () => {
    expect(toggle("geht`[s] gut", "bold")).toBe("geht`*s* gut");
    expect(toggle("ein ` [Backtick]", "bold")).toBe("ein ` *Backtick*");
  });
});

describe("Drei Sternchen innen an einer Auszeichnung (TDD-Review #2966, Gegenprobe)", () => {
  it("liest `***` nicht als inneres Paar und stürzt beim Teilen nicht ab", () => {
    // `***` ist keine Auszeichnung (TEXT_MARKERS): Der Parser liest die Sternchen als Text in der kursiven Auszeichnung
    const edit = toggleTextStyle("_***eins zwei***_", 4, 8, "underline");
    expect(plainFormattedText(edit!.text)).toBe("***eins zwei***");
    expect(parseTextFormatting(edit!.text).find((run) => run.text === "eins")).toMatchObject({ italic: true, underline: true });
    expect(() => toggleTextStyle("__***eins zwei***__", 10, 14, "underline")).not.toThrow();
  });
});
