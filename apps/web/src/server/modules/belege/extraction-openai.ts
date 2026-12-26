import { z } from "zod";
import { KI_NICHT_BEREIT } from "../../../lib/belegauslesung.ts";
import type { DocumentKind } from "../../storage.ts";
import { endpointAllowedAtFetch } from "./extraction-endpunkt.ts";
import { publicEndpoint, type ExtractionConfig } from "./extraction-config.ts";
import { estimateTokens, openGate, type RequestGate } from "./extraction-limits.ts";
import {
  EXTRACTION_INSTRUCTIONS,
  EXTRACTION_REQUEST,
  ExtractionError,
  extractionSchema,
  readableKind,
  type ProviderResult,
  type ReadableKind,
} from "./extraction-schema.ts";
import { pdfToPageImages, type PdfToImages } from "./pdf-pages.ts";
import { ocrTextForModel, pdfPageTexts, textForModel, type PdfToPageTexts } from "./pdf-seitentext.ts";

/*
 * Selbst betriebener Dienst mit OpenAI-kompatibler Schnittstelle (POST /v1/chat/completions), z. B. Ollama, LM Studio,
 * vLLM oder Docker Model Runner. Referenz: https://platform.openai.com/docs/api-reference/chat/create und
 * https://docs.ollama.com/api/openai-compatibility. Bilder gehen als data:-URL im Teil „image_url“, PDFs vorher als
 * Seitenbilder. Hat ein PDF eine Textschicht, geht ihr Text mit (#329), mit EXTRACTION_INPUT=text statt der
 * Bilder für ein reines Textmodell. Strukturierte Ausgabe über response_format „json_schema“; lehnt der Dienst das ab, fragt Haben denselben
 * Dienst ohne und prüft die Antwort selbst gegen das Schema. Einen Ausweg zu einem anderen Anbieter gibt es nicht.
 */

type OpenAiConfig = Extract<ExtractionConfig, { provider: "openai-compatible" }>;

export interface OpenAiDeps {
  fetch: typeof fetch;
  pdfToImages: PdfToImages;
  pdfToText: PdfToPageTexts;
}

const defaultDeps: OpenAiDeps = { fetch: (...args) => fetch(...args), pdfToImages: pdfToPageImages, pdfToText: pdfPageTexts };

/** Größere Antworten sind keine Belegfelder mehr */
const MAX_RESPONSE_CHARS = 1_000_000;

const JSON_SCHEMA = z.toJSONSchema(extractionSchema);

/** Ohne strukturierte Ausgabe muss das Modell das Format aus der Anweisung kennen */
const INSTRUCTIONS = `${EXTRACTION_INSTRUCTIONS}
Antworte ausschließlich mit einem JSON-Objekt nach diesem JSON-Schema, ohne weiteren Text:
${JSON.stringify(JSON_SCHEMA)}`;

export async function extractWithOpenAiCompatible(
  config: OpenAiConfig,
  bytes: Uint8Array,
  kind: DocumentKind,
  gate: RequestGate = openGate,
  ocrText: string | null = null,
  deps: OpenAiDeps = defaultDeps,
): Promise<ProviderResult> {
  const { images, text, warnings } = await modelInput(config, bytes, readableKind(kind), config.input === "bild" ? null : ocrText, deps);
  let body = requestBody(config, images, text, true);
  await gate(requestTokens(body, images));
  // Die Wartezeit erst ab dem Senden: Das Warten auf die Grenzen zählt nicht mit
  const signal = AbortSignal.timeout(config.timeoutMs);
  let response = await post(config, deps, body, signal);
  if (!response.ok && (await rejectsStructuredOutput(response))) {
    body = requestBody(config, images, text, false);
    await gate(requestTokens(body, images));
    response = await post(config, deps, body, signal);
  }
  if (!response.ok) throw await httpError(config, response);
  const content = await answerText(response, signal, config);
  return { extraction: parseExtraction(content), warnings };
}

