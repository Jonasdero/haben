import { describe, expect, it } from "vitest";
import { nativesAufklappen } from "./regel.ts";

describe("Kein natives Aufklappen", () => {
  it.each([
    ["<details>\n  <summary>Mehr</summary>\n</details>", "<details>", 1],
    ['<details className="card" open>', "<details>", 1],
    ['<span aria-hidden>{open ? "▾" : "▸"}</span>', "Dreieck ▾", 1],
    ["<button>▶ Abspielen</button>", "Dreieck ▶", 1],
    ["<p>Siehe https://example.org</p><details>", "<details>", 1],
    ["<p>Geht's weiter?</p><details>", "<details>", 1],
    ['const a = "/*";\nconst b = <details />;\nconst c = "*/";', "<details>", 2],
  ])("meldet %s", (code, declaration, line) => {
    expect(nativesAufklappen(code)[0]).toEqual({ line, declaration });
  });

  it("nennt die Zeile jeder Stelle", () => {
    expect(nativesAufklappen("<div>\n  <details>\n  </details>\n  <i>▸</i>\n</div>")).toEqual([
      { line: 2, declaration: "<details>" },
      { line: 4, declaration: "Dreieck ▸" },
    ]);
  });

  it.each([
    ["{/* früher ein <details> mit ▶ */}", "JSX-Kommentar"],
    ["// <details> war hier\nconst a = 1;", "Zeilenkommentar"],
    ['<span className="pfeil">›</span>', "der gewollte Pfeil"],
    ["<DetailsCard />", "Komponente mit Details im Namen"],
    ["<details-panel />", "eigenes Element mit details im Namen"],
    ["const a = [1]// früher <details>", "Zeilenkommentar direkt nach ]"],
    ['const url = "https://example.org//x";', "zwei Schrägstriche in einer Zeichenkette"],
  ])("lässt %s zu (%s)", (code) => {
    expect(nativesAufklappen(code)).toEqual([]);
  });
});
