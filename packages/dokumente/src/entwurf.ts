import { fileSafe } from "./dateiname.ts";
import type { Texts } from "./i18n.ts";

/** Entwurfs-PDF und sein Dateiname */
export interface DraftPdf {
  pdf: Uint8Array;
  filename: string;
}

/**
 * Daten der Vorlage als Entwurf (Issue #342): „ENTWURF“ über jeder Seite (templates/entwurf.typ), statt GiroCode
 * und Zahlungslink je ein Platzhalter gleicher Größe, damit niemand einen Entwurf bezahlt
 */
export function asDraft<T extends object>(data: T & { qr?: string | null; paymentLinkQr?: string | null }, t: Pick<Texts, "draft">) {
  return {
    ...data,
    qr: null,
    draft: t.draft.mark,
    qrPlaceholder: data.qr ? t.draft.girocode : null,
    paymentLink: null,
    paymentLinkQr: null,
    paymentLinkPlaceholder: data.paymentLinkQr ? t.draft.girocode : null,
  };
}

/** Dateiname eines Entwurfs, z. B. „Rechnung-Entwurf-2026-10-02.pdf“ oder „Invoice-Draft-2026-10-02.pdf“ */
export function draftFilename(title: string, date: string, t: Pick<Texts, "draft">): string {
  return `${fileSafe(title)}-${t.draft.file}-${date}.pdf`;
}
