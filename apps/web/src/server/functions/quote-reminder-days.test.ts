import { expect, it, vi } from "vitest";

// createServerFn liefert hier den Handler selbst
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));
vi.mock("../middleware.ts", () => ({ authMiddleware: {}, readMiddleware: {}, verkaufLesenMiddleware: {}, verkaufMiddleware: {} }));
const setQuoteReminderDays = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../modules/stammdaten/index.ts", async (original) => ({ ...(await original<object>()), setQuoteReminderDays }));

const { saveQuoteReminderDays } = await import("./company.ts");

it("schreibt die Tage vor dem Ablauf (#4052) der Konto-ID zu, nicht der E-Mail-Adresse", async () => {
  const handler = saveQuoteReminderDays as unknown as (a: object) => Promise<void>;
  await handler({ data: 3, context: { user: { id: "konto-1", email: "max@firma.example" } } });
  expect(setQuoteReminderDays).toHaveBeenCalledWith("konto-1", 3);
});
