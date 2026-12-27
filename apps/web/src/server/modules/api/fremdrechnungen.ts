import { z } from "zod";
import { db } from "../../db/index.ts";
import { documentFileProblem, einliefernAusgang, outgoingBySha256, outgoingEntry, type OutgoingRow } from "../belege/index.ts";
import { findCostCenters } from "../kostenstellen/index.ts";
import { foreignDeliveryCheck, foreignInvoiceAngabenSchema, getInvoice, type ForeignInvoiceAngaben } from "../rechnungen/index.ts";
import { loadFile, sha256Of, sniff } from "../../storage.ts";
import { fail, fileProblemFailure, MAX_DOCUMENT_MB, notFound, ok, UPLOAD_LIMIT, validate, type ApiRequest, type ApiResult } from "./http.ts";
import { contactProblem } from "./invoices.ts";
import type { ApiRoute } from "./routes.ts";
import { requestSchemas, responseSchemas, timestamp } from "./schemas.ts";

/*
 * Ausgangsrechnungen, Stornos und Korrekturen aus einem Fremdsystem einliefern (#297, #104, #3108): Ein Shop oder Backoffice schickt das PDF,
 * auf Wunsch mit Angaben für Rechnungen ohne E-Rechnung. Die Datei wartet wie eine aus dem Postfach auf der Seite Rechnungen
 * unter „Zu übernehmen“; übernommen und gebucht wird in Haben mit demselben Formular (#660, #1900). Die API bucht nichts.
 */

const ENTRY_NOT_FOUND = "Eingelieferte Rechnung nicht gefunden.";
const location = (id: string) => `/api/v1/rechnungen/extern/${id}`;

const uploadSchema = z
  .object({
    datei: z.file().optional().describe(`Das Original als PDF, auch ZUGFeRD, höchstens ${MAX_DOCUMENT_MB} MB; statt dessen auch im Feld file`),
    file: z.file().optional().describe("Wie datei, für Werkzeuge mit festem Feldnamen; nur eines von beiden"),
    angaben: z
      .string()
      .optional()
      .describe(
        "Nur für Rechnungen ohne E-Rechnung: JSON wie ExternalInvoiceDetails. Sie füllen das Formular vor; steckt eine E-Rechnung in der Datei, gilt sie, und Abweichungen stehen in hinweise. Bei einem Storno nicht erlaubt",
      ),
  })
  .strict()
  .refine((d) => d.datei !== undefined || d.file !== undefined, {
    message: "Die Datei fehlt: bitte als PDF im Feld datei (oder file) mitschicken.",
    path: ["datei"],
  })
  .refine((d) => d.datei === undefined || d.file === undefined, {
    message: "Eine Datei je Anfrage: bitte im Feld datei oder file, nicht beide.",
    path: ["file"],
  })
  .register(requestSchemas, { id: "ExternalInvoiceUpload" });

foreignInvoiceAngabenSchema.register(requestSchemas, { id: "ExternalInvoiceDetails" });

export const externalInvoiceSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(["offen", "uebernommen", "verworfen"]).describe("offen: wartet in Haben unter „Zu übernehmen“; uebernommen: gebucht, siehe invoiceId"),
    art: z
      .enum(["rechnung", "storno", "korrektur", "unbekannt"])
      .describe(
        "Was die Datei ist; korrektur: mindert eine übernommene Rechnung teilweise. Ohne E-Rechnung unbekannt (dann eine Rechnung, Storno und Korrektur nimmt Haben nur als E-Rechnung)",
      ),
    filename: z.string().describe("Dateiname aus dem ersten Einliefern"),
    herkunft: z
      .enum(["email", "api", "beleg", "upload"])
      .describe(
        "email: aus dem Ordner für Ausgangsrechnungen des Postfachs; api: über diesen Endpunkt; beleg: aus einem hochgeladenen Beleg (Gutschrift); upload: zu mehreren in Haben hochgeladen",
      ),
    invoiceId: z.uuid().nullable().describe("Die daraus übernommene Rechnung, das Storno oder die Korrektur (GET /rechnungen/{id})"),
    storniert: z
      .object({ id: z.uuid(), number: z.string() })
      .nullable()
      .describe("Bei einem Storno die übernommene Rechnung, die es aufhebt; null, solange Haben sie nicht kennt"),
    korrigiert: z
      .object({ id: z.uuid(), number: z.string() })
      .nullable()
      .describe("Bei einer Korrektur die übernommene Rechnung, die sie mindert; null, solange Haben sie nicht kennt"),
    hinweise: z.array(z.string()).describe("Was der Nutzer beim Übernehmen prüfen muss, wie im Formular"),
    createdAt: timestamp,
    url: z.url().describe("Seite in Haben: die Liste zum Übernehmen oder die übernommene Rechnung"),
  })
  .register(responseSchemas, { id: "ExternalInvoice" });

