import {
  MAIL_LANGUAGES,
  MAIL_TEMPLATE_KINDS,
  mailTemplateMapSchema,
  MAX_NAMED_MAIL_TEMPLATES,
  namedMailTemplateProblem,
  type MailLanguage,
  type MailNamedTemplate,
  type MailTemplateKind,
} from "@haben/core";
import { z } from "zod";
import { mailSignaturSchema, MAX_MARKENPROFILE } from "../stammdaten/index.ts";

/* Eingaben der Karten „E-Mail-Vorlagen“ (#2501) und „Signatur“ (#4021), die neben dem Zugang für sich speichern (settings.ts) */

const namedTemplateSchema = z
  .object({
    id: z.string().trim().min(1).max(40),
    name: z.string().trim().min(1, "Name der Vorlage fehlt").max(60, "Name der Vorlage: höchstens 60 Zeichen"),
    kind: z.enum(Object.keys(MAIL_TEMPLATE_KINDS) as [MailTemplateKind, ...MailTemplateKind[]]),
    language: z.enum(Object.keys(MAIL_LANGUAGES) as [MailLanguage, ...MailLanguage[]]),
    subject: z.string().trim().max(300).default(""),
    body: z.string().trim().max(5000).default(""),
  })
  .refine((t) => (MAIL_TEMPLATE_KINDS[t.kind].languages as readonly MailLanguage[]).includes(t.language), {
    message: "Vorlagen für Mahnungen nur auf Deutsch",
    path: ["language"],
  });

/** Benannte Vorlagen (#2501); Namen wie in der Karte geprüft (namedMailTemplateProblem in @haben/core) */
export const namedTemplatesSchema = z
  .array(namedTemplateSchema)
  .max(MAX_NAMED_MAIL_TEMPLATES, `Höchstens ${MAX_NAMED_MAIL_TEMPLATES} benannte Vorlagen`)
  .superRefine((list, ctx) => {
    const problem = list.map((t) => namedMailTemplateProblem(t, list)).find(Boolean);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
    if (new Set(list.map((t) => t.id)).size !== list.length) ctx.addIssue({ code: "custom", message: "Doppelte Kennung einer Vorlage" });
  })
  .transform((list): MailNamedTemplate[] => list);

/** Die Karte „E-Mail-Vorlagen“ (#2501) speichert für sich, ohne den Zugang */
export const mailTemplatesSchema = z.object({
  templates: mailTemplateMapSchema,
  namedTemplates: namedTemplatesSchema,
  /** Geänderte Vorlagen von Markenprofilen (#245); sie gehen denen der Firma vor */
  marken: z
    .array(z.object({ id: z.uuid(), templates: mailTemplateMapSchema }))
    .max(MAX_MARKENPROFILE)
    .default([]),
});
export type MailTemplatesInput = z.input<typeof mailTemplatesSchema>;

/** Die Karte „Signatur“ (#4021): der Text für alle Marken, der Schalter für das Logo und geänderte Signaturen von Markenprofilen */
export const mailSignatureSchema = z.object({
  signature: mailSignaturSchema,
  signatureLogo: z.boolean(),
  marken: z
    .array(z.object({ id: z.uuid(), signature: mailSignaturSchema }))
    .max(MAX_MARKENPROFILE)
    .default([]),
});
export type MailSignatureInput = z.input<typeof mailSignatureSchema>;
