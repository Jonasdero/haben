import { parseExchangeRate } from "@haben/core";
import type { z } from "zod";
import {
  belegKategorie,
  belegOhneSphaere,
  belegVersion,
  betriebeDerPositionen,
  bookingIssues,
  documentCancellation,
  documentFileProblem,
  countDocuments,
  currentHospitality,
  getDocument,
  hospitalityVersions,
  inVorlageLautKi,
  kostenstellenDerPositionen,
  listDocuments,
  rechnungsReferenzen,
  uploadDocument,
  type DocumentReference,
  type RechnungsReferenzen,
} from "../belege/index.ts";
import { type DocumentKind, sniff } from "../../storage.ts";
import { assetsOfDocument } from "../buchhaltung/index.ts";
import { CostCenterCodeError } from "../kostenstellen/index.ts";
import { loadCompany, type Company } from "../stammdaten/index.ts";
import { fail, fileProblemFailure, notFound, ok, validate, type ApiRequest, type ApiResult } from "./http.ts";
import { db } from "../../db/index.ts";
import { documentQuerySchema, documentUploadSchema, type documentSchema, type documentSummarySchema } from "./belege-schemas.ts";

/*
 * Belege über die REST-API (#104): eigene Werkzeuge, Dokumentenarchive und Skripte liefern Eingangsbelege, die wie beim
 * Upload unter Belege als „Zu prüfen“ landen; dazu lesen sie den Stand. Ändern und Buchen mit eigenen Rechten stehen in
 * belege-bearbeiten.ts (#439); Löschen und Stornieren bleiben in Haben, auf die Seite zeigt `url` in jeder Antwort.
 */

// „Kein Beleg“ (#2353) und der Hinweis „angekündigter Abschlag“ (#3398) geben die API nicht aus; ein einzelner Beleg
// kommt ohne die Spalten der Liste. Seit #3298 stehen `abgelegtAm`, `abgelegtGrund` und `inVorlage` auch an der
// Einzelansicht; `status` bleibt roh (`neu`).
type ListRow = Omit<
  Awaited<ReturnType<typeof listDocuments>>[number],
  "splitCount" | "ownAccount" | "keinBeleg" | "angekuendigterAbschlag" | "kursMonat" | "suchBruttoEuro" | "suchBruttoFremd"
>;
/** Mit der Rechtsform: bookingIssues meldet eine Entnahmezeile bei GmbH und UG wie das Buchen (#1975) */
type Loaded = NonNullable<Awaited<ReturnType<typeof getDocument>>> &
  Awaited<ReturnType<typeof documentCancellation>> & {
    company: Pick<Company, "rechtsform" | "kleinunternehmer" | "ohneVorsteuerabzug">;
    inVorlage: boolean;
    referenzen: RechnungsReferenzen;
    assets: { id: string }[];
    betriebe: Awaited<ReturnType<typeof betriebeDerPositionen>>;
    ohneSphaere: string | null;
    kostenstellen: Awaited<ReturnType<typeof kostenstellenDerPositionen>>;
    bewirtung: ReturnType<typeof currentHospitality>;
  };

export const DOCUMENT_NOT_FOUND = "Beleg nicht gefunden.";
const location = (id: string) => `/api/v1/belege/${id}`;

const backgroundWork = new Set<Promise<void>>();

/** KI-Auslesung und Textebene laufen nach der Antwort weiter, wie beim Upload in Haben; Fehler landen am Beleg oder im Log */
const inBackground = (work: Promise<void>) => {
  const tracked = work.catch((error: unknown) => console.error("Belegauslesung", error)).finally(() => backgroundWork.delete(tracked));
  backgroundWork.add(tracked);
};

/** Wartet auf offene Hintergrundarbeit der Beleg-API (Textebene, KI-Auslesung), bevor Tests die Tabellen leeren */
export async function drainDocumentBackgroundForTests(): Promise<void> {
  while (backgroundWork.size > 0) await Promise.all([...backgroundWork]);
}

function summaryOut(row: ListRow, baseUrl: string): z.output<typeof documentSummarySchema> {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    sha256: row.sha256,
    status: row.status,
    abgelegtAm: row.abgelegtAm?.toISOString() ?? null,
    abgelegtGrund: row.abgelegtGrund,
    inVorlage: Boolean(row.inVorlage),
    booked: row.lockedAt !== null,
    extractionStatus: row.extractionStatus,
    supplierName: row.supplierName,
    invoiceNumber: row.invoiceNumber,
    documentDate: row.documentDate,
    category: row.category,
    currency: row.currency,
    gross: row.gross,
    externalSource: row.externalSource,
    externalId: row.externalId,
    uploadedAt: row.uploadedAt.toISOString(),
    bookedAt: row.lockedAt?.toISOString() ?? null,
    cancelledOn: row.cancelledOn,
    url: `${baseUrl}/belege/${row.id}`,
  };
}

