import { and, desc, eq, notExists, notInArray, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { generatedPdf } from "../../erzeugtes-pdf.ts";
import { loadFile } from "../../storage.ts";
import { HERKUNFT_API_OCR } from "./ocr-text.ts";
import { type PdfVolltext, type PdfZuVolltext, pdfVolltext } from "./pdf-volltext.ts";

/*
 * Textebene für die Suche (#2160, #3384): Belege und Fremdrechnungen beim Hochladen, Bestand und Umzugsarchiv
 * im Nachlauf des Schedulers. Ausgelesen wird nur lokal mit MuPDF, nie über einen KI-Dienst.
 */

/** Herkunft in `file_texts.source` */
const HERKUNFT_TEXTEBENE = "pdf-textebene";
const AKTEUR = "system:textebene";

/** Je Lauf höchstens so viele Dateien und so lange; der nächste Lauf macht weiter */
const JE_LAUF = 500;
const DAUER_MS = 10 * 60 * 1000;

const ft = schema.fileTexts;
const d = schema.documents;
const rechnungen = schema.invoices;
const archivbelegDateien = schema.lexofficeVoucherFiles;
const auftragsDateien = schema.legacyOrderFiles;

/** Belege und Fremdrechnungen zuerst, danach die Dateien des Umzugsarchivs */
const REIHENFOLGE = ["beleg", "fremdrechnung", "archivbeleg", "auftrag"] as const;
type TextQuelle = (typeof REIHENFOLGE)[number];
type TextZiel = { quelle: TextQuelle; id: string; actor?: string };

/** Spalte der Quelle in `file_texts`, genau eine ist gesetzt */
const QUELLSPALTE = {
  beleg: ft.documentId,
  fremdrechnung: ft.invoiceId,
  archivbeleg: ft.lexofficeVoucherFileId,
  auftrag: ft.legacyOrderFileId,
} satisfies Record<TextQuelle, unknown>;
const QUELLWERT: Record<TextQuelle, (id: string) => Partial<typeof ft.$inferInsert>> = {
  beleg: (id) => ({ documentId: id }),
  fremdrechnung: (id) => ({ invoiceId: id }),
  archivbeleg: (id) => ({ lexofficeVoucherFileId: id }),
  auftrag: (id) => ({ legacyOrderFileId: id }),
};

/**
 * Speichert die Textebene einer Datei. Ein vorhandener Eintrag einer anderen Herkunft weicht nur, wenn die Textebene
 * Text hat: Text aus der Textebene geht vor, ein Scan ohne Text überschreibt nie, was eine andere Herkunft gefunden hat.
 * Den mitgeschickten OCR-Text (#1685) ersetzt sie nur, wenn auch die Auslesung sie nähme, nicht für Stempel auf einem Scan.
 * shortcut: Fällt der Leser beim Upload aus, bleibt bei einem PDF mit Textebene der OCR-Text in der Suche, der Nachlauf
 * liest nur Dateien ohne Eintrag; ändern, wenn Treffer daran scheitern.
 */
async function textebeneSpeichern(ziel: TextZiel, ergebnis: PdfVolltext): Promise<void> {
  try {
    await eintragen(ziel, ergebnis);
  } catch (error) {
    // Mehr verschiedene Wörter, als ein tsvector fasst (1 MB): Der Eintrag bleibt ohne Text, sonst hielte die Datei jeden
    // Nachlauf an derselben Stelle an
    if ((error as { cause?: { code?: string } }).cause?.code !== "54000") throw error;
    await eintragen(ziel, { text: null, gekuerzt: true });
  }
}

async function eintragen({ quelle, id, actor = AKTEUR }: TextZiel, { text, gekuerzt, nurReste }: PdfVolltext): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .insert(ft)
      .values({ ...QUELLWERT[quelle](id), source: HERKUNFT_TEXTEBENE, text, truncated: gekuerzt })
      .onConflictDoUpdate({
        target: QUELLSPALTE[quelle],
        set: { source: HERKUNFT_TEXTEBENE, text, truncated: gekuerzt, updatedAt: new Date() },
        setWhere: and(sql`excluded.text is not null`, notInArray(ft.source, [HERKUNFT_TEXTEBENE, ...(nurReste ? [HERKUNFT_API_OCR] : [])])),
      }),
  );
}

/** Liest und speichert die Textebene. Fällt der Leser aus, bleibt die Datei für den nächsten Lauf offen. */
export async function textebeneAuslesen(ziel: TextZiel, pdf: Uint8Array, lesen: PdfZuVolltext = pdfVolltext) {
  const ergebnis = await lesen(pdf);
  if (typeof ergebnis === "string") return ergebnis;
  await textebeneSpeichern(ziel, ergebnis);
  return "gespeichert" as const;
}

/** Bei der Übernahme einer Fremdrechnung steht der Inhaber im Audit-Log, beim Beleg und im Nachlauf der Systemakteur. */
type Upload = { quelle: "beleg"; id: string } | { quelle: "fremdrechnung"; id: string; actor: string };