function imageLimitWarning(count: number, withText: boolean) {
  if (withText) return count === 1 ? "Nur die erste Seite wurde als Bild gesendet." : `Nur die ersten ${count} Seiten wurden als Bilder gesendet.`;
  return count === 1
    ? "Vom mehrseitigen PDF wurde nur die erste Seite ausgelesen."
    : `Das PDF hat mehr als ${count} Seiten; ausgelesen wurden nur die ersten ${count}.`;
}

function textTimeoutWarning(count: number) {
  return `Das PDF ließ sich nicht rechtzeitig ganz lesen; nur der Text der ${count === 1 ? "ersten Seite" : `ersten ${count} Seiten`} wurde gesendet.`;
}

/**
 * Was an das Modell geht: Seitenbilder und/oder der Text der Seiten. Im reinen Textmodus gehen nie Bilder mit; fehlt
 * dort der Text (Scan, Foto), sagt Haben das, statt ein Bild an ein Textmodell oder still anderswohin zu schicken.
 * Mitgeschickter OCR-Text (#1685) zählt nur, wenn die Datei selbst keinen brauchbaren Text hat.
 */
async function modelInput(config: OpenAiConfig, bytes: Uint8Array, readable: ReadableKind, ocrText: string | null, deps: OpenAiDeps) {
  const warnings: string[] = [];
  const ocr = ocrTextForModel(ocrText);
  if (readable !== "pdf") {
    if (config.input === "text" && !ocr.text) {
      throw new ExtractionError(
        "Fotos kann ein reines Textmodell nicht lesen (EXTRACTION_INPUT=text). Bitte als PDF mit Textschicht hochladen oder von Hand ausfüllen.",
        "kein-text",
      );
    }
    return { images: config.input === "text" ? [] : [dataUrl(`image/${readable}`, bytes)], ...ocr };
  }
  const pageTexts = config.input === "bild" ? null : await deps.pdfToText(bytes);
  const { text, missingPages, cut } = textForModel(pageTexts?.pages ?? []);
  if (config.input === "text" && !text && !ocr.text) {
    throw new ExtractionError(
      "Das PDF hat keine auslesbare Textschicht, etwa weil es ein Scan ist. Ein reines Textmodell kann es nicht lesen (EXTRACTION_INPUT=text); bitte von Hand ausfüllen.",
      "kein-text",
    );
  }
  const pictures = config.input === "text" ? null : await deps.pdfToImages(bytes, config.maxPages);
  const images = pictures?.pages.map((page) => dataUrl("image/png", page)) ?? [];
  if (pictures?.truncated) warnings.push(imageLimitWarning(images.length, (text ?? ocr.text) !== null));
  if (!text && ocr.text) return { images, text: ocr.text, warnings: [...warnings, ...ocr.warnings] };
  if (text) {
    for (const page of missingPages) {
      if (page > images.length) warnings.push(`Seite ${page} hat keinen auslesbaren Text und fehlt in der Auslesung.`);
    }
  }
  if (pageTexts?.timedOut) warnings.push(textTimeoutWarning(pageTexts.pages.length));
  if (cut || pageTexts?.cut || (pageTexts?.truncated && !pageTexts.timedOut)) warnings.push("Der Text des PDFs war sehr lang und wurde gekürzt.");
  return { images, text: text && `Text des Belegs aus der Textschicht des PDFs:\n${text}`, warnings };
}

/** Geschätzte Tokens: der Text der Anfrage ohne die Bilder, die einzeln zählen */
function requestTokens(body: unknown, images: string[]): number {
  const imageChars = images.reduce((sum, url) => sum + url.length, 0);
  return estimateTokens({ textChars: JSON.stringify(body).length - imageChars, images: images.length });
}

function dataUrl(mediaType: string, bytes: Uint8Array): string {
  return `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}`;
}

/**
 * Felder, die Haben selbst bestimmt: ein Eintrag in EXTRACTION_EXTRA_BODY darf sie nicht überschreiben, sonst
 * ginge der Beleg an ein anderes Modell oder ohne Bild raus.
 */
const RESERVED_BODY_FIELDS = ["model", "messages", "stream", "response_format"];

