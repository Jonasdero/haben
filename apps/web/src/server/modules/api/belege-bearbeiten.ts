import type { z } from "zod";
import { belegBuchungsvorschau, belegMitVersionAendern, belegMitVersionBuchen, type FreigabeAblehnung, type GleicheNummer } from "../belege/index.ts";
import { documentBody } from "./documents.ts";
import { fail, notFound, ok, validate, type ApiRequest, type ApiResult } from "./http.ts";
import type { ApiRoute } from "./routes.ts";
import { type documentBookingPreviewSchema, documentBookSchema, type documentBookedSchema, documentPatchSchema } from "./belege-bearbeiten-schemas.ts";

/*
 * Belege ändern und buchen über die REST-API (#439, Stufe 2): Ein Programm liest den Beleg mit seiner Version, ändert ihn
 * mit belege:bearbeiten und bucht ihn mit belege:buchen. Beides geht durch dieselben Funktionen wie Speichern und Buchen in
 * Haben (beleg-aendern.ts und beleg-freigabe.ts im Modul belege); im Änderungsprotokoll steht das Token als Akteur.
 */

const NICHT_GEFUNDEN = "Beleg nicht gefunden.";

type Vorschau = z.output<typeof documentBookingPreviewSchema>;

const duplicatesOut = (gleiche: GleicheNummer[]): Vorschau["duplicates"] =>
  gleiche.map(({ id, invoiceNumber, supplierName, documentDate, gross, gebucht }) => ({
    id,
    invoiceNumber,
    supplierName,
    documentDate,
    gross,
    booked: gebucht,
  }));

const abgelehnt = ({ code, message, issues }: FreigabeAblehnung): ApiResult => fail(code, message, issues ? { issues } : {});

async function patchDocumentHandler(request: ApiRequest): Promise<ApiResult> {
  const parsed = validate(documentPatchSchema, request.body);
  if ("failure" in parsed) return parsed.failure;
  const { version, lines, amounts, verworfeneSaetze, ...felder } = parsed.data;
  const id = request.params.id!;
  const result = await belegMitVersionAendern(request.actor, id, version, {
    felder,
    ...(lines ? { positionen: lines } : {}),
    ...(amounts ? { saetze: amounts } : {}),
    ...(verworfeneSaetze ? { verworfeneSaetze } : {}),
  });
  if (!result.ok) return abgelehnt(result);
  const body = await documentBody(id, request);
  return body ? ok(body) : notFound(NICHT_GEFUNDEN);
}

async function previewDocumentHandler(request: ApiRequest): Promise<ApiResult> {
  const vorschau = await belegBuchungsvorschau(request.params.id!);
  if (!vorschau) return notFound(NICHT_GEFUNDEN);
  const kopf = { version: vorschau.version, duplicates: duplicatesOut(vorschau.gleicheNummer), hospitalityNotice: vorschau.bewirtung };
  if ("problem" in vorschau) return ok({ ...kopf, problem: vorschau.problem, chartOfAccounts: null, entries: [], hint: null } satisfies Vorschau);
  return ok({
    ...kopf,
    problem: null,
    chartOfAccounts: vorschau.kontenrahmen,
    entries: vorschau.buchungen.map((b) => ({ date: b.datum, type: b.art === "beleg" ? "document" : "payment", lines: b.zeilen })),
    hint: vorschau.hinweis,
  } satisfies Vorschau);
}

async function bookDocumentHandler(request: ApiRequest): Promise<ApiResult> {
  const parsed = validate(documentBookSchema, request.body);
  if ("failure" in parsed) return parsed.failure;
  const id = request.params.id!;
  const { version, gbrPartnerNumber, duplicateConfirmed } = parsed.data;
  const result = await belegMitVersionBuchen(request.actor, id, version, {
    ...(gbrPartnerNumber === undefined ? {} : { gbrPartnerNumber }),
    dubletteBestaetigt: duplicateConfirmed === true,
  });
  if (!result.ok) return abgelehnt(result);
  const body = await documentBody(id, request);
  if (!body) return notFound(NICHT_GEFUNDEN);
  return ok({ ...body, bookedNow: result.gebucht } satisfies z.output<typeof documentBookedSchema>);
}

