import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import type { DocumentKind } from "../../storage.ts";
import { describeAnthropicError, extractWithAnthropic } from "./extraction-anthropic.ts";
import { extractionConfig, extractionSettings as settingsOf, storedKeyApplies, type ExtractionConfig, type ExtractionSettings } from "./extraction-config.ts";
import { isPaused, openGate, type RequestGate } from "./extraction-limits.ts";
import { extractWithOpenAiCompatible } from "./extraction-openai.ts";
import { ExtractionError, toFields, type ExtractedFields, type Extraction, type ProviderResult } from "./extraction-schema.ts";

/*
 * KI-Auslesung von Belegen: wählt genau einen Anbieter aus der Umgebung oder den Einstellungen (extraction-config.ts) und wandelt seine
 * Antwort mit denselben Prüfungen in Belegfelder um. Schlägt der Anbieter fehl, bleibt es dabei: kein zweiter Versuch
 * bei einem anderen Anbieter, schon gar nicht in der Cloud.
 */

export { decimalToCents, toFields, type ExtractedFields, type Extraction } from "./extraction-schema.ts";

export type ExtractDeps = {
  [P in ExtractionConfig["provider"]]: (
    config: Extract<ExtractionConfig, { provider: P }>,
    bytes: Uint8Array,
    kind: DocumentKind,
    gate: RequestGate,
    ocrText?: string | null,
  ) => Promise<ProviderResult>;
};

const PROVIDERS: ExtractDeps = { anthropic: extractWithAnthropic, "openai-compatible": extractWithOpenAiCompatible };

/**
 * Aus der Umgebung oder, wenn sie keinen Anbieter vorgibt, mit dem Schlüssel aus den Einstellungen. extraction-key.ts
 * kommt erst hier dazu: Es öffnet über db/index.ts die Datenbank, und dieses Modul soll ohne sie ladbar bleiben
 * (extraction.test.ts, Aufrufer mit fester Konfiguration).
 */
async function activeConfig(): Promise<ExtractionConfig | null> {
  const current = env();
  if (!storedKeyApplies(current)) return extractionConfig(current);
  const { loadExtractionKey } = await import("./extraction-key.ts");
  return extractionConfig(current, await loadExtractionKey());
}

export async function extractionAvailable(): Promise<boolean> {
  return (await activeConfig()) !== null;
}

/** Für Einstellungen › KI-Assistenten und API: Anbieter, Modell und Adresse, nie der Schlüssel */
export async function extractionSettings(): Promise<ExtractionSettings> {
  return settingsOf(await activeConfig(), storedKeyApplies(env()));
}

/**
 * Liest einen Beleg (PDF oder Bild) aus. Das Ergebnis wird immer vom Nutzer bestätigt. `gate` hält jede Anfrage an den
 * Dienst an, bis sie die eingestellten Grenzen einhält (extraction-limits.ts). `ocrText` kam mit dem Upload über die API
 * (#1685); Anthropic liest Scans und Fotos selbst und bekommt ihn nicht.
 */
export async function extractDocument(
  bytes: Uint8Array,
  kind: DocumentKind,
  configured?: ExtractionConfig | null,
  providers: ExtractDeps = PROVIDERS,
  gate: RequestGate = openGate,
  ocrText: string | null = null,
): Promise<{ extraction: Extraction; fields: ExtractedFields }> {
  const config = configured === undefined ? await activeConfig() : configured;
  if (!config) throw new ExtractionError("Die KI-Auslesung ist nicht eingerichtet.", "nicht-eingerichtet");
  let result: ProviderResult;
  try {
    result = await callProvider(config, bytes, kind, providers, gate, ocrText);
  } catch (error) {
    // Angehalten ist kein Fehlschlag: Der Beleg wartet weiter
    if (isPaused(error)) throw error;
    // Nachvollziehbar ohne Beleginhalt, Meldung des Dienstes oder Schlüssel: nur Anbieter, Modell und Fehlerart
    console.warn(`KI-Auslesung fehlgeschlagen (${config.provider}, ${config.model}): ${failureReason(error)}`);
    throw error;
  }
  const fields = toFields(result.extraction);
  return { extraction: result.extraction, fields: { ...fields, warnings: [...result.warnings, ...fields.warnings] } };
}

function callProvider(
  config: ExtractionConfig,
  bytes: Uint8Array,
  kind: DocumentKind,
  providers: ExtractDeps,
  gate: RequestGate,
  ocrText: string | null,
): Promise<ProviderResult> {
  return config.provider === "anthropic" ? providers.anthropic(config, bytes, kind, gate) : providers["openai-compatible"](config, bytes, kind, gate, ocrText);
}

function failureReason(error: unknown): string {
  if (error instanceof ExtractionError) return error.reason;
  const status = (error as { status?: unknown } | null)?.status;
  const name = error instanceof Error ? error.constructor.name : typeof error;
  return typeof status === "number" ? `${name} ${status}` : name;
}

export function describeExtractionError(error: unknown): string {
  if (error instanceof ExtractionError) return error.message;
  const anthropic = describeAnthropicError(error);
  if (anthropic) return anthropic;
  if (error instanceof UserError) return error.message;
  // z. B. Datenbankfehler: Interna gehören ins Server-Log, nicht an den Beleg
  console.error("KI-Auslesung", error);
  return "Die Auslesung ist fehlgeschlagen. Bitte erneut auslesen oder von Hand ausfüllen.";
}
