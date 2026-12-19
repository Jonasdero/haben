import { formatEuro, kapgSteuern } from "@haben/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { KapgSteuern } from "./KapgSteuern.tsx";

vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({}) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../server/functions/abschluss.ts", () => ({ bookSteuerrueckstellungenFn: vi.fn(), saveKapgAngabenFn: vi.fn() }));

it("zeigt die negative Gewerbesteuer-Hinzurechnung in der Rechnung zum Gewerbeertrag", () => {
  const angaben = { hebesatz: 400, verlustvortragKst: 0, verlustvortragGewst: 0 };
  const steuern = kapgSteuern("SKR03", 2025, [{ account: "2493", saldo: -2_000_000 }], 1_000_000, angaben);
  const markup = renderToStaticMarkup(
    createElement(KapgSteuern, {
      year: 2025,
      data: { angaben, gespeichert: true, angehobenVon: null, steuern, sperre: null },
      closed: true,
      stichtag: "31.12.2025",
    }),
  );
  expect(markup).toContain(`Negative Hinzurechnung nach § 8 Nr. 1 GewStG</th><td class="num">${formatEuro(-500_000)}</td>`);
  const gewerbeertrag = markup.match(/Gewerbeertrag, auf volle 100 € abgerundet<\/th><td[^>]*>([^<]+)/)?.[1];
  expect(gewerbeertrag).toBe(formatEuro(500_000));
});

it("Nach dem Abschluss: ohne Sperre lassen sich die Angaben speichern, mit Sperre sind die Felder gesperrt, der Knopf fehlt und ein Satz nennt den Grund (#2119)", () => {
  const angaben = { hebesatz: 400, verlustvortragKst: 0, verlustvortragGewst: 0 };
  const steuern = kapgSteuern("SKR04", 2025, [], 0, angaben);
  const render = (sperre: string | null) =>
    renderToStaticMarkup(
      createElement(KapgSteuern, {
        year: 2025,
        data: { angaben, gespeichert: true, angehobenVon: null, steuern, sperre },
        closed: true,
        stichtag: "31.12.2025",
      }),
    );

  const offen = render(null);
  expect(offen).not.toMatch(/<fieldset[^>]*disabled/);
  expect(offen).toMatch(/<button type="submit" class="btn">Angaben speichern<\/button>/);

  const grund = "2025 ist abgeschlossen und eine Steuerrückstellung für das Jahr gebucht; die Angaben lassen sich nicht mehr ändern.";
  const gesperrt = render(grund);
  const fieldset = gesperrt.match(/<fieldset class="fieldset-plain stack"[^>]*disabled=""[^>]*aria-describedby="([^"]+)"/);
  expect(fieldset).not.toBeNull();
  expect(gesperrt).toContain(`<p id="${fieldset?.[1]}" class="small" style="margin:0;">${grund}</p></fieldset>`);
  expect(gesperrt).not.toContain("Angaben speichern");
});
