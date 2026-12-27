import { expect, it, vi } from "vitest";
import { getDauerbelegPreise } from "./bank-dauerbelege.ts";

const mocks = vi.hoisted(() => ({ umsaetzeMitNeuemPreis: vi.fn() }));

vi.mock("@tanstack/react-start", () => {
  const kette = { middleware: () => kette, handler: (handler: unknown) => handler };
  return { createServerFn: () => kette };
});
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));
vi.mock("../modules/bank/index.ts", () => mocks);

it("ein Fehler der Datenbank lässt nur die Aufgabe weg, nicht die Übersicht (#4053)", async () => {
  const offen = { anzahl: 1, umsatzId: "u1", bookingDate: "2026-06-12", preise: [{ name: "Software", bisher: 49_00, neu: 59_00 }] };
  mocks.umsaetzeMitNeuemPreis.mockResolvedValueOnce(offen);
  expect(await getDauerbelegPreise()).toEqual(offen);

  const protokoll = vi.spyOn(console, "error").mockImplementation(() => {});
  const fehler = new Error("Verbindung getrennt");
  mocks.umsaetzeMitNeuemPreis.mockRejectedValueOnce(fehler);
  expect(await getDauerbelegPreise()).toBeNull();
  expect(protokoll).toHaveBeenCalledWith(expect.any(String), fehler);
  protokoll.mockRestore();
});
