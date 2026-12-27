import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(process.env, {
    DATABASE_URL: "postgres://x:x@127.0.0.1:1/x",
    BETTER_AUTH_SECRET: "x".repeat(40),
    BETTER_AUTH_URL: "http://localhost:4200",
    HABEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  });
});
vi.mock("@tanstack/react-start", async (o) => ({
  ...(await o<object>()),
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));
const remove = vi.fn(async () => ({ version: null }));
vi.mock("../modules/rechnungen/index.ts", async (o) => ({ ...(await o<object>()), removeQuoteDefaultAttachment: remove }));
vi.mock("../modules/rechnungen/invoices.ts", async (o) => ({
  ...(await o<object>()),
  listInvoices: async () => [
    { id: "e", status: "draft" },
    { id: "f", status: "final" },
  ],
}));
vi.mock("../modules/rechnungen/invoice-mail.ts", async (o) => ({ ...(await o<object>()), invoicesSentByMail: async () => new Set() }));
vi.mock("../modules/mail/index.ts", async (o) => ({ ...(await o<object>()), invoicesSentByMail: async () => new Set() }));

const call = (fn: unknown, data: unknown) =>
  Promise.resolve().then(() => (fn as (a: unknown) => Promise<unknown>)({ data, context: { user: { id: "u", role: "vertrieb", name: "V" } } }));

describe("Liste und Anhänge für „vertrieb“ (#607)", () => {
  it("„vertrieb“ sieht in der Liste nur Entwürfe", async () => {
    const { getInvoices } = await import("../functions/invoices.ts");
    const { invoices } = (await call(getInvoices, {})) as { invoices: { id: string }[] };
    expect(invoices.map((i) => i.id)).toEqual(["e"]);
  }, 60_000);
  it("„vertrieb“ entfernt keine Standardanhänge", async () => {
    const { removeInvoiceAttachmentFn } = await import("../functions/invoice-attachments.ts");
    await expect(call(removeInvoiceAttachmentFn, { kind: "standard", id: "x" })).rejects.toThrow("Inhaber");
    expect(remove).not.toHaveBeenCalled();
  }, 60_000);
});
