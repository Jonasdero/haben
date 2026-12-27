import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFreshLogin } from "../frische-anmeldung.ts";
import {
  deleteMailSettings,
  lastMails,
  mailPreferencesSchema,
  saveMailPreferences,
  mailSettingsSchema,
  mailSettingsSummary,
  mailSignatureSchema,
  mailTemplatesSchema,
  mailTargetChanged,
  saveMailSettings,
  saveMailSignature,
  saveMailTemplates,
  sendTestMail,
  SMTP_PRESETS,
  systemRecipient,
} from "../modules/mail/index.ts";
import { loadCompany } from "../modules/stammdaten/index.ts";
import { authMiddleware } from "../middleware.ts";

export const getMailSettings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({
    settings: await mailSettingsSummary(),
    systemRecipient: await systemRecipient(),
    presets: SMTP_PRESETS,
    last: await lastMails(),
    /** Vorgabe für den Absendernamen, solange keiner eingetragen ist */
    companyName: (await loadCompany()).name,
  }));

/** Karte „E-Mail-Vorlagen“ (#2501): Vorlagen, benannte Vorlagen und die der Markenprofile (#245), ohne den Zugang */
export const saveMailTemplatesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mailTemplatesSchema)
  .handler(async ({ data, context }) => {
    await saveMailTemplates(context.user.id, data);
    return { ok: true };
  });

/** Karte „Signatur“ (#4021): Signatur und Schalter für das Logo, dazu die der Markenprofile, ohne den Zugang */
export const saveMailSignatureFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mailSignatureSchema)
  .handler(async ({ data, context }) => {
    await saveMailSignature(context.user.id, data);
    return { ok: true };
  });

export const saveMail = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mailSettingsSchema)
  .handler(async ({ data, context }) => {
    if (await mailTargetChanged(data)) requireFreshLogin(context.user.signedInAt, "Den E-Mail-Zugang änderst du");
    await saveMailSettings(context.user.id, data);
    return { ok: true };
  });

export const saveMailPreferencesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(mailPreferencesSchema)
  .handler(async ({ data, context }) => {
    await saveMailPreferences(context.user.id, data);
    return { ok: true };
  });

export const sendMailTest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => sendTestMail(context.user.id));

/** Test-Mail unter dem Absender eines Markenprofils (#245) */
export const sendMarkenTestMail = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => sendTestMail(context.user.id, data));

export const removeMail = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await deleteMailSettings(context.user.id);
    return { ok: true };
  });
