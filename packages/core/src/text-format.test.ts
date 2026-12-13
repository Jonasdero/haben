import { describe, expect, it } from "vitest";
import { parseTextFormatting, plainFormattedText } from "./text-format.ts";

const run = (text: string, style: Partial<{ bold: boolean; italic: boolean; underline: boolean }> = {}) => ({
  text,
  bold: false,
  italic: false,
  underline: false,
  ...style,
});

describe("Einfache Textformatierung", () => {
  it("erkennt Fett, Kursiv und Unterstreichen und lässt Absätze stehen", () => {
    expect(parseTextFormatting("*Fett* / _Kursiv_ / __Unterstrichen__\n\nText")).toEqual([
      run("Fett", { bold: true }),
      run(" / "),
      run("Kursiv", { italic: true }),
      run(" / "),
      run("Unterstrichen", { underline: true }),
      run("\n\nText"),
    ]);
  });

  it("akzeptiert auch doppelte Sternchen für Fett", () => {
    expect(parseTextFormatting("**Überschrift**")).toEqual([run("Überschrift", { bold: true })]);
  });

  it("kombiniert die drei Auszeichnungen", () => {
    expect(parseTextFormatting("*Fett _kursiv __und unterstrichen___*.")).toEqual([
      run("Fett ", { bold: true }),
      run("kursiv ", { bold: true, italic: true }),
      run("und unterstrichen", { bold: true, italic: true, underline: true }),
      run("."),
    ]);
  });

  it("erhält Dateinamen, URLs, Rechenzeichen und unvollständige Auszeichnungen", () => {
    for (const text of [
      "backup_2026_final.zip",
      "__init__.py",
      "document.__draft__.txt",
      "https://example.org/_datei_",
      "C:\\_archiv_\\2026",
      "(/srv/2026-*alt*)",
      "2 * 3 = 6",
      "* offen",
      "_offen",
      "__offen",
      "**offen",
      "*leer *",
      "___",
      "***",
    ]) {
      expect(plainFormattedText(text)).toBe(text);
    }
  });

  it("behält nicht geschlossene Zeichen um gültige innere Auszeichnungen", () => {
    expect(parseTextFormatting("*offen _kursiv_")).toEqual([run("*offen "), run("kursiv", { italic: true })]);
  });

  it("wertet weder HTML noch Typst oder Markdown-Links aus", () => {
    const text = '<script>alert(1)</script> #panic("x") [Link](https://example.org)';
    expect(parseTextFormatting(text)).toEqual([run(text)]);
  });

  it("erlaubt ausdrücklich maskierte Auszeichnungszeichen", () => {
    expect(plainFormattedText("\\*wörtlich\\* und \\_ebenso\\_")).toBe("*wörtlich* und _ebenso_");
  });

  it("liefert für maschinenlesbare Texte nur den Inhalt", () => {
    expect(plainFormattedText("**Bestellung**: _Projekt_ und __Termin__")).toBe("Bestellung: Projekt und Termin");
    expect(parseTextFormatting("")).toEqual([]);
  });
});

describe("Kursiv und unterstrichen zusammen", () => {
  it("liest drei Unterstriche als beides", () => {
    expect(parseTextFormatting("vor ___x___ nach")).toEqual([
      { text: "vor ", bold: false, italic: false, underline: false },
      { text: "x", bold: false, italic: true, underline: true },
      { text: " nach", bold: false, italic: false, underline: false },
    ]);
  });

  it("lässt Linien zum Ausfüllen mit einem Satzzeichen dazwischen wörtlich", () => {
    for (const text of ["Beginn: ___:___ Uhr", "Betrag: ___,___ €", "Von ___-___", "Seite ___/___", "Datum: ___.___.______"]) {
      expect(parseTextFormatting(text)).toEqual([{ text, bold: false, italic: false, underline: false }]);
    }
    expect(parseTextFormatting("___:___ und ___x___")).toEqual([
      { text: "___:___ und ", bold: false, italic: false, underline: false },
      { text: "x", bold: false, italic: true, underline: true },
    ]);
  });

  it("lässt nicht geschlossene und vier Unterstriche wörtlich", () => {
    expect(parseTextFormatting("___x")).toEqual([{ text: "___x", bold: false, italic: false, underline: false }]);
    expect(parseTextFormatting("____x____")).toEqual([{ text: "____x____", bold: false, italic: false, underline: false }]);
  });
});

