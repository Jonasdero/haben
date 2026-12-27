import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import { kleinunternehmerStand as kleinunternehmerAenderungen, listCustomerChoicesWithCountry, loadCompany } from "../modules/stammdaten/index.ts";
import { SEITEN_HOECHSTENS, SUCHE_HOECHSTENS } from "../../lib/belegseiten.ts";
import { angabenFuerAusBeleg, assertOutgoingOpen, dateiSeiten, outgoingEntry, rechnungUebernommen } from "../modules/belege/index.ts";
import { kleinunternehmerStand, startInHaben } from "../modules/auswertungen/index.ts";
import { kostenstellenZurWahl } from "../modules/kostenstellen/index.ts";
import { archiveKorrekturVorStart } from "../modules/archiv/index.ts";
import { voranmeldungDesTags } from "../modules/umsatzsteuer/index.ts";
import {
  adoptForeignCancellationFile,
  adoptForeignCorrectionFile,
  adoptForeignInvoiceFile,
  adoptKorrekturVorStartFile,
  type ForeignCancellationInput,
  type ForeignCorrectionInput,
  foreignInvoiceProposal,
  type ForeignInvoiceInput,
  merkeVorschauDatei,
  UEBERNAHME_ARTEN,
  uebernahmeVorschau,
  UmsatzgrenzeError,
  vorschauDatei,
} from "../modules/rechnungen/index.ts";

/** Wie bei Belegen: höchstens 20 MB, ein Original je Rechnung */
const MAX_SIZE = 20 * 1024 * 1024;

function fileOf(data: unknown): File {
  if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
  const file = data.get("file");
  if (!(file instanceof File)) throw new UserError("Keine Datei ausgewählt.");
  if (file.size > MAX_SIZE) throw new UserError(`${file.name}: größer als 20 MB.`);
  return file;
}

/**
 * Vorschlag aus der Datei (E-Rechnung, falls eingebettet) und die Kunden zur Auswahl; gespeichert wird nichts. Wartet die Datei
 * unter „Zu übernehmen“ (Feld `postfach`), kommen die Angaben dazu, die ein Fremdsystem über die REST-API mitgeschickt hat.
 */
export const readForeignInvoice = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => ({ file: fileOf(data), postfach: postfachOf(data) }))
  .handler(async ({ data }) => {
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    const eintrag = data.postfach ? await outgoingEntry(data.postfach) : null;
    // Bei einer Gutschrift aus dem Beleg fehlende Kundenangaben aus dem Ausstellernamen ergänzen (#2584)
    const angaben = eintrag ? await angabenFuerAusBeleg(eintrag) : null;
    const proposal = await foreignInvoiceProposal({ bytes, filename: data.file.name, mimeType: data.file.type }, angaben, startInHaben);
    return {
      proposal,
      /** Bei einer Korrektur vor dem Start die Voranmeldung ihres Datums, für den Hinweis bei Soll (#2911) */
      voranmeldung: proposal.vorStart ? await voranmeldungDesTags(proposal.issueDate) : null,
      customers: await listCustomerChoicesWithCountry(),
      kostenstellen: await kostenstellenZurWahl(),
      /** Bestimmt, welche Steuerbehandlungen das Formular anbietet */
      kleinunternehmer: (await loadCompany()).kleinunternehmer,
      /** Nach dem Wechsel zur Regelbesteuerung: § 19 für eine Leistung aus der Kleinunternehmerzeit (#2014) */
      kleinunternehmerStand: await kleinunternehmerAenderungen(),
    };
  });

function jsonFeld(data: FormData, feld: string): unknown {
  const raw = data.get(feld);
  if (typeof raw !== "string") throw new UserError("Angaben zur Rechnung fehlen.");
  try {
    return JSON.parse(raw);
  } catch {
    throw new UserError("Angaben zur Rechnung sind kein gültiges JSON.");
  }
}

/** Datei als Original und die Angaben als JSON im Feld `feld` */
function fileWithJson(data: unknown, feld: string): { file: File; parsed: unknown } {
  const file = fileOf(data);
  return { file, parsed: jsonFeld(data as FormData, feld) };
}