/** Bei einem Fehler holt der Nachlauf die Textebene nach. */
export async function textebeneNachUpload(ziel: Upload, pdf: Uint8Array): Promise<void> {
  try {
    await textebeneAuslesen(ziel, pdf);
  } catch {
    // Datenbankfehler können den gesamten PDF-Text enthalten.
    console.error("Textebene konnte nicht gespeichert werden", { quelle: ziel.quelle, id: ziel.id });
  }
}

type OffeneDatei = { id: string; sha256: string } | { id: string };

/** PDF-Dateien einer Quelle ohne Eintrag, die neuesten zuerst */
function offene(quelle: TextQuelle, limit: number): Promise<OffeneDatei[]> {
  if (quelle === "fremdrechnung") {
    // Vor #2835 lag das PDF in der Zeile. Nur die IDs holen, sonst kämen bis zu 500 PDFs auf einmal in den Speicher.
    return db
      .select({ id: rechnungen.id })
      .from(rechnungen)
      .where(
        and(
          eq(rechnungen.status, "final"),
          eq(rechnungen.externalSource, schema.FREMDSYSTEM),
          // Eigene Rechnungen können per API dieselbe Plattform, aber eine andere externe ID tragen.
          eq(rechnungen.externalId, rechnungen.number),
          notExists(db.select({ id: ft.id }).from(ft).where(eq(ft.invoiceId, rechnungen.id))),
        ),
      )
      .orderBy(desc(rechnungen.createdAt), rechnungen.id)
      .limit(limit);
  }
  if (quelle === "beleg") {
    return db
      .select({ id: d.id, sha256: d.sha256 })
      .from(d)
      .where(and(eq(d.mimeType, "application/pdf"), notExists(db.select({ id: ft.id }).from(ft).where(eq(ft.documentId, d.id)))))
      .orderBy(desc(d.uploadedAt), d.id)
      .limit(limit);
  }
  // Archivdateien: Original-PDF, Anhänge und Vorlagen; das XML einer E-Rechnung ist kein PDF
  const t = quelle === "archivbeleg" ? archivbelegDateien : auftragsDateien;
  return db
    .select({ id: t.id, sha256: t.sha256 })
    .from(t)
    .where(and(eq(t.mimeType, "application/pdf"), notExists(db.select({ id: ft.id }).from(ft).where(eq(QUELLSPALTE[quelle], t.id)))))
    .orderBy(desc(t.createdAt), t.id)
    .limit(limit);
}

export interface TextebeneLauf {
  ausgelesen: number;
  /** Datei fehlt; das meldet die Vollprüfung der Dateien, sie bleibt für den nächsten Lauf offen */
  ohneDatei: number;
  /** Mindestens eine Datei bleibt nach einem Lesefehler offen */
  lesefehler: boolean;
}

async function ladePdf(datei: OffeneDatei) {
  if ("sha256" in datei) return loadFile(datei.sha256).catch(() => null);
  const [zeile] = await db.select({ pdf: rechnungen.pdf, sha256: rechnungen.pdfSha256 }).from(rechnungen).where(eq(rechnungen.id, datei.id));
  return zeile && generatedPdf(zeile.pdf, zeile.sha256).catch(() => null);
}

/**
 * Nachlauf für den Bestand: höchstens `JE_LAUF` Dateien oder `DAUER_MS`, danach im nächsten Lauf weiter. Wiederholbar:
 * Eine Datei mit Eintrag, auch einem ohne Text, kommt nicht wieder dran. Fehlt eine Datei, bleibt sie offen.
 */
export async function runDueTextebene(lesen: PdfZuVolltext = pdfVolltext, grenzen = { jeLauf: JE_LAUF, dauerMs: DAUER_MS }): Promise<TextebeneLauf> {
  const ende = Date.now() + grenzen.dauerMs;
  const lauf: TextebeneLauf = { ausgelesen: 0, ohneDatei: 0, lesefehler: false };
  // let: Auch fehlende Dateien und abgebrochene Leseversuche zählen zum Stapel.
  let rest = grenzen.jeLauf;
  for (const quelle of REIHENFOLGE) {
    if (rest <= 0 || Date.now() > ende) break;
    // Einmal die Liste holen: Eine Datei, die im Speicher fehlt, bleibt offen und käme sonst in derselben Runde wieder
    for (const datei of await offene(quelle, rest)) {
      if (Date.now() > ende) return lauf;
      rest--;
      const pdf = await ladePdf(datei);
      if (!pdf) {
        lauf.ohneDatei++;
        continue;
      }
      const status = await textebeneAuslesen({ quelle, id: datei.id }, pdf, lesen);
      if (status === "gespeichert") lauf.ausgelesen++;
      else lauf.lesefehler = true;
      if (status === "leser-nicht-verfuegbar") return lauf;
    }
  }
  return lauf;
}
