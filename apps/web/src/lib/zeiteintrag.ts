import { amountError, formatTimeRange, parseClockTime, parseDuration, parseEuro, TIME_ORDER_MESSAGE } from "@haben/core";
import { LEGACY_SOURCE } from "./altbestand.ts";
import { formatDate } from "./format.ts";

type Time = { minutes: number; startMinute: number | null; endMinute: number | null };

const DURATION_MESSAGE = "Die Dauer ist nicht lesbar. Schreibe sie als 1:30, 1,5 oder 90 min (höchstens 24 Stunden).";

/** Arbeitstag, mit Uhrzeit, wenn es eine gibt: „02.03.2026, 9:00–10:30“; für Knopfnamen und Rückfragen */
export function serviceEntryDay(entry: { workedOn: string; startMinute?: number | null; endMinute?: number | null }): string {
  return [formatDate(entry.workedOn), formatTimeRange(entry.startMinute, entry.endMinute)].filter(Boolean).join(", ");
}

/** Die Meldungen an den Zeitfeldern. Leere Felder meldet das Pflichtfeld selbst, deshalb hier null */
export function timeErrors({ art, start, end, duration }: { art: "dauer" | "von-bis"; start: string; end: string; duration: string }) {
  if (art === "dauer") return { start: null, end: null, duration: duration.trim() !== "" && parseDuration(duration) === null ? DURATION_MESSAGE : null };
  const from = parseClockTime(start);
  const to = parseClockTime(end);
  const order = from !== null && to !== null && to <= from ? TIME_ORDER_MESSAGE : null;
  return {
    start: start.trim() !== "" && from === null ? "Von als Uhrzeit angeben, etwa 9:00." : null,
    end: end.trim() !== "" && to === null ? "Bis als Uhrzeit angeben, etwa 10:30." : order,
    duration: null,
  };
}

/** Dauer oder Von und Bis (#2572); das Formular hat nur die Felder der gewählten Art */
function readTime(form: FormData, text: (name: string) => string): Time | { error: string } {
  if (!form.has("start")) {
    const minutes = parseDuration(text("duration"));
    if (minutes === null) return { error: DURATION_MESSAGE };
    return { minutes, startMinute: null, endMinute: null };
  }
  const startMinute = parseClockTime(text("start"));
  const endMinute = parseClockTime(text("end"));
  if (startMinute === null || endMinute === null) return { error: "Von und Bis als Uhrzeit angeben, etwa 9:00 und 10:30." };
  if (endMinute <= startMinute) return { error: TIME_ORDER_MESSAGE };
  return { minutes: endMinute - startMinute, startMinute, endMinute };
}

/** Die Eingaben von „Neuer Eintrag“ bzw. „Eintrag ändern“ ohne den Kunden, oder die erste Meldung dazu */
export function readServiceEntry(form: FormData) {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const time = readTime(form, text);
  if ("error" in time) return time;
  const billableText = text("billable");
  const billableMinutes = billableText === "" ? null : parseDuration(billableText);
  if (billableText !== "" && billableMinutes === null) return { error: "Die abrechenbare Dauer ist nicht lesbar. Schreibe sie als 1:30, 1,5 oder 90 min." };
  const hourlyRateCents = text("rate") === "" ? undefined : parseEuro(text("rate"));
  if (hourlyRateCents === null || (hourlyRateCents !== undefined && hourlyRateCents < 0)) return { error: amountError("den Stundensatz", 9_500) };
  return {
    entry: {
      workedOn: text("workedOn"),
      ...time,
      billableMinutes,
      hourlyRateCents,
      // Ohne Auswahlfeld (keine Artikel in Stunden) bleibt der Artikel, wie er ist
      ...(form.has("articleId") ? { articleId: text("articleId") || null } : {}),
      nonBillable: form.get("nonBillable") === "on",
      description: text("description"),
      project: text("project"),
    },
  };
}

/** Hinweiszeile unter Kunde und Tätigkeit in der Liste der Zeiteinträge: Artikel · Projekt · nicht abrechenbar */
export function serviceEntryNote(entry: { project: string; nonBillable: boolean; articleName?: string | null }): string {
  return [entry.articleName, entry.project, entry.nonBillable && "nicht abrechenbar"].filter(Boolean).join(" · ");
}

// Quellen, aus denen ein Umzug Zeiteinträge übernimmt (#1522). Nur sie bekommen den Namen des Programms: Über die API
// kann jeder Text als Quelle kommen, auch einer, der wie ein anderer Schlüssel aus dem Archiv heißt („import“).
const MIGRATED_TIME_SOURCES: Record<string, string> = { fastbill: LEGACY_SOURCE.fastbill.name, moco: LEGACY_SOURCE.moco.name };

/** Herkunft eines Eintrags beim Bearbeiten: Umzug mit dem Namen des Programms („fastbill“ → FastBill), API wie übergeben */
export function serviceEntrySource(source: string): string {
  return Object.hasOwn(MIGRATED_TIME_SOURCES, source) ? (MIGRATED_TIME_SOURCES[source] ?? source) : source;
}