type Out = z.output<typeof externalInvoiceSchema>;

type Check = Awaited<ReturnType<typeof foreignDeliveryCheck>>;

/** Stand eines Eintrags: nach dem Übernehmen aus der Rechnung, sonst aus der Datei wie im Formular (`check`: schon gelesen) */
async function entryOut(row: OutgoingRow, baseUrl: string, check?: Check): Promise<Out> {
  const base = { id: row.id, status: row.status, filename: row.filename, herkunft: row.herkunft, createdAt: row.createdAt.toISOString() };
  const adopted = row.invoiceId ? await getInvoice(row.invoiceId) : null;
  if (adopted) {
    const original = adopted.invoice.correctsId ? await getInvoice(adopted.invoice.correctsId) : null;
    const bezug = original ? { id: original.invoice.id, number: original.invoice.number ?? "" } : null;
    const korrektur = adopted.invoice.kind === "korrektur" && bezug !== null;
    return {
      ...base,
      art: korrektur ? "korrektur" : adopted.invoice.kind === "storno" ? "storno" : "rechnung",
      invoiceId: adopted.invoice.id,
      storniert: korrektur ? null : bezug,
      korrigiert: korrektur ? bezug : null,
      hinweise: [],
      url: `${baseUrl}/rechnungen/${adopted.invoice.id}`,
    };
  }
  const { art, proposal } =
    check ??
    (await foreignDeliveryCheck({ bytes: new Uint8Array(await loadFile(row.sha256)), filename: row.filename, mimeType: row.mimeType }, row.angaben ?? null));
  const { cancels, korrigiert } = proposal;
  return {
    ...base,
    art,
    invoiceId: null,
    storniert: cancels ? { id: cancels.invoiceId, number: cancels.number } : null,
    korrigiert: korrigiert ? { id: korrigiert.invoiceId, number: korrigiert.number } : null,
    hinweise: [...proposal.warnings, ...[cancels?.problem, korrigiert?.problem].filter((p): p is string => Boolean(p))],
    url: `${baseUrl}/rechnungen`,
  };
}

/** Die Angaben, eingepackt wie im Body: So nennen die Fehler das Feld mit angaben.… */
const angabenField = z.object({ angaben: foreignInvoiceAngabenSchema });

/** angaben kommt als Text im Formular: erst JSON, dann dieselben Prüfungen wie im Formular */
function parseAngaben(raw: string | undefined): { data: ForeignInvoiceAngaben | null } | { failure: ApiResult } {
  if (raw === undefined || raw.trim() === "") return { data: null };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    const message = "Die Angaben sind kein gültiges JSON.";
    return { failure: fail("validation_failed", `Ungültige Eingabe. angaben: ${message}`, { issues: [{ path: "angaben", message }] }) };
  }
  const parsed = validate(angabenField, { angaben: json });
  return "failure" in parsed ? parsed : { data: parsed.data.angaben };
}