function requestBody(config: OpenAiConfig, images: string[], text: string | null, structured: boolean) {
  const pageText = text ? [{ type: "text", text }] : [];
  const extra = Object.fromEntries(Object.entries(config.extraBody).filter(([key]) => !RESERVED_BODY_FIELDS.includes(key)));
  return {
    model: config.model,
    stream: false,
    temperature: 0,
    // EXTRACTION_EXTRA_BODY, z. B. reasoning_effort: "none" für ein Modell, das sonst nur denkt
    ...extra,
    messages: [
      { role: "system", content: INSTRUCTIONS },
      {
        role: "user",
        content: [{ type: "text", text: EXTRACTION_REQUEST }, ...pageText, ...images.map((url) => ({ type: "image_url", image_url: { url } }))],
      },
    ],
    ...(structured ? { response_format: { type: "json_schema", json_schema: { name: "beleg", strict: true, schema: JSON_SCHEMA } } } : {}),
  };
}

async function post(config: OpenAiConfig, deps: OpenAiDeps, body: unknown, signal: AbortSignal): Promise<Response> {
  // Zugänge aus den Einstellungen dürfen keine internen Netze ansprechen, auch nicht über DNS
  if (config.kind) {
    const grund = await endpointAllowedAtFetch(config.endpoint, process.env.BETTER_AUTH_URL);
    if (grund) throw new ExtractionError(grund, "endpunkt-intern");
  }
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;
  const endpoint = new URL(config.endpoint);
  // OpenRouter: HTTP-Referer ist für die App-Zuordnung nötig, X-OpenRouter-Title setzt den Namen.
  // https://openrouter.ai/docs/app-attribution
  if (endpoint.hostname === "openrouter.ai") {
    headers["HTTP-Referer"] = "https://haben.app";
    headers["X-OpenRouter-Title"] = "Haben";
  }
  try {
    // Keiner Umleitung folgen: Ein 307/308 schickte den Beleg sonst an einen anderen Host als den eingerichteten
    // Bun bricht fetch sonst nach eigener Leerlauf-Frist (5 Minuten) ab, auch mit längerem signal (#2510).
    // Die Wartezeit setzt allein das signal (EXTRACTION_TIMEOUT_SECONDS).
    const init: RequestInit & { timeout: false } = { method: "POST", headers, body: JSON.stringify(body), signal, redirect: "manual", timeout: false };
    return await deps.fetch(endpoint, init);
  } catch (error) {
    throw networkError(config, error);
  }
}

function networkError(config: OpenAiConfig, error: unknown): ExtractionError {
  if (isTimeout(error)) {
    return new ExtractionError(
      `Der KI-Dienst hat nicht innerhalb von ${config.timeoutMs / 1000} Sekunden geantwortet. Bitte erneut auslesen oder EXTRACTION_TIMEOUT_SECONDS erhöhen.`,
      "zeitueberschreitung",
    );
  }
  return new ExtractionError(
    `Der KI-Dienst unter ${publicEndpoint(config.endpoint)} ist nicht erreichbar. Läuft er, und erreicht Haben die Adresse (im Container z. B. host.docker.internal statt localhost)?`,
    "nicht-erreichbar",
  );
}

function isTimeout(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

/** 400 oder 422 mit Hinweis auf response_format/json_schema: der Dienst kann keine strukturierte Ausgabe */
async function rejectsStructuredOutput(response: Response): Promise<boolean> {
  if (response.status !== 400 && response.status !== 422) return false;
  const text = await response
    .clone()
    .text()
    .catch(() => "");
  return /response_format|json_schema|structured|grammar/i.test(text);
}

/**
 * Meldung des Dienstes kurz an den Beleg; sie steht nicht im Server-Log. Schreibt der Dienst oder ein Proxy davor den
 * Schlüssel zurück, fällt er heraus: Die Meldung landet in der Belegtabelle und damit im Audit-Log.
 */
async function serverMessage(config: OpenAiConfig, response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  return withoutSecrets(config, messageOf(text)).slice(0, 300);
}

function messageOf(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
    const message = typeof parsed.error === "string" ? parsed.error : (parsed.error?.message ?? parsed.message);
    if (typeof message === "string") return message;
  } catch {
    // keine JSON-Antwort
  }
  return text;
}

