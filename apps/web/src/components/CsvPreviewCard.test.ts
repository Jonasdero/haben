import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Preview } from "./CsvPreviewCard.tsx";

vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
const { PreviewCard } = await import("./CsvPreviewCard.tsx");

it("zeigt jenseits der 200 Zeilen jeden Kontakt, der sich trotzdem anlegen lässt (#4167)", () => {
  const rows = Array.from({ length: 451 }, (_, i): Preview["rows"][number] => {
    const line = i + 2;
    return { line, lines: [line], title: `Firma ${line}`, status: "dublette", message: "Gibt es schon", canCreate: i >= 250 };
  });
  const datei = { encoding: "UTF-8", delimiter: "Semikolon", header: [], fields: [], mapping: {}, problem: null };
  const preview: Preview = { kind: "kontakte", source: "csv", ...datei, counts: { neu: 0, dublette: 451, fehler: 0 }, rows };
  const meta = { list: "/kontakte", back: "", singular: "Kontakt", plural: "Kontakte" } as const;
  const html = renderToStaticMarkup(createElement(PreviewCard, { preview, busy: false, meta, onImport: () => {}, choices: new Map(), onChoose: () => {} }));
  expect(html.match(/Trotzdem anlegen/g)).toHaveLength(201);
  expect(html.match(/<tr>/g)).toHaveLength(1 + 201 + 200);
});
