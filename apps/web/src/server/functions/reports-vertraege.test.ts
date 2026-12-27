import { beforeEach, expect, it, vi } from "vitest";

/* Vorschläge für Dauerbelege unter „Verträge“ (#4063) sieht nur, wer einen Dauerbeleg anlegen darf. */

const M = vi.hoisted(() => ({ dauerbelegReihen: vi.fn(async () => [{ schluessel: "name:tarifwerk" }]) }));

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const fn = { middleware: () => fn, validator: () => fn, handler: (h: unknown) => h };
    return fn;
  },
}));
vi.mock("../middleware.ts", () => ({ readMiddleware: {} }));
vi.mock("../modules/auswertungen/index.ts", () => ({ vertragsBericht: vi.fn(async () => ({ ausgaben: [] })) }));
vi.mock("../modules/bank/index.ts", () => M);
vi.mock("../modules/buchhaltung/index.ts", () => ({}));
vi.mock("../modules/stammdaten/index.ts", () => ({}));

import { getVertragsBericht } from "./reports.ts";

const bericht = getVertragsBericht as unknown as (args: { context: { user: { role: string } } }) => Promise<unknown>;

beforeEach(() => vi.clearAllMocks());

it("gibt die Vorschläge nur dem Inhaber, für die Steuerberatung sucht Haben sie gar nicht", async () => {
  expect(await bericht({ context: { user: { role: "inhaber" } } })).toEqual({ ausgaben: [], abbuchungsreihen: [{ schluessel: "name:tarifwerk" }] });
  M.dauerbelegReihen.mockClear();
  expect(await bericht({ context: { user: { role: "steuerberatung" } } })).toEqual({ ausgaben: [], abbuchungsreihen: [] });
  expect(M.dauerbelegReihen).not.toHaveBeenCalled();
});