function documentOut(
  { document, amounts, positionen, cancellation, reentryId, company, inVorlage, referenzen, betriebe, ohneSphaere, assets, kostenstellen, bewirtung }: Loaded,
  request: ApiRequest,
): z.output<typeof documentSchema> {
  // Vorlagegrundlagen (#3298) haben keine Buchungspositionen: Kategorie und Zeilen bleiben leer, die Splits nur gespeichert
  const vorlagegrundlage = document.abgelegtAm !== null || inVorlage;
  return {
    ...summaryOut(
      { ...document, inVorlage, category: vorlagegrundlage ? null : belegKategorie(positionen), cancelledOn: cancellation?.date ?? null },
      request.baseUrl,
    ),
    size: document.size,
    extractedBy: document.extractedBy,
    extractionError: document.extractionError,
    supplierUstId: document.supplierUstId,
    supplierContactId: document.supplierContactId,
    ...referenzen,
    dueDate: document.dueDate,
    serviceFrom: document.serviceFrom,
    serviceTo: document.serviceTo,
    payment: document.payment,
    paidAt: document.paidAt,
    reverseCharge: document.reverseCharge,
    erstattetBezahltes: document.erstattetBezahltes,
    teilleistungen13b: document.teilleistungen13b,
    note: document.note,
    statedGross: document.statedGross,
    exchangeRate: document.exchangeRate === null ? null : parseExchangeRate(document.exchangeRate),
    exchangeRateSource: document.exchangeRateSource,
    exchangeRateDate: document.exchangeRateDate,
    net: document.net,
    tax: document.tax,
    vorsteuerAnteil: document.vorsteuerAnteil,
    vorsteuerAbzug: document.vorsteuerAbzug,
    amounts: amounts.map(({ taxRate, net, tax, originalNet, originalTax, vorsteuerAnteil }) => ({
      taxRate,
      net,
      tax,
      originalNet,
      originalTax,
      vorsteuerAnteil,
    })),
    lines: vorlagegrundlage
      ? []
      : positionen.map((position) => ({
          category: position.category,
          description: position.description,
          ownAccountId: position.ownAccountId,
          costCenters: { kost1: null, kost2: null, ...kostenstellen.get(position) },
          taxRate: position.taxRate,
          net: position.net,
          tax: position.tax,
          originalNet: position.originalNet ?? null,
          vorsteuerAnteil: position.vorsteuerAnteil ?? null,
          assetNumber: position.assetNumber ?? null,
        })),
    hospitality: bewirtung && { ...bewirtung, confirmedAt: bewirtung.confirmedAt?.toISOString() ?? null },
    issues: document.lockedAt ? [] : bookingIssues({ ...document, inVorlage }, amounts, request.today, positionen, { ...company, betriebe, ohneSphaere }),
    replacedById: reentryId,
    replacesId: document.replacesDocumentId,
    asset: document.asset,
    furtherAssets: document.furtherAssets ?? [],
    assetId: assets[0]?.id ?? null,
    assetIds: assets.map((a) => a.id),
    updatedAt: document.updatedAt.toISOString(),
    version: belegVersion(document),
  };
}

/** Beleg mit Beträgen und Storno */
async function load(id: string): Promise<Loaded | null> {
  const loaded = await getDocument(id);
  if (!loaded) return null;
  const company = await loadCompany();
  return {
    ...loaded,
    ...(await documentCancellation(id)),
    company,
    inVorlage: await inVorlageLautKi(id),
    referenzen: await rechnungsReferenzen(id),
    betriebe: await betriebeDerPositionen(db, loaded.positionen, company),
    ohneSphaere: await belegOhneSphaere(db, company, loaded.positionen),
    kostenstellen: await kostenstellenDerPositionen(db, loaded.positionen, false),
    assets: await assetsOfDocument(id),
    bewirtung: currentHospitality(await hospitalityVersions(id), loaded.positionen, { ...loaded.document, amounts: loaded.amounts }),
  };
}

/** Der Beleg, wie GET /belege/{id} ihn liefert; null, wenn es ihn nicht gibt */
export async function documentBody(id: string, request: ApiRequest): Promise<z.output<typeof documentSchema> | null> {
  const loaded = await load(id);
  return loaded ? documentOut(loaded, request) : null;
}

async function respondWith(id: string, request: ApiRequest, status = 200, headers: Record<string, string> = {}): Promise<ApiResult> {
  const body = await documentBody(id, request);
  return body ? ok(body, status, headers) : notFound(DOCUMENT_NOT_FOUND);
}