/** Schlüssel und Passwort aus der Adresse, das Passwort auch dekodiert */
function withoutSecrets(config: OpenAiConfig, text: string): string {
  const { password } = new URL(config.endpoint);
  const secrets = [config.apiKey, password, decoded(password)].filter((secret): secret is string => Boolean(secret));
  return secrets.reduce((result, secret) => result.split(secret).join("…"), text);
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

async function httpError(config: OpenAiConfig, response: Response): Promise<ExtractionError> {
  const status = response.status;
  const reason = `http-${status}`;
  // Ein Zugang aus den Einstellungen kennt die Umgebungsvariablen des Servers nicht; die Meldung muss dorthin führen
  const wo = (umgebung: string, einstellungen: string) => (config.kind ? einstellungen : umgebung);
  if (status >= 300 && status < 400) {
    return new ExtractionError(
      `Der KI-Dienst unter ${publicEndpoint(config.endpoint)} leitet auf eine andere Adresse um. Haben folgt keinen Umleitungen, damit Belege nur an die eingerichtete Adresse gehen. Bitte ${wo("EXTRACTION_BASE_URL auf die richtige Adresse setzen", "in den Einstellungen › KI-Assistenten und API die richtige Adresse eintragen")}.`,
      "umleitung",
    );
  }
  if (status === 401 || status === 403) {
    return new ExtractionError(
      config.apiKey
        ? `Der KI-Dienst hat den Schlüssel abgelehnt. Bitte ${wo("EXTRACTION_API_KEY prüfen", "in den Einstellungen › KI-Assistenten und API prüfen")}.`
        : `Der KI-Dienst verlangt einen Schlüssel. Bitte ${wo("EXTRACTION_API_KEY setzen", "in den Einstellungen › KI-Assistenten und API eintragen")}.`,
      reason,
    );
  }
  if (status === 404) {
    return new ExtractionError(
      `Der KI-Dienst kennt das Modell „${config.model}“ oder den Pfad ${publicEndpoint(config.endpoint)} nicht. Bitte ${wo("EXTRACTION_MODEL und EXTRACTION_BASE_URL (meist mit /v1 am Ende) prüfen", "in den Einstellungen › KI-Assistenten und API Modell und Adresse prüfen")}.`,
      reason,
    );
  }
  // Auch bei Zugängen aus den Einstellungen unterscheidbar, aber ohne Status und ohne Meldung des Dienstes (#3219)
  if (status === 429 || status === 503) return new ExtractionError(KI_NICHT_BEREIT, reason);
  // Bei Zugängen aus den Einstellungen keine Upstream-Antwort und keinen Status zurückspiegeln (Status-Orakel)
  const detail = config.kind ? null : await serverMessage(config, response);
  const statusText = config.kind ? "" : ` (HTTP ${status})`;
  if (status === 400 || status === 413 || status === 422) {
    return new ExtractionError(
      `Der KI-Dienst konnte den Beleg nicht verarbeiten${statusText}. Kann das Modell „${config.model}“ Bilder lesen (Vision-Modell)?${detail ? ` Meldung: ${detail}` : ""}`,
      reason,
    );
  }
  return new ExtractionError(`Fehler des KI-Dienstes${statusText}.${detail ? ` Meldung: ${detail}` : ""}`, reason);
}

const completionSchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({
          content: z.union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional() }))]).nullish(),
          refusal: z.string().nullish(),
        }),
      }),
    )
    .min(1),
});