export const DOCUMENT_EDIT_ROUTES: ApiRoute[] = [
  {
    method: "PATCH",
    path: "/belege/{id}",
    scope: "belege:bearbeiten",
    tag: "Belege",
    summary: "Beleg ändern",
    description:
      "Nur ungebuchte Belege, mit der version aus GET /belege/{id}. Nur die genannten Felder ändern sich; gespeichert wird wie in Haben. " +
      "lines ersetzt alle Positionen, amounts setzt je Satz Steuer laut Rechnung und abziehbaren Anteil. Ohne lines und amounts bleiben Positionen " +
      "und Beträge je Satz, wie sie sind; der Wechsel zwischen mit und ohne reverseCharge verlangt deshalb lines, sonst kommt 422. In " +
      "Fremdwährung gelten net und tax in der Währung des Belegs, currency gehört dann dazu; Euro und Kurs rechnet Haben. " +
      "Abrechnung über einen Zeitraum, Durchschnittssatz § 24 und Vorlagegrundlagen ändert nur Haben.",
    requestBody: "DocumentPatch",
    responses: { 200: { schema: "Document", description: "Der geänderte Beleg mit neuer version" } },
    errors: {
      409: "Der Beleg ist gebucht, wird gerade ausgelesen, oder er hat sich seit dem Lesen geändert (version)",
      422: "Abgelehnt wie beim Speichern in Haben (issues nennt die Felder), oder der Beleg lässt sich nur in Haben ändern; nichts gespeichert",
    },
    handler: patchDocumentHandler,
  },
  {
    method: "GET",
    path: "/belege/{id}/buchungsvorschau",
    scope: "belege:buchen",
    tag: "Belege",
    summary: "Buchungsvorschau eines Belegs",
    description:
      "„So wird gebucht“ wie auf der Seite des Belegs: die Buchungszeilen, mit denen Haben den gespeicherten Stand jetzt buchen würde, oder der Grund, " +
      "warum es so nicht geht, dazu mögliche Dubletten wie im Buchungsdialog. Liest nur. Mit der version der Antwort bucht POST /belege/{id}/buchen " +
      "den Beleg in diesem Stand; Firmendaten, Konten und gesperrte Zeiträume gelten so, wie sie beim Buchen sind.",
    responses: { 200: { schema: "DocumentBookingPreview", description: "Die Vorschau oder der Grund in problem" } },
    handler: previewDocumentHandler,
  },
  {
    method: "POST",
    path: "/belege/{id}/buchen",
    scope: "belege:buchen",
    tag: "Belege",
    summary: "Beleg buchen",
    description:
      "Bucht wie „Buchen“ in Haben, mit denselben Prüfungen: Aufwand und Vorsteuer gegen Verbindlichkeiten (oder Kasse, Privat), danach ist der " +
      "Beleg festgeschrieben. Nur mit der version, die das Programm geprüft hat. Fehlt der USt-Kurs des Monats, wartet der Beleg (status wartend), mit gestattetem Tageskurs kommt 422. " +
      "Gibt es vom selben Lieferanten einen Beleg mit derselben Rechnungsnummer, nur mit duplicateConfirmed: true. Idempotent: Ist der Beleg mit " +
      "diesem Stand schon gebucht oder freigegeben, kommt er mit bookedNow: false zurück, ohne zweite Buchung. Storno und Neuerfassung bleiben in Haben.",
    requestBody: "DocumentBook",
    responses: { 200: { schema: "DocumentBooked", description: "Gebucht (oder schon gebucht)" } },
    errors: {
      409: "Der Beleg wird gerade ausgelesen, hat sich seit dem Lesen geändert oder ist mit einem anderen Stand gebucht (version), oder mögliche Dublette ohne duplicateConfirmed",
      422: "Noch nicht bereit (issues nennt die Gründe einzeln mit ihrem Feld), gesperrter Zeitraum, Vorlagegrundlage oder eine Abrechnung über einen Zeitraum; nichts gebucht",
    },
    handler: bookDocumentHandler,
  },
];