export async function listDocumentsHandler(request: ApiRequest): Promise<ApiResult> {
  const query = validate(documentQuerySchema, request.query);
  if ("failure" in query) return query.failure;
  const { limit, offset, ...filter } = query.data;
  const [rows, total] = await Promise.all([listDocuments(filter, { limit, offset }), countDocuments(filter)]);
  return ok({ data: rows.map((row) => summaryOut(row, request.baseUrl)), total, limit, offset });
}

export async function getDocumentHandler(request: ApiRequest): Promise<ApiResult> {
  return respondWith(request.params.id!, request);
}

const sameReference = (document: Loaded["document"], reference: DocumentReference | null) =>
  reference === null || (document.externalSource === reference.externalSource && document.externalId === reference.externalId);

/**
 * Dieselbe Datei gibt es schon (Ablage nach SHA-256, ein Beleg je Datei). Ohne Referenz oder mit derselben ist das der
 * gewünschte Beleg: 200 wie beim Upload in Haben, der „schon vorhanden“ meldet. Mit einer anderen Referenz nicht: Ein
 * Werkzeug würde sich sonst den Beleg zu einem anderen Dokument merken, deshalb 409 mit dem vorhandenen Beleg.
 */
async function existing(id: string, reference: DocumentReference | null, request: ApiRequest): Promise<ApiResult> {
  const loaded = await load(id);
  if (!loaded) return notFound(DOCUMENT_NOT_FOUND);
  if (sameReference(loaded.document, reference)) return ok(documentOut(loaded, request), 200, { Location: location(id) });
  const { externalSource, externalId } = loaded.document;
  const known = externalSource ? `mit der Referenz ${externalSource}/${externalId}` : "ohne Referenz";
  return fail("conflict", `Diese Datei liegt in Haben schon als Beleg ${id} ${known} vor. Jede Datei gibt es nur einmal.`, {
    existingId: id,
    headers: { Location: location(id) },
  });
}

/** Endungen der Formate, die Haben annimmt; ein Datum wie „Rechnung 24.11.2026“ endet damit nicht auf einer. */
const DATEIENDUNG = /\.(?:pdf|jpe?g|png|webp|hei[cf]|xml)$/i;

/**
 * Anzeigename des Belegs. Werkzeuge mit festem Feldnamen schicken die Datei als „document.pdf“ und kennen den richtigen
 * Namen nur als eigenes Feld (#1904): Dann gilt der mitgeschickte Name. Pfadanteile und Steuerzeichen fallen weg, und
 * ohne Endung kommt die des erkannten Dateityps dazu. Bleibt nichts übrig, etwa bei einem leeren Platzhalter der Quelle,
 * gilt der Name aus dem Upload.
 */
function belegDateiname(wunsch: string, original: string, kind: DocumentKind): string {
  // Ein Zeilenumbruch im Namen landete sonst in der Liste und in Fehlermeldungen
  const bereinigt = wunsch.replace(/\p{Cc}/gu, "");
  const name = bereinigt.split(/[\\/]/).pop()?.trim() ?? "";
  if (!name.replace(DATEIENDUNG, "")) return original;
  if (DATEIENDUNG.test(name)) return name;
  const endung = kind === "jpeg" ? ".jpg" : `.${kind}`;
  // Platz für die Endung lassen, sonst schneidet das Speichern bei 200 Zeichen sie wieder ab
  return `${name.slice(0, 200 - endung.length)}${endung}`;
}

/** Neuer Beleg wie beim Upload unter Belege; mit externer Referenz idempotent */
export async function createDocumentHandler(request: ApiRequest): Promise<ApiResult> {
  const input = validate(documentUploadSchema, request.body);
  if ("failure" in input) return input.failure;
  const { note, ocrText, externalSource, externalId, kost1, kost2 } = input.data;
  // Genau eines der beiden Felder ist gesetzt (documentUploadSchema); Fehler nennen das Feld, in dem die Datei kam
  const field = input.data.datei ? "datei" : "file";
  const datei = (input.data.datei ?? input.data.file)!;
  const original = datei.name || "beleg";
  const bytes = new Uint8Array(await datei.arrayBuffer());
  const problem = documentFileProblem({ bytes, filename: original });
  if (problem) return fileProblemFailure(problem, field);

  const filename = belegDateiname(input.data.dateiname ?? "", original, sniff(bytes)!.kind);
  const reference = externalSource && externalId ? { externalSource, externalId } : null;
  const options = { background: inBackground, note, ocrText, kostenstellen: { kost1, kost2 }, ...(reference ? { reference } : {}) };
  try {
    const { id, duplicate } = await uploadDocument(request.actor, { bytes, filename }, options);
    if (duplicate) return await existing(id, reference, request);
    return await respondWith(id, request, 201, { Location: location(id) });
  } catch (error) {
    if (!(error instanceof CostCenterCodeError)) throw error;
    return fail("unprocessable", error.message, { issues: [...error.issues] });
  }
}