describe("Text in Backticks und Rückstriche (#2102)", () => {
  const plain = (text: string) => [run(text)];

  it("lässt Text in Backticks wörtlich, ohne die Backticks: keine Auszeichnung, keine Escapes, keine Pfad-Erkennung", () => {
    expect(parseTextFormatting("`*nicht fett*`")).toEqual(plain("*nicht fett*"));
    expect(parseTextFormatting("Pfad `C:\\Projekte\\_alt\\` und `\\\\server\\_x`")).toEqual(plain("Pfad C:\\Projekte\\_alt\\ und \\\\server\\_x"));
    expect(parseTextFormatting("`\\*` und `__x__`")).toEqual(plain("\\* und __x__"));
    expect(plainFormattedText("Feld `*_name_*` ausfüllen")).toBe("Feld *_name_* ausfüllen");
  });

  it("übernimmt in einer Auszeichnung deren Stil, der Inhalt bleibt wörtlich", () => {
    expect(parseTextFormatting("*fett `x*y` fett*")).toEqual([run("fett x*y fett", { bold: true })]);
    expect(parseTextFormatting("_`*a*`_ und *`b`*")).toEqual([run("*a*", { italic: true }), run(" und "), run("b", { bold: true })]);
  });

  it("braucht ein Gegenstück in derselben Zeile, Inhalt und Wortgrenzen; sonst bleiben die Backticks stehen", () => {
    for (const text of ["ein ` Backtick", "`offen", "leer `` hier", "`a\nb`", "Rock`n`Roll", "geht`s gut, `nicht`s", "`a`b"]) {
      expect(parseTextFormatting(text), text).toEqual(plain(text));
    }
    expect(parseTextFormatting("(`*x*`), `y`.")).toEqual(plain("(*x*), y."));
  });

  it("schreibt mit \\` den Backtick als Text", () => {
    // Wie bei `\\*`: Vor einem Rückstrich schließt kein Zeichen, darum mit Leerzeichen
    expect(parseTextFormatting("\\` *fett* \\`")).toEqual([run("` "), run("fett", { bold: true }), run(" `")]);
    expect(parseTextFormatting("\\`nicht\\` wörtlich")).toEqual(plain("`nicht` wörtlich"));
  });

  it("liest \\\\ vor *, _ oder | immer als Rückstrich, auch am Wortanfang und in einem Wort, das wie ein Pfad aussieht", () => {
    expect(parseTextFormatting("\\\\*")).toEqual(plain("\\*"));
    expect(parseTextFormatting("x\\\\*")).toEqual(plain("x\\*"));
    expect(parseTextFormatting("\\\\_x_")).toEqual(plain("\\_x_"));
    expect(parseTextFormatting("a \\\\|")).toEqual(plain("a \\|"));
    expect(parseTextFormatting("Ordner\\\\_alt")).toEqual(plain("Ordner\\_alt"));
  });

  it("lässt Pfade ohne \\\\ vor *, _ oder | wie bisher wörtlich", () => {
    for (const text of ["C:\\Projekte\\_alt\\", "\\\\server\\freigabe", "\\\\server\\_x", "a\\\\b", "\\\\", "/home/_x_/"]) {
      expect(parseTextFormatting(text), text).toEqual(plain(text));
    }
  });
});

describe("Pfad hinter Schlusszeichen, die vor ihm stehen", () => {
  // `.` hinter `__` ist ein Pfad, `\\*` sein Ende; das `__` davor schließt keine Auszeichnung um den Pfad
  it("verdoppelt keinen Text", () => {
    expect(plainFormattedText("__`_2 ___.\\\\*")).toBe("__`_2 ___.\\*");
  });

  it("kommt zum Ende des Texts", () => {
    expect(parseTextFormatting("__`_2 t__.\\\\*")).toEqual([run("__`"), run("2 t", { italic: true }), run("_.\\*")]);
  });
});
