import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type ContactFileRow, ContactFilesCard, labelFromFilename } from "./ContactFilesCard.tsx";

vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: vi.fn() }) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../server/functions/contact-files.ts", () => ({ uploadContactFile: vi.fn(), saveContactFile: vi.fn(), deleteContactFileFn: vi.fn() }));

const file = (over: Partial<ContactFileRow> = {}): ContactFileRow => ({
  id: "u1",
  label: "AVV",
  date: "2026-03-01",
  filename: "avv-2026.pdf",
  size: 2048,
  ...over,
});
const html = (files: ContactFileRow[]) => renderToStaticMarkup(createElement(ContactFilesCard, { contactId: "k1", files, today: "2026-03-02" }));

describe("Karte „Unterlagen“ am Kontakt (#4066)", () => {
  it("nennt Bezeichnung, Datum, Datei und Größe und verlinkt Ansehen und Herunterladen", () => {
    expect(html([])).toContain("Noch keine Unterlage.");
    const text = html([file()]);
    expect(text).toMatch(/<a href="\/api\/unterlage\/u1"[^>]*>AVV</);
    expect(text).toContain('href="/api/unterlage/u1?download"');
    expect(text).toMatch(/01\.03\.2026 · avv-2026\.pdf \(2/);
    expect(text).not.toContain("Noch keine Unterlage.");
  });

  it("kürzt eine lange Liste", () => {
    expect(html(Array.from({ length: 8 }, (_, i) => file({ id: `u${i}` })))).toContain("3 weitere");
  });

  it("schlägt den Dateinamen ohne Endung als Bezeichnung vor", () => {
    expect(labelFromFilename("Wartungsvertrag 2026.pdf")).toBe("Wartungsvertrag 2026");
    expect(labelFromFilename("Vertrag Nr. 12")).toBe("Vertrag Nr. 12");
    expect(labelFromFilename("scan.v2.JPEG")).toBe("scan.v2");
    expect(labelFromFilename("")).toBe("");
    expect(labelFromFilename(`${"x".repeat(250)}.pdf`)).toHaveLength(200);
  });
});
