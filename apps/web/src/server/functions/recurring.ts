import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  contactPersonOptions,
  contactsLastUsed,
  editorArticles,
  listContacts,
  listTextBlocks,
  listUnits,
  loadCompany,
  markenprofileFuerEditor,
} from "../modules/stammdaten/index.ts";
import { authMiddleware } from "../middleware.ts";
import {
  createRecurring,
  deleteRecurring,
  getRecurring,
  listRecurring,
  listRecurringAttachments,
  recurringInputSchema,
  recurringPreview,
  recurringPreviewSchema,
  runDueRecurring,
  updateRecurring,
} from "../modules/rechnungen/index.ts";
import { fastbillRecurringOrigin, mocoRecurringOrigin, sevdeskRecurringOrigin } from "../modules/archiv/index.ts";
import { kleinunternehmerStand } from "../modules/auswertungen/index.ts";
import { kostenstellenZurWahl } from "../modules/kostenstellen/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

async function formContext() {
  const [company, textBlocks, units, contacts, lastUsed, kostenstellen, articles, markenprofile, contactPersons] = await Promise.all([
    loadCompany(),
    listTextBlocks(),
    listUnits(),
    listContacts(),
    contactsLastUsed("kunde"),
    kostenstellenZurWahl(),
    editorArticles(),
    markenprofileFuerEditor(),
    contactPersonOptions(),
  ]);
  return {
    /** Katalog wie im Rechnungseditor, mit den Rabatten je Kunde (#3826) */
    articles,
    kostenstellen,
    /** Markenprofile (#245); die Auswahl erst ab dem zweiten */
    markenprofile: markenprofile.map(({ design: _design, logo: _logo, background: _background, ...profil }) => profil),
    /** Ansprechpartner aller Kunden (#3465); das Formular filtert nach dem gewählten */
    contactPersons,
    textBlocks: textBlocks.map(({ id, name, kind, text, contactId }) => ({ id, name, kind, text, contactId })),
    /** Eigene Einheiten (#748), ohne archivierte */
    units: units.filter((unit) => !unit.archivedAt).map((unit) => unit.label),
    contacts: contacts.map((c) => ({
      id: c.id,
      name: c.name,
      ort: c.ort,
      /** Land und Sondergebiet für die Frage nach Privatkunden im EU-Ausland (#3656) */
      land: c.land,
      plz: c.plz,
      vatTerritory: c.vatTerritory,
      defaultFormat: c.defaultFormat,
      leitwegId: c.leitwegId,
      nummer: c.kundennummer,
      ustId: c.ustId,
      isCustomer: c.isCustomer,
      isSupplier: c.isSupplier,
      taxTreatment: c.taxTreatment,
      taxExemption: c.taxExemption,
      paymentTermDays: c.paymentTermDays,
      /** Sein Markenprofil (#245) und damit die Kostenstelle, wenn die Vorlage keins wählt */
      letterheadProfileId: c.letterheadProfileId,
      /** Sprache der erzeugten Rechnungen, für die Texte der Artikel */
      language: c.language,
      lastUsed: lastUsed.get(c.id) ?? null,
    })),
    defaults: { paymentTermDays: company.paymentTermDays, format: company.defaultFormat, kleinunternehmer: company.kleinunternehmer },
    today: today(),
  };
}

export const getRecurringList = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({ items: await listRecurring(), today: today() }));

export const getRecurringForm = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => formContext());

export const getRecurringDetail = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const result = await getRecurring(data);
    if (!result) throw notFound();
    return {
      ...result,
      attachments: (await listRecurringAttachments(data)).map(({ id, filename, size, nextOnly }) => ({ id, filename, size, nextOnly })),
      sevdesk: await sevdeskRecurringOrigin(result.recurring.id),
      fastbill: await fastbillRecurringOrigin(result.recurring.id),
      moco: await mocoRecurringOrigin(result.recurring.id),
      ...(await formContext()),
    };
  });

export const saveRecurring = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid().nullable(), recurring: recurringInputSchema }))
  .handler(async ({ data, context }) => {
    const saved = data.id ? await updateRecurring(context.user.id, data.id, data.recurring) : await createRecurring(context.user.id, data.recurring);
    return { id: saved.id };
  });

export const removeRecurring = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await deleteRecurring(context.user.id, data);
    return { ok: true };
  });

/** Blatt der nächsten Rechnung aus dem Stand des Formulars (#3829); gespeichert wird nichts */
export const renderRecurringPreview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(recurringPreviewSchema)
  .handler(({ data }) => recurringPreview(data, today()));

/** Fällige Termine sofort ausführen, statt auf den stündlichen Lauf zu warten */
export const runRecurringNow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(() => runDueRecurring(today(), kleinunternehmerStand));