async function uploadHandler(request: ApiRequest): Promise<ApiResult> {
  const input = validate(uploadSchema, request.body);
  if ("failure" in input) return input.failure;
  const field = input.data.datei ? "datei" : "file";
  const upload = (input.data.datei ?? input.data.file)!;
  // Bun liefert bei leerem Dateinamen im Formular undefined, nicht ""
  const file = { bytes: new Uint8Array(await upload.arrayBuffer()), filename: upload.name || "Rechnung.pdf" };
  const problem = documentFileProblem(file);
  if (problem) return fileProblemFailure(problem, field);
  if (sniff(file.bytes)?.kind !== "pdf") return fail("unsupported_media_type", `${file.filename}: Ausgangsrechnungen übernimmt Haben nur als PDF.`);
  const angaben = parseAngaben(input.data.angaben);
  if ("failure" in angaben) return angaben.failure;
  // Wie bei Entwürfen: einen unbekannten Kunden lehnt die API ab, statt ihn ins Formular zu legen
  const kunde = await contactProblem(angaben.data?.contactId);
  if (kunde) return kunde;

  // Dieselbe Datei noch einmal: der vorhandene Eintrag, wie er ist, gleich mit welchen Angaben
  const vorhanden = await outgoingBySha256(sha256Of(file.bytes));
  if (vorhanden) return ok(await entryOut(vorhanden, request.baseUrl), 200);
  const check = await foreignDeliveryCheck({ ...file, mimeType: "application/pdf" }, angaben.data);
  if ((check.art === "storno" || check.art === "korrektur") && angaben.data)
    return fail(
      "unprocessable",
      `${check.art === "storno" ? "Ein Storno" : "Eine Korrektur"} übernimmt Haben nur aus der E-Rechnung in der Datei; bitte ohne angaben einliefern.`,
    );
  const { issues } = await findCostCenters(db, angaben.data ?? {});
  if (issues.length > 0) {
    const benannt = issues.map(({ path, message }) => ({ path: `angaben.${path}`, message }));
    return fail("unprocessable", issues.map(({ message }) => message).join(" "), { issues: benannt });
  }
  const { row, duplicate } = await einliefernAusgang(request.actor, file, { tokenName: request.tokenName, angaben: angaben.data });
  // Bei einem gleichzeitigen Duplikat gelten die Angaben des ersten Einlieferns, nicht die geprüften
  return ok(await entryOut(row, request.baseUrl, duplicate ? undefined : check), duplicate ? 200 : 201, duplicate ? {} : { Location: location(row.id) });
}

async function getHandler(request: ApiRequest): Promise<ApiResult> {
  const row = await outgoingEntry(request.params.id!);
  if (!row) return notFound(ENTRY_NOT_FOUND);
  return ok(await entryOut(row, request.baseUrl));
}

export const EXTERNAL_INVOICE_ROUTES: ApiRoute[] = [
  {
    method: "POST",
    path: "/rechnungen/extern",
    scope: "rechnungen:extern",
    tag: "Rechnungen",
    summary: "Ausgangsrechnung, Storno oder Korrektur aus einem Fremdsystem einliefern",
    description:
      "Für Rechnungen, die ein anderes Programm mit eigener Nummer und eigenem PDF geschrieben hat, und deren Stornos und Korrekturen (E-Rechnung als Gutschrift oder mit negativem Betrag, mit Bezug BT-25). " +
      "Die Datei wartet in Haben auf der Seite Rechnungen unter „Zu übernehmen“; übernommen und gebucht wird dort nach der Prüfung, die API bucht nichts. " +
      "Dieselbe Datei ein zweites Mal liefert den vorhandenen Eintrag mit 200, auch wenn er schon übernommen oder verworfen ist.",
    requestBody: "ExternalInvoiceUpload",
    multipart: { limit: UPLOAD_LIMIT, fields: ["datei", "file"], mediaTypes: ["application/pdf"], formats: "PDF" },
    responses: {
      201: { schema: "ExternalInvoice", description: "Abgelegt; Location zeigt auf den Stand" },
      200: { schema: "ExternalInvoice", description: "Diese Datei liegt schon in Haben; der Eintrag bleibt, wie er ist" },
    },
    errors: {
      422: "Ein Storno oder eine Korrektur mit angaben (beide übernimmt Haben nur aus der E-Rechnung) oder in angaben ein unbekannter Kunde oder eine unbekannte oder archivierte Kostenstelle",
    },
    handler: uploadHandler,
  },
  {
    method: "GET",
    path: "/rechnungen/extern/{id}",
    scope: "rechnungen:extern",
    tag: "Rechnungen",
    summary: "Stand einer eingelieferten Rechnung lesen",
    description: "Ob sie noch wartet, übernommen (mit der Rechnung) oder verworfen ist, dazu die Hinweise wie im Formular.",
    responses: { 200: { schema: "ExternalInvoice", description: "Der Stand" } },
    handler: getHandler,
  },
];
