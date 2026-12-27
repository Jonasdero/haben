import { expect, it, vi } from "vitest";
import { planSeite } from "../modules/auswertungen/index.ts";
import { getBwaPlanSeite } from "./bwa-plan.ts";

// Der Test führt den registrierten Handler aus und ersetzt die HTTP-Laufzeit.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({ middleware: () => ({ validator: () => ({ handler: (handler: unknown) => handler }) }) }),
}));
vi.mock("../middleware.ts", () => ({ readMiddleware: {}, authMiddleware: {} }));
vi.mock("../modules/auswertungen/index.ts", async () => {
  const { z } = await import("zod");
  const planSchema = z.object({ verteilung: z.string(), regler: z.number(), reglerJeKostenart: z.object({}) });
  return { planSchema, planSeite: vi.fn(), planLaden: vi.fn(), planAnlegen: vi.fn(), planAendern: vi.fn(), planLoeschen: vi.fn() };
});

it.each([
  ["inhaber", true],
  ["steuerberatung", false],
] as const)("%s: Der Vorschlag nennt Beträge aus Entwürfen, nur wer ihn anlegen darf, bekommt ihn (#1611)", async (role, mitVorschlag) => {
  const data = { jahr: 2027, vorgaben: { verteilung: "saisonal", regler: 0, reglerJeKostenart: {} } };
  await (getBwaPlanSeite as unknown as (a: unknown) => unknown)({ data, context: { user: { id: "nutzer-1611", role } } });
  expect(planSeite).toHaveBeenLastCalledWith(data.jahr, data.vorgaben, mitVorschlag);
});