/** Text der ersten Antwort; Fehler, wenn sie fehlt, abgelehnt oder abgeschnitten ist */
async function answerText(response: Response, signal: AbortSignal, config: OpenAiConfig): Promise<string> {
  let raw: string;
  try {
    raw = await response.text();
  } catch (error) {
    throw signal.aborted ? networkError(config, error) : invalidAnswer();
  }
  if (raw.length > MAX_RESPONSE_CHARS) throw invalidAnswer();
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw invalidAnswer();
  }
  const parsed = completionSchema.safeParse(json);
  if (!parsed.success) throw invalidAnswer();
  const [choice] = parsed.data.choices;
  if (choice!.message.refusal) {
    throw new ExtractionError("Die KI hat die Auslesung abgelehnt. Bitte die Felder von Hand ausfüllen.", "abgelehnt");
  }
  if (choice!.finish_reason === "length") {
    throw new ExtractionError("Die KI-Antwort war unvollständig. Bitte erneut versuchen oder von Hand ausfüllen.", "unvollstaendig");
  }
  const content = choice!.message.content;
  const text = typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("");
  if (!text.trim()) throw invalidAnswer();
  return text;
}

function invalidAnswer(): ExtractionError {
  return new ExtractionError(
    "Die Antwort des KI-Dienstes passt nicht zum Belegschema. Bitte erneut auslesen, ein anderes Modell wählen oder die Felder von Hand ausfüllen.",
    "schema",
  );
}

/**
 * JSON aus der Antwort, auch wenn das Modell ohne strukturierte Ausgabe Text drumherum schreibt (Denkblock, ```json).
 * Geprüft wird gegen dasselbe Schema wie bei Anthropic; nur Zahlen statt Dezimaltext werden angenommen.
 */
export function parseExtraction(text: string) {
  const withoutThinking = text.replace(/<think>[\s\S]*?<\/think>/g, "");
  const start = withoutThinking.indexOf("{");
  const end = withoutThinking.lastIndexOf("}");
  if (start < 0 || end < start) throw invalidAnswer();
  let json: unknown;
  try {
    json = JSON.parse(withoutThinking.slice(start, end + 1));
  } catch {
    throw invalidAnswer();
  }
  const parsed = extractionSchema.safeParse(withRecipientFields(numbersAsText(json)));
  if (!parsed.success) throw invalidAnswer();
  return parsed.data;
}

/**
 * Die Felder zum Rechnungsempfänger braucht nur der Hinweis auf eigene Rechnungen; lässt ein Modell ohne strukturierte
 * Ausgabe sie weg, gelten sie als unbekannt, statt die ganze Auslesung zu verwerfen
 */
function withRecipientFields(json: unknown): unknown {
  if (!json || typeof json !== "object" || Array.isArray(json)) return json;
  return { empfaenger: null, empfaengerUstId: null, ...json };
}

/** 19 statt "19", 32.4 statt "32.40": JSON-Zahlen mit höchstens zwei Nachkommastellen bleiben als Text exakt */
const alsText = (value: unknown) => (typeof value === "number" ? String(value) : value);

/**
 * Beträge und Belegzeilen mit Zahlen als Dezimaltext. Einen fehlenden Steuersatz schreiben Modelle ohne strukturierte Ausgabe
 * als null oder gar nicht; er wird leer wie im Schema und damit ein Hinweis am Beleg, statt die Auslesung zu verwerfen (#2805).
 */
function zeilenAlsText(rows: unknown, felder: readonly string[]): unknown {
  if (!Array.isArray(rows)) return rows;
  return rows.map((row) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) return row;
    const texte = Object.fromEntries(felder.filter((feld) => feld in row).map((feld) => [feld, alsText(row[feld])]));
    return { ...row, ...texte, steuersatz: alsText(row.steuersatz ?? "") };
  });
}

function numbersAsText(json: unknown): unknown {
  if (!json || typeof json !== "object" || Array.isArray(json)) return json;
  const record = json as Record<string, unknown>;
  return {
    ...record,
    betraege: zeilenAlsText(record.betraege, ["netto", "steuer"]),
    // Fehlt die Liste, setzt das Schema sie auf null
    ...("positionen" in record ? { positionen: zeilenAlsText(record.positionen, ["netto"]) } : {}),
    brutto: alsText(record.brutto),
  };
}