/** Der wartende Eintrag unter „Zu übernehmen“, aus dem die Datei kommt und der danach als übernommen gilt; ohne Eintrag null */
function postfachOf(data: unknown): string | null {
  const postfach = (data as FormData).get("postfach");
  if (postfach === null || postfach === "") return null;
  const parsed = z.uuid().safeParse(postfach);
  if (!parsed.success) throw new UserError("Unbekannter Eintrag unter „Zu übernehmen“.");
  return parsed.data;
}

const vorschauFeld = z.object({
  art: z.enum(UEBERNAHME_ARTEN),
  angaben: z.record(z.string(), z.unknown()),
  /** Kennung einer schon geschickten Datei */
  datei: z.string().optional(),
});

/**
 * „So wird gebucht“ (#3743): die Buchungen aus dem Stand des Formulars, gespeichert wird nichts. Art, Angaben und Kennung als
 * JSON im Feld `vorschau`, dazu beim ersten Mal die Datei (vorschau-datei.ts).
 */
export const previewForeignAdoption = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const file = data.has("file") ? fileOf(data) : null;
    const vorschau = vorschauFeld.safeParse(jsonFeld(data, "vorschau"));
    if (!vorschau.success) throw new UserError("Angaben zur Rechnung fehlen.");
    return { file, ...vorschau.data };
  })
  .handler(async ({ data }) => {
    const neu = data.file && { bytes: new Uint8Array(await data.file.arrayBuffer()), filename: data.file.name, mimeType: data.file.type };
    const kennung = neu ? merkeVorschauDatei(neu) : data.datei;
    const file = neu ?? (kennung ? vorschauDatei(kennung) : undefined);
    if (!file || !kennung) return { dateiFehlt: true as const };
    const ergebnis = await uebernahmeVorschau(data.art, data.angaben, file, { umsatzStand: kleinunternehmerStand, startInHaben });
    return { ...ergebnis, datei: kennung };
  });

/**
 * Vorschau neben dem Formular (#3753): merkt sich die Datei nur im Arbeitsspeicher (vorschau-datei.ts) und nennt ihre Kennung
 * samt Seitenzahl und Seitengrößen; die Bilder liefert /api/uebernahmeseite
 */
export const merkeUebernahmeDatei = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => ({ file: fileOf(data) }))
  .handler(async ({ data, context }) => {
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    const datei = merkeVorschauDatei({ bytes, filename: data.file.name, mimeType: data.file.type });
    return { datei, angaben: await dateiSeiten(context.user.id).angaben(datei, async () => bytes) };
  });

const kennung = z.object({ datei: z.string().regex(/^[0-9a-f]{64}$/) });

/** Hat der Server die Datei noch? Jede Frage hält sie weiter; bei nein schickt die Vorschau sie neu */
export const uebernahmeDateiDa = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(kennung)
  .handler(({ data }) => vorschauDatei(data.datei) !== undefined);

/** Wörter einer Seite wie `getBelegSeitentext`; `fehlt`, wenn der Server die Datei nicht mehr hat */
export const getUebernahmeSeitentext = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(kennung.extend({ seite: z.number().int().min(1).max(SEITEN_HOECHSTENS) }))
  .handler(async ({ data, context }) => {
    const file = vorschauDatei(data.datei);
    if (!file) return "fehlt" as const;
    return dateiSeiten(context.user.id).text(data.datei, async () => file.bytes, data.seite);
  });

/** Suche im Text wie `sucheImBeleg`; `fehlt`, wenn der Server die Datei nicht mehr hat */
export const sucheInUebernahmeDatei = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(kennung.extend({ text: z.string().min(1).max(SUCHE_HOECHSTENS) }))
  .handler(async ({ data, context }) => {
    const file = vorschauDatei(data.datei);
    if (!file) return "fehlt" as const;
    return dateiSeiten(context.user.id).suche(data.datei, async () => file.bytes, data.text);
  });

