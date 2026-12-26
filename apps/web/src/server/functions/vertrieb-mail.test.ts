import { beforeEach, describe, expect, it, vi } from "vitest";

// createServerFn liefert hier den Handler selbst
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));
vi.mock("../middleware.ts", () => ({ authMiddleware: {}, readMiddleware: {}, verkaufMiddleware: {}, verkaufLesenMiddleware: {} }));
const send = vi.fn(async () => ({}));
vi.mock("../errors.ts", () => ({ UserError: class extends Error {} }));
vi.mock("../modules/rechnungen/index.ts", async () => ({
  sendInvoiceMail: send,
  sendDunningMail: send,
  sendQuoteMail: send,
  invoiceMailDraft: send,
  quoteMailDraft: send,
  dunningMailDraft: send,
  invoiceMailSchema: (await import("zod")).z.any(),
  outgoingMailSchema: (await import("zod")).z.any(),
}));
const mail = await import("../functions/invoice-mail.ts");
const call = (fn: unknown, data: unknown) =>
  Promise.resolve().then(() => (fn as (a: unknown) => unknown)({ data, context: { user: { id: "u", role: "vertrieb", name: "V" } } }));

describe("Belegversand durch „vertrieb“ (#607)", () => {
  beforeEach(() => vi.clearAllMocks());
  it.each(["rechnung", "mahnung"])("„vertrieb“ versendet keine %s", async (kind) => {
    await expect(call(mail.sendDocumentMail, { kind, id: "x", mail: {} })).rejects.toThrow("versendet der Inhaber");
    await expect(call(mail.getMailDraft, { kind, id: "x" })).rejects.toThrow("versendet der Inhaber");
    expect(send).not.toHaveBeenCalled();
  });
  it.each(["angebot", "nachfassen"])("„vertrieb“ versendet %s, mit der Vorlage dieser Art (#4052)", async (kind) => {
    await call(mail.getMailDraft, { kind, id: "x" });
    expect(send).toHaveBeenLastCalledWith("x", "V", kind);
    await call(mail.sendDocumentMail, { kind, id: "x", mail: {} });
    expect(send).toHaveBeenLastCalledWith("u", "x", {}, kind);
  });
});
