import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { formDateien } from "../teil-upload.ts";
import { authMiddleware } from "../middleware.ts";
import { draftVersionSchema } from "./schemas.ts";
import { MAX_DOCUMENT_SIZE } from "../modules/belege/index.ts";
import {
  addQuoteAttachment,
  attachDeliveryNoteToInvoice,
  deliveryNotesForInvoice,
  addQuoteDefaultAttachment,
  listQuoteDefaultAttachments,
  InvoiceError,
  MAX_INVOICE_ATTACHMENTS,
  QuoteError,
  removeInvoiceAttachment,
  removeQuoteAttachment,
  removeQuoteDefaultAttachment,
  uploadInvoiceAttachment,
} from "../modules/rechnungen/index.ts";

/** Zusätzliche Anhänge an Rechnung (#272) oder Angebot (#415), dazu die Standardanhänge für Angebote in den Einstellungen */
const attachmentKind = z.enum(["rechnung", "angebot", "standard"]);
export type AttachmentKind = z.infer<typeof attachmentKind>;

type UploadedFile = { bytes: Uint8Array; filename: string };
type Actions = {
  /** Mit `basis` der neue Stand des Entwurfs, null nach der Änderung eines anderen (draft-version.ts) */
  add: (actor: string, ownerId: string, file: UploadedFile, basis?: string) => Promise<{ id: string; duplicate: boolean; version?: string | null }>;
  remove: (actor: string, ownerId: string, id: string, basis?: string) => Promise<{ version?: string | null }>;
  /** Ohne Beleg: die Standardanhänge hängen an keinem */
  owned: boolean;
  noun: string;
  perOwner: string;
};

const ACTIONS: Record<AttachmentKind, Actions> = {
  rechnung: { add: uploadInvoiceAttachment, remove: removeInvoiceAttachment, owned: true, noun: "Rechnung", perOwner: "je Rechnung" },
  angebot: { add: addQuoteAttachment, remove: removeQuoteAttachment, owned: true, noun: "Angebot", perOwner: "je Angebot" },
  standard: {
    add: (actor, _ownerId, file) => addQuoteDefaultAttachment(actor, file),
    remove: async (actor, _ownerId, id) => {
      await removeQuoteDefaultAttachment(actor, id);
      return {};
    },
    owned: false,
    noun: "Einstellung",
    perOwner: "als Standardanhänge",
  },
};

/** Ohne Beleg steht hier keine ID; die Aktionen der Standardanhänge lesen sie nicht */
const NO_OWNER = "";

/** Zusätzliche PDF-Anhänge an einen Entwurf hängen; jede Datei mit eigenem Ergebnis */
export const uploadInvoiceAttachments = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const kind = attachmentKind.safeParse(data.get("kind"));
    if (!kind.success) throw new UserError("Unbekannte Belegart.");
    const actions = ACTIONS[kind.data];
    const ownerId = actions.owned ? z.uuid().safeParse(data.get("ownerId")) : { success: true as const, data: NO_OWNER };
    if (!ownerId.success) throw new UserError(`${actions.noun} fehlt.`);
    const files = formDateien(data, "files");
    if (files.length === 0) throw new UserError("Keine Datei ausgewählt.");
    if (files.length > MAX_INVOICE_ATTACHMENTS) throw new UserError(`Höchstens ${MAX_INVOICE_ATTACHMENTS} Anhänge ${actions.perOwner}.`);
    const basis = data.get("basis");
    const parsedBasis = basis === null ? undefined : draftVersionSchema.safeParse(basis);
    if (parsedBasis && !parsedBasis.success) throw new UserError("Unbekannter Stand des Entwurfs.");
    return { kind: kind.data, ownerId: ownerId.data, files, basis: parsedBasis?.data };
  })
  .handler(async ({ data, context }) => {
    const { add } = ACTIONS[data.kind];
    const results: { filename: string; id?: string; duplicate?: boolean; error?: string }[] = [];
    // let: Stand des Entwurfs von Datei zu Datei weiterreichen; einmal null, bleibt er es
    let version: string | null | undefined = data.basis;
    for (const file of data.files) {
      // Vor dem Einlesen prüfen, die anderen Dateien laufen trotzdem durch
      if (file.size > MAX_DOCUMENT_SIZE) {
        results.push({ filename: file.name, error: `${file.name}: größer als 20 MB.` });
        continue;
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const { version: next, ...added } = await add(context.user.id, data.ownerId, { bytes, filename: file.name }, version ?? undefined);
        if (version !== undefined) version = next ?? null;
        results.push({ filename: file.name, ...added });
      } catch (error) {
        if (!(error instanceof InvoiceError || error instanceof QuoteError)) throw error;
        results.push({ filename: file.name, error: error.message });
      }
    }
    return { results, version };
  });

export const removeInvoiceAttachmentFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z
      .object({ kind: attachmentKind, ownerId: z.uuid().optional(), id: z.uuid(), basis: draftVersionSchema.optional() })
      .refine((d) => !ACTIONS[d.kind].owned || d.ownerId, { message: "Beleg fehlt." }),
  )
  .handler(async ({ data, context }) => {
    const removed = await ACTIONS[data.kind].remove(context.user.id, data.ownerId ?? NO_OWNER, data.id, data.basis);
    return { ok: true, version: removed.version };
  });

/** Standardanhänge für Angebote, für die Einstellungen */
export const getQuoteDefaultAttachments = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => (await listQuoteDefaultAttachments()).map(({ id, filename, size }) => ({ id, filename, size })));

/** Festgeschriebene, wirksame Lieferscheine des Kunden zur Auswahl im Rechnungsentwurf */
export const getInvoiceDeliveryNotes = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ contactId: z.uuid() }))
  .handler(({ data }) => deliveryNotesForInvoice(data.contactId));

/** Hängt das PDF eines festgeschriebenen Lieferscheins an den Rechnungsentwurf */
export const attachDeliveryNoteFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ invoiceId: z.uuid(), deliveryNoteId: z.uuid(), basis: draftVersionSchema.optional() }))
  .handler(({ data, context }) => attachDeliveryNoteToInvoice(context.user.id, data.invoiceId, data.deliveryNoteId, data.basis));