/** Legt die geprüfte Rechnung an: Datei als Original, Angaben als JSON im Feld `rechnung` */
export const adoptForeignInvoiceFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => ({ ...fileWithJson(data, "rechnung"), postfach: postfachOf(data) }))
  .handler(async ({ data, context }) => {
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    if (data.postfach) await assertOutgoingOpen(data.postfach);
    const rechnung = data.parsed as ForeignInvoiceInput;
    try {
      const { id } = await adoptForeignInvoiceFile(
        context.user.id,
        rechnung,
        {
          bytes,
          filename: data.file.name,
          mimeType: data.file.type,
        },
        kleinunternehmerStand,
        rechnungUebernommen(context.user.id, { postfach: data.postfach, art: rechnung?.art }),
      );
      return { status: "final" as const, id };
    } catch (error) {
      if (!(error instanceof UmsatzgrenzeError)) throw error;
      return {
        status: "umsatzgrenze" as const,
        umsatz: error.umsatz,
        rechnung: error.rechnung,
        grenze: error.grenze,
        vorjahresumsatz: error.vorjahresumsatz,
      };
    }
  });

/** Übernimmt das Storno einer Fremdsystem-Rechnung (#1900): Datei als Original, Rechnung, Nummer und Datum als JSON im Feld `storno` */
export const adoptForeignCancellationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => ({ ...fileWithJson(data, "storno"), postfach: postfachOf(data) }))
  .handler(async ({ data, context }) => {
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    if (data.postfach) await assertOutgoingOpen(data.postfach);
    return adoptForeignCancellationFile(
      context.user.id,
      data.parsed as ForeignCancellationInput,
      { bytes, filename: data.file.name, mimeType: data.file.type },
      rechnungUebernommen(context.user.id, { postfach: data.postfach }),
    );
  });

/** Übernimmt die Korrektur einer übernommenen Fremdsystem-Rechnung (#3108): Datei als Original, Rechnung, Nummer und Datum als JSON im Feld `korrektur` */
export const adoptForeignCorrectionFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => ({ ...fileWithJson(data, "korrektur"), postfach: postfachOf(data) }))
  .handler(async ({ data, context }) => {
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    if (data.postfach) await assertOutgoingOpen(data.postfach);
    return adoptForeignCorrectionFile(
      context.user.id,
      data.parsed as ForeignCorrectionInput,
      { bytes, filename: data.file.name, mimeType: data.file.type },
      rechnungUebernommen(context.user.id, { postfach: data.postfach }),
    );
  });

const korrekturVorStartFeld = z.object({
  /** Nur zum Buchen; das Archiv braucht keinen Kunden */
  contactId: z.uuid().optional(),
  number: z.string(),
  issueDate: z.iso.date(),
  /** Im alten Programm bezahlt: Haben bucht die Minderung; sonst legt es das Original nur im Archiv ab */
  bezahlt: z.boolean(),
});

/**
 * Storno oder Korrektur zu einer Rechnung vor dem Start in Haben (#2911): Datei als Original, Kunde, Nummer, Datum und
 * „bezahlt“ als JSON im Feld `korrektur`. Bezahlt bucht Haben sie, unbezahlt legt es sie im Archiv ab.
 */
export const adoptKorrekturVorStartFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    const { file, parsed } = fileWithJson(data, "korrektur");
    const korrektur = korrekturVorStartFeld.safeParse(parsed);
    if (!korrektur.success) throw new UserError("Angaben zur Korrektur fehlen.");
    return { file, korrektur: korrektur.data, postfach: postfachOf(data) };
  })
  .handler(async ({ data, context }) => {
    const file = { bytes: new Uint8Array(await data.file.arrayBuffer()), filename: data.file.name, mimeType: data.file.type };
    if (data.postfach) await assertOutgoingOpen(data.postfach);
    const { bezahlt, contactId, number, issueDate } = data.korrektur;
    if (!bezahlt) {
      await archiveKorrekturVorStart(context.user.id, { number, issueDate }, file, data.postfach);
      return { status: "archiviert" as const };
    }
    if (!contactId) throw new UserError("Der Kunde fehlt.", { felder: ["contactId"] });
    const { id } = await adoptKorrekturVorStartFile(
      context.user.id,
      { contactId, number, issueDate, bezahlt },
      file,
      startInHaben,
      rechnungUebernommen(context.user.id, { postfach: data.postfach }),
    );
    return { status: "final" as const, id };
  });
