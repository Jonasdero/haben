import { zmNachbar } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { elsterClient, elsterMode, loadActiveCertificate, SPERRE, starteAuftrag, unklareUebermittlung } from "../modules/elster/index.ts";
import {
  bestaetigeZmNummern,
  loadFrequencies,
  submitZm,
  VatError,
  vermerkeZmAbgabe,
  ZM_KENNUNG_MAX,
  zmOverview,
  zmZeitraeume,
  zmSubmissions,
  zmVermerk,
} from "../modules/umsatzsteuer/index.ts";
import { env } from "../env.ts";
import { UserError } from "../errors.ts";
import { MAX_DOCUMENT_SIZE } from "../grenzen.ts";
import { authMiddleware } from "../middleware.ts";

/** Meldezeitraum der Zusammenfassenden Meldung: ein Kalendervierteljahr (41–44 wie in der Voranmeldung) oder das Kalenderjahr (45) */
const zmPeriodSchema = z.object({ year: z.number().int().min(2000).max(2100), month: z.number().int().min(41).max(45) });

export const getZm = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(zmPeriodSchema)
  .handler(async ({ data: period }) => {
    const [overview, submissions, vermerk, zeitraeume, settings, certificate, unklar] = await Promise.all([
      zmOverview(period),
      zmSubmissions(period),
      zmVermerk(period),
      zmZeitraeume(),
      loadFrequencies(),
      loadActiveCertificate(),
      unklareUebermittlung(SPERRE.zm(period)),
    ]);
    return {
      ...overview,
      submissions,
      unklar,
      /** Abgabe außerhalb von Haben, falls vermerkt (#2727) */
      vermerk,
      /** Quartale bzw. Kalenderjahre mit Umsätzen für die Meldung, zur Auswahl */
      zeitraeume,
      /** Meldezeitraum davor und danach nach der Einstellung, zum Blättern */
      zurueck: zmNachbar(settings, period, -1),
      vor: zmNachbar(settings, period, 1),
      certificate: certificate ? { filename: certificate.filename, validUntil: certificate.validUntil } : null,
      mode: elsterMode(),
      herstellerIdConfigured: Boolean(env().ELSTER_HERSTELLER_ID) && elsterMode() === "eric",
    };
  });

/** Zusammenfassende Meldung eines Zeitraums prüfen oder übermitteln; nach der ersten Übermittlung als Berichtigung */
export const submitZmMeldung = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ period: zmPeriodSchema, kind: z.enum(["validate", "test", "send"]), pin: z.string().max(64).optional() }))
  .handler(({ data, context }) =>
    starteAuftrag({
      schluessel: `zm.${JSON.stringify(data.period)}`,
      vorgang: data.kind,
      actor: context.user.id,
      arbeit: async () => {
        const result = await submitZm(context.user.id, elsterClient(), { ...data, herstellerId: env().ELSTER_HERSTELLER_ID });
        return { ok: result.ok, code: result.code, message: result.message, transferTicket: result.transferTicket ?? null };
      },
    }),
  );

/** Gemeldete USt-IdNrn. des Zeitraums beim BZSt bestätigen, die keine frische gültige Antwort haben (#1385) */
export const bestaetigeZmNummernFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(zmPeriodSchema)
  .handler(async ({ data: period, context }) => bestaetigeZmNummern(context.user.id, await zmOverview(period)));

const zeileSchema = z.object({ ustId: z.string().max(32), art: z.enum(["L", "S", "D"]), betrag: z.number().int() });

/**
 * Abgabe außerhalb von Haben vermerken (Mein ELSTER, BZStOnline-Portal, #2727): Tag, Transferticket oder Vorgangsnummer,
 * die bestätigten Meldezeilen und das Übermittlungsprotokoll als PDF
 */
export const vermerkeZmAbgabeFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    let zeilen: unknown;
    try {
      zeilen = JSON.parse(String(data.get("zeilen") ?? ""));
    } catch {
      throw new UserError("Angaben unvollständig.");
    }
    const fields = z
      .object({
        year: z.coerce.number().pipe(zmPeriodSchema.shape.year),
        month: z.coerce.number().pipe(zmPeriodSchema.shape.month),
        filedOn: z.iso.date("Bitte den Tag der Abgabe angeben."),
        kennung: z.string().trim().min(1, "Bitte das Transferticket oder die Vorgangsnummer angeben.").max(ZM_KENNUNG_MAX),
        zeilen: z.array(zeileSchema).max(10_000),
      })
      .safeParse({ ...Object.fromEntries(["year", "month", "filedOn", "kennung"].map((k) => [k, data.get(k)])), zeilen });
    if (!fields.success) throw new UserError(fields.error.issues[0]?.message ?? "Angaben unvollständig.");
    const file = data.get("protokoll");
    if (!(file instanceof File) || file.size === 0) throw new UserError("Bitte das Übermittlungsprotokoll (PDF) auswählen.");
    if (file.size > MAX_DOCUMENT_SIZE) throw new UserError("Das Protokoll ist größer als 20 MB.");
    return { ...fields.data, file };
  })
  .handler(async ({ data, context }) => {
    try {
      const bytes = new Uint8Array(await data.file.arrayBuffer());
      await vermerkeZmAbgabe(
        context.user.id,
        { year: data.year, month: data.month },
        { filedOn: data.filedOn, kennung: data.kennung, zeilen: data.zeilen, file: { bytes, filename: data.file.name } },
      );
      return { ok: true as const };
    } catch (error) {
      if (error instanceof VatError) return { ok: false as const, message: error.message };
      throw error;
    }
  });
